import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BudgetGuard } from "@/lib/llm/budget";
import { BudgetExceededError } from "@/lib/llm/port";
import { FakeLlmClient } from "@/lib/llm/fake";
import { estimateUsd } from "@/lib/llm/prices";

function tmpLedger(): string {
  const dir = mkdtempSync(join(tmpdir(), "baton-budget-"));
  return join(dir, "spend.jsonl");
}

function entry(estUsd: number) {
  return { ts: new Date().toISOString(), tag: "live-smoke" as const, model: "anthropic/claude-sonnet-4", inTokens: 100, outTokens: 50, estUsd };
}

describe("budget guard — cost math", () => {
  it("estimateUsd matches the price table", () => {
    // sonnet: $3/M in, $15/M out
    expect(estimateUsd("anthropic/claude-sonnet-4", 1_000_000, 1_000_000)).toBeCloseTo(18, 5);
    // haiku: $1/M in, $5/M out
    expect(estimateUsd("anthropic/claude-haiku-4", 1_000_000, 1_000_000)).toBeCloseTo(6, 5);
    // opus: $15/M in, $75/M out
    expect(estimateUsd("anthropic/claude-opus-4", 1_000_000, 1_000_000)).toBeCloseTo(90, 5);
  });
});

describe("budget guard — thresholds (budget=$70, stop=90%, warn=75%)", () => {
  let ledger: string;
  beforeEach(() => { ledger = tmpLedger(); });
  afterEach(() => { rmSync(join(ledger, ".."), { recursive: true, force: true }); });

  it("74.9% → no warn, no throw", () => {
    const g = new BudgetGuard(70, 0.9, ledger);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    g.record(entry(70 * 0.749));
    expect(() => g.assertLiveAllowed()).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("75% → warns, no throw", () => {
    const g = new BudgetGuard(70, 0.9, ledger);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    g.record(entry(70 * 0.75));
    expect(() => g.assertLiveAllowed()).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("89.9% → allowed (no throw)", () => {
    const g = new BudgetGuard(70, 0.9, ledger);
    g.record(entry(70 * 0.899));
    expect(() => g.assertLiveAllowed()).not.toThrow();
  });

  it("90% → BudgetExceededError", () => {
    const g = new BudgetGuard(70, 0.9, ledger);
    g.record(entry(70 * 0.90));
    expect(() => g.assertLiveAllowed()).toThrow(BudgetExceededError);
  });
});

describe("budget guard — fake adapter is unaffected", () => {
  it("fake adapter never throws budget errors even at hard stop", async () => {
    const ledger = tmpLedger();
    const g = new BudgetGuard(70, 0.9, ledger);
    g.record(entry(70 * 0.95)); // well past hard stop
    expect(() => g.assertLiveAllowed()).toThrow(BudgetExceededError);
    // fake adapter works regardless
    const fake = new FakeLlmClient({ answerer: ["ok"] });
    const req = { system: "s", messages: [{ role: "user" as const, content: "x" }], tag: "answerer" as const };
    expect(await fake.complete(req)).toBe("ok");
    rmSync(join(ledger, ".."), { recursive: true, force: true });
  });
});

describe("budget guard — ledger replay on boot", () => {
  it("recomputes the running total from the file", () => {
    const ledger = tmpLedger();
    writeFileSync(ledger, [entry(1.23), entry(4.56), entry(2.0)].map((e) => JSON.stringify(e)).join("\n") + "\n");
    const g = new BudgetGuard(70, 0.9, ledger);
    expect(g.totalUsd).toBeCloseTo(7.79, 5);
    rmSync(join(ledger, ".."), { recursive: true, force: true });
  });

  it("creates the ledger dir and starts at 0 when no file exists", () => {
    const ledger = tmpLedger();
    expect(existsSync(ledger)).toBe(false);
    const g = new BudgetGuard(70, 0.9, ledger);
    expect(g.totalUsd).toBe(0);
    g.record(entry(0.5));
    expect(g.totalUsd).toBeCloseTo(0.5, 5);
    rmSync(join(ledger, ".."), { recursive: true, force: true });
  });

  it("perTagBreakdown groups by tag", () => {
    const ledger = tmpLedger();
    const e1 = { ts: "t", tag: "answerer", model: "m", inTokens: 1, outTokens: 1, estUsd: 0.1 };
    const e2 = { ts: "t", tag: "answerer", model: "m", inTokens: 1, outTokens: 1, estUsd: 0.2 };
    const e3 = { ts: "t", tag: "extract", model: "m", inTokens: 1, outTokens: 1, estUsd: 0.05 };
    writeFileSync(ledger, [e1, e2, e3].map((e) => JSON.stringify(e)).join("\n") + "\n");
    const g = new BudgetGuard(70, 0.9, ledger);
    const bd = g.perTagBreakdown();
    expect(bd.answerer.calls).toBe(2);
    expect(bd.answerer.usd).toBeCloseTo(0.3, 5);
    expect(bd.extract.calls).toBe(1);
    rmSync(join(ledger, ".."), { recursive: true, force: true });
  });
});

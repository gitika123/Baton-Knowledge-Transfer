import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RouterLlmClient } from "@/lib/llm/router";
import { BudgetGuard } from "@/lib/llm/budget";
import { ProviderError } from "@/lib/llm/port";

const MODELS = {
  interviewer: "anthropic/claude-sonnet-4",
  answerer: "anthropic/claude-sonnet-4",
  judge: "anthropic/claude-sonnet-4",
  extractorBatch: "anthropic/claude-haiku-4",
  extractorLive: "anthropic/claude-haiku-4",
};

function newGuard(): BudgetGuard {
  const dir = mkdtempSync(join(tmpdir(), "baton-router-"));
  return new BudgetGuard(70, 0.9, join(dir, "spend.jsonl"));
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sseRes(chunks: Array<{ content?: string; usage?: { prompt_tokens?: number; completion_tokens?: number } }>): Response {
  const lines = chunks.map((c) => {
    const obj: any = {};
    if (c.content !== undefined) obj.choices = [{ delta: { content: c.content } }];
    if (c.usage) obj.usage = c.usage;
    return "data: " + JSON.stringify(obj);
  }).join("\n") + "\ndata: [DONE]\n";
  return new Response(lines, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function req(tag: "answerer" | "interviewer" | "extract" = "answerer") {
  return { system: "s", messages: [{ role: "user" as const, content: "hi" }], tag };
}

describe("RouterLlmClient — retry & error handling (mocked fetch)", () => {
  let guard: BudgetGuard;
  let originalFetch: typeof fetch;
  beforeEach(() => {
    guard = newGuard();
    originalFetch = globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    rmSync(join((guard as any).ledgerPath, ".."), { recursive: true, force: true });
  });

  it("500 then 200 → one retry, success", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonRes({ error: "boom" }, 500))
      .mockResolvedValueOnce(jsonRes({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }));
    globalThis.fetch = fetchMock as any;
    const client = new RouterLlmClient("https://router.test/v1", "k", MODELS, guard, 5000);
    const out = await client.complete(req());
    expect(out).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("two 500s → typed ProviderError", async () => {
    // Each call must return a FRESH Response (body can only be read once).
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(jsonRes({ error: "boom" }, 500)),
    );
    globalThis.fetch = fetchMock as any;
    const client = new RouterLlmClient("https://router.test/v1", "k", MODELS, guard, 5000);
    await expect(client.complete(req())).rejects.toThrow(ProviderError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("401 → no retry (ProviderError)", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(jsonRes({ error: "unauthorized" }, 401)),
    );
    globalThis.fetch = fetchMock as any;
    const client = new RouterLlmClient("https://router.test/v1", "k", MODELS, guard, 5000);
    await expect(client.complete(req())).rejects.toThrow(ProviderError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("timeout aborts at the configured ms (fake timers)", async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }) as any;
    const client = new RouterLlmClient("https://router.test/v1", "k", MODELS, guard, 1000);
    // Attach the rejection handler immediately to prevent unhandled rejection
    const p = client.complete(req());
    const expectation = expect(p).rejects.toThrow();
    // Advance past both timeout+backoff attempts (1s timeout + 200ms backoff + 1s timeout)
    await vi.advanceTimersByTimeAsync(3500);
    await expectation;
    vi.useRealTimers();
  });

  it("streaming assembles chunks in order", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(sseRes([
      { content: "Hello" },
      { content: " world" },
      { usage: { prompt_tokens: 3, completion_tokens: 2 } },
    ]));
    globalThis.fetch = fetchMock as any;
    const client = new RouterLlmClient("https://router.test/v1", "k", MODELS, guard, 5000);
    const chunks: string[] = [];
    for await (const c of client.completeStream(req())) chunks.push(c);
    expect(chunks).toEqual(["Hello", " world"]);
  });

  it("per-tag model selection is honored", async () => {
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return Promise.resolve(jsonRes({ choices: [{ message: { content: body.model } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    });
    globalThis.fetch = fetchMock as any;
    const client = new RouterLlmClient("https://router.test/v1", "k", MODELS, guard, 5000);
    expect(await client.complete(req("answerer"))).toBe(MODELS.answerer);
    expect(await client.complete(req("interviewer"))).toBe(MODELS.interviewer);
    expect(await client.complete(req("extract"))).toBe(MODELS.extractorBatch);
  });
});

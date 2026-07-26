import { existsSync, mkdirSync, appendFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { BudgetExceededError } from "./port";
import type { CallTag } from "./port";
import { getConfig } from "@/config";

/**
 * Budget guard . The agent runs unattended, so every live
 * call records spend to a JSONL ledger and a cumulative total is kept.
 *   ≥ 75% of budget → loud warning on every live call
 *   ≥ 90% of budget → all LIVE adapters throw BudgetExceededError
 * The fake adapter is unaffected (deterministic work continues).
 * The ledger survives process restarts (total recomputed from file on boot).
 */

export interface SpendEntry {
  ts: string;
  tag: CallTag;
  model: string;
  inTokens: number;
  outTokens: number;
  estUsd: number;
}

export class BudgetGuard {
  private _totalUsd: number;
  readonly warnFraction = 0.75;

  constructor(
    readonly budgetUsd: number,
    readonly hardStopFraction: number,
    readonly ledgerPath: string,
  ) {
    mkdirSync(dirname(ledgerPath), { recursive: true });
    this._totalUsd = this.recomputeFromFile();
  }

  private recomputeFromFile(): number {
    if (!existsSync(this.ledgerPath)) return 0;
    let total = 0;
    for (const line of readFileSync(this.ledgerPath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const e = JSON.parse(trimmed) as SpendEntry;
        total += Number(e.estUsd) || 0;
      } catch {
        // skip malformed lines
      }
    }
    return total;
  }

  get totalUsd(): number {
    return this._totalUsd;
  }

  get warnThresholdUsd(): number {
    return this.budgetUsd * this.warnFraction;
  }

  get hardStopUsd(): number {
    return this.budgetUsd * this.hardStopFraction;
  }

  /** Called by LIVE adapters before a call. Throws at/above hard stop. */
  assertLiveAllowed(): void {
    if (this._totalUsd >= this.hardStopUsd) {
      throw new BudgetExceededError(
        `LLM budget hard stop reached: $${this._totalUsd.toFixed(4)} >= $${this.hardStopUsd.toFixed(4)} (90% of $${this.budgetUsd}). Live calls blocked; deterministic work continues on the fake adapter.`,
      );
    }
    if (this._totalUsd >= this.warnThresholdUsd) {
      console.warn(
        `[budget] WARNING: spend $${this._totalUsd.toFixed(4)} >= 75% of $${this.budgetUsd} budget.`,
      );
    }
  }

  /** Called by LIVE adapters after a call. Appends to the ledger. */
  record(entry: SpendEntry): void {
    appendFileSync(this.ledgerPath, JSON.stringify(entry) + "\n", "utf8");
    this._totalUsd += entry.estUsd;
  }

  /** Per-tag spend breakdown (re-reads the ledger file). */
  perTagBreakdown(): Record<string, { calls: number; usd: number }> {
    const out: Record<string, { calls: number; usd: number }> = {};
    if (!existsSync(this.ledgerPath)) return out;
    for (const line of readFileSync(this.ledgerPath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const e = JSON.parse(trimmed) as SpendEntry;
        const k = e.tag;
        out[k] ??= { calls: 0, usd: 0 };
        out[k].calls += 1;
        out[k].usd += Number(e.estUsd) || 0;
      } catch {
        // skip
      }
    }
    return out;
  }
}

let _guard: BudgetGuard | null = null;

export function getBudgetGuard(): BudgetGuard {
  if (_guard) return _guard;
  const cfg = getConfig();
  const path = process.env.LLM_LEDGER_PATH ?? "./artifacts/spend-ledger.jsonl";
  _guard = new BudgetGuard(cfg.budget.usd, cfg.budget.hardStopFraction, path);
  return _guard;
}

/** Test-only: replace the singleton with a custom guard. */
export function _setBudgetGuard(g: BudgetGuard | null): void {
  _guard = g;
}

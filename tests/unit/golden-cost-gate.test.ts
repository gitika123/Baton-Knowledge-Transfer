import { describe, it, expect } from "vitest";

/**
 * Cost-gate math: the golden suite refuses to start if projected spend
 * + ledger total >= 90% budget.
 *
 * projectedCost = totalQuestions * costPerQuestion
 * projectedTotal = currentSpend + projectedCost
 * hardStop = budgetLimit * 0.9
 * refuse if projectedTotal >= hardStop
 */

const COST_PER_QUESTION = 0.003; // ~$0.003 per question (answerer + route-extract)
const BUDGET_LIMIT = 70; // LLM_BUDGET_USD from .env

function shouldRefuseToStart(
  totalQuestions: number,
  currentSpend: number,
  budgetLimit: number = BUDGET_LIMIT,
): boolean {
  const projectedCost = totalQuestions * COST_PER_QUESTION;
  const projectedTotal = currentSpend + projectedCost;
  const hardStop = budgetLimit * 0.9;
  return projectedTotal >= hardStop;
}

describe("golden cost gate", () => {
  it("refuses to launch when projection + ledger total >= 90% budget", () => {
    // 40 questions, current spend $62, budget $70
    // projected = 40 * 0.003 = $0.12
    // total = $62 + $0.12 = $62.12
    // hardStop = $70 * 0.9 = $63
    // $62.12 < $63 → should NOT refuse
    expect(shouldRefuseToStart(40, 62, 70)).toBe(false);

    // 40 questions, current spend $63, budget $70
    // total = $63 + $0.12 = $63.12
    // hardStop = $63
    // $63.12 >= $63 → should refuse
    expect(shouldRefuseToStart(40, 63, 70)).toBe(true);
  });

  it("allows launch when projection is well under budget", () => {
    // 40 questions, current spend $3.50, budget $70
    // projected = $0.12
    // total = $3.62
    // hardStop = $63
    expect(shouldRefuseToStart(40, 3.5, 70)).toBe(false);
  });

  it("refuses at exactly 90% budget", () => {
    // projected = 40 * 0.003 = $0.12
    // currentSpend = $63 - $0.12 = $62.88
    // total = $62.88 + $0.12 = $63.00
    // hardStop = $63.00
    // $63.00 >= $63.00 → refuse
    expect(shouldRefuseToStart(40, 62.88, 70)).toBe(true);
  });

  it("allows just under 90% budget", () => {
    // currentSpend = $62.87
    // total = $62.87 + $0.12 = $62.99
    // hardStop = $63.00
    // $62.99 < $63.00 → allow
    expect(shouldRefuseToStart(40, 62.87, 70)).toBe(false);
  });

  it("projected-cost math: 40 questions × $0.003 = $0.12", () => {
    const projected = 40 * COST_PER_QUESTION;
    expect(projected).toBeCloseTo(0.12, 2);
  });

  it("handles large question counts", () => {
    // 100 questions, current spend $50, budget $70
    // projected = $0.30
    // total = $50.30
    // hardStop = $63
    expect(shouldRefuseToStart(100, 50, 70)).toBe(false);

    // 100 questions, current spend $63, budget $70
    // total = $63.30
    expect(shouldRefuseToStart(100, 63, 70)).toBe(true);
  });
});

/**
 * Rehearse configuration .
 * Act-boundary definitions and latency budgets for the demo script.
 */

export interface ActConfig {
  id: 1 | 2 | 3 | 4;
  name: string;
  description: string;
  /** Budget content time in seconds (from the demo script) */
  budgetSeconds: number;
  /** Pauses at act boundaries during rehearsal */
  pauseAtBoundary: boolean;
}

export const ACTS: ActConfig[] = [
  {
    id: 1,
    name: "Live-drop ingestion",
    description: "Admin live-drops Sofia's transcript → extraction log streams → graph node count grows",
    budgetSeconds: 45,
    pauseAtBoundary: true,
  },
  {
    id: 2,
    name: "Marcus interview — contradiction + chips",
    description: "Marcus's session → contradiction fires (⚡ chip + runbook quote) → +N chips land",
    budgetSeconds: 90,
    pauseAtBoundary: true,
  },
  {
    id: 3,
    name: "Jamie asks — grounded + refusal",
    description: "Jamie asks Q1 (grounded, playbook card), Q2 (Sofia card), Q3 (amber refusal → → Marcus)",
    budgetSeconds: 60,
    pauseAtBoundary: true,
  },
  {
    id: 4,
    name: "Digest → weave → resolution → toast",
    description: "Marcus digest → weave → resolution → Jamie's toast → delivered",
    budgetSeconds: 75,
    pauseAtBoundary: true,
  },
];

export const TOTAL_BUDGET_SECONDS = ACTS.reduce((sum, a) => sum + a.budgetSeconds, 0);

/**
 * Parse act boundary definitions.
 * Returns the act configs validated.
 */
export function parseActBoundaries(): ActConfig[] {
  if (ACTS.length !== 4) {
    throw new Error(`Expected 4 acts, got ${ACTS.length}`);
  }
  for (const act of ACTS) {
    if (act.budgetSeconds <= 0) {
      throw new Error(`Act ${act.id} has invalid budget: ${act.budgetSeconds}`);
    }
  }
  return ACTS;
}

/**
 * Get the latency budget table for the demo script.
 */
export function getLatencyBudgetTable(): Array<{ act: number; name: string; budget: string }> {
  return ACTS.map((a) => ({
    act: a.id,
    name: a.name,
    budget: `${a.budgetSeconds}s`,
  }));
}

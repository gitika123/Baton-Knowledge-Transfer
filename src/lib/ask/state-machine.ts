/**
 * Question state machine .
 * Pure functions for state transitions.
 *
 * Legal transitions:
 *   open → queued
 *   queued → asked
 *   asked → resolved
 *   resolved → delivered
 *   open → triage
 *   triage → queued (admin reassign)
 *   any → dismissed (admin)
 *
 * Illegal transitions throw.
 */

export type QuestionStatus =
  | "open"
  | "queued"
  | "asked"
  | "resolved"
  | "delivered"
  | "triage"
  | "dismissed";

const LEGAL_TRANSITIONS: Record<QuestionStatus, QuestionStatus[]> = {
  open: ["queued", "triage", "dismissed"],
  queued: ["asked", "triage", "dismissed"],
  asked: ["resolved", "dismissed"],
  resolved: ["delivered", "dismissed"],
  delivered: ["dismissed"],
  triage: ["queued", "dismissed"],
  dismissed: [],
};

/**
 * Check if a transition is legal.
 */
export function canTransition(from: QuestionStatus, to: QuestionStatus): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Execute a state transition. Throws if illegal.
 */
export function transition(from: QuestionStatus, to: QuestionStatus): QuestionStatus {
  if (!canTransition(from, to)) {
    throw new Error(`Illegal question state transition: ${from} → ${to}`);
  }
  return to;
}

/**
 * Check if a status is a valid QuestionStatus.
 */
export function isValidStatus(status: string): status is QuestionStatus {
  return status in LEGAL_TRANSITIONS;
}

/**
 * Admin can dismiss from any state.
 */
export function canDismiss(from: QuestionStatus): boolean {
  return canTransition(from, "dismissed");
}

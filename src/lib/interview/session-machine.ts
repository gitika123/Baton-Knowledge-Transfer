/**
 * Session state machine .
 * Pure functions for session lifecycle transitions.
 *
 * Legal transitions:
 *   scheduled → active    (giver starts the session)
 *   active → processed     (giver ends the session)
 *
 * Illegal transitions throw.
 */

export type SessionStatus = "scheduled" | "active" | "processed";

export type SessionKind = "legacy" | "live" | "digest";

const LEGAL_TRANSITIONS: Record<SessionStatus, SessionStatus[]> = {
  scheduled: ["active"],
  active: ["processed"],
  processed: [],
};

/**
 * Check if a transition is legal.
 */
export function canTransition(from: SessionStatus, to: SessionStatus): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Execute a state transition. Throws if illegal.
 */
export function transition(from: SessionStatus, to: SessionStatus): SessionStatus {
  if (!canTransition(from, to)) {
    throw new Error(`Illegal session state transition: ${from} → ${to}`);
  }
  return to;
}

/**
 * Check if a status is a valid SessionStatus.
 */
export function isValidStatus(status: string): status is SessionStatus {
  return status in LEGAL_TRANSITIONS;
}

/**
 * Check if a kind is a valid SessionKind.
 */
export function isValidKind(kind: string): kind is SessionKind {
  return kind === "legacy" || kind === "live" || kind === "digest";
}

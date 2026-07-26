/**
 * Candidate types for the planner .
 * Four generators produce candidates; the scorer picks one.
 */

export type CandidateType = "escalation" | "contradiction" | "gap" | "followup";

export interface Candidate {
  id: string;
  type: CandidateType;
  /** The text/prompt content for this candidate (what to ask about). */
  text: string;
  /** Embedding of the candidate text for similarity scoring. */
  embedding: number[];
  /** Creation order — lower = older. Used for tie-breaking. */
  order: number;
  /** For escalations: the asker's name (for the "from {asker}" chip). */
  askerName?: string;
  /** For contradictions: the conflicting source text to quote. */
  contradictionSourceText?: string;
  /** For contradictions: the fact id that contradicts. */
  contradictionFactId?: string;
  /** For gaps: the gap id. */
  gapId?: string;
  /** For escalations: the question id. */
  questionId?: string;
}

/** Base priority by candidate type (D6.3). */
export const BASE_PRIORITY: Record<CandidateType, number> = {
  escalation: 100,
  contradiction: 80,
  gap: 60,
  followup: 40,
};

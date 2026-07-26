/**
 * Scoring & selection .
 * Pure function: score = basePriority + relevanceBonus − repetitionPenalty
 *
 * - basePriority: escalation 100, contradiction 80, gap 60, follow-up 40
 * - relevanceBonus = relevanceWeight × cosine(candidate, lastUtterance) (0 at session start)
 * - repetitionPenalty = repetitionPenalty if cosine ≥ repetitionThreshold vs any asked-question
 * - Ties → older first (lower order)
 * - Weaving rule: queued escalation asked when top-scored OR waited ≥ escalationWaitTurns
 */

import type { Candidate, CandidateType } from "./candidates";
import { BASE_PRIORITY } from "./candidates";
import { getConfig } from "@/config";

export interface ScoredCandidate {
  candidate: Candidate;
  score: number;
  basePriority: number;
  relevanceBonus: number;
  repetitionPenalty: number;
}

/**
 * Cosine similarity between two vectors.
 */
export function cosineSim(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Score a single candidate.
 */
export function scoreCandidate(
  candidate: Candidate,
  lastUtteranceEmbedding: number[] | null,
  askedQuestionEmbeddings: number[][],
): ScoredCandidate {
  const cfg = getConfig().planner;
  const basePriority = BASE_PRIORITY[candidate.type];

  // Relevance bonus: 0 at session start (no last utterance)
  const relevanceBonus = lastUtteranceEmbedding
    ? cfg.relevanceWeight * cosineSim(candidate.embedding, lastUtteranceEmbedding)
    : 0;

  // Repetition penalty: check against all asked questions this session
  let repetitionPenalty = 0;
  for (const asked of askedQuestionEmbeddings) {
    if (cosineSim(candidate.embedding, asked) >= cfg.repetitionThreshold) {
      repetitionPenalty = cfg.repetitionPenalty;
      break;
    }
  }

  const score = basePriority + relevanceBonus - repetitionPenalty;
  return { candidate, score, basePriority, relevanceBonus, repetitionPenalty };
}

/**
 * Select the best candidate from a list.
 * Applies the weaving rule: if an escalation has waited ≥ escalationWaitTurns turns,
 * force it to be selected (regardless of score).
 *
 * @param candidates All candidates from the four generators
 * @param lastUtteranceEmbedding Embedding of the last expert utterance (null at session start)
 * @param askedQuestionEmbeddings Embeddings of all agent questions asked this session
 * @param escalationWaitTurns How many turns an escalation has been waiting
 * @returns The selected scored candidate, or null if no candidates
 */
export function selectCandidate(
  candidates: Candidate[],
  lastUtteranceEmbedding: number[] | null,
  askedQuestionEmbeddings: number[][],
  escalationWaitTurns: number = 0,
): ScoredCandidate | null {
  if (candidates.length === 0) return null;

  const cfg = getConfig().planner;

  // Score all candidates
  const scored = candidates.map((c) => scoreCandidate(c, lastUtteranceEmbedding, askedQuestionEmbeddings));

  // Sort by score descending, then by order ascending (older first for ties)
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.candidate.order - b.candidate.order;
  });

  // Weaving rule: if an escalation has waited ≥ escalationWaitTurns, force it
  if (escalationWaitTurns >= cfg.escalationWaitTurns) {
    const escalation = scored.find((s) => s.candidate.type === "escalation");
    if (escalation) return escalation;
  }

  return scored[0];
}

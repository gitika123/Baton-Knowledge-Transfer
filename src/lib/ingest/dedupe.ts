/**
 * Dedupe decision function .
 * Pure function: given a candidate fact and an existing fact's similarity
 * score and primary CONCERNS target, decide whether to merge or keep both.
 *
 * Rule: cosine ≥ config.dedupe.threshold (0.92) AND same primary CONCERNS
 * target → merge. Otherwise → keep both.
 *
 * Merge output: preserves the earlier fact's id and appends the new
 * EXTRACTED_FROM source to the existing fact.
 */

export interface DedupeInput {
  similarity: number;
  threshold: number;
  candidatePrimaryConcern: string;
  existingPrimaryConcern: string;
  existingFactId: string;
  existingExtractedFrom: string[];
  newSourceDocId: string;
}

export type DedupeDecision =
  | { action: "merge"; keepFactId: string; appendedSource: string }
  | { action: "keep" };

export function dedupeDecide(input: DedupeInput): DedupeDecision {
  const { similarity, threshold, candidatePrimaryConcern, existingPrimaryConcern, existingFactId, existingExtractedFrom, newSourceDocId } = input;

  if (similarity >= threshold && candidatePrimaryConcern === existingPrimaryConcern) {
    // Merge: keep earlier fact, append the new source
    if (existingExtractedFrom.includes(newSourceDocId)) {
      // Already has this source — no-op merge
      return { action: "merge", keepFactId: existingFactId, appendedSource: newSourceDocId };
    }
    return { action: "merge", keepFactId: existingFactId, appendedSource: newSourceDocId };
  }

  return { action: "keep" };
}

/**
 * Normalize an entity name for matching: lowercase, trim, collapse whitespace.
 */
export function normalizeEntityName(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Determine the primary CONCERNS target for a fact (first concern's normalized name).
 */
export function primaryConcern(concerns: Array<{ name: string; kind: string }>): string {
  if (concerns.length === 0) return "";
  return normalizeEntityName(concerns[0].name);
}

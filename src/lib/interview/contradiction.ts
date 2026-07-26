/**
 * Contradiction pipeline .
 * new fact → vector search same-topic band (cosine ≥ config.contradiction.band)
 * → contradiction judge (tag judge-contra) → verdict contradicts
 * → create CONTRADICTS edge + generate a contradiction candidate for the next turn.
 */

import { readQuery, writeQuery } from "@/lib/graph";
import { embedOne } from "@/lib/embed";
import { getLlmClient } from "@/lib/llm";
import { getConfig } from "@/config";
import type { Candidate } from "./candidates";

export interface ContradictionVerdict {
  contradicts: boolean;
  targetFactId: string | null;
  reason: string;
}

/**
 * The D6.4 contradiction judge prompt.
 */
export function buildContradictionJudgePrompt(factA: string, factB: string): string {
  return `You are a contradiction judge. You will be given two facts and asked whether they contradict each other.

Fact A: "${factA}"
Fact B: "${factB}"

Do these two facts contradict each other? A contradiction means one fact claims something is true while the other claims the opposite is true. Mere differences in detail or perspective are NOT contradictions.

Respond with JSON: { "contradicts": boolean, "reason": "brief explanation" }`;
}

/**
 * Check a new fact for contradictions against existing facts.
 * Uses vector search to find same-topic facts, then the judge LLM to verify.
 *
 * @param newFactId The id of the newly inserted fact
 * @param newFactText The text of the newly inserted fact
 * @returns Array of contradictions found (each with the target fact id)
 */
export async function checkContradictions(
  newFactId: string,
  newFactText: string,
): Promise<ContradictionVerdict[]> {
  const cfg = getConfig();
  const embedding = await embedOne(newFactText);

  // Vector search for same-topic facts (cosine ≥ contradiction band)
  const candidates = await readQuery<{
    factId: string;
    factText: string;
    score: number;
  }>(
    `CALL db.index.vector.queryNodes('fact_embedding', 10, $embedding)
     YIELD node, score
     WHERE node.id <> $newFactId AND score >= $band
     RETURN node.id AS factId, node.text AS factText, score
     ORDER BY score DESC`,
    { embedding, newFactId, band: cfg.contradiction.band },
  );

  if (candidates.length === 0) return [];

  const llm = getLlmClient();
  const verdicts: ContradictionVerdict[] = [];

  for (const candidate of candidates) {
    const prompt = buildContradictionJudgePrompt(newFactText, candidate.factText);
    try {
      const result = await llm.extractJson<{ contradicts: boolean; reason: string }>({
        system: prompt,
        user: "Respond with the JSON verdict.",
        schema: contradictionVerdictSchema,
        tag: "judge-contra",
        maxTokens: 200,
      });

      if (result.data.contradicts) {
        // Create CONTRADICTS edge
        await writeQuery(
          `MATCH (a:Fact { id: $newId }), (b:Fact { id: $targetId })
           MERGE (a)-[:CONTRADICTS]->(b)`,
          { newId: newFactId, targetId: candidate.factId },
        );
        verdicts.push({
          contradicts: true,
          targetFactId: candidate.factId,
          reason: result.data.reason,
        });
      }
    } catch {
      // Judge call failed — skip this candidate
    }
  }

  return verdicts;
}

/**
 * Generate a contradiction candidate from a verdict.
 */
export async function contradictionCandidateFromVerdict(
  newFactText: string,
  targetFactText: string,
  targetFactId: string,
  order: number,
): Promise<Candidate> {
  const text = `Contradiction: the expert said "${newFactText.slice(0, 100)}" but a known fact says "${targetFactText.slice(0, 100)}". Ask which is correct.`;
  const embedding = await embedOne(text);
  return {
    id: `cand-contra-${targetFactId}-${Date.now()}`,
    type: "contradiction",
    text,
    embedding,
    order,
    contradictionSourceText: targetFactText,
    contradictionFactId: targetFactId,
  };
}

// Zod schema for the judge verdict
import { z } from "zod";
const contradictionVerdictSchema = z.object({
  contradicts: z.boolean(),
  reason: z.string(),
});

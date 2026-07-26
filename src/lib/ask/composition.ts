/**
 * Composition module .
 * Builds the system prompt and calls the LLM with the answerer tag.
 */

import { getLlmClient } from "@/lib/llm";
import { z } from "zod";
import type { RetrievedFact } from "./retrieval";
import { formatContext } from "./retrieval";

export const CompositionResultSchema = z.object({
  answerable: z.boolean(),
  answer: z.string().nullable(),
  citations: z.array(z.string()),
  groundingScore: z.number().min(0).max(1),
});

export type CompositionResult = z.infer<typeof CompositionResultSchema>;

/**
 * Build the exact D7.2 system prompt (structured JSON extraction pass).
 */
export function buildSystemPrompt(company: string): string {
  return `You answer questions for ${company} employees using ONLY the provided knowledge facts. Each fact has an id, text, author, source, and date.
- If the facts answer the question, answer concisely, then list the ids of the facts you used in a "citations" array.
- If the facts do NOT contain enough information, set "answerable": false and do not attempt an answer. Do not use outside knowledge. Do not guess.
Return JSON: { "answerable": bool, "answer": string|null, "citations": string[], "groundingScore": <0..1 how completely the cited facts support the answer> }`;
}

/** Prose-only prompt for the streaming display pass — must NOT ask for JSON. */
export function buildProseSystemPrompt(company: string): string {
  return `You answer questions for ${company} employees using ONLY the provided knowledge facts.
Write a clear, concise answer in plain English. Do not output JSON, code fences, or fact ids — just the answer prose.`;
}

/**
 * Call the answerer LLM with the D7.2 system prompt and retrieved facts.
 * Returns the parsed composition result.
 */
export async function composeAnswer(
  question: string,
  facts: RetrievedFact[],
  company: string = "Marquee",
): Promise<CompositionResult> {
  const llm = getLlmClient();
  const systemPrompt = buildSystemPrompt(company);
  const context = formatContext(facts);

  const result = await llm.extractJson({
    system: systemPrompt,
    user: `Question: ${question}\n\nKnowledge facts:\n${context}`,
    schema: CompositionResultSchema as unknown as import("zod").ZodSchema<unknown>,
    tag: "answerer",
    maxTokens: 2048,
  });

  return result.data as unknown as CompositionResult;
}

/**
 * Stream the answer prose (for the two-phase streaming response).
 * This streams the answer text token by token.
 */
export async function* streamAnswerProse(
  question: string,
  facts: RetrievedFact[],
  company: string = "Marquee",
): AsyncGenerator<string> {
  const llm = getLlmClient();
  const systemPrompt = buildProseSystemPrompt(company);
  const context = formatContext(facts);

  const stream = llm.completeStream({
    system: systemPrompt,
    messages: [
      {
        role: "user",
        content: `Question: ${question}\n\nKnowledge facts:\n${context}`,
      },
    ],
    tag: "answerer",
    maxTokens: 1024,
  });

  for await (const chunk of stream) {
    yield chunk;
  }
}

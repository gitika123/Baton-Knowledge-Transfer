import { z } from "zod";

/**
 * Zod schemas for LLM extraction output .
 */

export const EntityRefSchema = z.object({
  name: z.string(),
  kind: z.enum(["System", "Person", "Project", "Team"]),
});

export const FactSchema = z.object({
  text: z.string(),
  verbatimQuote: z.string(),
  confidence: z.number().min(0).max(1),
  concerns: z.array(EntityRefSchema),
});

export const EntitySchema = EntityRefSchema;

export const RelationSchema = z.object({
  subject: z.string(),
  type: z.string(),
  object: z.string(),
});

export const ExtractionResultSchema = z.object({
  facts: z.array(FactSchema),
  entities: z.array(EntitySchema),
  relations: z.array(RelationSchema),
  contradictions: z.array(z.any()),
});

export type Fact = z.infer<typeof FactSchema>;
export type Entity = z.infer<typeof EntitySchema>;
export type Relation = z.infer<typeof RelationSchema>;
export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;
export type EntityRef = z.infer<typeof EntityRefSchema>;

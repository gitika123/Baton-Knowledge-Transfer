/**
 * createFact — the ONLY code path that writes Fact nodes .
 * Enforces the provenance invariant: a fact must arrive with ≥1 CONCERNS
 * target and (≥1 EXTRACTED_FROM source or a STATED_BY person) or it throws.
 * All writes are atomic (single transaction).
 */

import { writeTx } from "./neo4j";
import { embedOne } from "@/lib/embed";

export interface CreateFactInput {
  factId: string;
  text: string;
  /** The System/Project/Document this fact concerns (must have ≥1). */
  concerns: { label: string; id: string }[];
  /** The Document this fact was extracted from (doc-extracted facts). */
  extractedFrom?: { docId: string };
  /** The live KTSession this fact was extracted from (live-capture facts). */
  extractedFromSession?: { sessionId: string };
  /** The Person who stated this fact (transcript/live facts). */
  statedBy?: { personId: string };
  /** Optional embedding — if omitted, one is generated locally. */
  embedding?: number[];
  /** Optional metadata. */
  source?: string;
  confidence?: number;
  /** Verbatim quote from the source text supporting this fact (D6.4). */
  verbatimQuote?: string;
}

export class FactInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FactInvariantError";
  }
}

/**
 * Create a Fact node with its provenance edges. Throws if the invariant
 * is violated. The entire write is atomic — on failure, nothing is written.
 */
export async function createFact(input: CreateFactInput): Promise<string> {
  // Pre-flight invariant check
  if (!input.concerns || input.concerns.length === 0) {
    throw new FactInvariantError(
      `Fact ${input.factId} violates invariant: must have ≥1 CONCERNS target`,
    );
  }
  if (!input.extractedFrom && !input.extractedFromSession && !input.statedBy) {
    throw new FactInvariantError(
      `Fact ${input.factId} violates invariant: must have ≥1 EXTRACTED_FROM source or STATED_BY person`,
    );
  }

  // Generate embedding if not provided
  const embedding = input.embedding ?? (await embedOne(input.text));

  const result = await writeTx((tx) => {
    // Create the Fact node
    tx.run(
      `CREATE (f:Fact { id: $factId, text: $text, embedding: $embedding, source: $source, confidence: $confidence, verbatimQuote: $verbatimQuote, createdAt: datetime() })`,
      {
        factId: input.factId,
        text: input.text,
        embedding,
        source: input.source ?? null,
        confidence: input.confidence ?? null,
        verbatimQuote: input.verbatimQuote ?? null,
      },
    );

    // CONCERNS edges
    for (const c of input.concerns) {
      tx.run(
        `MATCH (f:Fact { id: $factId }), (t:${c.label} { id: $targetId })
         CREATE (f)-[:CONCERNS]->(t)`,
        { factId: input.factId, targetId: c.id },
      );
    }

    // EXTRACTED_FROM edge (Document)
    if (input.extractedFrom) {
      tx.run(
        `MATCH (f:Fact { id: $factId }), (d:Document { id: $docId })
         CREATE (f)-[:EXTRACTED_FROM]->(d)`,
        { factId: input.factId, docId: input.extractedFrom.docId },
      );
    }

    // EXTRACTED_FROM edge (live KTSession)
    if (input.extractedFromSession) {
      tx.run(
        `MATCH (f:Fact { id: $factId }), (s:KTSession { id: $sessionId })
         CREATE (f)-[:EXTRACTED_FROM]->(s)`,
        { factId: input.factId, sessionId: input.extractedFromSession.sessionId },
      );
    }

    // STATED_BY edge
    if (input.statedBy) {
      tx.run(
        `MATCH (f:Fact { id: $factId }), (p:Person { id: $personId })
         CREATE (f)-[:STATED_BY]->(p)`,
        { factId: input.factId, personId: input.statedBy.personId },
      );
    }

    return tx.run("RETURN 1");
  });

  void result;
  return input.factId;
}

/**
 * Check the invariant — returns fact ids that violate provenance.
 * Used by seed-reset and tests.
 */
export { INVARIANT_CYPHER } from "./schema";

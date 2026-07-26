/**
 * Shared fact upsert helper .
 * The single resolve/dedupe/upsert code path used by BOTH the batch ingestion
 * pipeline (D5, doc source) and live utterance extraction (D6.1, session
 * source + STATED_BY). Enforces the provenance invariant via `createFact` and
 * dedupes via `dedupeDecide` — a second extraction pipeline is banned.
 */
import { createHash } from "node:crypto";
import { dedupeDecide, normalizeEntityName, primaryConcern } from "./dedupe";
import type { Fact } from "./schema";
import { embedOne, cosineSim } from "@/lib/embed";
import { readQuery, writeQuery, createFact } from "@/lib/graph";
import { getConfig } from "@/config";

export type FactSource =
  | { kind: "document"; docId: string; filename: string }
  | { kind: "session"; sessionId: string; statedByPersonId: string };

export interface UpsertFactInput {
  fact: Fact;
  source: FactSource;
  /** Shared entity cache (normalized name → node id) across one extraction. */
  entityCache: Map<string, string>;
}

export interface UpsertFactResult {
  factId: string;
  merged: boolean;
  isNew: boolean;
}

/**
 * Resolve a concern entity: create the node if new, update the cache.
 * Returns the { label, id } pair for the CONCERNS edge.
 */
async function resolveConcernEntity(
  concern: { name: string; kind: string },
  entityCache: Map<string, string>,
): Promise<{ label: string; id: string; created: boolean }> {
  const normName = normalizeEntityName(concern.name);
  const cached = entityCache.get(normName);
  if (cached) {
    const kind = cached.split("-")[0];
    return {
      label: kind.charAt(0).toUpperCase() + kind.slice(1),
      id: cached,
      created: false,
    };
  }
  const entityId = `${concern.kind.toLowerCase()}-${normName.replace(/\s+/g, "-")}`;
  await writeQuery(`MERGE (n:${concern.kind} { id: $id }) SET n.name = $name`, {
    id: entityId,
    name: concern.name,
  });
  entityCache.set(normName, entityId);
  return { label: concern.kind, id: entityId, created: true };
}

/**
 * Upsert a single extracted fact: embed → vector search → dedupe → merge or
 * create via the invariant-enforcing helper. Returns the fact id and whether
 * it was a new node or a merge into an existing fact (provenance accumulates).
 */
export async function upsertFactFromExtraction(input: UpsertFactInput): Promise<UpsertFactResult> {
  const cfg = getConfig();
  const { fact, source, entityCache } = input;
  const factText = fact.text;
  const factEmb = await embedOne(factText);
  const factPrimaryConcern = primaryConcern(fact.concerns);

  // Vector search for dedupe candidates
  let candidates: Array<{
    factId: string;
    text: string;
    embedding: number[];
    concernNames: string[];
    sourceIds: string[];
  }> = [];
  try {
    candidates = await readQuery(
      `CALL db.index.vector.queryNodes('fact_embedding', 5, $embedding)
       YIELD node, score
       MATCH (node:Fact)
       OPTIONAL MATCH (node)-[:CONCERNS]->(c)
       WITH node, collect(c.name) AS concernNames
       OPTIONAL MATCH (node)-[:EXTRACTED_FROM]->(src)
       WITH node, concernNames, collect(src.id) AS sourceIds
       RETURN node.id AS factId, node.text AS text, node.embedding AS embedding,
              concernNames, sourceIds`,
      { embedding: factEmb },
    );
  } catch {
    // Vector index might not be ready — skip dedupe, create new
  }

  const newSourceId = source.kind === "document" ? source.docId : source.sessionId;

  for (const candidate of candidates) {
    const sim = cosineSim(factEmb, candidate.embedding as number[]);
    const candidatePrimaryConcern = candidate.concernNames?.[0]
      ? normalizeEntityName(candidate.concernNames[0])
      : "";
    const decision = dedupeDecide({
      similarity: sim,
      threshold: cfg.dedupe.threshold,
      candidatePrimaryConcern: factPrimaryConcern,
      existingPrimaryConcern: candidatePrimaryConcern,
      existingFactId: candidate.factId,
      existingExtractedFrom: candidate.sourceIds ?? [],
      newSourceDocId: newSourceId,
    });
    if (decision.action === "merge") {
      // Append EXTRACTED_FROM source to the existing fact (provenance accumulates)
      if (source.kind === "document") {
        await writeQuery(
          `MATCH (f:Fact { id: $factId }), (d:Document { id: $docId })
           MERGE (f)-[:EXTRACTED_FROM]->(d)`,
          { factId: decision.keepFactId, docId: source.docId },
        );
      } else {
        await writeQuery(
          `MATCH (f:Fact { id: $factId }), (s:KTSession { id: $sessionId })
           MERGE (f)-[:EXTRACTED_FROM]->(s)`,
          { factId: decision.keepFactId, sessionId: source.sessionId },
        );
        // Also attach STATED_BY to the merged fact (live provenance)
        await writeQuery(
          `MATCH (f:Fact { id: $factId }), (p:Person { id: $pid })
           MERGE (f)-[:STATED_BY]->(p)`,
          { factId: decision.keepFactId, pid: source.statedByPersonId },
        );
      }
      return { factId: decision.keepFactId, merged: true, isNew: false };
    }
  }

  // No merge — create a new fact. Ensure all concern entities exist first.
  const concernsInput: Array<{ label: string; id: string }> = [];
  for (const c of fact.concerns) {
    const resolved = await resolveConcernEntity(c, entityCache);
    concernsInput.push({ label: resolved.label, id: resolved.id });
  }

  const factId = `fact-${createHash("md5").update(factText + Date.now() + Math.random()).digest("hex").slice(0, 12)}`;

  await createFact({
    factId,
    text: factText,
    concerns: concernsInput,
    embedding: factEmb,
    verbatimQuote: fact.verbatimQuote,
    confidence: fact.confidence,
    source: source.kind === "document" ? source.filename : `session:${source.sessionId}`,
    ...(source.kind === "document"
      ? { extractedFrom: { docId: source.docId } }
      : {
          extractedFromSession: { sessionId: source.sessionId },
          statedBy: { personId: source.statedByPersonId },
        }),
  });

  return { factId, merged: false, isNew: true };
}

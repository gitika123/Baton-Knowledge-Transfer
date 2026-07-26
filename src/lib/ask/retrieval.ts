/**
 * Retrieval module .
 * Embed question → vector search → graph expansion → capped context facts.
 */

import { embedOne } from "@/lib/embed";
import { readQuery } from "@/lib/graph";
import { getConfig } from "@/config";

export interface RetrievedFact {
  factId: string;
  factText: string;
  similarity: number;
  confidence: number | null;
  author: {
    id: string;
    name: string;
    status: string | null;
    avatarUrl: string | null;
  } | null;
  source: {
    id: string;
    kind: string;
    title: string | null;
    filename: string | null;
    heldAt: string | null;
    uploadedAt: string | null;
  } | null;
  concerns: Array<{ id: string; name: string; kind: string }>;
}

export interface RetrievalResult {
  facts: RetrievedFact[];
  maxSim: number;
  meanTop3Sim: number;
}

/**
 * Retrieve top-k facts via vector search, then expand with graph context.
 * Hard cap 20 context facts. Flagged facts excluded.
 */
export async function retrieveFacts(question: string): Promise<RetrievalResult> {
  const embedding = await embedOne(question);
  const topK = getConfig().retrieval.topK;

  // Vector search top-k, excluding flagged facts
  const hits = await readQuery<{
    factId: string;
    factText: string;
    score: number;
    confidence: number | null;
  }>(
    `CALL db.index.vector.queryNodes('fact_embedding', $topK, $embedding)
     YIELD node, score
     MATCH (node:Fact)
     WHERE node.status IS NULL OR node.status <> 'flagged'
     RETURN node.id AS factId, node.text AS factText, score, node.confidence AS confidence
     ORDER BY score DESC`,
    { topK, embedding },
  );

  if (hits.length === 0) {
    return { facts: [], maxSim: 0, meanTop3Sim: 0 };
  }

  const maxSim = hits[0].score;
  const top3 = hits.slice(0, 3);
  const meanTop3Sim = top3.reduce((sum, h) => sum + h.score, 0) / top3.length;

  // Graph expansion: for each hit, pull CONCERNS targets, their other facts (cap 2/entity),
  // STATED_BY persons, EXTRACTED_FROM sources, OWNS owners
  const factIds = hits.map((h) => h.factId);
  const factIdSet = new Set(factIds);

  // Fetch provenance for the top-k facts
  const provenance = await readQuery<{
    factId: string;
    authorId: string | null;
    authorName: string | null;
    authorStatus: string | null;
    authorAvatarUrl: string | null;
    sourceId: string | null;
    sourceKind: string | null;
    sourceTitle: string | null;
    sourceFilename: string | null;
    sourceHeldAt: string | null;
    sourceUploadedAt: string | null;
  }>(
    `MATCH (f:Fact) WHERE f.id IN $factIds
     OPTIONAL MATCH (f)-[:STATED_BY]->(p:Person)
     OPTIONAL MATCH (f)-[:EXTRACTED_FROM]->(d)
     RETURN f.id AS factId,
            p.id AS authorId, p.name AS authorName, p.status AS authorStatus, p.avatarUrl AS authorAvatarUrl,
            d.id AS sourceId, labels(d)[0] AS sourceKind, d.title AS sourceTitle,
            d.filename AS sourceFilename, d.heldAt AS sourceHeldAt, d.uploadedAt AS sourceUploadedAt`,
    { factIds },
  );

  const provenanceMap = new Map<string, typeof provenance[number]>();
  for (const p of provenance) {
    provenanceMap.set(p.factId, p);
  }

  // Fetch CONCERNS targets for the top-k facts
  const concernsRows = await readQuery<{
    factId: string;
    entityId: string;
    entityName: string;
    entityKind: string;
  }>(
    `MATCH (f:Fact)-[:CONCERNS]->(e) WHERE f.id IN $factIds
     RETURN f.id AS factId, e.id AS entityId, e.name AS entityName, labels(e)[0] AS entityKind`,
    { factIds },
  );

  const concernsMap = new Map<string, Array<{ id: string; name: string; kind: string }>>();
  const entityIds = new Set<string>();
  for (const c of concernsRows) {
    if (!concernsMap.has(c.factId)) concernsMap.set(c.factId, []);
    concernsMap.get(c.factId)!.push({ id: c.entityId, name: c.entityName, kind: c.entityKind });
    entityIds.add(c.entityId);
  }

  // Fetch additional facts from concerned entities (cap 2 per entity, excluding already-retrieved)
  const additionalFacts = await readQuery<{
    entityId: string;
    factId: string;
    factText: string;
    score: number;
    confidence: number | null;
  }>(
    `MATCH (e)<-[:CONCERNS]-(f:Fact)
     WHERE e.id IN $entityIds AND (f.status IS NULL OR f.status <> 'flagged')
       AND NOT f.id IN $existingFactIds
     WITH e, f
     MATCH (q:Fact { id: $questionFactId })
     // We can't easily do similarity in Cypher, so just get recent facts per entity
     WITH e, f
     ORDER BY e.id, f.createdAt DESC
     RETURN e.id AS entityId, f.id AS factId, f.text AS factText, 0.0 AS score, f.confidence AS confidence
     LIMIT 100`,
    { entityIds: Array.from(entityIds), existingFactIds: factIds, questionFactId: factIds[0] },
  );

  // Cap additional facts at 2 per entity
  const perEntityCount = new Map<string, number>();
  const cappedAdditional: typeof additionalFacts = [];
  for (const af of additionalFacts) {
    const count = perEntityCount.get(af.entityId) ?? 0;
    if (count < 2) {
      cappedAdditional.push(af);
      perEntityCount.set(af.entityId, count + 1);
    }
  }

  // Build the final fact list (hard cap 20)
  const allFactIds = [...factIds, ...cappedAdditional.map((f) => f.factId)].slice(0, 20);

  // Fetch provenance for additional facts
  const additionalProvenance = await readQuery<{
    factId: string;
    authorId: string | null;
    authorName: string | null;
    authorStatus: string | null;
    authorAvatarUrl: string | null;
    sourceId: string | null;
    sourceKind: string | null;
    sourceTitle: string | null;
    sourceFilename: string | null;
    sourceHeldAt: string | null;
    sourceUploadedAt: string | null;
  }>(
    `MATCH (f:Fact) WHERE f.id IN $factIds
     OPTIONAL MATCH (f)-[:STATED_BY]->(p:Person)
     OPTIONAL MATCH (f)-[:EXTRACTED_FROM]->(d)
     RETURN f.id AS factId,
            p.id AS authorId, p.name AS authorName, p.status AS authorStatus, p.avatarUrl AS authorAvatarUrl,
            d.id AS sourceId, labels(d)[0] AS sourceKind, d.title AS sourceTitle,
            d.filename AS sourceFilename, d.heldAt AS sourceHeldAt, d.uploadedAt AS sourceUploadedAt`,
    { factIds: cappedAdditional.map((f) => f.factId) },
  );

  const additionalProvMap = new Map<string, typeof additionalProvenance[number]>();
  for (const p of additionalProvenance) {
    additionalProvMap.set(p.factId, p);
  }

  // Fetch concerns for additional facts
  const additionalConcerns = await readQuery<{
    factId: string;
    entityId: string;
    entityName: string;
    entityKind: string;
  }>(
    `MATCH (f:Fact)-[:CONCERNS]->(e) WHERE f.id IN $factIds
     RETURN f.id AS factId, e.id AS entityId, e.name AS entityName, labels(e)[0] AS entityKind`,
    { factIds: cappedAdditional.map((f) => f.factId) },
  );

  const additionalConcernsMap = new Map<string, Array<{ id: string; name: string; kind: string }>>();
  for (const c of additionalConcerns) {
    if (!additionalConcernsMap.has(c.factId)) additionalConcernsMap.set(c.factId, []);
    additionalConcernsMap.get(c.factId)!.push({ id: c.entityId, name: c.entityName, kind: c.entityKind });
  }

  // Assemble results
  const facts: RetrievedFact[] = [];

  for (const hit of hits) {
    if (facts.length >= 20) break;
    const p = provenanceMap.get(hit.factId);
    facts.push({
      factId: hit.factId,
      factText: hit.factText,
      similarity: hit.score,
      confidence: hit.confidence,
      author: p?.authorId ? {
        id: p.authorId,
        name: p.authorName!,
        status: p.authorStatus,
        avatarUrl: p.authorAvatarUrl,
      } : null,
      source: p?.sourceId ? {
        id: p.sourceId,
        kind: p.sourceKind!,
        title: p.sourceTitle,
        filename: p.sourceFilename,
        heldAt: p.sourceHeldAt,
        uploadedAt: p.sourceUploadedAt,
      } : null,
      concerns: concernsMap.get(hit.factId) ?? [],
    });
  }

  for (const af of cappedAdditional) {
    if (facts.length >= 20) break;
    if (factIdSet.has(af.factId)) continue;
    const p = additionalProvMap.get(af.factId);
    facts.push({
      factId: af.factId,
      factText: af.factText,
      similarity: af.score,
      confidence: af.confidence,
      author: p?.authorId ? {
        id: p.authorId,
        name: p.authorName!,
        status: p.authorStatus,
        avatarUrl: p.authorAvatarUrl,
      } : null,
      source: p?.sourceId ? {
        id: p.sourceId,
        kind: p.sourceKind!,
        title: p.sourceTitle,
        filename: p.sourceFilename,
        heldAt: p.sourceHeldAt,
        uploadedAt: p.sourceUploadedAt,
      } : null,
      concerns: additionalConcernsMap.get(af.factId) ?? [],
    });
  }

  return { facts, maxSim, meanTop3Sim };
}

/**
 * Pure assembly function: format retrieved facts into the context string for the LLM.
 */
export function formatContext(facts: RetrievedFact[]): string {
  return facts
    .map((f, i) => {
      const author = f.author ? ` (author: ${f.author.name})` : "";
      const source = f.source ? ` (source: ${f.source.title ?? f.source.filename})` : "";
      return `[${i + 1}] id=${f.factId}${author}${source}: ${f.factText}`;
    })
    .join("\n");
}

/**
 * Ingest pipeline orchestrator .
 * Orchestrates: persist/register → chunk → extract → resolve+dedupe → upsert.
 * Emits progress events for SSE.
 */

import { createHash } from "node:crypto";
import { chunkMarkdown, type Chunk } from "./chunker";
import { buildExtractionMessages } from "./extractor-prompt";
import { ExtractionResultSchema, type Fact, type Entity, type Relation } from "./schema";
import { normalizeEntityName } from "./dedupe";
import { upsertFactFromExtraction } from "./upsert";
import { getLlmClient } from "@/lib/llm";
import {
  writeQuery,
  readQuery,
} from "@/lib/graph";
import { upsertSourceArtifact } from "@/lib/niche/substrate";

export type StageName = "persist" | "chunk" | "extract" | "upsert" | "done" | "warning" | "error";

export interface ProgressEvent {
  docId: string;
  stage: StageName;
  detail: string;
  counts?: { facts?: number; entities?: number; chunks?: number };
}

export type ProgressCallback = (event: ProgressEvent) => void;

export interface IngestResult {
  docId: string;
  status: "done" | "failed";
  factCount: number;
  entityCount: number;
  chunkCount: number;
  warnings: string[];
}

/**
 * Ingest a markdown document end-to-end.
 * `content` is the raw markdown text. `filename` is the original name.
 * `projectId` defaults to "video-delivery".
 */
export async function ingestDocument(
  content: string,
  filename: string,
  projectId: string,
  onProgress?: ProgressCallback,
  docId?: string,
): Promise<IngestResult> {
  const llm = getLlmClient();
  const hash = createHash("sha256").update(content).digest("hex");
  const id = docId ?? `doc-${hash.slice(0, 12)}`;
  const warnings: string[] = [];

  const emit = (stage: StageName, detail: string, counts?: ProgressEvent["counts"]) => {
    onProgress?.({ docId: id, stage, detail, counts });
  };

  // Stage 1: persist/register — check for hash short-circuit
  emit("persist", `Registering document ${filename}`);
  const existing = await readQuery<{ id: string; hash: string; status: string }>(
    "MATCH (d:Document { id: $id }) RETURN d.id AS id, d.contentHash AS hash, d.status AS status",
    { id },
  );
  if (existing.length > 0 && existing[0].hash === hash && existing[0].status === "done") {
    emit("done", `Document already ingested (hash match) — short-circuit`);
    const factCount = await readQuery<{ count: number }>(
      "MATCH (f:Fact)-[:EXTRACTED_FROM]->(d:Document { id: $id }) RETURN count(f) AS count",
      { id },
    );
    return {
      docId: id,
      status: "done",
      factCount: factCount[0]?.count ?? 0,
      entityCount: 0,
      chunkCount: 0,
      warnings: [],
    };
  }

  // Create/update Document node
  await writeQuery(
    `MERGE (d:Document { id: $id })
     SET d.filename = $filename, d.contentHash = $hash, d.status = 'processing',
         d.projectId = $projectId, d.docType = 'wiki', d.ingestedAt = datetime()`,
    { id, filename, hash, projectId },
  );

  // Link to project
  await writeQuery(
    `MERGE (p:Project { id: $projectId })
     MERGE (d:Document { id: $id })
     MERGE (d)-[:BELONGS_TO]->(p)`,
    { id, projectId },
  );

  // Butterbase Substrate: upsert a source artifact for this document so
  // later record_learning calls (D8.4 resolutions citing facts from this
  // doc) can carry a source_artifact_id. Best-effort — no-op if disabled.
  const substrateArtifactId = await upsertSourceArtifact("document", filename, id, {
    summary: `Baton ingest document: ${filename}`,
  });
  if (substrateArtifactId) {
    await writeQuery(`MATCH (d:Document { id: $id }) SET d.substrateArtifactId = $artifactId`, {
      id,
      artifactId: substrateArtifactId,
    });
  }

  // Stage 2: chunk
  const chunks = chunkMarkdown(content, id);
  emit("chunk", `Split into ${chunks.length} chunks`, { chunks: chunks.length });

  // Stage 3+4: extract per chunk, resolve+dedupe, upsert
  let totalFacts = 0;
  let totalEntities = 0;
  const entityCache = new Map<string, string>(); // normalized name → node id

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    emit("extract", `Extracting chunk ${i + 1}/${chunks.length} (${chunk.breadcrumb})`);

    let extraction;
    try {
      const messages = buildExtractionMessages(chunk.text, chunk.breadcrumb);
      const result = await llm.extractJson({
        system: "",
        user: messages.map((m) => `${m.role}: ${m.content}`).join("\n\n"),
        schema: ExtractionResultSchema as unknown as import("zod").ZodSchema<unknown>,
        tag: "extract",
        maxTokens: 4096,
      });
      extraction = result.data as unknown as import("./schema").ExtractionResult;
    } catch (e) {
      const msg = (e as Error).message;
      warnings.push(`Chunk ${i + 1} extraction failed: ${msg}`);
      emit("warning", `Chunk ${i + 1} extraction failed twice — skipping`);
      continue;
    }

    // Resolve entities (create if new)
    for (const entity of extraction.entities) {
      const normName = normalizeEntityName(entity.name);
      if (entityCache.has(normName)) continue;

      const entityId = `${entity.kind.toLowerCase()}-${normName.replace(/\s+/g, "-")}`;
      await writeQuery(
        `MERGE (n:${entity.kind} { id: $id })
         SET n.name = $name`,
        { id: entityId, name: entity.name },
      );
      entityCache.set(normName, entityId);
      totalEntities++;
    }

    // Resolve relations
    for (const rel of extraction.relations) {
      const subjId = entityCache.get(normalizeEntityName(rel.subject));
      const objId = entityCache.get(normalizeEntityName(rel.object));
      if (subjId && objId) {
        const relType = rel.type.toUpperCase().replace(/\s+/g, "_");
        await writeQuery(
          `MATCH (s { id: $subjId }), (o { id: $objId })
           MERGE (s)-[:${relType}]->(o)`,
          { subjId, objId },
        );
      }
    }

    // Upsert facts with dedupe (shared path with live extraction — one code path)
    for (const fact of extraction.facts) {
      try {
        const res = await upsertFactFromExtraction({
          fact,
          source: { kind: "document", docId: id, filename },
          entityCache,
        });
        if (res.isNew) totalFacts++;
      } catch (e) {
        warnings.push(`Fact upsert failed: ${(e as Error).message}`);
      }
    }

    emit("upsert", `Chunk ${i + 1} processed`, { facts: totalFacts, entities: totalEntities });
  }

  // Mark document done
  await writeQuery(
    `MATCH (d:Document { id: $id }) SET d.status = 'done'`,
    { id },
  );

  emit("done", `Ingest complete: ${totalFacts} facts, ${totalEntities} entities`, {
    facts: totalFacts,
    entities: totalEntities,
    chunks: chunks.length,
  });

  return {
    docId: id,
    status: "done",
    factCount: totalFacts,
    entityCount: totalEntities,
    chunkCount: chunks.length,
    warnings,
  };
}

/**
 * Live utterance extraction .
 * Fires asynchronously on each expert turn — does NOT block the agent reply.
 * Reuses the D5 ingestion resolve/dedupe/upsert path (one code path, one
 * invariant enforcement via `upsertFactFromExtraction` → `createFact`).
 *
 * Source = the live KTSession; facts carry EXTRACTED_FROM the session +
 * STATED_BY the expert + verbatimQuote from the actual utterance. New facts
 * run the contradiction check (012) and FILLS/ANSWERED_BY_FACT linking for the
 * active candidate (the agent turn the expert is answering).
 */
import { createHash } from "node:crypto";
import { buildExtractionMessages } from "./extractor-prompt";
import { ExtractionResultSchema, type Entity, type Relation } from "./schema";
import { upsertFactFromExtraction } from "./upsert";
import { normalizeEntityName } from "./dedupe";
import { getLlmClient } from "@/lib/llm";
import { readQuery, writeQuery } from "@/lib/graph";
import { checkContradictions, type ContradictionVerdict } from "@/lib/interview/contradiction";
import { z } from "zod";
import { getAppData } from "@/lib/appdata/port";
import { recordEscalationLearning, upsertSourceArtifact } from "@/lib/niche/substrate";

export interface CapturedFact {
  id: string;
  text: string;
  verbatimQuote: string;
  merged: boolean;
}

export interface ActiveCandidateRef {
  type: "gap" | "escalation" | "contradiction" | "followup" | string;
  gapId?: string;
  questionId?: string;
}

export interface LiveExtractionResult {
  facts: CapturedFact[];
  created: number;
  merged: number;
  contradictions: ContradictionVerdict[];
  gapsFilled: string[];
  warnings: string[];
  resolvedQuestionId?: string;
  resolutionGate?: "passed" | "failed" | "skipped";
}

const judgeVerifySchema = z.object({
  answersQuestion: z.boolean(),
  factId: z.string().nullable(),
  reason: z.string(),
});

/**
 * Parse a candidate_id (stored on the agent turn row) into a structured ref
 * so live extraction knows what the expert is answering.
 * Formats: `cand-gap-{gapId}`, `cand-esc-{questionId}`, `cand-contra-*`, `cand-followup-*`.
 */
export function parseCandidateRef(
  candidateId: string | null,
  candidateType: string | null,
): ActiveCandidateRef | null {
  if (!candidateId || !candidateType) return null;
  if (candidateType === "gap" && candidateId.startsWith("cand-gap-")) {
    return { type: "gap", gapId: candidateId.slice("cand-gap-".length) };
  }
  if (candidateType === "escalation" && candidateId.startsWith("cand-esc-")) {
    return { type: "escalation", questionId: candidateId.slice("cand-esc-".length) };
  }
  return { type: candidateType };
}

/**
 * Link newly captured facts to the active candidate:
 *  - gap → FILLS edge + gap status 'filled'
 *  - escalation → resolution verification gate (D8.4): one cheap LLM check
 *    (tag judge-verify) asks "Do these facts answer the original question?"
 *    Null → stay 'asked', planner queues follow-up. FactId → ANSWERED_BY_FACT
 *    edge, status 'resolved', insert notification row for the asker.
 */
async function linkActiveCandidate(
  facts: CapturedFact[],
  active: ActiveCandidateRef | null,
  sessionId: string,
): Promise<{ gapsFilled: string[]; resolvedQuestionId?: string; gate: "passed" | "failed" | "skipped" }> {
  const gapsFilled: string[] = [];
  if (!active || facts.length === 0) return { gapsFilled, gate: "skipped" };

  if (active.type === "gap" && active.gapId) {
    for (const f of facts) {
      await writeQuery(
        `MATCH (f:Fact { id: $factId }), (g:Gap { id: $gapId })
         MERGE (f)-[:FILLS]->(g)`,
        { factId: f.id, gapId: active.gapId },
      );
    }
    await writeQuery(`MATCH (g:Gap { id: $gapId }) SET g.status = 'filled'`, {
      gapId: active.gapId,
    });
    gapsFilled.push(active.gapId);
    return { gapsFilled, gate: "skipped" };
  }

  if (active.type === "escalation" && active.questionId) {
    // Resolution verification gate (D8.4)
    const questionText = await getQuestionText(active.questionId);
    if (!questionText) return { gapsFilled, gate: "skipped" };

    let verdict: { answersQuestion: boolean; factId: string | null; reason: string } | null = null;
    try {
      const llm = getLlmClient();
      const result = await llm.extractJson({
        system: `You are a verification gate. Given a question and a set of newly extracted facts, determine whether any fact directly answers the question. If so, return the factId of the best answering fact. If none answer it, return null for factId.

Question: "${questionText}"

Facts:
${facts.map((f, i) => `  ${i + 1}. [factId: ${f.id}] ${f.text}`).join("\n")}

Respond with JSON: { "answersQuestion": boolean, "factId": "the-best-fact-id-or-null", "reason": "brief explanation" }`,
        user: "Respond with the JSON verdict.",
        schema: judgeVerifySchema,
        tag: "judge-verify",
        maxTokens: 200,
      });
      verdict = result.data as { answersQuestion: boolean; factId: string | null; reason: string };
    } catch {
      // Gate failure is non-fatal — stay 'asked', no resolution
      return { gapsFilled, gate: "failed" };
    }

    if (verdict && verdict.answersQuestion && verdict.factId) {
      // Resolve: ANSWERED_BY_FACT edge to the specific fact, status 'resolved'
      const answeringFact = facts.find((f) => f.id === verdict!.factId) ?? facts[0];
      await writeQuery(
        `MATCH (f:Fact { id: $factId }), (q:Question { id: $qid })
         MERGE (q)-[:ANSWERED_BY_FACT]->(f)`,
        { factId: answeringFact.id, qid: active.questionId },
      );

      // Update question status to 'resolved' in appdata + graph
      const appdata = await getAppData();
      const db = (appdata as any).getDb();
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE questions SET status = 'resolved', answer_fact_graph_id = ?, resolved_at = ? WHERE id = ?`,
      ).run(answeringFact.id, now, active.questionId);

      await writeQuery(
        `MATCH (q:Question { id: $qid }) SET q.status = 'resolved', q.resolvedAt = datetime()`,
        { qid: active.questionId },
      );

      // Insert notification row for the asker
      const questionRow = db.prepare(`SELECT * FROM questions WHERE id = ?`).get(active.questionId) as any;
      if (questionRow) {
        const notifId = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const payload = JSON.stringify({
          questionText: questionRow.text,
          answerText: answeringFact.text,
          citation: answeringFact.id,
          factQuote: answeringFact.verbatimQuote,
          sessionId: undefined, // set by caller if available
        });
        db.prepare(
          `INSERT INTO notifications (id, user_id, kind, payload_json, created_at)
           VALUES (?, ?, 'escalation_resolved', ?, ?)`,
        ).run(notifId, questionRow.asker_user_id, payload, now);
      }

      // Butterbase Substrate: record the resolution as institutional memory
      // ("Baton's Brain"), linked back to the KTSession it happened in.
      const expertProfile = questionRow
        ? (db.prepare(`SELECT name FROM profiles WHERE user_id = ?`).get(questionRow.routed_to_user_id) as { name?: string } | undefined)
        : undefined;
      // The Neo4j :Memory node is only written once Substrate confirms the
      // learning was actually recorded (non-null id returned) — sequencing
      // it this way means the graph can never show a "preserved" memory that
      // doesn't exist in Substrate. See src/lib/niche/substrate.ts header.
      void (async () => {
        const sourceArtifactId = await ensureSessionSourceArtifact(sessionId);
        const learningId = await recordEscalationLearning({
          question: questionText,
          answerSummary: answeringFact.text,
          expertName: expertProfile?.name ?? "the assigned expert",
          factGraphId: answeringFact.id,
          sourceArtifactId,
        });
        if (!learningId) return;

        await writeQuery(
          `MERGE (m:Memory { id: $learningId })
           SET m.title = $title, m.createdAt = datetime()
           WITH m
           MATCH (q:Question { id: $qid })
           MERGE (m)-[:RESOLVES]->(q)`,
          { learningId, title: `Resolved: ${questionText}`.slice(0, 200), qid: active.questionId },
        );

        if (questionRow?.routed_to_user_id) {
          await writeQuery(
            `MATCH (m:Memory { id: $learningId }), (p:Person { id: $personId })
             MERGE (m)-[:RECORDED_BY]->(p)`,
            { learningId, personId: questionRow.routed_to_user_id },
          );
        }
      })();

      return { gapsFilled, resolvedQuestionId: active.questionId, gate: "passed" };
    }

    // Gate returned null → stay 'asked', no resolution, no notification.
    // The planner will naturally queue a follow-up probe (D8.4).
    return { gapsFilled, gate: "failed" };
  }

  return { gapsFilled, gate: "skipped" };
}

// Per-process memoization of in-flight/resolved artifact upserts, keyed by
// sessionId. Substrate's upsert is idempotent server-side by external_id
// regardless, but two resolutions landing in the same session before the
// first upsert's graph write completes would otherwise both call the
// network — this collapses concurrent callers onto one in-flight promise.
const sessionArtifactCache = new Map<string, Promise<string | null>>();

/**
 * Lazily upsert this KTSession as a Substrate source artifact (idempotent by
 * external_id on the platform side) and cache the returned id on the graph
 * node, so repeated resolutions in the same session don't re-upsert. Returns
 * null if Substrate is disabled/misconfigured/unreachable — best-effort only.
 */
async function ensureSessionSourceArtifact(sessionId: string): Promise<string | null> {
  const cached = sessionArtifactCache.get(sessionId);
  if (cached) return cached;

  const promise = ensureSessionSourceArtifactUncached(sessionId);
  sessionArtifactCache.set(sessionId, promise);
  // Don't let a failed/null lookup permanently poison the cache for this
  // session — only cache a successful (non-null) resolution.
  const result = await promise;
  if (!result) sessionArtifactCache.delete(sessionId);
  return result;
}

async function ensureSessionSourceArtifactUncached(sessionId: string): Promise<string | null> {
  const existing = await readQuery<{ artifactId: string | null; title: string | null }>(
    `MATCH (s:KTSession { id: $sessionId }) RETURN s.substrateArtifactId AS artifactId, s.title AS title`,
    { sessionId },
  );
  if (existing.length === 0) return null;
  if (existing[0].artifactId) return existing[0].artifactId;

  const title = existing[0].title ?? `KT session ${sessionId}`;
  const artifactId = await upsertSourceArtifact("meeting_transcript", title, sessionId, {
    summary: `Baton live KT session: ${title}`,
  });
  if (artifactId) {
    await writeQuery(`MATCH (s:KTSession { id: $sessionId }) SET s.substrateArtifactId = $artifactId`, {
      sessionId,
      artifactId,
    });
  }
  return artifactId;
}

async function getQuestionText(questionId: string): Promise<string | null> {
  try {
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const row = db.prepare(`SELECT text FROM questions WHERE id = ?`).get(questionId) as any;
    return row?.text ?? null;
  } catch {
    return null;
  }
}

/**
 * Extract structured knowledge from a single live expert utterance and upsert
 * it into the graph with full session provenance. Never throws — extraction
 * failures return zero facts + a warning (D4: never crash a session).
 */
export async function extractLiveUtterance(opts: {
  utterance: string;
  sessionId: string;
  statedByPersonId: string;
  activeCandidate?: ActiveCandidateRef | null;
}): Promise<LiveExtractionResult> {
  const { utterance, sessionId, statedByPersonId, activeCandidate = null } = opts;
  const warnings: string[] = [];
  const facts: CapturedFact[] = [];
  let created = 0;
  let merged = 0;
  const contradictions: ContradictionVerdict[] = [];

  // 1. Extract via the shared extractor prompt (tag extract-live → extractorLive)
  let extraction;
  try {
    const llm = getLlmClient();
    const messages = buildExtractionMessages(utterance, "Live interview turn");
    // buildExtractionMessages returns [system, ...few-shots..., user] — split
    // into system + user for the extractJson port.
    const system = messages[0]?.content ?? "";
    const user = messages[messages.length - 1]?.content ?? utterance;
    const result = await llm.extractJson({
      system,
      user,
      schema: ExtractionResultSchema as unknown as import("zod").ZodSchema<unknown>,
      tag: "extract-live",
      maxTokens: 4096,
    });
    extraction = result.data as unknown as import("./schema").ExtractionResult;
  } catch (e) {
    warnings.push(`Live extraction failed: ${(e as Error).message}`);
    return { facts, created: 0, merged: 0, contradictions, gapsFilled: [], warnings };
  }

  const entityCache = new Map<string, string>();

  // 2. Resolve top-level entities (create if new)
  for (const entity of extraction.entities as Entity[]) {
    const normName = normalizeEntityName(entity.name);
    if (entityCache.has(normName)) continue;
    const entityId = `${entity.kind.toLowerCase()}-${normName.replace(/\s+/g, "-")}`;
    await writeQuery(`MERGE (n:${entity.kind} { id: $id }) SET n.name = $name`, {
      id: entityId,
      name: entity.name,
    });
    entityCache.set(normName, entityId);
  }

  // 3. Resolve relations
  for (const rel of extraction.relations as Relation[]) {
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

  // 4. Upsert each fact via the shared path (dedupe + invariant enforcement)
  for (const fact of extraction.facts) {
    try {
      const res = await upsertFactFromExtraction({
        fact,
        source: { kind: "session", sessionId, statedByPersonId },
        entityCache,
      });
      if (res.merged) {
        merged++;
        facts.push({
          id: res.factId,
          text: fact.text,
          verbatimQuote: fact.verbatimQuote,
          merged: true,
        });
      } else {
        created++;
        facts.push({
          id: res.factId,
          text: fact.text,
          verbatimQuote: fact.verbatimQuote,
          merged: false,
        });
      }
    } catch (e) {
      warnings.push(`Fact upsert failed: ${(e as Error).message}`);
    }
  }

  // 5. Contradiction check on NEW facts (012, now fed by real extraction)
  for (const f of facts) {
    if (f.merged) continue;
    try {
      const verdicts = await checkContradictions(f.id, f.text);
      contradictions.push(...verdicts);
    } catch {
      // Judge failure is non-fatal
    }
  }

  // 6. FILLS / ANSWERED_BY_FACT linking + resolution gate for the active candidate
  const linkResult = await linkActiveCandidate(facts, activeCandidate, sessionId);

  return {
    facts,
    created,
    merged,
    contradictions,
    gapsFilled: linkResult.gapsFilled,
    warnings,
    resolvedQuestionId: linkResult.resolvedQuestionId,
    resolutionGate: linkResult.gate,
  };
}

/**
 * Compute the session summary (D6.5): facts captured this session, gaps filled,
 * coverage delta. Used by POST /end.
 */
export async function computeSessionSummary(sessionId: string, projectKey: string): Promise<{
  factsCaptured: Array<{ id: string; text: string; quote: string }>;
  gapsFilled: number;
  coverageDelta: number;
}> {
  // Facts captured this session (EXTRACTED_FROM the KTSession), newest first.
  const factsRows = await readQuery<{ id: string; text: string; quote: string | null }>(
    `MATCH (f:Fact)-[:EXTRACTED_FROM]->(s:KTSession { id: $sessionId })
     RETURN f.id AS id, f.text AS text, f.verbatimQuote AS quote
     ORDER BY f.createdAt DESC`,
    { sessionId },
  );
  const factsCaptured = factsRows.map((r) => ({ id: r.id, text: r.text, quote: r.quote ?? r.text }));

  // Gaps filled by facts from this session
  const filledRows = await readQuery<{ gapId: string }>(
    `MATCH (g:Gap { projectId: $projectKey, status: 'filled' })
     WHERE EXISTS { MATCH (g)<-[:FILLS]-(f:Fact)-[:EXTRACTED_FROM]->(s:KTSession { id: $sessionId }) }
     RETURN DISTINCT g.id AS gapId`,
    { projectKey, sessionId },
  );
  const gapsFilled = filledRows.length;

  // Coverage delta = gapsFilled / totalGaps (fraction of project gaps closed by this session)
  const totalRows = await readQuery<{ c: number }>(
    `MATCH (g:Gap { projectId: $projectKey }) RETURN count(g) AS c`,
    { projectKey },
  );
  const totalGaps = totalRows[0]?.c ?? 0;
  const coverageDelta = totalGaps > 0 ? gapsFilled / totalGaps : 0;

  return { factsCaptured, gapsFilled, coverageDelta };
}

// Re-export the hash helper for callers that build fact ids
export { createHash };

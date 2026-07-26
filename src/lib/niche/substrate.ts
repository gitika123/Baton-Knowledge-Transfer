/**
 * Butterbase Substrate client — "Baton's Brain".
 *
 * Substrate is a per-user memory + action-coordination plane (decisions,
 * commitments, learnings, source artifacts, a queryable action ledger).
 * Verified against the Butterbase platform docs (`substrate` topic):
 *
 *   POST   /v1/me/substrate/actions/propose        — writes (record_learning,
 *                                                      upsert_source_artifact, ...)
 *   GET    /v1/me/substrate/memory?q=...            — FTS search
 *   GET    /v1/me/substrate/memory/list?...         — chronological browse
 *
 * Routes are `/v1/me/substrate/...` (scoped to a substrate *user*, not our
 * app) and require a key minted with `substrate_access: true` — a regular
 * app-scoped key without that permission is rejected with 403. Note: this
 * permission is not reliably reflected in the key's prefix (`bb_sk_...` vs
 * `bb_sub_...` per the docs) — verified live, a `substrate_access: true` key
 * can still come back `bb_sk_...`-prefixed. See `checkApiKey` below.
 *
 * Fire-and-forget on writes, empty-array on reads: nothing in this file ever
 * throws. A Substrate outage or missing key must never break ingest,
 * resolution, or the /brain page — it should just show nothing.
 *
 * `findRelevantMemory` additionally guards against a subtler failure mode:
 * `searchMemory` is full-text search, not the embedding-similarity the graph's
 * vector index uses — a keyword-overlap hit is not evidence of an actual
 * answer. So candidate memory rows are never surfaced to a user directly;
 * each one is checked by a strict LLM relevance judge (same pattern as
 * `judge-verify`/`judge-contra`) before it's allowed out. Refuse by default:
 * on any doubt, any judge failure, or no live Substrate connection, this
 * returns `[]`, not a guess.
 *
 * Env vars (none of this fires without the first two):
 *   SUBSTRATE_BACKEND=butterbase
 *   SUBSTRATE_API_KEY=...   (must be minted with substrate_access: true)
 *   SUBSTRATE_API_URL=https://api.butterbase.ai   (optional, this is the default)
 */

import { getLlmClient } from "@/lib/llm";
import { z } from "zod";

export interface RecordEscalationLearningInput {
  question: string;
  answerSummary: string;
  expertName: string;
  /** Neo4j Fact id that answered the question — used for a stable idempotency key. */
  factGraphId: string;
  /** Substrate source_artifact_id for the KTSession/Document the answer came from, if known. */
  sourceArtifactId?: string | null;
}

export interface MemoryRow {
  id?: string;
  kind?: string;
  title?: string;
  /** Live API field name for the row body, regardless of kind — verified against
   *  a real key: record_learning's own `description`/record_decision's `rationale`
   *  both come back read-side as `body_text`, not their write-side field names. */
  body_text?: string;
  description?: string;
  rationale?: string;
  resolution_taken?: string;
  status?: string | null;
  source_artifact_id?: string | null;
  supersedes?: string | null;
  updated_at?: string;
  created_at?: string;
  [key: string]: unknown;
}

export interface ListMemoryOptions {
  kinds?: Array<"decisions" | "commitments" | "learnings" | "source_artifacts">;
  sourceArtifactId?: string;
  superseded?: boolean;
  before?: string;
  limit?: number;
}

export interface SearchMemoryOptions {
  kinds?: Array<"decisions" | "commitments" | "learnings" | "source_artifacts">;
  limit?: number;
  match?: "and" | "or" | "phrase";
}

function isEnabled(): boolean {
  return process.env.SUBSTRATE_BACKEND === "butterbase";
}

function baseUrl(): string {
  return process.env.SUBSTRATE_API_URL ?? "https://api.butterbase.ai";
}

type KeyCheck = { ok: true; key: string } | { ok: false; reason: "missing" };

/**
 * Validate SUBSTRATE_API_KEY before ever making a network call.
 *
 * NOTE: substrate access is a *permission* on a key (`substrate_access: true`
 * at generation time), not something encoded in its prefix — verified live
 * against the platform: a key minted via `generate_service_key` with
 * `substrate_access: true` comes back `bb_sk_...`-prefixed (not `bb_sub_...`
 * as the docs describe) and authenticates fine on substrate routes. So the
 * only reliable "is this key actually substrate-scoped" signal is the HTTP
 * response itself — a 403 on propose/read means "not substrate-scoped or not
 * provisioned," handled at each call site. This check only guards against a
 * key being absent entirely.
 */
function checkApiKey(): KeyCheck {
  const key = process.env.SUBSTRATE_API_KEY;
  if (!key) return { ok: false, reason: "missing" };
  return { ok: true, key };
}

function warnBadKey(fnName: string, _check: Extract<KeyCheck, { ok: false }>): void {
  console.warn(`[niche/substrate] SUBSTRATE_BACKEND=butterbase but SUBSTRATE_API_KEY is not set — skipping ${fnName}.`);
}

/**
 * Propose a `record_learning` action for a resolved escalation. No-op unless
 * `SUBSTRATE_BACKEND=butterbase`. Never throws.
 *
 * Returns the Substrate `learning_id` on success, `null` on any failure
 * (disabled, misconfigured, 403, network error, etc). Callers that want to
 * mirror this learning elsewhere (e.g. a `:Memory` node in Neo4j) MUST gate
 * that write on a non-null return — never assume the write succeeded just
 * because this function was called. See `src/lib/ingest/live-extract.ts`.
 */
export async function recordEscalationLearning(input: RecordEscalationLearningInput): Promise<string | null> {
  if (!isEnabled()) return null;

  const keyCheck = checkApiKey();
  if (!keyCheck.ok) {
    warnBadKey("learning record", keyCheck);
    return null;
  }
  const key = keyCheck.key;

  const title = `Resolved via Baton: ${input.question}`.slice(0, 200);
  const description = input.answerSummary;
  const resolutionTaken = `${input.expertName} answered a Baton escalation.`;

  try {
    const res = await fetch(`${baseUrl()}/v1/me/substrate/actions/propose`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        capability: "record_learning",
        payload: {
          title,
          description,
          resolution_taken: resolutionTaken,
          ...(input.sourceArtifactId ? { source_artifact_id: input.sourceArtifactId } : {}),
        },
        idempotency_key: `baton-escalation:${input.factGraphId}`,
      }),
    });

    if (res.status === 403) {
      // Key is present but lacks substrate_access, or substrate isn't
      // provisioned for this user yet — not a bug, just not live yet.
      console.warn("[niche/substrate] propose 403'd — key lacks substrate access, or substrate isn't provisioned for this user.");
      return null;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(`[niche/substrate] record_learning failed: HTTP ${res.status} ${body}`);
      return null;
    }

    const data = (await res.json().catch(() => null)) as { result?: { learning_id?: string } } | null;
    return data?.result?.learning_id ?? null;
  } catch (err) {
    console.warn(`[niche/substrate] record_learning threw:`, (err as Error).message);
    return null;
  }
}

/**
 * Upsert a Substrate source artifact for a Baton Document or KTSession, so
 * later `record_learning` calls can cite `source_artifact_id` and structurally
 * link institutional memory back to the graph node it came from.
 *
 * Idempotent on the platform side by (external_system, external_id) — safe to
 * call on every ingest/session-start without creating duplicates.
 *
 * Returns the `source_artifact_id` on success, `null` if disabled,
 * misconfigured, or the call fails for any reason. Never throws.
 */
export async function upsertSourceArtifact(
  kind: "document" | "meeting_transcript",
  title: string,
  externalId: string,
  opts: { summary?: string; url?: string } = {},
): Promise<string | null> {
  if (!isEnabled()) return null;

  const keyCheck = checkApiKey();
  if (!keyCheck.ok) return null;
  const key = keyCheck.key;

  try {
    const res = await fetch(`${baseUrl()}/v1/me/substrate/actions/propose`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        capability: "upsert_source_artifact",
        payload: {
          kind,
          title,
          external_system: "baton",
          external_id: externalId,
          ...(opts.summary ? { summary: opts.summary } : {}),
          ...(opts.url ? { url: opts.url } : {}),
        },
        idempotency_key: `baton-artifact:${externalId}`,
      }),
    });

    if (!res.ok) {
      if (res.status !== 403) {
        const body = await res.text().catch(() => "");
        console.warn(`[niche/substrate] upsert_source_artifact failed: HTTP ${res.status} ${body}`);
      }
      return null;
    }

    // Verified live: the propose response nests the id under result.artifact_id,
    // not result.source_artifact_id as originally assumed.
    const data = (await res.json().catch(() => null)) as { result?: { artifact_id?: string } } | null;
    return data?.result?.artifact_id ?? null;
  } catch (err) {
    console.warn(`[niche/substrate] upsert_source_artifact threw:`, (err as Error).message);
    return null;
  }
}

const SINGULAR_KIND: Record<string, string> = {
  decisions: "decision",
  commitments: "commitment",
  learnings: "learning",
  source_artifacts: "source_artifact",
};

/**
 * The platform docs describe `kinds` as a filter parameter but never
 * explicitly confirm the per-row discriminator field name that distinguishes
 * a decision from a learning from a commitment in the response — UNVERIFIED
 * without a live key. When the caller filtered to exactly one kind, though,
 * every row in the response can only be that kind, so we can safely backfill
 * `row.kind` ourselves without depending on the field existing at all. With
 * zero or multiple kinds requested, a missing field is left as-is (the UI
 * falls back to a neutral "memory" label rather than guessing).
 */
function backfillKind(rows: MemoryRow[], kinds: string[] | undefined): MemoryRow[] {
  if (!kinds || kinds.length !== 1) return rows;
  const singular = SINGULAR_KIND[kinds[0]];
  if (!singular) return rows;
  return rows.map((r) => (r.kind ? r : { ...r, kind: singular }));
}

/**
 * The live memory API returns a row's body under `body_text` for every kind
 * (decisions, commitments, learnings) — never under `description`/`rationale`
 * as the write-side capability payloads name it. Backfill `description` from
 * `body_text` so every consumer (the judge, the /brain UI, memory hints) can
 * keep reading a single stable field without knowing about this quirk.
 */
function normalizeBody(rows: MemoryRow[]): MemoryRow[] {
  return rows.map((r) => (r.description || !r.body_text ? r : { ...r, description: r.body_text }));
}

/**
 * Full-text search across decisions/commitments/learnings/source_artifacts.
 * Returns `[]` when disabled, misconfigured, or on any error — never throws.
 */
export async function searchMemory(query: string, opts: SearchMemoryOptions = {}): Promise<MemoryRow[]> {
  if (!isEnabled()) return [];
  const keyCheck = checkApiKey();
  if (!keyCheck.ok) return [];
  const key = keyCheck.key;

  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (opts.kinds?.length) params.set("kinds", opts.kinds.join(","));
  if (opts.limit) params.set("limit", String(opts.limit));
  if (opts.match) params.set("match", opts.match);

  try {
    const res = await fetch(`${baseUrl()}/v1/me/substrate/memory?${params.toString()}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as MemoryRow[] | { results?: MemoryRow[] } | null;
    const rows = Array.isArray(data) ? data : (data?.results ?? []);
    return normalizeBody(backfillKind(rows, opts.kinds));
  } catch (err) {
    console.warn(`[niche/substrate] searchMemory threw:`, (err as Error).message);
    return [];
  }
}

/**
 * Chronological browse (no FTS ranking) with structural filters.
 * Returns `[]` when disabled, misconfigured, or on any error — never throws.
 */
export async function listMemory(opts: ListMemoryOptions = {}): Promise<MemoryRow[]> {
  if (!isEnabled()) return [];
  const keyCheck = checkApiKey();
  if (!keyCheck.ok) return [];
  const key = keyCheck.key;

  const params = new URLSearchParams();
  if (opts.kinds?.length) params.set("kinds", opts.kinds.join(","));
  if (opts.sourceArtifactId) params.set("source_artifact_id", opts.sourceArtifactId);
  if (opts.superseded !== undefined) params.set("superseded", String(opts.superseded));
  if (opts.before) params.set("before", opts.before);
  if (opts.limit) params.set("limit", String(opts.limit));

  try {
    const res = await fetch(`${baseUrl()}/v1/me/substrate/memory/list?${params.toString()}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as { results?: MemoryRow[] } | null;
    return normalizeBody(backfillKind(data?.results ?? [], opts.kinds));
  } catch (err) {
    console.warn(`[niche/substrate] listMemory threw:`, (err as Error).message);
    return [];
  }
}

const STALE_STATUSES = new Set(["superseded", "reversed", "expired"]);

const memoryJudgeSchema = z.object({
  relevant: z.boolean(),
  reason: z.string(),
});

export interface RelevantMemoryHint {
  title: string;
  description: string;
  resolutionTaken: string | null;
  kind: string | null;
}

/**
 * Find institutional-memory entries that genuinely answer `question` — not
 * just ones that share keywords with it.
 *
 * Searches both `learnings` (resolved escalations — `record_learning` never
 * carries a status) and `decisions` (org-level calls, which DO carry
 * `active`/`superseded`/`reversed`/`expired` — this is the kind the
 * stale-status filter below actually applies to; a superseded decision must
 * never be surfaced as if it still holds).
 *
 * Two-stage: `searchMemory` casts a wide FTS net (cheap, but a text match is
 * not evidence of relevance), then each surviving candidate is checked by a
 * strict LLM judge that sees ONLY the question and the candidate's own text
 * and must say yes/no with no outside knowledge. Judge-rejected, judge-error,
 * or stale-status candidates are dropped silently. Returns `[]` on any
 * doubt — this never invents a hint.
 */
export async function findRelevantMemory(question: string, maxResults = 2): Promise<RelevantMemoryHint[]> {
  const candidates = await searchMemory(question, { kinds: ["learnings", "decisions"], limit: 5 });
  const fresh = candidates.filter((c) => !c.status || !STALE_STATUSES.has(c.status));

  const hints: RelevantMemoryHint[] = [];
  const llm = getLlmClient();

  for (const candidate of fresh.slice(0, 3)) {
    if (hints.length >= maxResults) break;
    const title = candidate.title ?? "";
    const description = candidate.description ?? candidate.rationale ?? "";
    if (!title && !description) continue;

    let verdict: { relevant: boolean; reason: string } | null = null;
    try {
      const result = await llm.extractJson({
        system: `You are a strict relevance judge for an institutional-memory lookup. You will be given a question and one candidate memory entry (a previously recorded answer from a past knowledge-transfer session). Decide whether the candidate entry actually and directly answers the question — not merely shares a topic or keyword with it.

Question: "${question}"

Candidate memory entry:
  Title: "${title}"
  Description: "${description}"

Rules:
- Judge ONLY from the text given above. Do not use outside knowledge.
- If the candidate is only superficially or partially related, or you are not confident it directly answers the question, say false.
- Prefer false when in doubt.

Respond with JSON: { "relevant": boolean, "reason": "brief explanation" }`,
        user: "Respond with the JSON verdict.",
        schema: memoryJudgeSchema,
        tag: "judge-memory",
        maxTokens: 150,
      });
      verdict = result.data as { relevant: boolean; reason: string };
    } catch {
      // Judge failure → treat as not relevant. Refuse over hallucinate.
      continue;
    }

    if (verdict?.relevant) {
      hints.push({
        title,
        description,
        resolutionTaken: candidate.resolution_taken ?? null,
        kind: candidate.kind ?? null,
      });
    }
  }

  return hints;
}

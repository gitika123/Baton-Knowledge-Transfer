import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { retrieveFacts, type RetrievedFact } from "@/lib/ask/retrieval";
import { composeAnswer, streamAnswerProse } from "@/lib/ask/composition";
import { computeConfidence } from "@/lib/ask/confidence";
import { resolveRouting } from "@/lib/ask/routing";
import { sendEscalationPing } from "@/lib/niche/integrations";
import { findRelevantMemory } from "@/lib/niche/substrate";
import { transition } from "@/lib/ask/state-machine";
import { writeQuery } from "@/lib/graph";
import { getConfig } from "@/config";
import { getScriptedAskTurn, SCRIPTED_THINKING_DELAY_MS } from "@/lib/demo/script";
import { z } from "zod";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const runtime = "nodejs";

const AskRequestSchema = z.object({
  text: z.string().min(1),
  threadId: z.string().optional(),
  // Client-tracked turn count for this Ask session — ONLY consulted when
  // NEXT_PUBLIC_DEMO_MODE is set (see AGENTS.md hard rule #1 exception).
  // Ignored entirely on the real pipeline path below.
  turnIndex: z.number().int().min(0).optional(),
});

const CitationSchema = z.object({
  factId: z.string(),
  factText: z.string(),
  verbatimQuote: z.string(),
  author: z.object({
    name: z.string(),
    avatarUrl: z.string().nullable(),
    status: z.string().nullable(),
  }).nullable(),
  source: z.object({
    kind: z.string(),
    title: z.string().nullable(),
    filename: z.string().nullable(),
    heldAt: z.string().nullable(),
    uploadedAt: z.string().nullable(),
  }).nullable(),
});

const FinalFrameSchema = z.object({
  type: z.literal("final"),
  answer: z.string().nullable(),
  confidence: z.number(),
  confidenceBand: z.enum(["high", "medium", "refused"]),
  components: z.object({
    maxSim: z.number(),
    meanTop3Sim: z.number(),
    groundingScore: z.number(),
    maxSimWeighted: z.number(),
    meanTop3Weighted: z.number(),
    groundingWeighted: z.number(),
  }),
  citations: z.array(CitationSchema),
  relatedFacts: z.array(CitationSchema).optional(),
  escalation: z.object({
    id: z.string(),
    routedToName: z.string(),
    status: z.string(),
    ruleNumber: z.number(),
    explanation: z.string(),
  }).optional(),
  memoryHints: z.array(z.object({
    title: z.string(),
    description: z.string(),
    resolutionTaken: z.string().nullable(),
    kind: z.string().nullable(),
  })).optional(),
  questionId: z.string(),
  /** Narration of the real steps taken to answer (retrieval, scoring, routing) — always truthful, never fabricated. */
  toolSteps: z.array(z.string()).optional(),
});

function factToCitation(fact: RetrievedFact) {
  return {
    factId: fact.factId,
    factText: fact.factText,
    verbatimQuote: fact.factText,
    author: fact.author
      ? { name: fact.author.name, avatarUrl: fact.author.avatarUrl, status: fact.author.status }
      : null,
    source: fact.source
      ? { kind: fact.source.kind, title: fact.source.title, filename: fact.source.filename, heldAt: fact.source.heldAt, uploadedAt: fact.source.uploadedAt }
      : null,
  };
}

export async function POST(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body;
  try {
    body = AskRequestSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  const appdata = await getAppData();
  const profile = await appdata.getProfileById(session.userId);
  if (!profile) {
    return NextResponse.json({ error: "profile not found" }, { status: 403 });
  }

  // ── DEMO_MODE branch (AGENTS.md hard rule #1 exception) ──
  // Fully isolated from the real pipeline below: no retrieval, no LLM call,
  // no confidence scoring. Only reachable when NEXT_PUBLIC_DEMO_MODE=true.
  if (getConfig().demo.mode) {
    return handleScriptedAsk(body, session, profile, appdata);
  }

  // 1. Retrieve facts
  const { facts, maxSim, meanTop3Sim } = await retrieveFacts(body.text);

  // 2. Compose answer
  let composition;
  try {
    composition = await composeAnswer(body.text, facts);
  } catch {
    composition = { answerable: false, answer: null, citations: [], groundingScore: 0 };
  }

  // 3. Compute confidence
  const confResult = computeConfidence({
    maxSim,
    meanTop3Sim,
    groundingScore: composition.groundingScore,
    answerable: composition.answerable,
  });

  // 4. Build citations (only from retrieved facts — D0.3)
  const retrievedFactIds = new Set(facts.map((f) => f.factId));
  const factMap = new Map(facts.map((f) => [f.factId, f]));
  const validCitationIds = composition.citations.filter((id) => retrievedFactIds.has(id));
  const droppedCitations = composition.citations.filter((id) => !retrievedFactIds.has(id));
  if (droppedCitations.length > 0) {
    console.warn(`[ask] dropped ${droppedCitations.length} fabricated citation(s): ${droppedCitations.join(", ")}`);
  }

  const citations = validCitationIds
    .map((factId) => factMap.get(factId))
    .filter((f): f is RetrievedFact => f !== null)
    .map(factToCitation);

  // 5. Create question row + graph node
  const questionId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();

  // 6. Determine if refusal path
  const isRefusal = confResult.band === "refused";

  let escalation: { id: string; routedToName: string; status: string; ruleNumber: number; explanation: string } | undefined;
  let relatedFacts: typeof citations | undefined;
  let memoryHints: Array<{ title: string; description: string; resolutionTaken: string | null; kind: string | null }> | undefined;

  if (isRefusal) {
    // Refusal path (D7.4): route the question
    // Derive entities from retrieved facts' CONCERNS for routing
    const retrievedEntities = facts
      .filter((f) => f.concerns && f.concerns.length > 0)
      .flatMap((f) => f.concerns)
      .filter((c): c is { id: string; name: string; kind: string } => c.id !== undefined && c.name !== undefined)
      .map((c) => {
        // Infer kind from id prefix
        const kind = c.id.startsWith("system-") ? "System" : c.id.startsWith("person-") ? "Person" : "Entity";
        return { id: c.id, name: c.name, kind };
      });
    // Dedup by id
    const seenIds = new Set<string>();
    const uniqueEntities = retrievedEntities.filter((e) => {
      if (seenIds.has(e.id)) return false;
      seenIds.add(e.id);
      return true;
    });

    // Routing and the Brain memory-hint lookup are independent — run them
    // concurrently instead of back-to-back so the memory judge calls don't
    // add serial latency on top of routing before the response can stream.
    const memoryHintsPromise = findRelevantMemory(body.text).catch(() => [] as Awaited<ReturnType<typeof findRelevantMemory>>);
    const routing = await resolveRouting(body.text, "video-delivery", uniqueEntities);

    // Update question row with routing info + status queued
    (appdata as any).getDb().prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, confidence_at_refusal, created_at)
       VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
    ).run(questionId, body.text, session.userId, routing.routedToUserId, confResult.confidence, now);

    // Create Question node with edges
    await writeQuery(
      `CREATE (q:Question { id: $id, text: $text, askerUserId: $userId, createdAt: $createdAt, status: 'queued', confidence: $confidence })`,
      { id: questionId, text: body.text, userId: session.userId, createdAt: now, confidence: confResult.confidence },
    );

    // ASKED_BY edge
    await writeQuery(
      `MATCH (q:Question { id: $qid }), (p:Person { id: $pid })
       MERGE (q)-[:ASKED_BY]->(p)`,
      { qid: questionId, pid: `person-${session.userId.replace(/_/g, "-")}` },
    );

    // ROUTED_TO edge (if routed to a person)
    if (routing.routedToUserId) {
      await writeQuery(
        `MATCH (q:Question { id: $qid }), (p:Person { id: $pid })
         MERGE (q)-[:ROUTED_TO]->(p)`,
        { qid: questionId, pid: routing.routedToUserId },
      );
    }

    escalation = {
      id: questionId,
      routedToName: routing.routedToName ?? "Admin (triage)",
      status: "queued",
      ruleNumber: routing.ruleNumber,
      explanation: routing.explanation,
    };

    // [C-merge] escalation ping (C1)
    void sendEscalationPing({ expertName: escalation.routedToName, askerName: profile.name, questionText: body.text, deepLink: `/ask?questionId=${questionId}` });

    // Related facts: top 2-3 retrieved facts with full provenance
    relatedFacts = facts.slice(0, 3).map(factToCitation);

    // Baton's Brain: institutional-memory hints, judge-verified (never a raw
    // keyword match) — additive only, never changes the escalation itself.
    // Already in flight since before `resolveRouting` (see memoryHintsPromise
    // above), so this just picks up the result rather than starting fresh.
    const hints = await memoryHintsPromise;
    if (hints.length > 0) memoryHints = hints;
  } else {
    // Grounded path: create question row with status open
    (appdata as any).getDb().prepare(
      `INSERT INTO questions (id, text, asker_user_id, status, created_at)
       VALUES (?, ?, ?, 'open', ?)`,
    ).run(questionId, body.text, session.userId, now);

    await writeQuery(
      `CREATE (q:Question { id: $id, text: $text, askerUserId: $userId, createdAt: $createdAt, status: 'open' })`,
      { id: questionId, text: body.text, userId: session.userId, createdAt: now },
    );
  }

  // 7. Two-phase streaming response
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // Phase 1: stream prose
      if (isRefusal) {
        // Refusal template
        const routedToName = escalation?.routedToName ?? "the team";
        const refusalText = `I don't have a grounded answer for that. ${routedToName} owns this area — I've queued your question for their next session.`;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", text: refusalText })}\n\n`));
      } else if (composition.answerable && composition.answer) {
        try {
          for await (const chunk of streamAnswerProse(body.text, facts)) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", text: chunk })}\n\n`));
          }
        } catch {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", text: composition.answer })}\n\n`));
        }
      }

      // Phase 2: final JSON frame
      const toolSteps = [
        `Retrieved ${facts.length} fact${facts.length === 1 ? "" : "s"} from the knowledge graph (Neo4j)`,
        `Scored confidence: ${confResult.confidence.toFixed(2)} (${confResult.band})`,
        isRefusal
          ? `Not grounded \u2014 routed to ${escalation?.routedToName ?? "triage"}`
          : "Grounded \u2014 no escalation needed",
      ];
      const finalFrame = {
        type: "final" as const,
        answer: isRefusal ? null : (composition.answerable ? composition.answer : null),
        confidence: confResult.confidence,
        confidenceBand: confResult.band,
        components: confResult.components,
        citations,
        relatedFacts,
        escalation,
        memoryHints,
        questionId,
        toolSteps,
      };

      const parsed = FinalFrameSchema.safeParse(finalFrame);
      if (!parsed.success) {
        console.error("[ask] final frame validation failed:", parsed.error);
      }

      controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalFrame)}\n\n`));
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

/**
 * DEMO_MODE-only handler (AGENTS.md hard rule #1 exception). Skips
 * retrieval/LLM/confidence entirely and plays back a fixed, turn-indexed
 * scripted answer. Still writes real `questions`/`Question` rows so the
 * admin dashboard, realtime notifications, and escalation ping all fire
 * exactly as they would live — only the *content* is scripted.
 */
async function handleScriptedAsk(
  body: z.infer<typeof AskRequestSchema>,
  session: { userId: string },
  profile: { name: string },
  appdata: Awaited<ReturnType<typeof getAppData>>,
): Promise<Response> {
  const scripted = getScriptedAskTurn(body.turnIndex ?? 0);
  const questionId = `q-demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  const isRefusal = scripted.confidenceBand === "refused";

  let escalation: { id: string; routedToName: string; status: string; ruleNumber: number; explanation: string } | undefined;

  if (isRefusal) {
    // Look up Marcus's real user_id by email rather than hardcoding — the
    // profiles table's id scheme (UUID vs. slug) depends on how the row was
    // first created and upsertProfile() never changes an existing user_id.
    const marcusProfile = await appdata.getProfileByEmail("marcus@marquee.demo");
    const routedToUserId = marcusProfile?.user_id ?? null;

    (appdata as any).getDb().prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, confidence_at_refusal, created_at)
       VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
    ).run(questionId, body.text, session.userId, routedToUserId, scripted.confidence, now);

    await writeQuery(
      `CREATE (q:Question { id: $id, text: $text, askerUserId: $userId, createdAt: $createdAt, status: 'queued', confidence: $confidence })`,
      { id: questionId, text: body.text, userId: session.userId, createdAt: now, confidence: scripted.confidence },
    );
    await writeQuery(
      `MATCH (q:Question { id: $qid }), (p:Person { id: $pid })
       MERGE (q)-[:ASKED_BY]->(p)`,
      { qid: questionId, pid: `person-${session.userId.replace(/_/g, "-")}` },
    ).catch(() => {});

    escalation = {
      id: questionId,
      routedToName: scripted.escalation?.routedToName ?? "Marcus Webb",
      status: scripted.escalation?.status ?? "queued",
      ruleNumber: scripted.escalation?.ruleNumber ?? 1,
      explanation: scripted.escalation?.explanation ?? "Not grounded in the graph.",
    };

    void sendEscalationPing({
      expertName: escalation.routedToName,
      askerName: profile.name,
      questionText: body.text,
      deepLink: `/ask?questionId=${questionId}`,
    });
  } else {
    (appdata as any).getDb().prepare(
      `INSERT INTO questions (id, text, asker_user_id, status, created_at)
       VALUES (?, ?, ?, 'open', ?)`,
    ).run(questionId, body.text, session.userId, now);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      await sleep(SCRIPTED_THINKING_DELAY_MS);
      const proseText = isRefusal
        ? `I don't have a grounded answer for that. ${escalation!.routedToName} owns this area — I've queued your question for their next session.`
        : (scripted.answer ?? "");
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", text: proseText })}\n\n`));

      const finalFrame = {
        type: "final" as const,
        answer: isRefusal ? null : scripted.answer,
        confidence: scripted.confidence,
        confidenceBand: scripted.confidenceBand,
        components: {
          maxSim: scripted.confidence,
          meanTop3Sim: scripted.confidence,
          groundingScore: scripted.confidence,
          maxSimWeighted: scripted.confidence * 0.45,
          meanTop3Weighted: scripted.confidence * 0.25,
          groundingWeighted: scripted.confidence * 0.30,
        },
        citations: scripted.citations,
        relatedFacts: isRefusal ? scripted.citations : undefined,
        escalation,
        questionId,
        toolSteps: scripted.toolSteps,
      };

      controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalFrame)}\n\n`));
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

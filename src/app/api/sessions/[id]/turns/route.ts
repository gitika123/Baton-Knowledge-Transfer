import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { writeQuery, readQuery } from "@/lib/graph";
import { assemblePlannerContext, computeDaysLeft } from "@/lib/interview/planner-context";
import { buildInterviewerSystemPrompt } from "@/lib/interview/prompt";
import { getLlmClient } from "@/lib/llm";
import type { ChatMessage } from "@/lib/llm";
import { embedOne } from "@/lib/embed";
import { generateAllCandidates } from "@/lib/interview/generators";
import { selectCandidate, cosineSim } from "@/lib/interview/scoring";
import type { Candidate } from "@/lib/interview/candidates";
import { extractLiveUtterance, parseCandidateRef } from "@/lib/ingest/live-extract";
import { getConfig } from "@/config";
import { getScriptedInterviewTurn, INTERVIEW_SCRIPT_CLOSING, buildEscalationWeaveText, SCRIPTED_THINKING_DELAY_MS } from "@/lib/demo/script";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const runtime = "nodejs";

const TurnSchema = z.object({
  text: z.string().min(1),
});

/**
 * DEMO_MODE-only follow-up turn (AGENTS.md hard rule #1 exception). No LLM
 * call, no candidate generation \u2014 advances the fixed script by counting
 * how many agent turns have already fired in this session. Whatever the
 * expert actually typed in `body.text` is persisted (real transcript row)
 * but never inspected \u2014 the reply never depends on it.
 */
async function handleScriptedTurn(sessionId: string, db: any, expertTurnId: string, giverUserId: string): Promise<Response> {
  const escalation = db.prepare(
    `SELECT q.id, q.text, q.asker_user_id, p.name AS asker_name
     FROM questions q LEFT JOIN profiles p ON q.asker_user_id = p.user_id
     WHERE q.routed_to_user_id = ? AND q.status = 'queued'
     ORDER BY q.created_at ASC LIMIT 1`,
  ).get(giverUserId) as { id: string; text: string; asker_user_id: string; asker_name: string | null } | undefined;

  // Fixed-script index counts only 'gap' turns so an escalation weave-in
  // never consumes or skips a fixed question slot.
  const fixedAskedCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM transcript_turns WHERE session_id = ? AND speaker = 'agent' AND candidate_type = 'gap'`).get(sessionId) as { c: number }
  ).c;
  const scripted = escalation ? null : getScriptedInterviewTurn(fixedAskedCount);
  const text = escalation
    ? buildEscalationWeaveText(escalation.asker_name ?? "a teammate", escalation.text)
    : scripted
      ? scripted.agentText
      : INTERVIEW_SCRIPT_CLOSING;
  const candidateType = escalation ? "escalation" : scripted ? "gap" : "closing";
  const turnId = `turn-demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();

  if (escalation) {
    db.prepare(`UPDATE questions SET status = 'asked' WHERE id = ?`).run(escalation.id);
    try {
      await writeQuery(`MATCH (q:Question { id: $qid }) SET q.status = 'asked'`, { qid: escalation.id });
    } catch { /* Question node may not exist in graph for seeded rows */ }
  }

  db.prepare(
    `INSERT INTO transcript_turns (id, session_id, speaker, text, created_at, candidate_id, candidate_type) VALUES (?, ?, 'agent', ?, ?, ?, ?)`,
  ).run(turnId, sessionId, text, now, "demo-script", candidateType);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      await sleep(SCRIPTED_THINKING_DELAY_MS);
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", text })}\n\n`));
      if (scripted?.factsCaptured && scripted.factsCaptured.length > 0) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              type: "facts",
              turnId: expertTurnId,
              factCount: scripted.factsCaptured.length,
              facts: scripted.factsCaptured.map((f, i) => ({
                id: `demo-fact-${i}-${turnId}`,
                text: f.text,
                verbatimQuote: f.verbatimQuote,
              })),
            })}\n\n`,
          ),
        );
      }
      const finalFrame: any = { type: "final", turnId, candidateId: "demo-script", candidateType, text };
      if (escalation) finalFrame.askerName = escalation.asker_name ?? "a teammate";
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalFrame)}\n\n`));
      controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "x-candidatetype": candidateType,
    },
  });
}

/**
 * Load escalation candidates from appdata (questions with status 'queued' routed to this user).
 */
async function loadEscalationCandidates(giverUserId: string, order: number): Promise<Candidate[]> {
  const appdata = await getAppData();
  const db = (appdata as any).getDb();
  const questions = db.prepare(
    `SELECT q.id, q.text, q.asker_user_id, p.name AS asker_name
     FROM questions q
     LEFT JOIN profiles p ON q.asker_user_id = p.user_id
     WHERE q.routed_to_user_id = ? AND q.status = 'queued'
     ORDER BY q.created_at ASC`,
  ).all(giverUserId) as Array<{ id: string; text: string; asker_user_id: string; asker_name: string }>;

  const candidates: Candidate[] = [];
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const embedding = await embedOne(q.text);
    candidates.push({
      id: `cand-esc-${q.id}`,
      type: "escalation",
      text: q.text,
      embedding,
      order: order + i,
      askerName: q.asker_name ?? "a teammate",
      questionId: q.id,
    });
  }
  return candidates;
}

/**
 * POST /api/sessions/{id}/turns — expert sends a message, agent replies (D6.1, D6.3, D10).
 * Persist expert turn → generate candidates → score & select → assemble planner context
 * → generate exactly one agent message (streamed) → persist agent turn with candidate id/type.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id: sessionId } = await params;
  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  const row = db.prepare(`SELECT * FROM kt_sessions WHERE id = ?`).get(sessionId) as any;
  if (!row) {
    return NextResponse.json({ error: "session not found" }, { status: 404 });
  }

  if (row.giver_user_id !== session.userId) {
    return NextResponse.json({ error: "forbidden — only the giver can post turns" }, { status: 403 });
  }

  if (row.status !== "active") {
    return NextResponse.json({ error: `session not active (status: ${row.status})` }, { status: 409 });
  }

  let body;
  try {
    body = TurnSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  // 1. Persist expert turn
  const expertTurnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO transcript_turns (id, session_id, speaker, text, created_at) VALUES (?, ?, 'expert', ?, ?)`,
  ).run(expertTurnId, sessionId, body.text, now);

  if (getConfig().demo.mode) {
    return handleScriptedTurn(sessionId, db, expertTurnId, row.giver_user_id);
  }

  // 2. Load recent turns for context
  const recentRows = db.prepare(
    `SELECT speaker, text, candidate_id, candidate_type FROM transcript_turns WHERE session_id = ? ORDER BY created_at ASC`,
  ).all(sessionId) as Array<{ speaker: string; text: string; candidate_id: string | null; candidate_type: string | null }>;

  const recentTurns = recentRows.map((r) => ({
    speaker: r.speaker as "agent" | "expert",
    text: r.text,
  }));

  // 3. Get giver profile
  const giver = await appdata.getProfileById(row.giver_user_id);
  if (!giver) {
    return NextResponse.json({ error: "giver profile not found" }, { status: 500 });
  }

  // 3b. Active candidate = the agent turn the expert is answering (for FILLS/ANSWERED_BY_FACT linking)
  const lastAgentRow = [...recentRows].reverse().find((r) => r.speaker === "agent");
  const activeCandidate = parseCandidateRef(lastAgentRow?.candidate_id ?? null, lastAgentRow?.candidate_type ?? null);

  // 4. Generate candidates from all four generators
  const escalationCandidates = await loadEscalationCandidates(row.giver_user_id, 0);
  const lastExpertUtterance = [...recentTurns].reverse().find((t) => t.speaker === "expert")?.text ?? null;
  const allCandidates = await generateAllCandidates(
    giver.graph_person_id,
    row.project_key,
    lastExpertUtterance,
    escalationCandidates,
  );

  // 5. Compute embeddings for scoring
  const lastUtteranceEmbedding = lastExpertUtterance ? await embedOne(lastExpertUtterance) : null;

  // 6. Get asked question embeddings (all agent turns this session)
  const agentTurns = recentRows.filter((r) => r.speaker === "agent").map((r) => r.text);
  const askedEmbeddings: number[][] = [];
  for (const t of agentTurns) {
    askedEmbeddings.push(await embedOne(t));
  }

  // 7. Count turns since escalation was first available (for weaving rule)
  // If there's a queued escalation, count how many agent turns have passed without asking it
  let escalationWaitTurns = 0;
  if (escalationCandidates.length > 0) {
    // Count agent turns that didn't have candidate_type 'escalation'
    const agentTurnCount = recentRows.filter((r) => r.speaker === "agent").length;
    const escalationAskedCount = recentRows.filter((r) => r.speaker === "agent" && r.candidate_type === "escalation").length;
    if (escalationAskedCount === 0) {
      escalationWaitTurns = agentTurnCount;
    }
  }

  // 8. Select candidate
  const selected = selectCandidate(allCandidates, lastUtteranceEmbedding, askedEmbeddings, escalationWaitTurns);

  // 9. Assemble planner context
  const context = await assemblePlannerContext(
    giver,
    row.project_key,
    recentTurns,
    giver.graph_person_id,
  );

  // 10. Build system prompt
  const systemPrompt = buildInterviewerSystemPrompt({
    company: "Marquee",
    expertName: giver.name,
    role: giver.role,
    daysLeft: computeDaysLeft(giver.departure_date),
  });

  // 11. Build the TARGET from the selected candidate
  let target = context.target;
  let candidateId = "fallback";
  let candidateType: string = context.candidateType;

  if (selected) {
    candidateId = selected.candidate.id;
    candidateType = selected.candidate.type;

    if (selected.candidate.type === "escalation" && selected.candidate.askerName) {
      target = `TARGET: A teammate (${selected.candidate.askerName}) escalated this question: "${selected.candidate.text}". Introduce it naturally: "By the way, ${selected.candidate.askerName} ran into something..." then ask the question.`;
    } else if (selected.candidate.type === "contradiction" && selected.candidate.contradictionSourceText) {
      target = `TARGET: A contradiction was detected. The expert's statement conflicts with a known fact that says: "${selected.candidate.contradictionSourceText}". Quote this source verbatim and ask which is right and why.`;
    } else if (selected.candidate.type === "gap") {
      target = `TARGET: Pursue the open gap: "${selected.candidate.text}". Ask a depth question about this area.`;
    } else {
      target = context.target;
    }
  }

  // 12. Build chat messages from recent turns
  const chatMessages: ChatMessage[] = recentTurns.slice(-10).map((t) => ({
    role: t.speaker === "expert" ? "user" : "assistant",
    content: t.text,
  }));

  // 13. Generate agent reply (streamed)
  const llm = getLlmClient();
  const fullPrompt = `${systemPrompt}\n\n${context.summary}\n\n${target}`;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let fullText = "";
      try {
        for await (const chunk of llm.completeStream({
          system: fullPrompt,
          messages: chatMessages,
          tag: "interviewer",
          maxTokens: 200,
          temperature: 0.7,
        })) {
          fullText += chunk;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", text: chunk })}\n\n`));
        }

        // 14. Persist agent turn with candidate id + type
        const agentTurnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const agentNow = new Date().toISOString();
        db.prepare(
          `INSERT INTO transcript_turns (id, session_id, speaker, text, created_at, candidate_id, candidate_type) VALUES (?, ?, 'agent', ?, ?, ?, ?)`,
        ).run(agentTurnId, sessionId, fullText, agentNow, candidateId, candidateType);

        // 15. If escalation was asked, mark it as 'asked' in appdata + graph
        if (selected?.candidate.type === "escalation" && selected.candidate.questionId) {
          db.prepare(
            `UPDATE questions SET status = 'asked' WHERE id = ?`,
          ).run(selected.candidate.questionId);
          try {
            await writeQuery(`MATCH (q:Question { id: $qid }) SET q.status = 'asked'`, { qid: selected.candidate.questionId });
          } catch { /* Question node may not exist in graph yet */ }
        }

        // 16. Emit final frame
        const finalFrame: any = {
          type: "final",
          turnId: agentTurnId,
          candidateId,
          candidateType,
          text: fullText,
        };
        // Add chip metadata
        if (candidateType === "contradiction" && selected?.candidate.contradictionSourceText) {
          finalFrame.contradictionSourceText = selected.candidate.contradictionSourceText;
        }
        if (candidateType === "escalation" && selected?.candidate.askerName) {
          finalFrame.askerName = selected.candidate.askerName;
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalFrame)}\n\n`));

        // 17. Live extraction (D6.1) — fires AFTER the reply, never blocks it.
        // Reuses the D5 ingestion path; source = live KTSession, STATED_BY expert.
        if (giver.graph_person_id) {
          try {
            const extraction = await extractLiveUtterance({
              utterance: body.text,
              sessionId,
              statedByPersonId: giver.graph_person_id,
              activeCandidate,
            });

            if (extraction.facts.length > 0) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: "facts",
                    turnId: expertTurnId,
                    factCount: extraction.facts.length,
                    facts: extraction.facts.map((f) => ({
                      id: f.id,
                      text: f.text,
                      verbatimQuote: f.verbatimQuote,
                    })),
                  })}\n\n`,
                ),
              );
            }
            if (extraction.contradictions.length > 0) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: "contradiction",
                    turnId: expertTurnId,
                    count: extraction.contradictions.length,
                  })}\n\n`,
                ),
              );
            }
            // Resolution gate result (D8.4)
            if (extraction.resolutionGate === "passed" && extraction.resolvedQuestionId) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: "resolved",
                    turnId: expertTurnId,
                    questionId: extraction.resolvedQuestionId,
                  })}\n\n`,
                ),
              );
            } else if (extraction.resolutionGate === "failed") {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: "gate-failed",
                    turnId: expertTurnId,
                  })}\n\n`,
                ),
              );
            }
            for (const w of extraction.warnings) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ type: "warning", turnId: expertTurnId, detail: w })}\n\n`,
                ),
              );
            }
          } catch (e: any) {
            // Never crash a session (D4) — emit a warning and continue.
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  type: "warning",
                  turnId: expertTurnId,
                  detail: `Live extraction error: ${e.message}`,
                })}\n\n`,
              ),
            );
          }
        }
      } catch (e: any) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: "error", error: e.message })}\n\n`),
        );
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "x-candidatetype": candidateType,
    },
  });
}

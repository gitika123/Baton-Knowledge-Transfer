import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { writeQuery } from "@/lib/graph";
import { transition, isValidStatus } from "@/lib/interview/session-machine";
import { assemblePlannerContext, computeDaysLeft } from "@/lib/interview/planner-context";
import { buildInterviewerSystemPrompt } from "@/lib/interview/prompt";
import { getLlmClient } from "@/lib/llm";
import { embedOne } from "@/lib/embed";
import { generateAllCandidates } from "@/lib/interview/generators";
import { selectCandidate } from "@/lib/interview/scoring";
import type { Candidate } from "@/lib/interview/candidates";
import { getConfig } from "@/config";
import { getScriptedInterviewTurn, buildEscalationWeaveText, SCRIPTED_THINKING_DELAY_MS } from "@/lib/demo/script";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const runtime = "nodejs";

/**
 * DEMO_MODE-only opening turn (AGENTS.md hard rule #1 exception). No LLM
 * call, no candidate generation \u2014 plays back the first scripted question.
 * Still persists a real transcript_turns row so history/UI work normally.
 */
async function handleScriptedSessionStart(sessionId: string, db: any, giverUserId: string): Promise<Response> {
  const escalation = db.prepare(
    `SELECT q.id, q.text, q.asker_user_id, p.name AS asker_name
     FROM questions q LEFT JOIN profiles p ON q.asker_user_id = p.user_id
     WHERE q.routed_to_user_id = ? AND q.status = 'queued'
     ORDER BY q.created_at ASC LIMIT 1`,
  ).get(giverUserId) as { id: string; text: string; asker_user_id: string; asker_name: string | null } | undefined;

  const turnId = `turn-demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  const agentText = escalation
    ? buildEscalationWeaveText(escalation.asker_name ?? "a teammate", escalation.text)
    : getScriptedInterviewTurn(0)!.agentText;
  const candidateType = escalation ? "escalation" : "gap";

  if (escalation) {
    db.prepare(`UPDATE questions SET status = 'asked' WHERE id = ?`).run(escalation.id);
    try {
      await writeQuery(`MATCH (q:Question { id: $qid }) SET q.status = 'asked'`, { qid: escalation.id });
    } catch { /* Question node may not exist in graph for seeded rows */ }
  }

  db.prepare(
    `INSERT INTO transcript_turns (id, session_id, speaker, text, created_at, candidate_id, candidate_type) VALUES (?, ?, 'agent', ?, ?, ?, ?)`,
  ).run(turnId, sessionId, agentText, now, "demo-script", candidateType);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      await sleep(SCRIPTED_THINKING_DELAY_MS);
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", text: agentText })}\n\n`));
      const finalFrame: any = { type: "final", turnId, candidateId: "demo-script", candidateType, text: agentText };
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
 * POST /api/sessions/{id}/start — giver starts the session (D10).
 * Transitions scheduled → active, returns streamed opening message.
 * Uses candidate selection for the opening turn.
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
    return NextResponse.json({ error: "forbidden — only the giver can start" }, { status: 403 });
  }

  if (!isValidStatus(row.status)) {
    return NextResponse.json({ error: "invalid session status" }, { status: 500 });
  }
  try {
    transition(row.status as any, "active");
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 409 });
  }

  db.prepare(`UPDATE kt_sessions SET status = 'active' WHERE id = ?`).run(sessionId);

  await writeQuery(
    `MATCH (s:KTSession { id: $sid }) SET s.status = 'active'`,
    { sid: sessionId },
  );

  const giver = await appdata.getProfileById(row.giver_user_id);
  if (!giver) {
    return NextResponse.json({ error: "giver profile not found" }, { status: 500 });
  }

  if (getConfig().demo.mode) {
    return handleScriptedSessionStart(sessionId, db, giver.user_id);
  }

  // Generate candidates (opening — no prior turns, so no follow-up)
  const escalationCandidates = await loadEscalationCandidates(row.giver_user_id, 0);
  const allCandidates = await generateAllCandidates(
    giver.graph_person_id,
    row.project_key,
    null, // no last utterance at opening
    escalationCandidates,
  );

  // Select candidate (no last utterance, no asked questions, no wait turns)
  const selected = selectCandidate(allCandidates, null, [], 0);

  // Assemble planner context
  const context = await assemblePlannerContext(
    giver,
    row.project_key,
    [],
    giver.graph_person_id,
  );

  const systemPrompt = buildInterviewerSystemPrompt({
    company: "Marquee",
    expertName: giver.name,
    role: giver.role,
    daysLeft: computeDaysLeft(giver.departure_date),
  });

  // Build TARGET from selected candidate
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
    }
  }

  const llm = getLlmClient();
  const fullPrompt = `${systemPrompt}\n\n${context.summary}\n\n${target}`;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let fullText = "";
      try {
        for await (const chunk of llm.completeStream({
          system: fullPrompt,
          messages: [],
          tag: "interviewer",
          maxTokens: 200,
          temperature: 0.7,
        })) {
          fullText += chunk;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", text: chunk })}\n\n`));
        }

        const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO transcript_turns (id, session_id, speaker, text, created_at, candidate_id, candidate_type) VALUES (?, ?, 'agent', ?, ?, ?, ?)`,
        ).run(turnId, sessionId, fullText, now, candidateId, candidateType);

        // If escalation was asked, mark it
        if (selected?.candidate.type === "escalation" && selected.candidate.questionId) {
          db.prepare(`UPDATE questions SET status = 'asked' WHERE id = ?`).run(selected.candidate.questionId);
          // Mirror to graph
          try {
            await writeQuery(`MATCH (q:Question { id: $qid }) SET q.status = 'asked'`, { qid: selected.candidate.questionId });
          } catch { /* Question node may not exist in graph yet */ }
        }

        const finalFrame: any = {
          type: "final",
          turnId,
          candidateId,
          candidateType,
          text: fullText,
        };
        if (candidateType === "contradiction" && selected?.candidate.contradictionSourceText) {
          finalFrame.contradictionSourceText = selected.candidate.contradictionSourceText;
        }
        if (candidateType === "escalation" && selected?.candidate.askerName) {
          finalFrame.askerName = selected.candidate.askerName;
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalFrame)}\n\n`));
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

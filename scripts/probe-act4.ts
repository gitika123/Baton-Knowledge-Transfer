/**
 * Act 4 live probe — the loop closes.
 * Live run of the full Act 4 loop on the seeded world with a queued question:
 *   1. Digest session live: agent introduces Jamie's question naturally
 *   2. Answer with rehearsed failover wisdom → gate resolves against a real extracted fact
 *   3. Notification payload's answerText contains the substance
 *   4. Probe the gate's rigor: deliberate non-answer → gate must NOT resolve; agent follows up
 *
 * Budget cap: $3.00 incremental.
 */
import { loadEnv } from "./_env";
loadEnv();

import { wipeGraph, closeDriver, bootstrapSchema, readQuery, writeQuery } from "../src/lib/graph";
import { _resetEmbedder } from "../src/lib/embed";
import { _resetConfigCache } from "../src/config";
import { getLlmClient, _resetLlmClient, getBudgetGuard } from "../src/lib/llm";
import { getAppData, _resetAppData } from "../src/lib/appdata/port";
import { signSession, SESSION_COOKIE } from "../src/lib/auth/session";
import { NextRequest } from "next/server";
import { POST as createDigest } from "../src/app/api/escalations/digest/route";
import { POST as startSession } from "../src/app/api/sessions/[id]/start/route";
import { POST as postTurn } from "../src/app/api/sessions/[id]/turns/route";

async function readSSE(res: Response): Promise<any[]> {
  if (!res.body) return [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const events: any[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try { events.push(JSON.parse(line.slice(6))); } catch { /* skip */ }
      }
    }
  }
  return events;
}

function makeRequest(token: string, body: any, path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `${SESSION_COOKIE}=${token}` },
    body: JSON.stringify(body),
  });
}

async function main() {
  _resetConfigCache();
  _resetEmbedder();
  _resetAppData();
  _resetLlmClient();

  const guard0 = getBudgetGuard();
  const totalBefore = guard0.totalUsd;

  console.log("[probe-act4] wiping graph...");
  await wipeGraph();
  await bootstrapSchema();

  // Seed the world
  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (s:System { id: 'system-cdn-primary', name: 'Primary CDN' })");
  await writeQuery("MERGE (s:System { id: 'system-cdn-backup', name: 'Backup CDN' })");
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");

  // Seed a queued question from Jamie
  const appdata = await getAppData();
  const db = (appdata as any).getDb();
  db.prepare(`DELETE FROM questions`).run();
  db.prepare(`DELETE FROM notifications`).run();
  db.prepare(
    `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)`,
  ).run("q-act4-1", "How does Relay handle CDN failover when the primary goes down?", "jamie", "marcus", new Date().toISOString());

  await writeQuery(
    `CREATE (q:Question { id: 'q-act4-1', text: 'How does Relay handle CDN failover when the primary goes down?', status: 'queued' })`,
  );

  // Ensure Marcus's profile has graph_person_id
  const marcus = await appdata.getProfileById("marcus");
  if (marcus && !marcus.graph_person_id) {
    await appdata.upsertProfile({ ...marcus, graph_person_id: "person-marcus" });
  }

  const marcusToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });

  // Step 1: Create digest session
  console.log("\n[probe-act4] step 1: creating digest session...");
  const digestReq = makeRequest(marcusToken, {}, "/api/escalations/digest");
  const digestRes = await createDigest(digestReq);
  if (!digestRes.ok) {
    console.error("[probe-act4] FAILED: digest creation failed", digestRes.status);
    process.exit(1);
  }
  const digestData = await digestRes.json();
  const sessionId = digestData.session.id;
  console.log(`[probe-act4] digest session created: ${sessionId}`);

  // Step 2: Start the session — agent should introduce Jamie's question naturally
  console.log("[probe-act4] step 2: starting digest session (live LLM)...");
  const startReq = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/start`);
  const startRes = await startSession(startReq, { params: Promise.resolve({ id: sessionId }) });
  const startEvents = await readSSE(startRes);
  const startFinal = startEvents.find((e) => e.type === "final");
  if (!startFinal) {
    console.error("[probe-act4] FAILED: no final event from start");
    process.exit(1);
  }
  console.log(`[probe-act4] agent opening: "${startFinal.text?.slice(0, 200)}..."`);
  console.log(`[probe-act4] candidate type: ${startFinal.candidateType}, askerName: ${startFinal.askerName}`);

  const issues: string[] = [];

  // Assertion 1: asker name appears in the opening (D6.4 weaving)
  if (startFinal.askerName && startFinal.text) {
    const firstName = startFinal.askerName.split(" ")[0];
    if (!startFinal.text.toLowerCase().includes(firstName.toLowerCase())) {
      issues.push(`weaving: asker name "${firstName}" not found in opening text`);
    } else {
      console.log(`[probe-act4] ✓ weaving: asker name "${firstName}" appears in opening`);
    }
  }

  // Step 3: Answer with rehearsed failover wisdom
  console.log("\n[probe-act4] step 3: answering with failover wisdom...");
  const turnReq = makeRequest(
    marcusToken,
    { text: "Relay checks the primary CDN's health endpoint every 10 seconds. When it fails 3 consecutive checks, Relay steers traffic to the backup CDN automatically. The manifest must match between both CDNs — a bitrate mismatch caused the Crown Heights outage. After that I added an automated purge-before-event check so the backup CDN always has fresh content." },
    `/api/sessions/${sessionId}/turns`,
  );
  const turnRes = await postTurn(turnReq, { params: Promise.resolve({ id: sessionId }) });
  const turnEvents = await readSSE(turnRes);

  const factsEvent = turnEvents.find((e) => e.type === "facts");
  const resolvedEvent = turnEvents.find((e) => e.type === "resolved");
  const gateFailedEvent = turnEvents.find((e) => e.type === "gate-failed");

  console.log(`[probe-act4] facts captured: ${factsEvent?.factCount ?? 0}`);
  console.log(`[probe-act4] resolution gate: ${resolvedEvent ? "PASSED" : gateFailedEvent ? "FAILED" : "SKIPPED"}`);

  // Assertion 2: gate should resolve
  if (!resolvedEvent) {
    issues.push("gate: expected resolution (PASSED) but got FAILED/SKIPPED");
  } else {
    console.log(`[probe-act4] ✓ question resolved: ${resolvedEvent.questionId}`);
  }

  // Assertion 3: notification payload contains the substance
  if (resolvedEvent) {
    const notifs = db.prepare(`SELECT * FROM notifications WHERE user_id = 'jamie' AND kind = 'escalation_resolved'`).all() as any[];
    if (notifs.length === 0) {
      issues.push("notification: no notification row created for jamie");
    } else {
      const payload = JSON.parse(notifs[0].payload_json);
      console.log(`[probe-act4] notification answerText: "${payload.answerText?.slice(0, 150)}..."`);
      // Assertion 4: answerText contains substance (CDN failover / steering / backup)
      if (!/cdn|failover|steer|backup/i.test(payload.answerText)) {
        issues.push(`notification: answerText does not contain substance (CDN/failover/steer/backup): "${payload.answerText}"`);
      } else {
        console.log("[probe-act4] ✓ notification answerText contains substance");
      }
    }
  }

  // Step 4: Probe the gate's rigor — deliberate non-answer
  console.log("\n[probe-act4] step 4: probing gate rigor with non-answer...");
  // Seed a second queued question
  db.prepare(
    `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)`,
  ).run("q-act4-2", "What's the procedure for purging CDN cache before a live event?", "alex", "marcus", new Date().toISOString());
  await writeQuery(
    `CREATE (q:Question { id: 'q-act4-2', text: 'What is the procedure for purging CDN cache before a live event?', status: 'queued' })`,
  );

  const turn2Req = makeRequest(
    marcusToken,
    { text: "Hmm, that's a good question, lots of factors involved there. It depends on the setup." },
    `/api/sessions/${sessionId}/turns`,
  );
  const turn2Res = await postTurn(turn2Req, { params: Promise.resolve({ id: sessionId }) });
  const turn2Events = await readSSE(turn2Res);

  const turn2Facts = turn2Events.find((e) => e.type === "facts");
  const turn2Resolved = turn2Events.find((e) => e.type === "resolved");
  const turn2GateFailed = turn2Events.find((e) => e.type === "gate-failed");

  console.log(`[probe-act4] non-answer facts: ${turn2Facts?.factCount ?? 0}`);
  console.log(`[probe-act4] non-answer gate: ${turn2Resolved ? "PASSED (BAD)" : turn2GateFailed ? "FAILED (GOOD)" : "SKIPPED"}`);

  // Assertion 5: gate must NOT resolve on a non-answer
  if (turn2Resolved) {
    issues.push("gate rigor: non-answer was resolved (gate too lenient)");
  } else {
    console.log("[probe-act4] ✓ gate correctly rejected non-answer");
  }

  // Budget
  const guard = getBudgetGuard();
  const totalAfter = guard.totalUsd;
  const incremental = totalAfter - totalBefore;
  console.log(`\n[probe-act4] LLM spend: $${incremental.toFixed(4)} (this probe) / $${totalAfter.toFixed(4)} (ledger total)`);
  if (incremental > 3.0) issues.push(`budget exceeded: $${incremental.toFixed(4)} > $3.00`);

  // Summary
  console.log("\n===");
  if (issues.length > 0) {
    console.log("[probe-act4] ISSUES:");
    for (const issue of issues) console.log(`  ! ${issue}`);
    process.exit(1);
  } else {
    console.log("[probe-act4] ALL CHECKS PASSED");
    process.exit(0);
  }
}

main().catch((e) => {
  console.error("[probe-act4] FATAL:", e);
  process.exit(1);
});

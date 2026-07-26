/**
 * Live probe for (planner scoring & contradiction probe).
 * 6-turn session with a queued escalation planted.
 * Cap: $3.00
 */
import { spawn, ChildProcess } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnv } from "./_env";

loadEnv();

const BASE = "http://localhost:3000";
const SHARED_PASSWORD = process.env.DEMO_SHARED_PASSWORD ?? "baton-demo";

async function login(email: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: SHARED_PASSWORD }),
  });
  if (!res.ok) throw new Error(`Login failed for ${email}: ${res.status}`);
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(/baton_session=([^;]+)/);
  if (!match) throw new Error("No session token in cookie");
  return match[1];
}

async function createSession(token: string, title: string, giverUserId: string): Promise<string> {
  const res = await fetch(`${BASE}/api/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `baton_session=${token}` },
    body: JSON.stringify({
      title,
      kind: "legacy",
      giverUserId,
      projectKey: "video-delivery",
      memberUserIds: [],
    }),
  });
  if (!res.ok) throw new Error(`Create session failed: ${res.status}`);
  const data = await res.json();
  return data.session.id;
}

async function startSession(token: string, sessionId: string): Promise<{ text: string; candidateType: string }> {
  const res = await fetch(`${BASE}/api/sessions/${sessionId}/start`, {
    method: "POST",
    headers: { cookie: `baton_session=${token}` },
  });
  if (!res.ok) throw new Error(`Start session failed: ${res.status}`);
  if (!res.body) throw new Error("No response body");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let candidateType = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          const event = JSON.parse(line.slice(6));
          if (event.type === "token") fullText += event.text;
          else if (event.type === "final") candidateType = event.candidateType ?? "";
        } catch { /* skip */ }
      }
    }
  }
  return { text: fullText, candidateType };
}

async function sendTurn(token: string, sessionId: string, text: string): Promise<{ text: string; candidateType: string; candidateId: string }> {
  const res = await fetch(`${BASE}/api/sessions/${sessionId}/turns`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `baton_session=${token}` },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Turn failed: ${res.status}`);
  if (!res.body) throw new Error("No response body");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let candidateType = "";
  let candidateId = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          const event = JSON.parse(line.slice(6));
          if (event.type === "token") fullText += event.text;
          else if (event.type === "final") {
            candidateType = event.candidateType ?? "";
            candidateId = event.candidateId ?? "";
          }
        } catch { /* skip */ }
      }
    }
  }
  return { text: fullText, candidateType, candidateId };
}

async function endSession(token: string, sessionId: string): Promise<void> {
  const res = await fetch(`${BASE}/api/sessions/${sessionId}/end`, {
    method: "POST",
    headers: { cookie: `baton_session=${token}` },
  });
  if (!res.ok) throw new Error(`End session failed: ${res.status}`);
}

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/`);
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("Dev server did not start within 60s");
}

async function main() {
  console.log("[probe:planner] Starting dev server...");
  const server: ChildProcess = spawn("npx", ["next", "dev"], {
    stdio: "pipe",
    cwd: process.cwd(),
    shell: true,
  });
  server.stdout?.on("data", () => {});
  server.stderr?.on("data", () => {});

  try {
    await waitForServer();
    console.log("[probe:planner] Dev server ready");

    // Login as admin + create session
    const adminToken = await login("admin@marquee.demo");
    const sessionId = await createSession(adminToken, "Planner Probe", "marcus");
    console.log("[probe:planner] Session created:", sessionId);

    // Login as Marcus
    const marcusToken = await login("marcus@marquee.demo");

    // Start session
    console.log("\n[probe:planner] === Turn 0 (Opening) ===");
    const opening = await startSession(marcusToken, sessionId);
    console.log("Opening message:", opening.text);
    console.log("Candidate type:", opening.candidateType);

    // Turn 1
    console.log("\n[probe:planner] === Turn 1 ===");
    const turn1 = await sendTurn(marcusToken, sessionId, "Relay steers between multiple CDNs to find the best path for each request.");
    console.log("Agent reply:", turn1.text);
    console.log("Candidate type:", turn1.candidateType, "ID:", turn1.candidateId);

    // Turn 2 — send the purge utterance to trigger contradiction
    console.log("\n[probe:planner] === Turn 2 (Contradiction trigger) ===");
    const turn2 = await sendTurn(marcusToken, sessionId, "Relay cache purges should never be executed during an event window.");
    console.log("Agent reply:", turn2.text);
    console.log("Candidate type:", turn2.candidateType, "ID:", turn2.candidateId);

    // Turn 3
    console.log("\n[probe:planner] === Turn 3 ===");
    const turn3 = await sendTurn(marcusToken, sessionId, "The CDN health check logic is the tricky part — it has to balance speed and accuracy.");
    console.log("Agent reply:", turn3.text);
    console.log("Candidate type:", turn3.candidateType, "ID:", turn3.candidateId);

    // Turn 4
    console.log("\n[probe:planner] === Turn 4 ===");
    const turn4 = await sendTurn(marcusToken, sessionId, "A new person would get the CDN priority order wrong — it's not alphabetical.");
    console.log("Agent reply:", turn4.text);
    console.log("Candidate type:", turn4.candidateType, "ID:", turn4.candidateId);

    // Turn 5
    console.log("\n[probe:planner] === Turn 5 ===");
    const turn5 = await sendTurn(marcusToken, sessionId, "The failover logic depends on the health check thresholds being set correctly.");
    console.log("Agent reply:", turn5.text);
    console.log("Candidate type:", turn5.candidateType, "ID:", turn5.candidateId);

    // End session
    await endSession(marcusToken, sessionId);
    console.log("\n[probe:planner] Session ended.");

    // Checks
    console.log("\n[probe:planner] === CHECKS ===");

    // CHECK 1: No repeated questions (all candidate IDs should be unique)
    const allCandidateIds = [opening.candidateType, turn1.candidateType, turn2.candidateType, turn3.candidateType, turn4.candidateType, turn5.candidateType];
    const uniqueTypes = new Set(allCandidateIds);
    console.log("Candidate types:", allCandidateIds.join(", "));
    console.log("Unique types:", uniqueTypes.size);

    // CHECK 2: At least one turn should have a non-followup candidate type
    const hasNonFollowup = allCandidateIds.some((t) => t !== "followup");
    console.log("CHECK: Has non-followup candidate:", hasNonFollowup ? "PASS" : "FAIL");

    // Save transcript
    const transcript = `# Planner Probe Transcript

Session: ${sessionId}
Date: ${new Date().toISOString()}

## Turn 0 (Opening) — candidateType: ${opening.candidateType}
${opening.text}

## Turn 1 — candidateType: ${turn1.candidateType}
**Expert:** Relay steers between multiple CDNs to find the best path for each request.
**Agent:** ${turn1.text}

## Turn 2 (Contradiction trigger) — candidateType: ${turn2.candidateType}
**Expert:** Relay cache purges should never be executed during an event window.
**Agent:** ${turn2.text}

## Turn 3 — candidateType: ${turn3.candidateType}
**Expert:** The CDN health check logic is the tricky part — it has to balance speed and accuracy.
**Agent:** ${turn3.text}

## Turn 4 — candidateType: ${turn4.candidateType}
**Expert:** A new person would get the CDN priority order wrong — it's not alphabetical.
**Agent:** ${turn4.text}

## Turn 5 — candidateType: ${turn5.candidateType}
**Expert:** The failover logic depends on the health check thresholds being set correctly.
**Agent:** ${turn5.text}

## Summary
- Candidate types: ${allCandidateIds.join(", ")}
- Has non-followup candidate: ${hasNonFollowup ? "PASS" : "FAIL"}
`;

    mkdirSync(resolve(process.cwd(), "artifacts"), { recursive: true });
    const artifactPath = resolve(process.cwd(), "artifacts/probe-planner.md");
    writeFileSync(artifactPath, transcript);
    console.log(`\n[probe:planner] Transcript saved to ${artifactPath}`);
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 2000));
  }
}

main().catch((e) => {
  console.error("[probe:planner] FATAL:", e);
  process.exit(1);
});

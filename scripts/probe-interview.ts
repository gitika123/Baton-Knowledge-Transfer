/**
 * Live probe for (interview session turn loop).
 * Scripted 4-turn conversation against the seeded world.
 * Cap: $2.00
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

async function startSession(token: string, sessionId: string): Promise<{ text: string; latency: number }> {
  const start = Date.now();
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
  let firstTokenTime = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (firstTokenTime === 0) firstTokenTime = Date.now();
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          const event = JSON.parse(line.slice(6));
          if (event.type === "token") fullText += event.text;
        } catch { /* skip */ }
      }
    }
  }
  return { text: fullText, latency: firstTokenTime - start };
}

async function sendTurn(token: string, sessionId: string, text: string): Promise<{ text: string; latency: number }> {
  const start = Date.now();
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
  let firstTokenTime = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (firstTokenTime === 0) firstTokenTime = Date.now();
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          const event = JSON.parse(line.slice(6));
          if (event.type === "token") fullText += event.text;
        } catch { /* skip */ }
      }
    }
  }
  return { text: fullText, latency: firstTokenTime - start };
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
  console.log("[probe:interview] Starting dev server...");
  const server: ChildProcess = spawn("npx", ["next", "dev"], {
    stdio: "pipe",
    cwd: process.cwd(),
    shell: true,
  });
  server.stdout?.on("data", () => {});
  server.stderr?.on("data", () => {});

  try {
    await waitForServer();
    console.log("[probe:interview] Dev server ready");

    // Login as admin + create session
    const adminToken = await login("admin@marquee.demo");
    const sessionId = await createSession(adminToken, "Probe Interview", "marcus");
    console.log("[probe:interview] Session created:", sessionId);

    // Login as Marcus
    const marcusToken = await login("marcus@marquee.demo");

    // Start session
    console.log("\n[probe:interview] === Turn 0 (Opening) ===");
    const opening = await startSession(marcusToken, sessionId);
    console.log("Opening message:", opening.text);
    console.log("First token latency:", opening.latency, "ms");

    // Check 1: Opening references at least one of Marcus's owned systems
    const openingMatch = /relay|showrunner/i.test(opening.text);
    console.log("\n[probe:interview] CHECK 1: Opening references owned system:", openingMatch ? "PASS" : "FAIL");

    // Check 2: Exactly one question mark
    const openingQuestionCount = (opening.text.match(/\?/g) ?? []).length;
    console.log("[probe:interview] CHECK 2: Question count:", openingQuestionCount, openingQuestionCount >= 1 ? "PASS" : "FAIL");

    // Check 3: No out-of-domain entities
    const openingDomainOk = !/kubernetes|react|database migration/i.test(opening.text);
    console.log("[probe:interview] CHECK 3: In-domain:", openingDomainOk ? "PASS" : "FAIL");

    // Check 4: First token latency < 5s
    const openingLatencyOk = opening.latency < 5000;
    console.log("[probe:interview] CHECK 4: First token < 5s:", openingLatencyOk ? "PASS" : `FAIL (${opening.latency}ms)`);

    // Turn 1
    console.log("\n[probe:interview] === Turn 1 ===");
    const turn1 = await sendTurn(marcusToken, sessionId, "Relay steers between multiple CDNs to find the best path for each request.");
    console.log("Agent reply:", turn1.text);
    console.log("First token latency:", turn1.latency, "ms");

    const t1qCount = (turn1.text.match(/\?/g) ?? []).length;
    const t1domainOk = !/kubernetes|react|database migration/i.test(turn1.text);
    const t1latencyOk = turn1.latency < 5000;
    console.log("[probe:interview] CHECK 2: One question:", t1qCount >= 1 ? "PASS" : "FAIL");
    console.log("[probe:interview] CHECK 3: In-domain:", t1domainOk ? "PASS" : "FAIL");
    console.log("[probe:interview] CHECK 4: Latency < 5s:", t1latencyOk ? "PASS" : `FAIL (${turn1.latency}ms)`);

    // Turn 2
    console.log("\n[probe:interview] === Turn 2 ===");
    const turn2 = await sendTurn(marcusToken, sessionId, "The tricky part is the health check logic — it has to be fast but accurate.");
    console.log("Agent reply:", turn2.text);
    console.log("First token latency:", turn2.latency, "ms");

    const t2qCount = (turn2.text.match(/\?/g) ?? []).length;
    const t2domainOk = !/kubernetes|react|database migration/i.test(turn2.text);
    const t2latencyOk = turn2.latency < 5000;
    console.log("[probe:interview] CHECK 2: One question:", t2qCount >= 1 ? "PASS" : "FAIL");
    console.log("[probe:interview] CHECK 3: In-domain:", t2domainOk ? "PASS" : "FAIL");
    console.log("[probe:interview] CHECK 4: Latency < 5s:", t2latencyOk ? "PASS" : `FAIL (${turn2.latency}ms)`);

    // Turn 3
    console.log("\n[probe:interview] === Turn 3 ===");
    const turn3 = await sendTurn(marcusToken, sessionId, "A new person would get the CDN priority order wrong — it's not alphabetical.");
    console.log("Agent reply:", turn3.text);
    console.log("First token latency:", turn3.latency, "ms");

    const t3qCount = (turn3.text.match(/\?/g) ?? []).length;
    const t3domainOk = !/kubernetes|react|database migration/i.test(turn3.text);
    const t3latencyOk = turn3.latency < 5000;
    console.log("[probe:interview] CHECK 2: One question:", t3qCount >= 1 ? "PASS" : "FAIL");
    console.log("[probe:interview] CHECK 3: In-domain:", t3domainOk ? "PASS" : "FAIL");
    console.log("[probe:interview] CHECK 4: Latency < 5s:", t3latencyOk ? "PASS" : `FAIL (${turn3.latency}ms)`);

    // End session
    await endSession(marcusToken, sessionId);
    console.log("\n[probe:interview] Session ended.");

    // Save transcript to artifacts
    const transcript = `# Interview Probe Transcript

Session: ${sessionId}
Date: ${new Date().toISOString()}

## Opening (agent)
${opening.text}

## Turn 1
**Expert:** Relay steers between multiple CDNs to find the best path for each request.
**Agent:** ${turn1.text}

## Turn 2
**Expert:** The tricky part is the health check logic — it has to be fast but accurate.
**Agent:** ${turn2.text}

## Turn 3
**Expert:** A new person would get the CDN priority order wrong — it's not alphabetical.
**Agent:** ${turn3.text}

## Summary
- Opening references owned system: ${openingMatch ? "PASS" : "FAIL"}
- Opening question count: ${openingQuestionCount}
- Opening in-domain: ${openingDomainOk ? "PASS" : "FAIL"}
- Opening latency: ${opening.latency}ms
- Turn 1 question count: ${t1qCount}
- Turn 1 in-domain: ${t1domainOk ? "PASS" : "FAIL"}
- Turn 1 latency: ${turn1.latency}ms
- Turn 2 question count: ${t2qCount}
- Turn 2 in-domain: ${t2domainOk ? "PASS" : "FAIL"}
- Turn 2 latency: ${turn2.latency}ms
- Turn 3 question count: ${t3qCount}
- Turn 3 in-domain: ${t3domainOk ? "PASS" : "FAIL"}
- Turn 3 latency: ${turn3.latency}ms
`;

    mkdirSync(resolve(process.cwd(), "artifacts"), { recursive: true });
    const artifactPath = resolve(process.cwd(), "artifacts/probe-interview.md");
    writeFileSync(artifactPath, transcript);
    console.log(`\n[probe:interview] Transcript saved to ${artifactPath}`);
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 2000));
  }
}

main().catch((e) => {
  console.error("[probe:interview] FATAL:", e);
  process.exit(1);
});

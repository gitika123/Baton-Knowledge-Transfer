/**
 * Golden question suite runner (spec Testing Decisions, D7.3, D13).
 * Standalone script — NOT part of npm run verify.
 * Run via: npx tsx scripts/golden-run.ts [--no-reset]
 *
 * 1. Fresh seed-reset (unless --no-reset)
 * 2. Executes question battery from golden/questions.json
 * 3. For each: call /api/ask (real HTTP, live LLM), assert behavior class
 * 4. Output: console table + JSON artifact
 * 5. τ tuning report
 */
import { loadEnv } from "./_env";
loadEnv();

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { _resetConfigCache } from "../src/config";
import { _resetEmbedder } from "../src/lib/embed";
import { getBudgetGuard } from "../src/lib/llm";
import { evaluateResponse, type GoldenResponse } from "../src/lib/golden/evaluator";

interface GoldenQuestion {
  id: string;
  text: string;
  expected: {
    class: "grounded" | "refused";
    sourcePattern?: string | null;
    authorPattern?: string | null;
    routedToPattern?: string | null;
    note?: string;
  };
  paraphrases: string[];
}

interface GoldenBattery {
  version: number;
  questions: GoldenQuestion[];
}

interface RunResult {
  id: string;
  question: string;
  expectedClass: string;
  actualClass: string;
  confidence: number;
  band: string;
  citedSource: string | null;
  routedTo: string | null;
  pass: boolean;
  reason: string;
}

async function callAskApi(question: string, token: string): Promise<{
  finalFrame: any;
  tokens: string[];
}> {
  const res = await fetch("http://localhost:3000/api/ask", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      cookie: `baton_session=${token}`,
    },
    body: JSON.stringify({ text: question }),
  });

  if (!res.ok || !res.body) {
    throw new Error(`API returned ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const tokens: string[] = [];
  let finalFrame: any = null;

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
          if (event.type === "token") tokens.push(event.text);
          else if (event.type === "final") finalFrame = event;
        } catch { /* skip */ }
      }
    }
  }
  return { finalFrame, tokens };
}

async function getAuthToken(): Promise<string> {
  // Login as Jamie via the API
  const res = await fetch("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "jamie@marquee.demo", password: process.env.DEMO_SHARED_PASSWORD }),
  });
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) throw new Error("No set-cookie header");
  const match = setCookie.match(/baton_session=([^;]+)/);
  if (!match) throw new Error("No session token in cookie");
  return match[1];
}

async function main() {
  _resetConfigCache();
  _resetEmbedder();

  const args = process.argv.slice(2);
  const noReset = args.includes("--no-reset");

  // Load battery
  const battery: GoldenBattery = JSON.parse(
    readFileSync(resolve(process.cwd(), "golden/questions.json"), "utf8"),
  );

  // Cost projection
  const totalQuestions = battery.questions.reduce(
    (sum, q) => sum + 1 + q.paraphrases.length,
    0,
  );
  const projectedCost = totalQuestions * 0.003; // ~$0.003 per question (answerer + route-extract)
  const budgetGuard = getBudgetGuard();
  const currentSpend = budgetGuard.totalUsd;
  const projectedTotal = currentSpend + projectedCost;
  const budgetLimit = budgetGuard.budgetUsd;
  const hardStop = budgetLimit * 0.9;

  console.log(`[golden] Projected cost: $${projectedCost.toFixed(2)} (${totalQuestions} questions)`);
  console.log(`[golden] Current spend: $${currentSpend.toFixed(2)}`);
  console.log(`[golden] Projected total: $${projectedTotal.toFixed(2)}`);
  console.log(`[golden] Budget limit: $${budgetLimit.toFixed(2)} (hard stop at 90%: $${hardStop.toFixed(2)})`);

  if (projectedTotal >= hardStop) {
    console.error(`[golden] REFUSING TO START: projected total $${projectedTotal.toFixed(2)} >= 90% budget $${hardStop.toFixed(2)}`);
    process.exit(1);
  }

  // Seed reset (unless --no-reset)
  if (!noReset) {
    console.log("[golden] Running seed-reset...");
    const { execSync } = await import("node:child_process");
    execSync("npx tsx scripts/seed-reset.ts --live", { stdio: "inherit", cwd: process.cwd() });
  }

  // Start the dev server
  console.log("[golden] Starting dev server...");
  const { spawn } = await import("node:child_process");
  const server = spawn("npx", ["next", "dev"], { stdio: "pipe", cwd: process.cwd(), shell: true });

  // Wait for server to be ready
  await new Promise((resolve) => setTimeout(resolve, 10000));
  let serverReady = false;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch("http://localhost:3000/");
      if (res.ok) {
        serverReady = true;
        break;
      }
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  if (!serverReady) {
    console.error("[golden] Dev server did not start");
    server.kill();
    process.exit(1);
  }
  console.log("[golden] Dev server ready");

  try {
    const token = await getAuthToken();
    console.log("[golden] Authenticated as Jamie");

    const results: RunResult[] = [];

    for (const q of battery.questions) {
      // Run the main question
      const questions = [q.text, ...q.paraphrases];
      for (let i = 0; i < questions.length; i++) {
        const questionText = questions[i];
        const questionId = i === 0 ? q.id : `${q.id}.p${i}`;
        console.log(`\n[golden] ${questionId}: ${questionText.slice(0, 60)}`);

        try {
          const { finalFrame } = await callAskApi(questionText, token);
          if (!finalFrame) {
            results.push({
              id: questionId,
              question: questionText,
              expectedClass: q.expected.class,
              actualClass: "unknown",
              confidence: 0,
              band: "unknown",
              citedSource: null,
              routedTo: null,
              pass: false,
              reason: "No final frame received",
            });
            continue;
          }

          const response: GoldenResponse = {
            confidenceBand: finalFrame.confidenceBand,
            citations: (finalFrame.citations ?? []).map((c: any) => ({
              factId: c.factId,
              author: c.author ? { name: c.author.name } : null,
              source: c.source ? { title: c.source.title, filename: c.source.filename, kind: c.source.kind } : null,
            })),
            escalation: finalFrame.escalation
              ? {
                  routedToName: finalFrame.escalation.routedToName,
                  ruleNumber: finalFrame.escalation.ruleNumber,
                }
              : null,
            relatedFacts: finalFrame.relatedFacts,
          };

          const evalResult = evaluateResponse(q.expected, response);
          const citedSource = response.citations[0]?.source?.title ?? null;

          results.push({
            id: questionId,
            question: questionText,
            expectedClass: q.expected.class,
            actualClass: evalResult.actualClass,
            confidence: finalFrame.confidence,
            band: finalFrame.confidenceBand,
            citedSource,
            routedTo: response.escalation?.routedToName ?? null,
            pass: evalResult.pass,
            reason: evalResult.reason,
          });

          console.log(`  ${evalResult.pass ? "PASS" : "FAIL"} — ${evalResult.reason}`);
          console.log(`  band=${finalFrame.confidenceBand} conf=${finalFrame.confidence.toFixed(4)}`);
        } catch (e) {
          results.push({
            id: questionId,
            question: questionText,
            expectedClass: q.expected.class,
            actualClass: "error",
            confidence: 0,
            band: "error",
            citedSource: null,
            routedTo: null,
            pass: false,
            reason: `Error: ${(e as Error).message}`,
          });
          console.log(`  ERROR: ${(e as Error).message}`);
        }
      }
    }

    // Print table
    console.log("\n[golden] RESULTS TABLE:");
    console.log("ID | Question | Expected | Actual | Band | Conf | Source | RoutedTo | PASS/FAIL");
    for (const r of results) {
      console.log(
        `${r.id} | ${r.question.slice(0, 40)} | ${r.expectedClass} | ${r.actualClass} | ${r.band} | ${r.confidence.toFixed(3)} | ${r.citedSource ?? "-"} | ${r.routedTo ?? "-"} | ${r.pass ? "PASS" : "FAIL"}`,
      );
    }

    // Summary
    const passCount = results.filter((r) => r.pass).length;
    const failCount = results.filter((r) => !r.pass).length;
    console.log(`\n[golden] SUMMARY: ${passCount} passed, ${failCount} failed out of ${results.length}`);

    // τ tuning report
    console.log("\n[golden] τ TUNING REPORT:");
    const grounded = results.filter((r) => r.actualClass === "grounded");
    const refused = results.filter((r) => r.actualClass === "refused");
    console.log(`  Grounded cluster: ${grounded.length} questions, confidences: ${grounded.map((r) => r.confidence.toFixed(3)).join(", ")}`);
    console.log(`  Refused cluster: ${refused.length} questions, confidences: ${refused.map((r) => r.confidence.toFixed(3)).join(", ")}`);

    if (grounded.length > 0 && refused.length > 0) {
      const minGrounded = Math.min(...grounded.map((r) => r.confidence));
      const maxRefused = Math.max(...refused.map((r) => r.confidence));
      const midpoint = (minGrounded + maxRefused) / 2;
      console.log(`  Min grounded confidence: ${minGrounded.toFixed(4)}`);
      console.log(`  Max refused confidence: ${maxRefused.toFixed(4)}`);
      console.log(`  Widest-margin midpoint: ${midpoint.toFixed(4)}`);
      console.log(`  Current τ: 0.70`);
      if (maxRefused >= minGrounded) {
        console.log(`  WARNING: Clusters overlap! maxRefused (${maxRefused.toFixed(4)}) >= minGrounded (${minGrounded.toFixed(4)})`);
      } else {
        console.log(`  Margin: ${(minGrounded - maxRefused).toFixed(4)} (healthy)`);
      }
    }

    // Write JSON artifact
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const artifactPath = resolve(process.cwd(), "artifacts/golden", `${timestamp}.json`);
    mkdirSync(resolve(process.cwd(), "artifacts/golden"), { recursive: true });
    writeFileSync(artifactPath, JSON.stringify({ results, timestamp: new Date().toISOString() }, null, 2));
    console.log(`\n[golden] Artifact saved to ${artifactPath}`);

    // Final spend
    const finalSpend = budgetGuard.totalUsd;
    console.log(`[golden] Final spend: $${finalSpend.toFixed(5)}`);
  } finally {
    server.kill();
  }
}

main();

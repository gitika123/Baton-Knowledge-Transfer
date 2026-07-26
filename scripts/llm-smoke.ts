/**
 * Live LLM smoke test (probe: tag `live-smoke`, cap $0.10).
 * Performs exactly three real router calls and asserts behavior + spend.
 * Run: npm run llm:smoke
 */
import { z } from "zod";
import { getLlmClient, getBudgetGuard } from "@/lib/llm";
import { readFileSync, existsSync } from "node:fs";
import { loadEnv } from "./_env";

loadEnv();

async function main() {
  const llm = getLlmClient();
  const budget = getBudgetGuard();
  const before = budget.totalUsd;
  const ledgerPath = process.env.LLM_LEDGER_PATH ?? "./artifacts/spend-ledger.jsonl";
  const linesBefore = existsSync(ledgerPath) ? readFileSync(ledgerPath, "utf8").split(/\r?\n/).filter((l) => l.trim()).length : 0;

  console.log(`[smoke] spend before: $${before.toFixed(5)} (${linesBefore} ledger entries)`);

  // 1) complete → "pong"
  const pong = await llm.complete({
    system: "You are a test echo. Follow the user's instruction exactly.",
    messages: [{ role: "user", content: "Reply with exactly: pong" }],
    maxTokens: 8,
    temperature: 0,
    tag: "live-smoke",
  });
  console.log(`[smoke] complete → ${JSON.stringify(pong)}`);
  if (!/pong/i.test(pong)) throw new Error(`complete did not contain "pong": ${pong}`);

  // 2) extractJson → ≥1 fact
  const sample = "Relay routes viewers to the cheapest healthy CDN. Showrunner provisions encoder fleets in two regions. Forge produces a bitrate ladder from a mezzanine.";
  const FactsSchema = z.object({ facts: z.array(z.object({ text: z.string() })) });
  const extracted = await llm.extractJson<{ facts: { text: string }[] }>({
    system: "Extract atomic facts from the user text as JSON.",
    user: sample,
    schema: FactsSchema as unknown as import("zod").ZodSchema<unknown>,
    tag: "live-smoke",
    maxTokens: 512,
  });
  console.log(`[smoke] extractJson → ${extracted.data.facts.length} facts (repairCount=${extracted.repairCount})`);
  if (!extracted.data.facts || extracted.data.facts.length < 1) {
    throw new Error(`extractJson returned no facts: ${JSON.stringify(extracted.data)}`);
  }

  // 3) completeStream → ≥2 chunks, first within 10s
  const chunks: string[] = [];
  const start = Date.now();
  let firstChunkAt = 0;
  for await (const c of llm.completeStream({
    system: "You are a test echo.",
    messages: [{ role: "user", content: "Count from one to five, one number per word." }],
    maxTokens: 32,
    temperature: 0,
    tag: "live-smoke",
  })) {
    if (!firstChunkAt) firstChunkAt = Date.now() - start;
    chunks.push(c);
  }
  console.log(`[smoke] completeStream → ${chunks.length} chunks, first at ${firstChunkAt}ms`);
  if (chunks.length < 2) throw new Error(`completeStream yielded ${chunks.length} chunks (expected ≥2)`);
  if (firstChunkAt > 10000) throw new Error(`first chunk took ${firstChunkAt}ms (expected <10s)`);

  // spend assertions
  const after = budget.totalUsd;
  const linesAfter = readFileSync(ledgerPath, "utf8").split(/\r?\n/).filter((l) => l.trim()).length;
  const gained = linesAfter - linesBefore;
  const spentThisRun = after - before;
  console.log(`[smoke] ledger gained ${gained} entries; spent this run $${spentThisRun.toFixed(5)}; total $${after.toFixed(5)}`);
  if (gained < 3) throw new Error(`ledger gained ${gained} entries (expected ≥3)`);
  if (spentThisRun >= 0.05) throw new Error(`smoke spent $${spentThisRun.toFixed(5)} (expected < $0.05)`);

  console.log(`\n[smoke] ALL PASS — 3 live calls OK, spend $${spentThisRun.toFixed(5)}`);
}

main().catch((e) => {
  console.error(`[smoke] FAIL: ${(e as Error).message}`);
  console.error((e as Error).stack);
  process.exit(1);
});

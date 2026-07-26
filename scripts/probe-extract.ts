/**
 * Live extraction probe (tag `extract`, cap $1.00).
 * Runs real extraction on a seed doc and asserts mechanical checks.
 * Run: npm run probe:extract -- seed/content/marquee-delivery-overview.md
 */
import { loadEnv } from "./_env";
loadEnv();

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chunkMarkdown } from "@/lib/ingest/chunker";
import { buildExtractionMessages } from "@/lib/ingest/extractor-prompt";
import { ExtractionResultSchema } from "@/lib/ingest/schema";
import { getLlmClient, getBudgetGuard } from "@/lib/llm";

function norm(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function fuzzySubstring(quote: string, source: string): boolean {
  const nq = norm(quote);
  const ns = norm(source);
  if (ns.includes(nq)) return true;
  // Fuzzy: check if most words of the quote appear in order in the source
  const qWords = nq.split(" ").filter(Boolean);
  if (qWords.length === 0) return false;
  let si = 0;
  let matched = 0;
  for (const qw of qWords) {
    si = ns.indexOf(qw, si);
    if (si === -1) return false;
    si += qw.length;
    matched++;
  }
  return matched >= Math.ceil(qWords.length * 0.8);
}

async function main() {
  const filepath = process.argv[2] ?? "seed/content/marquee-delivery-overview.md";
  const content = readFileSync(resolve(process.cwd(), filepath), "utf8");
  const llm = getLlmClient();
  const budget = getBudgetGuard();
  const before = budget.totalUsd;

  console.log(`[probe] extracting from ${filepath}`);
  console.log(`[probe] spend before: $${before.toFixed(5)}`);

  const chunks = chunkMarkdown(content, "probe");
  console.log(`[probe] ${chunks.length} chunks`);

  const allFacts: Array<{ text: string; verbatimQuote: string; concerns: Array<{ name: string; kind: string }> }> = [];
  const allEntities: Array<{ name: string; kind: string }> = [];
  const allRelations: Array<{ subject: string; type: string; object: string }> = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    console.log(`[probe] chunk ${i + 1}/${chunks.length}: ${chunk.breadcrumb}`);
    try {
      const messages = buildExtractionMessages(chunk.text, chunk.breadcrumb);
      const result = await llm.extractJson({
        system: "",
        user: messages.map((m) => `${m.role}: ${m.content}`).join("\n\n"),
        schema: ExtractionResultSchema as unknown as import("zod").ZodSchema<unknown>,
        tag: "extract",
        maxTokens: 4096,
      });
      const extraction = result.data as unknown as import("@/lib/ingest/schema").ExtractionResult;
      allFacts.push(...extraction.facts);
      allEntities.push(...extraction.entities);
      allRelations.push(...extraction.relations);
      console.log(`  → ${extraction.facts.length} facts, ${extraction.entities.length} entities, ${extraction.relations.length} relations`);
    } catch (e) {
      console.error(`  → FAILED: ${(e as Error).message}`);
    }
  }

  const after = budget.totalUsd;
  console.log(`\n[probe] totals: ${allFacts.length} facts, ${allEntities.length} entities, ${allRelations.length} relations`);
  console.log(`[probe] spend: $${(after - before).toFixed(5)} (total $${after.toFixed(5)})`);

  // Assertions
  const failures: string[] = [];

  // 1. ≥ 5 facts; every fact has non-empty verbatimQuote that is a fuzzy substring
  if (allFacts.length < 5) {
    failures.push(`Only ${allFacts.length} facts extracted (expected ≥ 5)`);
  }
  for (const fact of allFacts) {
    if (!fact.verbatimQuote || fact.verbatimQuote.trim().length === 0) {
      failures.push(`Fact has empty verbatimQuote: "${fact.text.slice(0, 60)}..."`);
    } else if (!fuzzySubstring(fact.verbatimQuote, content)) {
      failures.push(`Fact verbatimQuote not found in source: "${fact.verbatimQuote.slice(0, 60)}..."`);
    }
  }

  // 2. Entity set includes Relay, Showrunner, Forge (case-insensitive)
  const entityNames = allEntities.map((e) => e.name.toLowerCase());
  for (const required of ["relay", "showrunner", "forge"]) {
    if (!entityNames.some((n) => n.includes(required))) {
      failures.push(`Entity "${required}" not found in extracted entities`);
    }
  }

  // 3. A relation Marcus Webb —OWNS→ Relay (or fact text stating ownership CONCERNS Relay)
  const hasOwnershipRelation = allRelations.some(
    (r) => r.subject.toLowerCase().includes("marcus") && r.type.toUpperCase().includes("OWNS") && r.object.toLowerCase().includes("relay"),
  );
  const hasOwnershipFact = allFacts.some(
    (f) => norm(f.text).includes("marcus") && norm(f.text).includes("owns") && norm(f.text).includes("relay"),
  );
  if (!hasOwnershipRelation && !hasOwnershipFact) {
    failures.push("No Marcus Webb —OWNS→ Relay relation or ownership fact found");
  }

  // 4. The two-regions fact captured
  const hasTwoRegionsFact = allFacts.some((f) => /two regions/i.test(f.text));
  if (!hasTwoRegionsFact) {
    failures.push("No fact matching /two regions/i found");
  }

  if (failures.length > 0) {
    console.error(`\n[probe] FAILURES (${failures.length}):`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    console.log(`\n[probe] Sample facts:`);
    for (const f of allFacts.slice(0, 10)) {
      console.log(`  - "${f.text.slice(0, 80)}" (quote: "${f.verbatimQuote.slice(0, 60)}...")`);
    }
    process.exit(1);
  }

  console.log(`\n[probe] ALL PASS — ${allFacts.length} facts, all assertions green`);
  console.log(`[probe] fact-count baseline: ${allFacts.length}`);
}

main().catch((e) => {
  console.error(`[probe] FAIL: ${(e as Error).message}`);
  console.error((e as Error).stack);
  process.exit(1);
});

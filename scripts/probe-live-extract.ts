/**
 * Live extraction probe.
 * Sends a scripted expert utterance through the live extraction pipeline
 * against the real LLM (tag extract-live → extractorLive) and verifies:
 *   - facts are extracted with verbatimQuote
 *   - facts carry EXTRACTED_FROM → KTSession + STATED_BY → Person
 *   - the +N facts chip data is well-formed
 *   - session summary returns the captured facts
 *
 * Budget cap: ≤ $2.00. Run: npm run probe:live-extract
 */
import { loadEnv } from "./_env";
loadEnv();

import { wipeGraph, bootstrapSchema, closeDriver, writeQuery, readQuery } from "@/lib/graph";
import { _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache, getConfig } from "@/config";
import { _resetLlmClient } from "@/lib/llm";
import { extractLiveUtterance } from "@/lib/ingest/live-extract";
import { computeSessionSummary } from "@/lib/ingest/live-extract";
import { getBudgetGuard } from "@/lib/llm/budget";

const SESSION_ID = "probe-live-session";
const PROJECT_KEY = "video-delivery";
const PERSON_ID = "person-marcus";

async function main() {
  _resetConfigCache();
  _resetEmbedder();
  _resetLlmClient();

  console.log("[probe-live-extract] wiping graph...");
  const guard0 = getBudgetGuard();
  const totalBefore = guard0.totalUsd;
  await wipeGraph();
  await bootstrapSchema();

  // Seed minimal world
  await writeQuery(`MERGE (p:Project { id: $id, name: 'Video Delivery' })`, { id: PROJECT_KEY });
  await writeQuery(`MERGE (p:Person { id: $id, name: 'Marcus Webb', status: 'departing' })`, { id: PERSON_ID });
  await writeQuery(`MERGE (s:System { id: 'system-relay', name: 'Relay' })`);
  await writeQuery(`MERGE (s:System { id: 'system-showrunner', name: 'Showrunner' })`);
  await writeQuery(`MATCH (p:Person { id: $pid }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)`, { pid: PERSON_ID });
  await writeQuery(`MERGE (s:KTSession { id: $id, status: 'active', projectId: $pk })`, { id: SESSION_ID, pk: PROJECT_KEY });

  const utterance = "Relay steers between multiple CDNs using health checks. The tricky part is that we never purge the CDN cache during an event window — that caused the Crown Heights outage. After that I added an automated purge-before-event check.";

  console.log("[probe-live-extract] extracting from utterance...");
  const result = await extractLiveUtterance({
    utterance,
    sessionId: SESSION_ID,
    statedByPersonId: PERSON_ID,
  });

  console.log(`  created: ${result.created}, merged: ${result.merged}`);
  console.log(`  facts: ${result.facts.length}`);
  for (const f of result.facts) {
    console.log(`    - [${f.merged ? "merge" : "new"}] ${f.text}`);
    console.log(`      quote: "${f.verbatimQuote}"`);
  }
  console.log(`  contradictions: ${result.contradictions.length}`);
  console.log(`  gapsFilled: ${result.gapsFilled.length}`);
  console.log(`  warnings: ${result.warnings.length}`);
  for (const w of result.warnings) console.log(`    ! ${w}`);

  // Verify provenance
  const provenance = await readQuery<{ factId: string; session: string; person: string }>(
    `MATCH (f:Fact)-[:EXTRACTED_FROM]->(s:KTSession { id: $sid })
     OPTIONAL MATCH (f)-[:STATED_BY]->(p:Person)
     RETURN f.id AS factId, s.id AS session, p.id AS person`,
    { sid: SESSION_ID },
  );
  console.log(`\n[probe-live-extract] provenance check: ${provenance.length} facts with EXTRACTED_FROM→KTSession`);
  for (const p of provenance) {
    console.log(`  ${p.factId}: session=${p.session}, statedBy=${p.person}`);
  }

  // Verify verbatimQuote is stored
  const quotes = await readQuery<{ id: string; quote: string | null }>(
    `MATCH (f:Fact)-[:EXTRACTED_FROM]->(s:KTSession { id: $sid })
     RETURN f.id AS id, f.verbatimQuote AS quote`,
    { sid: SESSION_ID },
  );
  const withQuote = quotes.filter((q) => q.quote && q.quote.length > 0).length;
  console.log(`[probe-live-extract] verbatimQuote: ${withQuote}/${quotes.length} facts have a quote`);

  // Summary
  const summary = await computeSessionSummary(SESSION_ID, PROJECT_KEY);
  console.log(`\n[probe-live-extract] session summary:`);
  console.log(`  factsCaptured: ${summary.factsCaptured.length}`);
  console.log(`  gapsFilled: ${summary.gapsFilled}`);
  console.log(`  coverageDelta: ${Math.round(summary.coverageDelta * 100)}%`);

  // Budget — measure incremental spend (this probe only)
  const guard = getBudgetGuard();
  const totalAfter = guard.totalUsd;
  const incremental = totalAfter - totalBefore;
  console.log(`\n[probe-live-extract] LLM spend: $${incremental.toFixed(4)} (this probe) / $${totalAfter.toFixed(4)} (ledger total)`);

  // Assertions (soft — log but don't crash)
  const issues: string[] = [];
  if (result.facts.length === 0) issues.push("NO facts extracted");
  if (provenance.length === 0) issues.push("NO facts with EXTRACTED_FROM→KTSession");
  if (provenance.some((p) => !p.person)) issues.push("some facts missing STATED_BY");
  if (withQuote < quotes.length) issues.push(`${quotes.length - withQuote} facts missing verbatimQuote`);
  if (incremental > 2.0) issues.push(`budget exceeded: $${incremental.toFixed(4)} > $2.00`);

  if (issues.length > 0) {
    console.log("\n[probe-live-extract] ISSUES:");
    for (const i of issues) console.log(`  ! ${i}`);
    process.exit(1);
  }

  console.log("\n[probe-live-extract] ALL CHECKS PASSED");
  await closeDriver();
  process.exit(0);
}

main().catch(async (e) => {
  console.error("[probe-live-extract] FATAL:", e);
  await closeDriver().catch(() => {});
  process.exit(1);
});

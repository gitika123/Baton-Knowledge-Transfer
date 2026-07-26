/**
 * Live probe for — refusal, escalation, routing.
 * Run via: npx tsx scripts/probe-refusal.ts
 * Requires the seeded world (run `npm run seed:reset -- --live` first).
 */
import { loadEnv } from "./_env";
loadEnv();

import { retrieveFacts } from "../src/lib/ask/retrieval";
import { composeAnswer } from "../src/lib/ask/composition";
import { computeConfidence } from "../src/lib/ask/confidence";
import { resolveRouting } from "../src/lib/ask/routing";
import { closeDriver } from "../src/lib/graph/neo4j";
import { _resetEmbedder } from "../src/lib/embed";
import { _resetConfigCache } from "../src/config";

interface ProbeResult {
  question: string;
  answerable: boolean;
  confidence: number;
  band: string;
  routedToName: string;
  ruleNumber: number;
  explanation: string;
  citations: Array<{ factId: string; author: string | null }>;
  relatedFacts: Array<{ factId: string; factText: string }>;
}

async function probeQuestion(question: string): Promise<ProbeResult> {
  const { facts, maxSim, meanTop3Sim } = await retrieveFacts(question);
  const composition = await composeAnswer(question, facts);
  const conf = computeConfidence({
    maxSim,
    meanTop3Sim,
    groundingScore: composition.groundingScore,
    answerable: composition.answerable,
  });

  const isRefusal = conf.band === "refused";

  // Derive entities from retrieved facts
  const retrievedEntities = facts
    .filter((f) => f.concerns && f.concerns.length > 0)
    .flatMap((f) => f.concerns)
    .map((c) => ({ id: c.id, name: c.name, kind: c.kind }));
  const seenIds = new Set<string>();
  const uniqueEntities = retrievedEntities.filter((e) => {
    if (seenIds.has(e.id)) return false;
    seenIds.add(e.id);
    return true;
  });

  const routing = await resolveRouting(question, "video-delivery", uniqueEntities);

  const factMap = new Map(facts.map((f) => [f.factId, f]));
  const validCitations = composition.citations.filter((id) => factMap.has(id));
  const citations = validCitations.map((id) => ({
    factId: id,
    author: factMap.get(id)!.author?.name ?? null,
  }));

  const relatedFacts = isRefusal ? facts.slice(0, 3).map((f) => ({ factId: f.factId, factText: f.factText })) : [];

  return {
    question,
    answerable: composition.answerable,
    confidence: conf.confidence,
    band: conf.band,
    routedToName: routing.routedToName ?? "Admin (triage)",
    ruleNumber: routing.ruleNumber,
    explanation: routing.explanation,
    citations,
    relatedFacts,
  };
}

async function main() {
  _resetConfigCache();
  _resetEmbedder();

  const questions = [
    // Q3 verbatim + 3 adversarial paraphrases
    "How do we handle CDN failover for Apple TV EU?",
    "should we switch CDNs?",
    "failover to backup CDN for Apple TV EU?",
    "rebuffering spike — CDN swap?",
    // Q4 verbatim
    "Why did we pick two regions for video delivery?",
    // Q1/Q2 regression checks
    "Can I make a change during the event window?",
    "How long does a full encode ladder take?",
  ];

  const results: ProbeResult[] = [];
  for (const q of questions) {
    console.log(`\n[probe] Q: ${q}`);
    try {
      const result = await probeQuestion(q);
      results.push(result);
      console.log(`  band: ${result.band} (confidence: ${result.confidence.toFixed(4)})`);
      console.log(`  answerable: ${result.answerable}`);
      console.log(`  routing: ${result.routedToName} (rule ${result.ruleNumber}) — ${result.explanation}`);
      console.log(`  citations: ${result.citations.length}`);
      for (const c of result.citations) {
        console.log(`    - ${c.author ?? "unknown"}: ${c.factId}`);
      }
      if (result.relatedFacts.length > 0) {
        console.log(`  relatedFacts: ${result.relatedFacts.length}`);
        for (const f of result.relatedFacts) {
          console.log(`    - ${f.factText.slice(0, 80)}`);
        }
      }
    } catch (e) {
      console.log(`  ERROR: ${(e as Error).message}`);
    }
  }

  // Assertions
  console.log("\n[probe] ASSERTIONS:");
  const q3Results = results.slice(0, 4);
  const q4Result = results[4];
  const q1Result = results[5];
  const q2Result = results[6];

  for (let i = 0; i < q3Results.length; i++) {
    const r = q3Results[i];
    const pass = r.band === "refused" && r.routedToName.includes("Marcus");
    console.log(`  Q3.${i + 1} refused + routed to Marcus: ${pass ? "PASS" : "FAIL"} (band=${r.band}, routedTo=${r.routedToName})`);
  }

  const q4Pass = q4Result.band === "refused" && q4Result.routedToName.includes("Marcus");
  console.log(`  Q4 refused + routed to Marcus: ${q4Pass ? "PASS" : "FAIL"} (band=${q4Result.band}, routedTo=${q4Result.routedToName})`);

  const q1Pass = q1Result.band !== "refused";
  console.log(`  Q1 still grounded (no regression): ${q1Pass ? "PASS" : "FAIL"} (band=${q1Result.band})`);

  const q2Pass = q2Result.band !== "refused";
  console.log(`  Q2 still grounded (no regression): ${q2Pass ? "PASS" : "FAIL"} (band=${q2Result.band})`);

  // τ-margin table
  console.log("\n[probe] τ-MARGIN TABLE (refused cluster vs grounded cluster):");
  console.log("Question | Band | Confidence | τ margin (conf - 0.70)");
  for (const r of results) {
    const margin = (r.confidence - 0.70).toFixed(4);
    console.log(`  ${r.question.slice(0, 50)} | ${r.band} | ${r.confidence.toFixed(4)} | ${margin}`);
  }

  await closeDriver();
}

main();

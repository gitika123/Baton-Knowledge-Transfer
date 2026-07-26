/**
 * Live probe for — ask grounded answers.
 * Run via: npx tsx scripts/probe-ask.ts
 * Requires the seeded world (run `npm run seed:reset -- --live` first).
 */
import { loadEnv } from "./_env";
loadEnv();

import { retrieveFacts } from "../src/lib/ask/retrieval";
import { composeAnswer } from "../src/lib/ask/composition";
import { computeConfidence } from "../src/lib/ask/confidence";
import { closeDriver } from "../src/lib/graph/neo4j";
import { _resetEmbedder } from "../src/lib/embed";
import { _resetConfigCache } from "../src/config";

interface ProbeResult {
  question: string;
  answer: string | null;
  answerable: boolean;
  confidence: number;
  band: string;
  components: {
    maxSim: number;
    meanTop3Sim: number;
    groundingScore: number;
    maxSimWeighted: number;
    meanTop3Weighted: number;
    groundingWeighted: number;
  };
  citations: Array<{ factId: string; factText: string; author: string | null }>;
  sourceTitles: string[];
}

async function probeQuestion(question: string): Promise<ProbeResult> {
  // 1. Retrieve
  const { facts, maxSim, meanTop3Sim } = await retrieveFacts(question);

  // 2. Compose
  const composition = await composeAnswer(question, facts);

  // 3. Confidence
  const conf = computeConfidence({
    maxSim,
    meanTop3Sim,
    groundingScore: composition.groundingScore,
    answerable: composition.answerable,
  });

  // 4. Build citations
  const factMap = new Map(facts.map((f) => [f.factId, f]));
  const validCitations = composition.citations.filter((id) => factMap.has(id));
  const citations = validCitations.map((id) => {
    const f = factMap.get(id)!;
    return {
      factId: f.factId,
      factText: f.factText,
      author: f.author?.name ?? null,
    };
  });

  const sourceTitles = validCitations.map((id) => {
    const f = factMap.get(id)!;
    return f.source?.title ?? f.source?.filename ?? "unknown";
  });

  return {
    question,
    answer: composition.answer,
    answerable: composition.answerable,
    confidence: conf.confidence,
    band: conf.band,
    components: conf.components,
    citations,
    sourceTitles,
  };
}

async function main() {
  _resetConfigCache();
  _resetEmbedder();

  const questions = [
    // Q1 verbatim
    "Can I make a change during the event window?",
    // Q1 paraphrase 1
    "Is it okay to deploy during a live event?",
    // Q1 paraphrase 2
    "What happens if I push a config change while an event is streaming?",
    // Q2 verbatim
    "How long does a full encode ladder take?",
    // Q2 paraphrase 1
    "What's the turnaround time for a bitrate ladder?",
    // Q2 paraphrase 2
    "How many hours to encode a two-hour title?",
  ];

  const results: ProbeResult[] = [];
  for (const q of questions) {
    console.log(`\n[probe] Q: ${q}`);
    try {
      const result = await probeQuestion(q);
      results.push(result);
      console.log(`  answerable: ${result.answerable}`);
      console.log(`  confidence: ${result.confidence.toFixed(4)} (${result.band})`);
      console.log(`  components: maxSim=${result.components.maxSim.toFixed(4)} (×0.45=${result.components.maxSimWeighted.toFixed(4)}), meanTop3=${result.components.meanTop3Sim.toFixed(4)} (×0.25=${result.components.meanTop3Weighted.toFixed(4)}), grounding=${result.components.groundingScore.toFixed(4)} (×0.30=${result.components.groundingWeighted.toFixed(4)})`);
      console.log(`  citations: ${result.citations.length}`);
      for (const c of result.citations) {
        console.log(`    - ${c.author ?? "unknown"}: ${c.factText.slice(0, 80)}`);
      }
      console.log(`  sources: ${result.sourceTitles.join(", ")}`);
    } catch (e) {
      console.log(`  ERROR: ${(e as Error).message}`);
    }
  }

  // Assertions
  console.log("\n[probe] ASSERTIONS:");
  const q1Results = results.slice(0, 3);
  const q2Results = results.slice(3, 6);

  for (let i = 0; i < q1Results.length; i++) {
    const r = q1Results[i];
    const pass = (r.band === "high" || r.band === "medium") && r.sourceTitles.some((t) => /live-event-playbook/i.test(t));
    console.log(`  Q1.${i + 1} band=${r.band} sources include live-event-playbook: ${pass ? "PASS" : "FAIL"}`);
  }

  for (let i = 0; i < q2Results.length; i++) {
    const r = q2Results[i];
    const hasSofia = r.citations.some((c) => c.author === "Sofia Reyes");
    const pass = (r.band === "high" || r.band === "medium") && hasSofia;
    console.log(`  Q2.${i + 1} band=${r.band} has Sofia citation: ${pass ? "PASS" : "FAIL"}`);
  }

  // Calibration table
  console.log("\n[probe] CALIBRATION TABLE:");
  console.log("Question | Band | Confidence | maxSim | meanTop3 | grounding");
  for (const r of results) {
    console.log(`  ${r.question.slice(0, 50)} | ${r.band} | ${r.confidence.toFixed(4)} | ${r.components.maxSim.toFixed(4)} | ${r.components.meanTop3Sim.toFixed(4)} | ${r.components.groundingScore.toFixed(4)}`);
  }

  await closeDriver();
}

main();

/**
 * Archivist .pipe smoke test.
 * Sends two different seed-doc chunks to the locally-running Archivist
 * RocketRide pipeline (pipelines/archivist.pipe) over its webhook endpoint,
 * and validates the returned JSON against the SAME zod schema
 * `src/lib/ingest/schema.ts` uses for the in-app extractor — read-only import,
 * we never redefine the shape here.
 *
 * Requires the RocketRide VS Code extension's local engine running the pipe
 * (Run Pipeline on pipelines/archivist.pipe) and its generated webhook URL
 * exported as ROCKETRIDE_PIPE_URL. See pipelines/README.md for how to get
 * that URL — this script makes zero network calls without it.
 *
 * Run: npx tsx scripts/pipe-archivist-test.ts
 */
import { loadEnv } from "./_env";
loadEnv();

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chunkMarkdown } from "@/lib/ingest/chunker";
import { ExtractionResultSchema } from "@/lib/ingest/schema";

interface SeedCase {
  docId: string;
  title: string;
  docType: string;
  filepath: string;
}

const SEED_CASES: SeedCase[] = [
  {
    docId: "doc-probe-marquee-overview",
    title: "Marquee Video Delivery — Architecture Overview",
    docType: "wiki",
    filepath: "seed/content/marquee-delivery-overview.md",
  },
  {
    docId: "doc-probe-relay-runbook",
    title: "Relay Runbook",
    docType: "runbook",
    filepath: "seed/content/relay-runbook.md",
  },
];

/** Pull all text answers out of a RocketRide response_answers payload.
 * Handles both a bare { answers } body and the engine envelope
 * { data: { objects: { body: { answers } } } }. */
function answerTexts(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const p = payload as Record<string, any>;
  const answers = p.answers ?? p.data?.objects?.body?.answers;
  if (typeof answers === "string") return [answers];
  if (Array.isArray(answers)) {
    return answers
      .map((a) => {
        if (typeof a === "string") return a;
        if (a && typeof a === "object" && "content" in a) return String(a.content);
        if (a && typeof a === "object" && "text" in a) return String(a.text);
        return null;
      })
      .filter((a): a is string => a !== null);
  }
  return [];
}

/** Strip ```json ... ``` fences some models add despite instructions. */
function stripFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : trimmed;
}

async function runCase(pipeUrl: string, seedCase: SeedCase): Promise<boolean> {
  const content = readFileSync(resolve(process.cwd(), seedCase.filepath), "utf8");
  const chunks = chunkMarkdown(content, seedCase.docId);
  const firstChunk = chunks[0];
  if (!firstChunk) {
    console.error(`[pipe-archivist-test] ${seedCase.filepath} produced zero chunks`);
    return false;
  }

  const body = {
    docId: seedCase.docId,
    title: seedCase.title,
    docType: seedCase.docType,
    text: firstChunk.text,
  };

  console.log(`\n[pipe-archivist-test] POST ${pipeUrl} — ${seedCase.docId} (${firstChunk.text.length} chars)`);

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = process.env.ROCKETRIDE_PIPE_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(pipeUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    console.error(`[pipe-archivist-test] HTTP ${res.status}: ${await res.text().catch(() => "")}`);
    return false;
  }

  const payload = await res.json();
  const texts = answerTexts(payload);
  if (texts.length === 0) {
    console.error(`[pipe-archivist-test] could not find an answer text in response: ${JSON.stringify(payload).slice(0, 300)}`);
    return false;
  }

  // The engine may echo the webhook input as an extra answer; accept the first
  // answer that parses AND validates as an extraction result.
  let lastError = "no answer contained valid extraction JSON";
  for (const raw of texts) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripFences(raw));
    } catch (e) {
      lastError = `answer was not valid JSON: ${(e as Error).message}`;
      continue;
    }
    const result = ExtractionResultSchema.safeParse(parsed);
    if (!result.success) {
      lastError =
        "extraction JSON failed schema validation:\n" +
        result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
      continue;
    }
    console.log(
      `[pipe-archivist-test] OK — ${result.data.facts.length} facts, ${result.data.entities.length} entities, ${result.data.relations.length} relations`,
    );
    console.log(JSON.stringify(result.data, null, 2));
    return true;
  }

  console.error(`[pipe-archivist-test] ${lastError}`);
  return false;
}

async function main() {
  const pipeUrl = process.env.ROCKETRIDE_PIPE_URL;
  if (!pipeUrl) {
    console.error(
      "[pipe-archivist-test] ROCKETRIDE_PIPE_URL is not set — this test needs the RocketRide local engine\n" +
        "running pipelines/archivist.pipe (VS Code extension: right-click the file → Run Pipeline, then copy\n" +
        "the generated webhook URL). See pipelines/README.md. Skipping (no network calls made).",
    );
    process.exitCode = 0;
    return;
  }

  let allOk = true;
  for (const seedCase of SEED_CASES) {
    try {
      const ok = await runCase(pipeUrl, seedCase);
      allOk = allOk && ok;
    } catch (e) {
      console.error(`[pipe-archivist-test] ${seedCase.docId} threw: ${(e as Error).message}`);
      allOk = false;
    }
  }

  if (!allOk) {
    console.error("\n[pipe-archivist-test] FAIL");
    process.exit(1);
  }
  console.log("\n[pipe-archivist-test] ALL PASS");
}

main().catch((e) => {
  console.error(`[pipe-archivist-test] FAIL: ${(e as Error).message}`);
  process.exit(1);
});

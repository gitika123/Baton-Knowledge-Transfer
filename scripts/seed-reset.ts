/**
 * Seed/reset command .
 * Idempotent: wipe graph + app tables → bootstrap schema → create personas/accounts
 * → ingest docs 1–5 through the REAL pipeline → register + ingest Sofia's transcript
 * as legacy session → run assertion queries → print summary.
 *
 * Usage: npm run seed:reset [-- --live]
 *   --live  Use real LLM extraction (default: fake fixtures)
 */
import { loadEnv } from "./_env";
loadEnv();

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { wipeGraph, bootstrapSchema, closeDriver, readQuery, writeQuery, INVARIANT_CYPHER, createFact } from "@/lib/graph";
import { ingestDocument } from "@/lib/ingest/pipeline";
import { chunkTranscript } from "@/lib/ingest/transcript-chunker";
import { buildExtractionMessages } from "@/lib/ingest/extractor-prompt";
import { ExtractionResultSchema } from "@/lib/ingest/schema";
import { refreshGaps } from "@/lib/ingest/gap-seeding";
import { getLlmClient, installFakeFixtures, _resetLlmClient } from "@/lib/llm";
import { _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache, getConfig } from "@/config";
import { SEED_DOCS } from "../seed/manifest";
import { PERSONAS } from "../seed/personas";
import { getAppData } from "@/lib/appdata/port";
import { signSession } from "@/lib/auth/session";

interface FakeFixtureSet {
  extract: string[];
}

function loadFakeFixtures(): FakeFixtureSet {
  // Load deterministic fake fixtures for each doc
  const fixtures: Record<string, string[]> = {};

  // Generic fixture for wiki/runbook/policy/issues docs
  const genericExtraction = JSON.stringify({
    facts: [
      {
        text: "Relay is the multi-CDN routing layer",
        verbatimQuote: "Relay is the multi-CDN routing layer",
        confidence: 0.95,
        concerns: [{ name: "Relay", kind: "System" }],
      },
      {
        text: "Marcus Webb owns Relay",
        verbatimQuote: "Marcus Webb owns Relay",
        confidence: 0.9,
        concerns: [
          { name: "Marcus Webb", kind: "Person" },
          { name: "Relay", kind: "System" },
        ],
      },
      {
        text: "Marcus Webb owns Showrunner",
        verbatimQuote: "he owns both Relay and Showrunner",
        confidence: 0.9,
        concerns: [
          { name: "Marcus Webb", kind: "Person" },
          { name: "Showrunner", kind: "System" },
        ],
      },
      {
        text: "Showrunner provisions redundant encoder fleets in two regions for every live event",
        verbatimQuote: "Showrunner provisions redundant encoder fleets in two regions for every live event",
        confidence: 0.95,
        concerns: [{ name: "Showrunner", kind: "System" }],
      },
      {
        text: "The manifest service assembles per-viewer streams",
        verbatimQuote: "the manifest service can later assemble into a per-viewer stream",
        confidence: 0.85,
        concerns: [{ name: "Manifest Service", kind: "System" }],
      },
      {
        text: "Never purge CDN caches during a live event without coordination",
        verbatimQuote: "Never purge CDN caches during a live event without coordination",
        confidence: 0.9,
        concerns: [{ name: "Relay", kind: "System" }],
      },
    ],
    entities: [
      { name: "Relay", kind: "System" },
      { name: "Showrunner", kind: "System" },
      { name: "Marcus Webb", kind: "Person" },
      { name: "Manifest Service", kind: "System" },
    ],
    relations: [
      { subject: "Marcus Webb", type: "OWNS", object: "Relay" },
      { subject: "Marcus Webb", type: "OWNS", object: "Showrunner" },
    ],
    contradictions: [],
  });

  // Transcript fixture — Sofia's facts
  const transcriptExtraction = JSON.stringify({
    facts: [
      {
        text: "Forge is a ladder factory that takes a mezzanine and produces a stack of encodes",
        verbatimQuote: "Forge is a ladder factory. You hand it a mezzanine, it hands you back a stack of encodes",
        confidence: 0.95,
        concerns: [{ name: "Forge", kind: "System" }],
      },
      {
        text: "A full bitrate ladder for a two-hour title takes about nine hours end to end",
        verbatimQuote: "A full bitrate ladder for a two-hour title takes about nine hours end to end",
        confidence: 0.95,
        concerns: [{ name: "Forge", kind: "System" }],
      },
      {
        text: "The expedite queue preempts every other job and is reserved for day-of-air fixes",
        verbatimQuote: "The expedite queue preempts every other job, so it's reserved for day-of-air fixes",
        confidence: 0.9,
        concerns: [{ name: "Forge", kind: "System" }],
      },
      {
        text: "Partial ladders are Forge working as intended, not an incident",
        verbatimQuote: "It's Forge working as intended",
        confidence: 0.85,
        concerns: [{ name: "Forge", kind: "System" }],
      },
      {
        text: "The conditioning stage normalizes audio loudness, fixes color space, and aligns subtitle timing",
        verbatimQuote: "normalizing audio loudness, fixing color space, and the subtitle timing",
        confidence: 0.9,
        concerns: [{ name: "Forge", kind: "System" }],
      },
      {
        text: "Sofia Reyes built Forge from nothing",
        verbatimQuote: "I built Forge from nothing",
        confidence: 0.95,
        concerns: [
          { name: "Sofia Reyes", kind: "Person" },
          { name: "Forge", kind: "System" },
        ],
      },
      {
        text: "Every expedite run is logged and reviewed in the weekly ops review",
        verbatimQuote: "Every expedite run is logged — title, reason, operator — and reviewed in the weekly ops review",
        confidence: 0.9,
        concerns: [{ name: "Forge", kind: "System" }],
      },
      {
        text: "The publish-before-validate override exists because partners miss deadlines",
        verbatimQuote: "That exists because partners miss deadlines",
        confidence: 0.85,
        concerns: [{ name: "Forge", kind: "System" }],
      },
    ],
    entities: [
      { name: "Forge", kind: "System" },
      { name: "Sofia Reyes", kind: "Person" },
    ],
    relations: [
      { subject: "Sofia Reyes", type: "BUILT", object: "Forge" },
    ],
    contradictions: [],
  });

  // Assign fixtures per doc type
  for (const doc of SEED_DOCS) {
    if (doc.docType === "transcript") {
      fixtures[doc.filename] = [transcriptExtraction, transcriptExtraction];
    } else {
      fixtures[doc.filename] = [genericExtraction, genericExtraction];
    }
  }

  // Flatten into a single extract array keyed by doc filename
  // The fake adapter cycles through the extract array
  const allFixtures: string[] = [];
  for (const doc of SEED_DOCS) {
    allFixtures.push(...(fixtures[doc.filename] ?? [genericExtraction]));
  }
  return { extract: allFixtures };
}

async function createPersonasAndAccounts() {
  const appdata = await getAppData();
  const cfg = getConfig();

  for (const persona of PERSONAS) {
    // Create Person node in graph
    const personId = `person-${persona.name.toLowerCase().replace(/\s+/g, "-")}`;
    await writeQuery(
      `MERGE (p:Person { id: $id })
       SET p.name = $name, p.status = $status, p.title = $title`,
      { id: personId, name: persona.name, status: persona.status, title: persona.title },
    );

    // If persona has an account, create profile in appdata
    if (persona.hasAccount && persona.email) {
      const userId = persona.email.split("@")[0];
      (appdata as any).getDb().prepare(
        `INSERT OR REPLACE INTO profiles (user_id, email, name, role, avatar_url, departure_date, graph_person_id)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`,
      ).run(userId, persona.email, persona.name, persona.role, persona.departureDate ?? null, personId);
    }
  }
}

async function registerLegacySession(
  giverName: string,
  heldAt: string,
  docId: string,
  docTitle: string,
): Promise<string> {
  const sessionId = `kts-legacy-${giverName.toLowerCase().replace(/\s+/g, "-")}`;
  const appdata = await getAppData();

  // Create KTSession node in graph
  await writeQuery(
    `MERGE (s:KTSession { id: $id })
     SET s.kind = 'legacy', s.status = 'processed', s.heldAt = datetime($heldAt),
         s.giverName = $giverName, s.title = $title`,
    { id: sessionId, heldAt, giverName, title: docTitle },
  );

  // Link session to project
  await writeQuery(
    `MATCH (s:KTSession { id: $sessionId }), (p:Project { id: $projectId })
     MERGE (s)-[:BELONGS_TO]->(p)`,
    { sessionId, projectId: "video-delivery" },
  );

  // Link the transcript document to the session
  await writeQuery(
    `MATCH (s:KTSession { id: $sessionId }), (d:Document { id: $docId })
     MERGE (d)-[:RECORDED_IN]->(s)`,
    { sessionId, docId },
  );

  // Link the giver Person to the session
  const giverPersonId = `person-${giverName.toLowerCase().replace(/\s+/g, "-")}`;
  await writeQuery(
    `MATCH (s:KTSession { id: $sessionId }), (p:Person { id: $personId })
     MERGE (s)-[:GIVEN_BY]->(p)`,
    { sessionId, personId: giverPersonId },
  );

  // Create kt_sessions row in appdata
  (appdata as any).getDb().prepare(
    `INSERT OR REPLACE INTO kt_sessions (id, title, kind, status, giver_user_id, project_key, held_at, graph_session_id)
     VALUES (?, ?, 'legacy', 'processed', ?, ?, ?, ?)`,
  ).run(sessionId, docTitle, giverPersonId, "video-delivery", heldAt, sessionId);

  return sessionId;
}

async function ingestTranscriptWithAttribution(
  content: string,
  filename: string,
  docId: string,
  giverName: string,
  sessionId: string,
  useLive: boolean,
): Promise<number> {
  const llm = getLlmClient();
  const chunks = chunkTranscript(content, docId);
  const giverPersonId = `person-${giverName.toLowerCase().replace(/\s+/g, "-")}`;
  let factCount = 0;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    let extraction;
    try {
      if (useLive) {
        const messages = buildExtractionMessages(chunk.text, chunk.breadcrumb);
        const result = await llm.extractJson({
          system: "",
          user: messages.map((m) => `${m.role}: ${m.content}`).join("\n\n"),
          schema: ExtractionResultSchema as unknown as import("zod").ZodSchema<unknown>,
          tag: "extract",
          maxTokens: 4096,
        });
        extraction = result.data as unknown as import("@/lib/ingest/schema").ExtractionResult;
      } else {
        // Use fake fixture
        const fixtures = loadFakeFixtures();
        const fixtureJson = fixtures.extract[fixtures.extract.length - 1] ?? fixtures.extract[0];
        extraction = JSON.parse(fixtureJson) as import("@/lib/ingest/schema").ExtractionResult;
      }
    } catch {
      continue;
    }

    // For each fact, determine if it was stated by the giver
    // In transcript mode, facts from the giver's turns get STATED_BY
    // Match by first name (transcript uses "Sofia" not "Sofia Reyes")
    const giverFirstName = giverName.split(" ")[0].toLowerCase();
    const giverTurns = chunk.turns.filter((t) => t.speaker.toLowerCase().includes(giverFirstName));
    const isGiverChunk = giverTurns.length > 0;

    for (const entity of extraction.entities) {
      const normName = entity.name.toLowerCase().replace(/\s+/g, " ").trim();
      const entityId = `${entity.kind.toLowerCase()}-${normName.replace(/\s+/g, "-")}`;
      await writeQuery(
        `MERGE (n:${entity.kind} { id: $id }) SET n.name = $name`,
        { id: entityId, name: entity.name },
      );
    }

    for (const rel of extraction.relations) {
      const subjId = `person-${rel.subject.toLowerCase().replace(/\s+/g, "-")}`;
      const objNorm = rel.object.toLowerCase().replace(/\s+/g, " ").trim();
      const objId = `system-${objNorm.replace(/\s+/g, "-")}`;
      const relType = rel.type.toUpperCase().replace(/\s+/g, "_");
      await writeQuery(
        `MATCH (s { id: $subjId }), (o { id: $objId })
         MERGE (s)-[:${relType}]->(o)`,
        { subjId, objId },
      );
    }

    for (const fact of extraction.facts) {
      const { embedOne } = await import("@/lib/embed");
      const factEmb = await embedOne(fact.text);
      const factId = `fact-t-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const concernsInput = fact.concerns.map((c) => {
        const normName = c.name.toLowerCase().replace(/\s+/g, " ").trim();
        const entityId = `${c.kind.toLowerCase()}-${normName.replace(/\s+/g, "-")}`;
        return { label: c.kind, id: entityId };
      });

      try {
        await createFact({
          factId,
          text: fact.text,
          concerns: concernsInput,
          extractedFrom: { docId },
          statedBy: isGiverChunk ? { personId: giverPersonId } : undefined,
          embedding: factEmb,
          source: filename,
          confidence: fact.confidence,
        });
        factCount++;
      } catch (e) {
        console.error(`  fact upsert failed: ${(e as Error).message}`);
      }
    }
  }

  return factCount;
}

async function main() {
  const useLive = process.argv.includes("--live");
  // --except <filename> skips ingesting the named document (for Act-1 live-drop setup)
  const exceptIdx = process.argv.indexOf("--except");
  const exceptDoc = exceptIdx !== -1 ? process.argv[exceptIdx + 1] : null;
  console.log(`[seed:reset] starting (${useLive ? "LIVE" : "fake"} LLM)${exceptDoc ? `, except=${exceptDoc}` : ""}...`);

  _resetConfigCache();
  _resetEmbedder();
  _resetLlmClient();

  if (!useLive) {
    installFakeFixtures(loadFakeFixtures() as unknown as Record<string, string[]>);
  }

  // 1. Wipe graph + app tables
  // seed:reset RESTORES the demo world, so it may bypass the demo lock; it
  // re-arms the lock after seeding if one was present.
  console.log("[seed:reset] wiping graph...");
  const hadLock =
    (await readQuery<{ c: number }>("MATCH (l:DemoLock) RETURN count(l) AS c"))[0]?.c > 0;
  process.env.DEMO_LOCK_OVERRIDE = "1";
  await wipeGraph();

  const appdata = await getAppData();
  for (const table of ["profiles", "kt_sessions", "session_members", "documents", "questions", "notifications", "transcript_turns"]) {
    (appdata as any).getDb().exec(`DELETE FROM ${table}`);
  }

  // 2. Bootstrap schema
  console.log("[seed:reset] bootstrapping schema...");
  await bootstrapSchema();

  // 3. Create personas + accounts
  console.log("[seed:reset] creating personas + accounts...");
  await createPersonasAndAccounts();

  // 4. Ingest docs 1–5 (non-transcript)
  let totalFacts = 0;
  let totalEntities = 0;
  for (const doc of SEED_DOCS) {
    if (doc.docType === "transcript") continue;
    if (exceptDoc && doc.filename === exceptDoc) {
      console.log(`[seed:reset] SKIPPING ${doc.filename} (--except)`);
      continue;
    }
    console.log(`[seed:reset] ingesting ${doc.filename}...`);
    const content = readFileSync(doc.path, "utf8");
    const result = await ingestDocument(content, doc.filename, doc.projectKey);
    totalFacts += result.factCount;
    totalEntities += result.entityCount;
    console.log(`  → ${result.factCount} facts, ${result.entityCount} entities`);

    // Register document in appdata
    const docId = `doc-${createHash("sha256").update(content).digest("hex").slice(0, 12)}`;
    (appdata as any).getDb().prepare(
      `INSERT OR REPLACE INTO documents (id, title, doc_type, project_key, storage_key, ingest_status, graph_document_id)
       VALUES (?, ?, ?, ?, ?, 'done', ?)`,
    ).run(docId, doc.title, doc.docType, doc.projectKey, doc.filename, docId);

    // Refresh gaps after each doc
    await refreshGaps(doc.projectKey);
  }

  // 5. Register + ingest Sofia's transcript as legacy session
  const transcriptDoc = SEED_DOCS.find((d: typeof SEED_DOCS[number]) => d.docType === "transcript")!;
  if (exceptDoc && transcriptDoc.filename === exceptDoc) {
    console.log(`[seed:reset] SKIPPING transcript ${transcriptDoc.filename} (--except)`);
  } else {
  console.log(`[seed:reset] ingesting transcript: ${transcriptDoc.filename}...`);
  const transcriptContent = readFileSync(transcriptDoc.path, "utf8");
  const transcriptDocId = `doc-${createHash("sha256").update(transcriptContent).digest("hex").slice(0, 12)}`;

  // Create Document node for transcript
  await writeQuery(
    `MERGE (d:Document { id: $id })
     SET d.filename = $filename, d.docType = 'transcript', d.status = 'done',
         d.projectId = $projectId, d.title = $title`,
    { id: transcriptDocId, filename: transcriptDoc.filename, projectId: transcriptDoc.projectKey, title: transcriptDoc.title },
  );

  // Register legacy session
  const sessionId = await registerLegacySession(
    transcriptDoc.legacyGiverName!,
    transcriptDoc.legacyHeldAt!,
    transcriptDocId,
    transcriptDoc.title,
  );

  // Ingest transcript with attribution
  const transcriptFacts = await ingestTranscriptWithAttribution(
    transcriptContent,
    transcriptDoc.filename,
    transcriptDocId,
    transcriptDoc.legacyGiverName!,
    sessionId,
    useLive,
  );
  totalFacts += transcriptFacts;
  console.log(`  → ${transcriptFacts} facts (attributed to Sofia)`);

  // Register transcript document in appdata
  (appdata as any).getDb().prepare(
    `INSERT OR REPLACE INTO documents (id, title, doc_type, project_key, storage_key, ingest_status, graph_document_id)
     VALUES (?, ?, 'transcript', ?, ?, 'done', ?)`,
  ).run(transcriptDocId, transcriptDoc.title, transcriptDoc.projectKey, transcriptDoc.filename, transcriptDocId);
  } // end else (transcript not excepted)

  // 6. Final gap refresh
  console.log("[seed:reset] refreshing gaps...");
  const gaps = await refreshGaps("video-delivery");

  // 7. Assertion queries + summary
  const violations = await readQuery<{ factId: string }>(INVARIANT_CYPHER);
  const entityCount = await readQuery<{ count: number }>("MATCH (n) WHERE n:Person OR n:System OR n:Project RETURN count(n) AS count");
  const personCount = await readQuery<{ count: number }>("MATCH (p:Person) RETURN count(p) AS count");
  const docCount = await readQuery<{ count: number }>("MATCH (d:Document) RETURN count(d) AS count");
  const gapCount = await readQuery<{ count: number }>("MATCH (g:Gap) RETURN count(g) AS count");
  const factCountRow = await readQuery<{ count: number }>("MATCH (f:Fact) RETURN count(f) AS count");

  // Check Sofia
  const sofia = await readQuery<{ name: string; status: string }>(
    "MATCH (p:Person { name: 'Sofia Reyes' }) RETURN p.name AS name, p.status AS status",
  );
  const sofiaStatedBy = await readQuery<{ count: number }>(
    "MATCH (f:Fact)-[:STATED_BY]->(p:Person { name: 'Sofia Reyes' }) RETURN count(f) AS count",
  );

  // Check Marcus OWNS Relay + Showrunner
  const ownsRelay = await readQuery("MATCH (p:Person { name: 'Marcus Webb' })-[:OWNS]->(s:System { name: 'Relay' }) RETURN p.name");
  const ownsShowrunner = await readQuery("MATCH (p:Person { name: 'Marcus Webb' })-[:OWNS]->(s:System { name: 'Showrunner' }) RETURN p.name");

  // Check Q2 fact (nine-hour ladder)
  const q2Fact = await readQuery<{ factId: string; text: string }>(
    "MATCH (f:Fact) WHERE f.text =~ '(?i).*nine hours.*' RETURN f.id AS factId, f.text AS text LIMIT 1",
  );

  const summary = {
    docs: docCount[0]?.count ?? 0,
    facts: factCountRow[0]?.count ?? 0,
    entities: entityCount[0]?.count ?? 0,
    gaps: gapCount[0]?.count ?? 0,
    persons: personCount[0]?.count ?? 0,
    violations: violations.length,
    sofiaStatus: sofia[0]?.status ?? "not found",
    sofiaStatedByFacts: sofiaStatedBy[0]?.count ?? 0,
    ownsRelay: ownsRelay.length > 0,
    ownsShowrunner: ownsShowrunner.length > 0,
    q2FactPresent: q2Fact.length > 0,
    q2FactText: q2Fact[0]?.text ?? null,
  };

  console.log("\n[seed:reset] SUMMARY:");
  console.log(JSON.stringify(summary, null, 2));

  // Demo dressing: upcoming sessions for Marcus + queued junior questions.
  // IMPORTANT: look up real user_ids by email rather than hardcoding the
  // seed.ts UUID scheme — upsertProfile() upserts by email and never
  // overwrites an existing row's user_id, so if profiles were ever created
  // under a different id scheme (e.g. plain "marcus"/"jamie" slugs from an
  // earlier login), those are the real, permanent ids. Hardcoding the UUIDs
  // silently orphans every row this block creates.
  const db = (appdata as any).getDb();
  const idByEmail = (email: string): string => {
    const row = db.prepare(`SELECT user_id FROM profiles WHERE email = ?`).get(email) as { user_id: string } | undefined;
    if (!row) throw new Error(`[seed:reset] no profile found for ${email} — run seedProfiles first`);
    return row.user_id;
  };
  const MARCUS_ID = idByEmail("marcus@marquee.demo");
  const JAMIE_ID = idByEmail("jamie@marquee.demo");
  const ALEX_ID = idByEmail("alex@marquee.demo");
  const now = new Date();
  const inDays = (d: number) => new Date(now.getTime() + d * 86400_000).toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO kt_sessions (id, title, kind, status, giver_user_id, project_key, held_at, graph_session_id)
     VALUES (?, ?, 'live', 'scheduled', ?, 'video-delivery', ?, NULL)`,
  ).run("kts-relay-deepdive", "Relay & CDN routing — deep-dive", MARCUS_ID, inDays(1));
  db.prepare(
    `INSERT OR REPLACE INTO kt_sessions (id, title, kind, status, giver_user_id, project_key, held_at, graph_session_id)
     VALUES (?, ?, 'live', 'scheduled', ?, 'video-delivery', ?, NULL)`,
  ).run("kts-fightnight", "Fight Night readiness review", MARCUS_ID, inDays(3));
  const qInsert = db.prepare(
    `INSERT OR REPLACE INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at)
     VALUES (?, ?, ?, ?, 'queued', ?)`,
  );
  qInsert.run(
    "q-seed-1",
    "Does Relay's failover cover the Apple TV EU path, or do we need a manual override during Fight Night?",
    JAMIE_ID, MARCUS_ID, inDays(-1),
  );
  qInsert.run(
    "q-seed-2",
    "Who approves emergency config changes during a live event window when you're gone?",
    JAMIE_ID, MARCUS_ID, inDays(-0.5),
  );
  qInsert.run(
    "q-seed-3",
    "Is there a runbook for draining a bad CDN edge pool mid-stream?",
    ALEX_ID, MARCUS_ID, inDays(-0.2),
  );
  console.log("[seed:reset] demo dressing: 2 upcoming sessions + 3 queued questions for Marcus");

  if (hadLock) {
    await writeQuery(
      "MERGE (l:DemoLock { id: 'demo-lock' }) SET l.setBy = 'seed:reset (re-armed)', l.reason = 'demo prep', l.at = datetime()",
    );
    console.log("[seed:reset] demo lock re-armed");
  }

  await closeDriver();
  console.log("[seed:reset] done ✓");
}

main().catch((e) => {
  console.error(`[seed:reset] FAIL: ${(e as Error).message}`);
  console.error((e as Error).stack);
  process.exit(1);
});

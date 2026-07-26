/**
 * Meeting-bot transcript ingest (— "Baton attends the exit interview").
 *
 * Sends a Butterbase AI Meetings bot into a Google Meet/Zoom/Teams call, polls
 * until the transcript is ready, downloads + normalizes it to our
 * speaker-labelled transcript format, saves it as an artifact, and POSTs it
 * into the existing `/api/ingest` route as a `transcript` document.
 *
 * REST shapes below are verified against
 * the Butterbase platform docs ("Core Concepts / AI
 * Meetings" + "API Reference / AI Meetings API") — not guessed.
 *
 * Usage:
 *   npx tsx scripts/meeting-bot-ingest.ts <meet-url> [--yes] [--dry] [--minutes N]
 *
 *   --dry       Dry-run: prints the plan and a cost estimate computed locally
 *               from the documented per-minute pricing, makes ZERO network
 *               calls. Safe to run with no .env at all.
 *   --yes       Required to actually spawn a bot (budget guard) — without it,
 *               the script fetches the live cost estimate, prints it, and
 *               exits without spending anything.
 *   --minutes N Assumed call length used ONLY for the pre-flight cost
 *               estimate (default 30). Does not cap the actual bot session.
 *
 * Env:
 *   BUTTERBASE_API_URL / BUTTERBASE_API_KEY   (required, live mode — already
 *                                              in .env from)
 *   INGEST_API_URL                            (default http://localhost:3000)
 *   MEETING_INGEST_EMAIL                      (default admin@marquee.demo —
 *                                              /api/ingest is admin-only)
 *   DEMO_SHARED_PASSWORD                      (already in .env — used to log
 *                                              in as MEETING_INGEST_EMAIL)
 *   MEETING_INGEST_PROJECT_KEY                (default video-delivery)
 */
import { loadEnv } from "./_env";
loadEnv();

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

interface MeetingBot {
  id: string;
  status: "joining" | "waiting_room" | "in_call" | "recording" | "ended" | "done" | "fatal";
  startedAt: string | null;
  completedAt: string | null;
  durationSeconds: number | null;
  recordingUrl: string | null;
  transcriptUrl: string | null;
  botName: string;
  metadata: Record<string, string>;
}

const POLL_INTERVAL_MS = 20_000;
const POLL_TIMEOUT_MS = 30 * 60 * 1000;

function parseArgs(argv: string[]) {
  const positional = argv.filter((a) => !a.startsWith("--"));
  const flags = new Set(argv.filter((a) => a.startsWith("--") && !a.includes("=")));
  const minutesArg = argv.find((a) => a.startsWith("--minutes="));
  return {
    meetingUrl: positional[0],
    dry: flags.has("--dry"),
    yes: flags.has("--yes"),
    minutes: minutesArg ? Number(minutesArg.split("=")[1]) : 30,
  };
}

function localCostEstimate(minutes: number): number {
  // Mirrors the documented pricing (Core Concepts / AI Meetings):
  // recording $0.50/hr, transcription $0.15/hr. We run recording:false, so
  // only the transcription rate applies here.
  const hours = minutes / 60;
  return Math.round(hours * 0.15 * 100) / 100;
}

function sleep(ms: number): Promise<void> {
  return new Promise((res) => setTimeout(res, ms));
}

/**
 * Best-effort normalization of a downloaded transcript into our
 * `**Speaker:** text` line format (matches `src/lib/ingest/transcript-chunker.ts`'s
 * `parseTranscript`). The exact JSON shape behind a live `transcriptUrl` isn't
 * documented in the cached Butterbase docs (only that one exists per bot) —
 * this handles the common speaker-segmented-JSON shape and falls back to
 * treating the payload as plain text. TODO (live): confirm the real shape
 * against an actual `transcriptUrl` response.
 */
export function normalizeTranscript(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON — treat as already-plain-text prose from the call.
    return `**Meeting Transcript:** ${raw.trim()}`;
  }

  const segments = Array.isArray(parsed) ? parsed : (parsed as { segments?: unknown[] })?.segments;
  if (!Array.isArray(segments) || segments.length === 0) {
    return `**Meeting Transcript:** ${raw.trim()}`;
  }

  const lines: string[] = [];
  let currentSpeaker: string | null = null;
  let currentText: string[] = [];

  const flush = () => {
    if (currentSpeaker && currentText.length > 0) {
      lines.push(`**${currentSpeaker}:** ${currentText.join(" ").trim()}`);
    }
    currentText = [];
  };

  for (const seg of segments as Array<Record<string, unknown>>) {
    const speaker =
      (seg.speaker as string | undefined) ??
      (seg.speaker_name as string | undefined) ??
      ((seg.participant as Record<string, unknown> | undefined)?.name as string | undefined) ??
      (seg.name as string | undefined) ??
      "Unknown speaker";

    let text = (seg.text as string | undefined) ?? (seg.transcript as string | undefined);
    if (!text && Array.isArray(seg.words)) {
      text = (seg.words as Array<Record<string, unknown>>)
        .map((w) => (w.text as string | undefined) ?? "")
        .join(" ")
        .trim();
    }
    if (!text) continue;

    if (speaker !== currentSpeaker) {
      flush();
      currentSpeaker = speaker;
    }
    currentText.push(text);
  }
  flush();

  return lines.length > 0 ? lines.join("\n\n") : `**Meeting Transcript:** ${raw.trim()}`;
}

async function bbFetch<T>(path: string, apiUrl: string, apiKey: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Butterbase AI Meetings ${init.method ?? "GET"} ${path} -> ${res.status}: ${body}`);
  }
  return res.json() as Promise<T>;
}

async function main() {
  const { meetingUrl, dry, yes, minutes } = parseArgs(process.argv.slice(2));

  if (dry) {
    console.log("[meeting-bot-ingest] DRY RUN — no network calls will be made.");
    console.log(`[meeting-bot-ingest] Would start a bot on: ${meetingUrl ?? "<no meet-url given>"}`);
    console.log(`[meeting-bot-ingest] botName: "Baton Notetaker", transcript: true, recording: false`);
    console.log(`[meeting-bot-ingest] Local cost estimate for ${minutes} min (transcription only, recording:false): $${localCostEstimate(minutes).toFixed(2)}`);
    console.log(`[meeting-bot-ingest] Would poll GET .../ai/meetings/{id} every ${POLL_INTERVAL_MS / 1000}s (timeout ${POLL_TIMEOUT_MS / 60000}min).`);
    console.log(`[meeting-bot-ingest] Would save transcript to artifacts/meetings/<id>.txt and POST it to \${INGEST_API_URL}/api/ingest as doc_type=transcript.`);
    return;
  }

  if (!meetingUrl) {
    console.error("[meeting-bot-ingest] Usage: npx tsx scripts/meeting-bot-ingest.ts <meet-url> [--yes] [--dry] [--minutes N]");
    process.exit(1);
  }

  const apiUrl = process.env.BUTTERBASE_API_URL;
  const apiKey = process.env.BUTTERBASE_API_KEY;
  if (!apiUrl || !apiKey) {
    console.error("[meeting-bot-ingest] BUTTERBASE_API_URL / BUTTERBASE_API_KEY must be set in .env for live mode (or use --dry).");
    process.exit(1);
  }

  // Cost estimate + budget guard — always shown, never skipped.
  const estimate = await bbFetch<{ usd: number }>(
    `/ai/meetings/_estimate?durationMinutes=${minutes}&transcript=true`,
    apiUrl,
    apiKey,
  );
  console.log(`[meeting-bot-ingest] Cost estimate for a ${minutes}-minute call (transcript only, recording disabled): $${estimate.usd.toFixed(2)}`);

  if (!yes) {
    console.log("[meeting-bot-ingest] Re-run with --yes to actually start the bot. No bot started, nothing spent.");
    return;
  }

  console.log(`[meeting-bot-ingest] Spawning bot on ${meetingUrl} ...`);
  const bot = await bbFetch<MeetingBot>(`/ai/meetings`, apiUrl, apiKey, {
    method: "POST",
    body: JSON.stringify({
      meetingUrl,
      transcript: true,
      recording: false, // cheaper, per this issue's spec
      botName: "Baton Notetaker",
    }),
  });
  console.log(`[meeting-bot-ingest] Bot ${bot.id} status=${bot.status}`);

  // Poll until done/fatal or timeout.
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let current = bot;
  while (current.status !== "done" && current.status !== "fatal") {
    if (Date.now() > deadline) {
      console.error(`[meeting-bot-ingest] Timed out after ${POLL_TIMEOUT_MS / 60000} minutes waiting for the bot (last status: ${current.status}).`);
      process.exit(1);
    }
    await sleep(POLL_INTERVAL_MS);
    current = await bbFetch<MeetingBot>(`/ai/meetings/${bot.id}`, apiUrl, apiKey);
    console.log(`[meeting-bot-ingest] Bot ${current.id} status=${current.status}`);
  }

  if (current.status === "fatal" || !current.transcriptUrl) {
    console.error(`[meeting-bot-ingest] Bot ended without a transcript (status=${current.status}).`);
    process.exit(1);
  }

  console.log(`[meeting-bot-ingest] Downloading transcript from ${current.transcriptUrl} ...`);
  const transcriptRes = await fetch(current.transcriptUrl);
  if (!transcriptRes.ok) {
    console.error(`[meeting-bot-ingest] Transcript download failed: HTTP ${transcriptRes.status}`);
    process.exit(1);
  }
  const rawTranscript = await transcriptRes.text();
  const normalized = normalizeTranscript(rawTranscript);

  const artifactsDir = resolve(process.cwd(), "artifacts/meetings");
  mkdirSync(artifactsDir, { recursive: true });
  const artifactPath = resolve(artifactsDir, `${bot.id}.txt`);
  writeFileSync(artifactPath, normalized, "utf8");
  console.log(`[meeting-bot-ingest] Saved normalized transcript to ${artifactPath}`);

  // Log in as an admin persona (POST /api/ingest is admin-only) and forward
  // the session cookie to the ingest call.
  const ingestApiUrl = process.env.INGEST_API_URL ?? "http://localhost:3000";
  const email = process.env.MEETING_INGEST_EMAIL ?? "admin@marquee.demo";
  const password = process.env.DEMO_SHARED_PASSWORD;
  if (!password) {
    console.error("[meeting-bot-ingest] DEMO_SHARED_PASSWORD must be set to log in and reach /api/ingest.");
    process.exit(1);
  }

  console.log(`[meeting-bot-ingest] Logging in as ${email} at ${ingestApiUrl} ...`);
  const loginRes = await fetch(`${ingestApiUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!loginRes.ok) {
    console.error(`[meeting-bot-ingest] Login failed: HTTP ${loginRes.status} ${await loginRes.text().catch(() => "")}`);
    process.exit(1);
  }
  const sessionCookie = loginRes.headers.get("set-cookie");
  if (!sessionCookie) {
    console.error("[meeting-bot-ingest] Login succeeded but no session cookie was returned.");
    process.exit(1);
  }

  const projectKey = process.env.MEETING_INGEST_PROJECT_KEY ?? "video-delivery";
  const form = new FormData();
  form.append("file", new Blob([normalized], { type: "text/plain" }), "Exit interview (live meeting).txt");
  form.append("projectId", projectKey);

  console.log(`[meeting-bot-ingest] POSTing to ${ingestApiUrl}/api/ingest ...`);
  const ingestRes = await fetch(`${ingestApiUrl}/api/ingest`, {
    method: "POST",
    headers: { Cookie: sessionCookie.split(";")[0] },
    body: form,
  });
  if (!ingestRes.ok || !ingestRes.body) {
    console.error(`[meeting-bot-ingest] Ingest request failed: HTTP ${ingestRes.status}`);
    process.exit(1);
  }

  const reader = ingestRes.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    for (const line of buffer.split("\n\n")) {
      if (line.startsWith("data: ")) {
        try {
          const event = JSON.parse(line.slice(6));
          console.log(`[meeting-bot-ingest] ingest ${event.stage}: ${event.detail}`);
        } catch {
          // partial frame — ignore
        }
      }
    }
    const lastBoundary = buffer.lastIndexOf("\n\n");
    if (lastBoundary !== -1) buffer = buffer.slice(lastBoundary + 2);
  }

  console.log("[meeting-bot-ingest] Done — facts should now be visible in the graph explorer.");
}

main().catch((e) => {
  console.error(`[meeting-bot-ingest] FAIL: ${(e as Error).message}`);
  process.exit(1);
});

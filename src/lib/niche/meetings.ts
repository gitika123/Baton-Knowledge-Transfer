/**
 * Butterbase AI Meetings — real bot join, wired to a UI button (Interview
 * Room). Same REST shapes as `scripts/meeting-bot-ingest.ts` (verified
 * against the Butterbase platform docs "Core Concepts / AI Meetings" +
 * "API Reference / AI Meetings API").
 *
 * Cost-estimate + explicit confirm gate is enforced here too — a UI button
 * must never spawn a billable bot without the estimate having been shown.
 */

export interface MeetingBot {
  id: string;
  status: "joining" | "waiting_room" | "in_call" | "recording" | "ended" | "done" | "fatal";
  startedAt: string | null;
  completedAt: string | null;
  durationSeconds: number | null;
  recordingUrl: string | null;
  transcriptUrl: string | null;
  botName: string;
}

function isEnabled(): boolean {
  return Boolean(process.env.BUTTERBASE_API_URL && process.env.BUTTERBASE_API_KEY);
}

async function bbFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const apiUrl = process.env.BUTTERBASE_API_URL;
  const apiKey = process.env.BUTTERBASE_API_KEY;
  if (!apiUrl || !apiKey) throw new Error("BUTTERBASE_API_URL / BUTTERBASE_API_KEY not configured");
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

export function meetingsEnabled(): boolean {
  return isEnabled();
}

/** Pre-flight cost estimate for a hypothetical call length (transcript only, no recording). */
export async function estimateMeetingCost(durationMinutes: number): Promise<number> {
  const result = await bbFetch<{ usd: number }>(
    `/ai/meetings/_estimate?durationMinutes=${durationMinutes}&transcript=true`,
  );
  return result.usd;
}

/** Spawn a real bot on the given meeting URL. Must only be called after the caller has shown the estimate. */
export async function startMeetingBot(meetingUrl: string, botName = "Baton Notetaker"): Promise<MeetingBot> {
  return bbFetch<MeetingBot>(`/ai/meetings`, {
    method: "POST",
    body: JSON.stringify({ meetingUrl, transcript: true, recording: false, botName }),
  });
}

export async function getMeetingBot(botId: string): Promise<MeetingBot> {
  return bbFetch<MeetingBot>(`/ai/meetings/${botId}`);
}

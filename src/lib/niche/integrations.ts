/**
 * Discord escalation ping via Butterbase Integrations
 * (the Butterbase docs §"Also available" — Integrations/toolkits;
 * full REST shape verified in the Butterbase platform docs
 * "API Reference / Integrations API").
 *
 * ---------------------------------------------------------------------------
 * HUMAN SETUP (one-time, before this does anything):
 * 1. Orchestrator runs the Butterbase MCP tool
 *    `manage_integrations configure toolkit=discord` for the app.
 * 2. That returns (or a follow-up `integrations/connect` call returns) an
 *    `authUrl` — a USER completes the OAuth connect there. Whichever
 *    Butterbase user id completes it is the "identity" this fire-and-forget
 *    ping executes as (the platform requires a `userId` when authenticating
 *    with an API key instead of that user's own JWT — see
 *    `POST /v1/:appId/integrations/execute`, "`userId` is required when
 *    using an API key").
 * 3. Set these in `.env` (never commit real values):
 *      INTEGRATIONS_BACKEND=butterbase          # no-op unless set to this
 *      DISCORD_ESCALATION_CHANNEL=<channel id>  # the Discord channel to post to
 *      DISCORD_INTEGRATION_USER_ID=<user id>    # the user who completed step 2
 *    (Reuses BUTTERBASE_API_URL / BUTTERBASE_API_KEY already in `.env` for A1.)
 * 4. Optional override for the tool slug (default verified live 2026-07-07:
 *    the `discordbot` toolkit's DISCORDBOT_CREATE_MESSAGE — the plain
 *    `discord` toolkit has no send-message action):
 *      DISCORD_SEND_MESSAGE_TOOL=DISCORDBOT_CREATE_MESSAGE   # default
 * ---------------------------------------------------------------------------
 *
 * Fire-and-forget by design: a ping failure must NEVER break routing. Every
 * error (missing config, network failure, non-2xx, soft 422 failure) is
 * caught and logged, never thrown.
 */

export interface EscalationPingInput {
  expertName: string;
  askerName: string;
  questionText: string;
  /** Relative deep link back into the app for this escalation, e.g. `/ask?questionId=q-123`. */
  deepLink: string;
}

function isEnabled(): boolean {
  return process.env.INTEGRATIONS_BACKEND === "butterbase";
}

/**
 * POST the escalation ping to Discord via Butterbase's integrations/execute
 * endpoint. No-op unless `INTEGRATIONS_BACKEND=butterbase`. Never throws.
 */
export async function sendEscalationPing(input: EscalationPingInput): Promise<void> {
  if (!isEnabled()) return;

  const apiUrl = process.env.BUTTERBASE_API_URL;
  const apiKey = process.env.BUTTERBASE_API_KEY;
  const channel = process.env.DISCORD_ESCALATION_CHANNEL;
  const userId = process.env.DISCORD_INTEGRATION_USER_ID;
  // Verified live via MCP `manage_integrations list_tools` live: the plain
  // `discord` (user-OAuth) toolkit has NO send-message action at all — channel
  // posting lives in the `discordbot` toolkit as DISCORDBOT_CREATE_MESSAGE
  // with params { channel_id, content }.
  const toolName = process.env.DISCORD_SEND_MESSAGE_TOOL ?? "DISCORDBOT_CREATE_MESSAGE";

  if (!apiUrl || !apiKey || !channel || !userId) {
    console.warn(
      "[niche/integrations] INTEGRATIONS_BACKEND=butterbase but missing one of " +
        "BUTTERBASE_API_URL / BUTTERBASE_API_KEY / DISCORD_ESCALATION_CHANNEL / " +
        "DISCORD_INTEGRATION_USER_ID — skipping escalation ping.",
    );
    return;
  }

  const text = `📥 ${input.expertName} — ${input.askerName} hit a wall on: ${input.questionText}\n${input.deepLink}`;

  try {
    const res = await fetch(`${apiUrl}/integrations/execute`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        toolName,
        userId,
        params: { channel_id: channel, content: text },
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(`[niche/integrations] escalation ping failed: HTTP ${res.status} ${body}`);
      return;
    }

    const data = await res.json().catch(() => null);
    if (data && data.successful === false) {
      console.warn(`[niche/integrations] escalation ping soft-failed:`, data.error ?? data);
    }
  } catch (err) {
    // Network/timeout/etc — never let a ping failure break routing.
    console.warn(`[niche/integrations] escalation ping threw:`, (err as Error).message);
  }
}

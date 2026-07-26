/**
 * Idempotently signs up the demo personas as real end-users on the Butterbase
 * app. Uses `POST /auth/{app_id}/signup` (confirmed route — the
 * issue draft said `/email/signup`, that path doesn't exist). Tolerates
 * "already exists" (409) so this is safe to re-run.
 *
 * Note: Butterbase rate-limits signup to 5 requests / 15 min per IP, which is
 * exactly our persona count — re-running immediately after a full run will
 * 429 until the window resets.
 *
 * Run: npx tsx scripts/provision-users.ts
 */
import { loadEnv } from "./_env";
loadEnv();

import { PERSONAS } from "../seed/personas";

async function main() {
  const appId = process.env.BUTTERBASE_APP_ID;
  const apiUrl = process.env.BUTTERBASE_API_URL;
  const password = process.env.DEV_PERSONA_PASSWORD;
  if (!appId || !apiUrl) {
    throw new Error("BUTTERBASE_APP_ID and BUTTERBASE_API_URL must be set in .env to provision users.");
  }
  if (!password) {
    throw new Error(
      "DEV_PERSONA_PASSWORD must be set in .env to provision users (must meet Butterbase's password policy: " +
        "8+ chars, upper+lower+digit+special).",
    );
  }
  const origin = new URL(apiUrl).origin;

  const accounts = PERSONAS.filter((p) => p.hasAccount && p.email);
  console.log(`[provision-users] signing up ${accounts.length} personas on ${appId}...`);

  for (const persona of accounts) {
    const res = await fetch(`${origin}/auth/${appId}/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: persona.email, password, display_name: persona.name }),
    });

    if (res.status === 201) {
      console.log(`  ✓ created ${persona.email}`);
      continue;
    }
    if (res.status === 409) {
      console.log(`  · ${persona.email} already exists, skipping`);
      continue;
    }
    const body = await res.text().catch(() => "");
    throw new Error(`signup failed for ${persona.email}: ${res.status} ${body}`);
  }

  console.log("[provision-users] done ✓");
}

main().catch((e) => {
  console.error(`[provision-users] FAIL: ${(e as Error).message}`);
  process.exit(1);
});

/**
 * Smoke-test Butterbase billing wiring (no Stripe charge).
 * Run: npx tsx scripts/billing-smoke.ts
 */
import { loadEnv } from "./_env";
loadEnv();

import { billingConfigFromEnv, getConnectStatus, listPlans } from "../src/lib/billing/client";
import { getBillingStatus } from "../src/lib/billing";

const APP_ID = process.env.BUTTERBASE_APP_ID!;
const ORIGIN = new URL(process.env.BUTTERBASE_API_URL!).origin;

function log(ok: boolean, name: string, detail: string) {
  console.log(`${ok ? "✓" : "✗"} ${name.padEnd(24)} ${detail}`);
}

async function adminLogin(): Promise<string | null> {
  const res = await fetch(`${ORIGIN}/auth/${APP_ID}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@marquee.demo",
      password: process.env.DEMO_SHARED_PASSWORD,
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { access_token?: string };
  return json.access_token ?? null;
}

async function main() {
  console.log(`\n[billing-smoke] app=${APP_ID}\n`);

  const cfg = billingConfigFromEnv();
  if (!cfg) {
    log(false, "Config", "Missing BUTTERBASE_* in .env");
    process.exit(1);
  }
  log(true, "Config", "BUTTERBASE_* present");

  const authBackend = process.env.AUTH_BACKEND ?? "local";
  log(authBackend === "butterbase", "AUTH_BACKEND", authBackend);
  if (authBackend !== "butterbase") {
    console.log("  → flip AUTH_BACKEND=butterbase in .env for live checkout in the app\n");
  }

  const connect = await getConnectStatus(cfg);
  log(connect.apiAvailable, "Billing API", connect.detail);
  if (!connect.apiAvailable) {
    console.log("\nAction: enable Stripe Connect monetization on this app at the Butterbase booth/dashboard.");
    if (process.env.DEMO_BILLING_REHEARSAL === "true") {
      console.log("Rehearsal mode ON — Admin can use 'Simulate subscribe' on /admin until Connect is live.\n");
      process.exit(0);
    }
    process.exit(1);
  }

  try {
    const plans = await listPlans(cfg);
    log(true, "List plans", `${plans.length} plan(s)`);
    for (const p of plans) log(true, "  plan", `${p.name} · ${p.id}`);
  } catch (e) {
    log(false, "List plans", (e as Error).message);
  }

  const token = await adminLogin();
  log(!!token, "Admin login", token ? "JWT ok" : "failed — check DEMO_SHARED_PASSWORD / provision-users");

  if (token && authBackend === "butterbase") {
    const status = await getBillingStatus(token);
    log(status.enabled, "Billing status", `connect=${status.connectReady} sub=${status.subscription.status}`);
  } else if (token) {
    console.log("  (set AUTH_BACKEND=butterbase to exercise getBillingStatus with user JWT)\n");
  }

  console.log("\n[billing-smoke] done — open /admin as Admin to see the billing card.\n");
}

main().catch((e) => {
  console.error(`[billing-smoke] FAIL: ${(e as Error).message}`);
  process.exit(1);
});

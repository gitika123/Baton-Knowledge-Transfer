/**
 * Provision Butterbase billing: Stripe Connect status + Handover plan.
 * Run: npx tsx scripts/provision-billing.ts
 */
import { loadEnv } from "./_env";
import {
  billingConfigFromEnv,
  createHandoverPlan,
  findOrCreateHandoverPlan,
  getConnectStatus,
  listPlans,
} from "../src/lib/billing/client";

loadEnv();

function log(ok: boolean, name: string, detail: string) {
  console.log(`${ok ? "✓" : "✗"} ${name.padEnd(28)} ${detail}`);
}

async function main() {
  const cfg = billingConfigFromEnv();
  if (!cfg) {
    throw new Error("Missing BUTTERBASE_APP_ID, BUTTERBASE_API_URL, or BUTTERBASE_API_KEY in .env");
  }

  console.log(`\n[provision-billing] app=${cfg.appId}\n`);

  const connect = await getConnectStatus(cfg);
  log(connect.apiAvailable, "Billing API", connect.detail);
  log(connect.ready, "Stripe Connect", connect.ready ? "onboarding complete" : connect.detail);

  if (!connect.apiAvailable) {
    console.log("\nBilling routes are 404 on this app — enable monetization in Butterbase dashboard/MCP first.\n");
    return;
  }

  if (!connect.ready) {
    try {
      const onboard = await fetch(`${cfg.origin}/v1/${cfg.appId}/billing/connect/onboard`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = await onboard.text();
      if (onboard.ok) {
        const json = JSON.parse(body) as { onboardingUrl?: string; onboarding_url?: string };
        const url = json.onboardingUrl ?? json.onboarding_url;
        log(true, "Connect onboard", url ? `open: ${url}` : "started — check dashboard");
      } else {
        log(false, "Connect onboard", `${onboard.status}: ${body.slice(0, 200)}`);
      }
    } catch (e) {
      log(false, "Connect onboard", (e as Error).message);
    }
    console.log("\nComplete Stripe Connect onboarding, then re-run this script to create the plan.\n");
    return;
  }

  const existing = await listPlans(cfg).catch(() => [] as Awaited<ReturnType<typeof listPlans>>);
  log(true, "Plans listed", `${existing.length} plan(s)`);

  const planId = process.env.BUTTERBASE_HANDOVER_PLAN_ID;
  let plan;
  try {
    plan = await findOrCreateHandoverPlan(cfg, planId);
    log(true, "Handover plan", `${plan.name} · ${plan.id} · $${(plan.priceCents / 100).toFixed(2)}/${plan.interval}`);
  } catch (e) {
    log(false, "Handover plan", (e as Error).message);
    try {
      plan = await createHandoverPlan(cfg);
      log(true, "Handover plan (retry)", `${plan.id}`);
    } catch (e2) {
      log(false, "Handover plan (retry)", (e2 as Error).message);
      process.exit(1);
    }
  }

  console.log("\n[provision-billing] add to .env:");
  console.log(`  BUTTERBASE_HANDOVER_PLAN_ID=${plan!.id}`);
  console.log(`  NEXT_PUBLIC_APP_URL=https://baton.butterbase.dev  # or http://localhost:3000`);
  console.log("\nBilling UI requires AUTH_BACKEND=butterbase (Admin JWT for subscribe).\n");
}

main().catch((e) => {
  console.error(`[provision-billing] FAIL: ${(e as Error).message}`);
  process.exit(1);
});

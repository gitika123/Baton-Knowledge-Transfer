/**
 * Attempt live checkout session (admin JWT → Stripe Checkout URL).
 * Run: npx tsx scripts/billing-checkout-test.ts
 */
import { loadEnv } from "./_env";
loadEnv();

const APP = process.env.BUTTERBASE_APP_ID!;
const ORIGIN = new URL(process.env.BUTTERBASE_API_URL!).origin;

async function main() {
  console.log(`\n[billing-checkout-test] app=${APP}\n`);

  const loginRes = await fetch(`${ORIGIN}/auth/${APP}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@marquee.demo",
      password: process.env.DEMO_SHARED_PASSWORD,
    }),
  });
  if (!loginRes.ok) {
    console.log(`✗ Admin login  HTTP ${loginRes.status}`);
    process.exit(1);
  }
  const { access_token: jwt } = (await loginRes.json()) as { access_token: string };
  console.log("✓ Admin login  JWT received");

  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const planId = process.env.BUTTERBASE_HANDOVER_PLAN_ID;

  if (!planId) {
    console.log("✗ Plan ID     BUTTERBASE_HANDOVER_PLAN_ID empty — run provision-billing first");
    process.exit(1);
  }

  const subRes = await fetch(`${ORIGIN}/v1/${APP}/billing/subscribe`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      planId,
      successUrl: `${base}/billing/success`,
      cancelUrl: `${base}/billing/cancel`,
    }),
  });
  const body = await subRes.text();
  if (!subRes.ok) {
    console.log(`✗ Subscribe   HTTP ${subRes.status}: ${body.slice(0, 300)}`);
    process.exit(1);
  }

  const json = JSON.parse(body) as { url?: string; checkoutUrl?: string };
  const url = json.url ?? json.checkoutUrl;
  if (!url) {
    console.log(`✗ Subscribe   no checkout URL in response: ${body.slice(0, 200)}`);
    process.exit(1);
  }

  console.log("✓ Checkout URL");
  console.log(`  ${url}`);
  console.log("\nOpen that URL in a browser. Test card: 4242 4242 4242 4242 · any future expiry · any CVC\n");
}

main().catch((e) => {
  console.error(`[billing-checkout-test] FAIL: ${(e as Error).message}`);
  process.exit(1);
});

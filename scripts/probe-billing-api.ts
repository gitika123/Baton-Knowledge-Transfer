/**
 * Probe Butterbase billing endpoints — diagnose 404 vs auth vs ready.
 * Run: npx tsx scripts/probe-billing-api.ts
 */
import { loadEnv } from "./_env";
loadEnv();

const APP = process.env.BUTTERBASE_APP_ID!;
const KEY = process.env.BUTTERBASE_API_KEY!;
const ORIGIN = new URL(process.env.BUTTERBASE_API_URL!).origin;

async function probe(method: string, path: string, body?: object) {
  const res = await fetch(`${ORIGIN}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${KEY}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, snippet: text.slice(0, 180) };
}

async function main() {
  console.log(`\n[probe-billing-api] app=${APP}\n`);
  const paths: Array<[string, string, object?]> = [
    ["GET", `/v1/${APP}/billing/connect/status`],
    ["GET", `/v1/${APP}/billing/plans`],
    ["POST", `/v1/${APP}/billing/connect/onboard`, {}],
    ["GET", `/dashboard/billing`],
  ];
  for (const [method, path, body] of paths) {
    const r = await probe(method, path, body);
    console.log(`${r.status} ${method} ${path}`);
    console.log(`     ${r.snippet}\n`);
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});

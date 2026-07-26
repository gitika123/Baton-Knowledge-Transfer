import type { BillingPlan, BillingSubscription } from "./types";

export interface BillingClientConfig {
  origin: string;
  appId: string;
  apiKey: string;
}

const HANDOVER_PLAN_NAME = "Baton Handover";

function originFrom(apiUrl: string): string {
  return new URL(apiUrl).origin;
}

async function platformReq<T>(cfg: BillingClientConfig, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${cfg.origin}/v1/${cfg.appId}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`Billing ${init.method ?? "GET"} ${path} → ${res.status}: ${body.slice(0, 300)}`);
  }
  return (body ? JSON.parse(body) : undefined) as T;
}

async function userReq<T>(cfg: BillingClientConfig, userJwt: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${cfg.origin}/v1/${cfg.appId}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${userJwt}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`Billing user ${init.method ?? "GET"} ${path} → ${res.status}: ${body.slice(0, 300)}`);
  }
  return (body ? JSON.parse(body) : undefined) as T;
}

export function billingConfigFromEnv(): BillingClientConfig | null {
  const appId = process.env.BUTTERBASE_APP_ID;
  const apiUrl = process.env.BUTTERBASE_API_URL;
  const apiKey = process.env.BUTTERBASE_API_KEY;
  if (!appId || !apiUrl || !apiKey) return null;
  return { origin: originFrom(apiUrl), appId, apiKey };
}

export function parsePlan(raw: Record<string, unknown>): BillingPlan {
  return {
    id: String(raw.id ?? raw.plan_id ?? ""),
    name: String(raw.name ?? "Plan"),
    priceCents: Number(raw.priceCents ?? raw.price_cents ?? 0),
    interval: String(raw.interval ?? "month"),
    features: Array.isArray(raw.features) ? raw.features.map(String) : [],
  };
}

export function parseSubscription(raw: Record<string, unknown> | null | undefined): BillingSubscription {
  if (!raw || Object.keys(raw).length === 0) {
    return { status: "none", planId: null, planName: null, currentPeriodEnd: null, cancelAtPeriodEnd: false };
  }
  const status = String(raw.status ?? raw.subscription_status ?? "none").toLowerCase();
  return {
    status: (["active", "trialing", "past_due", "canceled", "incomplete"].includes(status) ? status : "none") as BillingSubscription["status"],
    planId: raw.planId != null ? String(raw.planId) : raw.plan_id != null ? String(raw.plan_id) : null,
    planName: raw.planName != null ? String(raw.planName) : raw.plan_name != null ? String(raw.plan_name) : null,
    currentPeriodEnd: raw.currentPeriodEnd != null
      ? String(raw.currentPeriodEnd)
      : raw.current_period_end != null
        ? String(raw.current_period_end)
        : null,
    cancelAtPeriodEnd: Boolean(raw.cancelAtPeriodEnd ?? raw.cancel_at_period_end ?? false),
  };
}

export async function getConnectStatus(cfg: BillingClientConfig): Promise<{ ready: boolean; detail: string; apiAvailable: boolean }> {
  try {
    const json = await platformReq<Record<string, unknown>>(cfg, "/billing/connect/status");
    const ready = Boolean(
      json.complete ??
        json.isComplete ??
        json.onboardingComplete ??
        json.ready ??
        (json.detailsSubmitted && json.chargesEnabled),
    );
    const detail = ready
      ? "Connect onboarding complete"
      : json.detailsSubmitted === false
        ? "Finish Stripe Connect setup (business name required) — use onboarding link below, not Butterbase dashboard"
        : json.chargesEnabled === false
          ? "Stripe is reviewing your Connect account — charges not enabled yet"
          : "Connect onboarding incomplete";
    return { ready, apiAvailable: true, detail };
  } catch (e) {
    const msg = (e as Error).message;
    if (msg.includes("404") || msg.includes("not found")) {
      return {
        ready: false,
        apiAvailable: false,
        detail: "Billing API not enabled on this app — enable Stripe Connect in Butterbase dashboard or MCP",
      };
    }
    return { ready: false, apiAvailable: false, detail: msg };
  }
}

export async function startConnectOnboard(cfg: BillingClientConfig): Promise<string | null> {
  const json = await platformReq<Record<string, unknown>>(cfg, "/billing/connect/onboard", {
    method: "POST",
    body: JSON.stringify({}),
  });
  const url = json.onboardingUrl ?? json.onboarding_url;
  return typeof url === "string" && url ? url : null;
}

export async function listPlans(cfg: BillingClientConfig): Promise<BillingPlan[]> {
  const json = await platformReq<{ plans?: unknown[] } | unknown[]>(cfg, "/billing/plans");
  const rows = Array.isArray(json) ? json : (json.plans ?? []);
  return rows.map((r) => parsePlan(r as Record<string, unknown>));
}

export async function createHandoverPlan(cfg: BillingClientConfig): Promise<BillingPlan> {
  const json = await platformReq<Record<string, unknown>>(cfg, "/billing/plans", {
    method: "POST",
    body: JSON.stringify({
      name: HANDOVER_PLAN_NAME,
      priceCents: 9900,
      interval: "month",
      features: [
        "Unlimited KT sessions",
        "Ask portal + escalation loop",
        "Neo4j knowledge graph",
        "Fight Night handover window",
      ],
    }),
  });
  const plan = parsePlan(json.plan ? (json.plan as Record<string, unknown>) : json);
  return plan;
}

export async function findOrCreateHandoverPlan(cfg: BillingClientConfig, planId?: string): Promise<BillingPlan> {
  const plans = await listPlans(cfg);
  if (planId) {
    const found = plans.find((p) => p.id === planId);
    if (found) return found;
  }
  const byName = plans.find((p) => p.name === HANDOVER_PLAN_NAME);
  if (byName) return byName;
  return createHandoverPlan(cfg);
}

export async function getUserSubscription(cfg: BillingClientConfig, userJwt: string): Promise<BillingSubscription> {
  try {
    const json = await userReq<Record<string, unknown>>(cfg, userJwt, "/billing/subscription");
    const inner = (json.subscription ?? json) as Record<string, unknown>;
    return parseSubscription(inner);
  } catch (e) {
    const msg = (e as Error).message;
    if (msg.includes("404") || msg.includes("not found") || msg.includes("No subscription")) {
      return parseSubscription(null);
    }
    throw e;
  }
}

export async function startSubscribe(
  cfg: BillingClientConfig,
  userJwt: string,
  planId: string,
  successUrl: string,
  cancelUrl: string,
): Promise<string> {
  const json = await userReq<Record<string, unknown>>(cfg, userJwt, "/billing/subscribe", {
    method: "POST",
    body: JSON.stringify({ planId, successUrl, cancelUrl }),
  });
  const url = json.url ?? json.checkoutUrl ?? json.checkout_url;
  if (typeof url !== "string" || !url) {
    throw new Error(`Subscribe response missing checkout url: ${JSON.stringify(json).slice(0, 200)}`);
  }
  return url;
}

export async function cancelSubscription(cfg: BillingClientConfig, userJwt: string): Promise<void> {
  await userReq(cfg, userJwt, "/billing/cancel", { method: "POST", body: JSON.stringify({}) });
}

export function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

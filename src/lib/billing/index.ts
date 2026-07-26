import { cookies } from "next/headers";
import { getConfig } from "@/config";
import {
  billingConfigFromEnv,
  findOrCreateHandoverPlan,
  getConnectStatus,
  startConnectOnboard,
  getUserSubscription,
  startSubscribe,
  cancelSubscription,
  appBaseUrl,
  listPlans,
} from "./client";
import type { BillingStatus } from "./types";

export type { BillingPlan, BillingSubscription, BillingStatus } from "./types";

export const BILLING_REHEARSAL_COOKIE = "baton_billing_rehearsal";

const REHEARSAL_PLAN = {
  id: "rehearsal-plan",
  name: "Baton Handover",
  priceCents: 9900,
  interval: "month",
  features: ["Unlimited KT sessions", "Ask portal + escalation loop", "Neo4j knowledge graph"],
};

export async function isRehearsalActive(): Promise<boolean> {
  try {
    const jar = await cookies();
    return jar.get(BILLING_REHEARSAL_COOKIE)?.value === "active";
  } catch {
    return false;
  }
}

/** Billing requires Butterbase end-user JWT (AUTH_BACKEND=butterbase). Never blocks app features. */
export function isBillingEnabled(): boolean {
  const cfg = getConfig();
  return cfg.auth.backend === "butterbase" && !!billingConfigFromEnv();
}

export async function getBillingStatus(
  userJwt: string | null,
  rehearsalActiveOverride?: boolean,
): Promise<BillingStatus> {
  const none: BillingStatus = {
    enabled: false,
    connectReady: false,
    apiAvailable: false,
    reason: "Billing requires AUTH_BACKEND=butterbase and Butterbase credentials in .env",
    plan: null,
    subscription: { status: "none", planId: null, planName: null, currentPeriodEnd: null, cancelAtPeriodEnd: false },
  };

  if (!isBillingEnabled()) return none;

  const bb = billingConfigFromEnv()!;
  const connect = await getConnectStatus(bb);
  const planId = process.env.BUTTERBASE_HANDOVER_PLAN_ID;

  let plan = null;
  let onboardingUrl: string | undefined;
  try {
    if (connect.apiAvailable) {
      const plans = await listPlans(bb);
      plan =
        (planId ? plans.find((p) => p.id === planId) : undefined) ??
        plans.find((p) => p.name === "Baton Handover") ??
        null;
      if (!connect.ready) {
        onboardingUrl = (await startConnectOnboard(bb)) ?? undefined;
      }
    }
  } catch {
    // plan lookup is best-effort for status panel
  }

  let subscription = none.subscription;
  const rehearsalActive =
    rehearsalActiveOverride ?? (await isRehearsalActive());

  if (rehearsalActive) {
    subscription = {
      status: "active",
      planId: REHEARSAL_PLAN.id,
      planName: REHEARSAL_PLAN.name,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    };
  } else if (userJwt && connect.ready) {
    try {
      subscription = await getUserSubscription(bb, userJwt);
    } catch {
      // status panel falls back to none
    }
  }

  const cfg = getConfig();
  const subscribed = subscription.status === "active" || subscription.status === "trialing";
  // Pitch demo: rehearsal whenever Connect isn't ready (Butterbase Connect is live-only, no test mode).
  const rehearsalAvailable = cfg.demo.billingRehearsal && !subscribed && !connect.ready;

  return {
    enabled: true,
    connectReady: connect.ready,
    reason: connect.ready ? undefined : connect.detail,
    plan: plan ?? (rehearsalAvailable || rehearsalActive ? REHEARSAL_PLAN : null),
    subscription,
    apiAvailable: connect.apiAvailable,
    rehearsalAvailable,
    rehearsalActive,
    pitchDemo: cfg.demo.billingRehearsal && !connect.ready,
    appId: process.env.BUTTERBASE_APP_ID ?? undefined,
    onboardingUrl: cfg.demo.billingRehearsal && !connect.ready ? undefined : onboardingUrl,
  };
}

export async function createCheckout(userJwt: string): Promise<string> {
  if (!isBillingEnabled()) {
    throw new Error("Billing is not enabled — set AUTH_BACKEND=butterbase");
  }
  const bb = billingConfigFromEnv()!;
  const connect = await getConnectStatus(bb);
  if (!connect.ready) {
    throw new Error(`Stripe Connect not ready: ${connect.detail}`);
  }
  const plan = await findOrCreateHandoverPlan(bb, process.env.BUTTERBASE_HANDOVER_PLAN_ID);
  const base = appBaseUrl();
  return startSubscribe(bb, userJwt, plan.id, `${base}/billing/success`, `${base}/billing/cancel`);
}

export async function cancelUserSubscription(userJwt: string): Promise<void> {
  if (!isBillingEnabled()) throw new Error("Billing is not enabled");
  const bb = billingConfigFromEnv()!;
  await cancelSubscription(bb, userJwt);
}

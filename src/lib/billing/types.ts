/** Butterbase Stripe Connect billing types (app monetization). */

export interface BillingPlan {
  id: string;
  name: string;
  priceCents: number;
  interval: string;
  features: string[];
}

export interface BillingSubscription {
  status: "none" | "active" | "trialing" | "past_due" | "canceled" | "incomplete";
  planId: string | null;
  planName: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface BillingStatus {
  /** Billing API usable (Butterbase auth + creds present). */
  enabled: boolean;
  /** Stripe Connect onboarded on the app. */
  connectReady: boolean;
  /** Butterbase monetization routes exist on the app (false = 404 from platform). */
  apiAvailable?: boolean;
  /** Client may simulate subscribe while Connect API is unavailable (pitch rehearsal only). */
  rehearsalAvailable?: boolean;
  /** Subscription shown from rehearsal cookie — not a real Stripe charge. */
  rehearsalActive?: boolean;
  /** Butterbase Connect live-only; demo subscribe without real checkout. */
  pitchDemo?: boolean;
  appId?: string;
  /** Stripe-hosted Connect onboarding — use this instead of the broken Butterbase dashboard Monetization page. */
  onboardingUrl?: string;
  reason?: string;
  plan: BillingPlan | null;
  subscription: BillingSubscription;
}

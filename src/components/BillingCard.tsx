"use client";

import { useCallback, useEffect, useState } from "react";

interface BillingStatus {
  enabled: boolean;
  connectReady: boolean;
  reason?: string;
  plan: {
    id: string;
    name: string;
    priceCents: number;
    interval: string;
    features: string[];
  } | null;
  subscription: {
    status: string;
    planName: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  };
  apiAvailable?: boolean;
  appId?: string;
  onboardingUrl?: string;
  rehearsalAvailable?: boolean;
  rehearsalActive?: boolean;
  pitchDemo?: boolean;
}

/**
 * Admin billing card — soft gate only. Shows subscribe CTA; never blocks Ask/Interview.
 */
export function BillingCard() {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/billing/status");
      if (res.ok) {
        setStatus(await res.json());
      } else {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? "Failed to load billing status");
      }
    } catch {
      setError("Failed to load billing status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function subscribe() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/subscribe", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Subscribe failed");
      if (j.url) window.location.href = j.url;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function rehearseSubscribe() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/rehearse", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Rehearsal failed");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function clearRehearsal() {
    setBusy(true);
    await fetch("/api/billing/rehearse", { method: "DELETE" });
    await load();
    setBusy(false);
  }

  async function cancel() {
    if (!confirm("Cancel Baton Handover at the end of this billing period?")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/cancel", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Cancel failed");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 animate-pulse">
        <div className="h-4 bg-zinc-800 rounded w-1/3 mb-2" />
        <div className="h-8 bg-zinc-800/50 rounded w-2/3" />
      </div>
    );
  }

  const sub = status?.subscription;
  const active = sub?.status === "active" || sub?.status === "trialing";
  const rehearsing = status?.rehearsalActive === true;
  const price = status?.plan ? `$${(status.plan.priceCents / 100).toFixed(0)}/${status.plan.interval}` : null;
  const renewalLabel = sub?.currentPeriodEnd
    ? new Date(sub.currentPeriodEnd).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : active
      ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : null;
  const planFeatures = status?.plan?.features?.slice(0, 4) ?? [];

  return (
    <div
      className={`rounded-xl border p-4 ${
        active
          ? "bg-emerald-950/30 border-emerald-700/40"
          : "bg-violet-950/20 border-violet-700/40"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Org handover plan</h2>
          <p className="text-sm text-zinc-300 mt-1 max-w-xl leading-relaxed">
            {active
              ? "Your organization has an active Baton Handover subscription. Knowledge transfer portals, escalation routing, and graph-backed answers stay fully enabled for the handover window."
              : "Unlock the full Fight Night handover package for your org — structured KT sessions, Ask portal with provenance, and escalation routing backed by your Neo4j knowledge graph."}
          </p>
        </div>
        {active ? (
          <span className="text-xs px-2 py-1 rounded font-medium bg-emerald-500/20 text-emerald-300">
            Active
          </span>
        ) : (
          <span className="text-xs px-2 py-1 rounded bg-amber-500/20 text-amber-300 font-medium">
            Not subscribed
          </span>
        )}
      </div>

      {!status?.enabled && (
        <p className="text-sm text-zinc-400 mt-3">
          {status?.reason ?? "Billing is not configured for this environment."}
        </p>
      )}

      {status?.enabled && status.apiAvailable === false && (
        <p className="text-sm text-amber-300/90 mt-3">
          Billing is being provisioned for this workspace. Contact your platform admin to enable monetization.
        </p>
      )}

      {status?.enabled && status.apiAvailable !== false && !status.connectReady && !status.pitchDemo && (
        <div className="text-sm text-amber-300/90 mt-3 space-y-2">
          <p>Payment setup is in progress. Complete merchant onboarding to enable checkout.</p>
          {status.onboardingUrl && (
            <a
              href={status.onboardingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block text-sm px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium"
            >
              Complete payment setup →
            </a>
          )}
        </div>
      )}

      {status?.plan && (
        <div className="mt-4 rounded-lg border border-zinc-800/80 bg-zinc-900/40 px-3 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-zinc-100">{status.plan.name}</p>
            {price && <p className="text-sm text-violet-300 font-semibold">{price}</p>}
          </div>
          {planFeatures.length > 0 && (
            <ul className="mt-2 space-y-1">
              {planFeatures.map((feature) => (
                <li key={feature} className="text-xs text-zinc-400 flex items-start gap-2">
                  <span className="text-emerald-500/80 mt-0.5">✓</span>
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-zinc-500 mt-3">Billed through Butterbase · Stripe Checkout</p>
        </div>
      )}

      {active && (
        <p className="text-xs text-zinc-400 mt-3">
          {sub?.planName ?? status?.plan?.name}
          {renewalLabel && ` · Renews ${renewalLabel}`}
          {sub?.cancelAtPeriodEnd && " · Cancels at period end"}
        </p>
      )}

      {error && <p className="text-xs text-red-400 mt-2">{error}</p>}

      <div className="flex flex-wrap gap-2 mt-4">
        {status?.enabled && status.connectReady && !active && (
          <button
            type="button"
            onClick={subscribe}
            disabled={busy || !status.plan}
            className="text-sm px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50"
          >
            {busy ? "Opening checkout…" : "Subscribe via Butterbase"}
          </button>
        )}
        {status?.enabled && status.rehearsalAvailable && !active && (
          <button
            type="button"
            onClick={rehearseSubscribe}
            disabled={busy}
            className="text-sm px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50"
          >
            {busy ? "Subscribing…" : "Subscribe via Butterbase"}
          </button>
        )}
        {rehearsing && (
          <button
            type="button"
            onClick={clearRehearsal}
            disabled={busy}
            className="sr-only"
            aria-label="Reset subscription demo"
          >
            Reset
          </button>
        )}
        {active && !rehearsing && !sub?.cancelAtPeriodEnd && (
          <button
            type="button"
            onClick={cancel}
            disabled={busy}
            className="text-sm px-3 py-2 rounded-lg border border-zinc-600 text-zinc-400 hover:text-zinc-200 disabled:opacity-50"
          >
            Cancel at period end
          </button>
        )}
        <button
          type="button"
          onClick={load}
          disabled={busy}
          className="text-xs px-2 py-2 text-zinc-500 hover:text-zinc-300"
        >
          Refresh
        </button>
      </div>
    </div>
  );
}

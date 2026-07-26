# Ledger — Billing & Entitlements Service Overview

Owner: Dana Whitfield (commerce team). Last reviewed: June 2026.

## What Ledger does

Ledger is Marquee's billing and entitlements service. It processes subscription
renewals, handles proration when subscribers change plans, and issues the signed
entitlement tokens that the playback stack checks before serving a stream.

## Key operational facts

- Renewal batches run **nightly at 02:00 UTC**; a full batch for the North
  America region completes in about **40 minutes**.
- Entitlement tokens are signed with keys rotated **every 30 days**; rotation is
  automated but requires a manual approval in the commerce console.
- Ledger depends on the payments gateway (Stripe) and on **Beacon** for usage
  analytics; it does not depend on any video-path system.
- Failed renewals retry on a 1h/6h/24h backoff before the subscriber is moved to
  a grace period of **7 days**.

## Common questions

Refund disputes and chargeback handling are owned by the commerce team, not by
video delivery. During live events Ledger sees roughly **3x normal token
issuance** in the hour before the event starts; this is expected and does not
require intervention.

# Live Event Playbook

> Owner: Live Ops · Approvers: Live Ops lead, Video Delivery on-call · Last updated: 2026-06

## Purpose

This playbook governs how Marquee ships and operates live events. It is binding for every live event on the platform, from a modest regional broadcast to a global title fight. The rules here exist because a live event, unlike VOD, cannot be re-encoded and re-served; when something breaks during a live window, the audience experiences it in real time and there is no retry.

## The change freeze

The single most important rule in this playbook is the **production change freeze**. A production change freeze begins 4 hours before every live event window and remains in effect until the live ops lead declares the event closed. During the freeze, only break-glass changes approved by the Live Ops lead may ship. No exceptions for "small" changes, no exceptions for "it's just a config flag," no exceptions for "it's behind a feature gate." If a change touches production during the freeze window and it was not approved by the Live Ops lead as a break-glass change, it is a policy violation regardless of outcome.

The four-hour freeze window exists because the most dangerous live-event incidents in Marquee's history have come from changes shipped inside the event window, not from the event's own load. The freeze gives the team a clean, quiet runway into the event: dashboards stabilize, caches warm, and the only thing changing is the audience size.

### What counts as a change

For the purposes of the freeze, a "change" is anything that alters production behavior: a config push, a feature-flag flip, a deployment, an infrastructure resize, a CDN routing-rule edit, a cache purge outside the runbook's routine scope, or a manual database write. Reading production state (dashboards, logs, read-only queries) is not a change and is always permitted.

### Break-glass

Break-glass changes are the only changes that may ship during a freeze. A break-glass change requires:

1. The Live Ops lead's explicit, recorded approval. The approval is logged in the incident channel with the change, the reason, and the expected effect.
2. A named operator executing the change (not an automated pipeline).
3. A rollback plan stated before the change ships.

Break-glass is intended for genuine emergencies: a misconfigured encoder producing unwatchable output, a manifest service failure that is silently degrading the stream, a CDN health collapse that Relay cannot steer around. Break-glass is not intended for "we noticed a thing that would be nice to fix while we're all here." The Live Ops lead is empowered — and expected — to deny break-glass requests that are not actual emergencies.

## Roles during a live event

- **Live Ops lead** — owns the event. Holds break-glass authority. The single decision-maker for any change during the freeze. Runs the war room.
- **Video Delivery on-call (primary)** — owns Relay, origin, and manifest service health during the event. Pages the Live Ops lead for any break-glass need.
- **Encoding on-call** — owns Showrunner encoder fleet health and Forge if a day-of-air encode fix is needed.
- **War room scribe** — owns the timeline. Every decision, every break-glass approval, every observable change is timestamped in the incident channel by the scribe.

## Pre-event checklist

The pre-event checklist is run by the on-call primary and reviewed by the Live Ops lead during the four hours before the event window:

- Confirm both encoder regions are healthy and provisioned (Showrunner two-region policy).
- Confirm Relay steering health is at baseline and both CDNs are passing health checks.
- Confirm origin egress headroom is at least 2x the expected peak.
- Confirm the change freeze is in effect and no deployments are queued.
- Confirm the war room is open, the scribe is present, and the incident channel is pinned.
- Confirm the post-event review is scheduled.

## During the event

The war room watches the four canonical Relay panels (see `relay-runbook.md`) plus the per-event encoder health panels. The default response to any anomaly during the event is to observe and diagnose, not to change. The change freeze is doing its job when the team is forced to diagnose before acting. If action is required, it goes through the Live Ops lead as a break-glass change.

## Communication during the event

The war room runs on a single dedicated incident channel, pinned to the top of the team's messaging workspace for the duration of the event. The scribe owns the channel: every decision, every break-glass approval, every observable change, and every handoff is timestamped and recorded by the scribe in real time. Verbal decisions in the war room do not count until they are written into the channel by the scribe — this is the rule that makes the post-event review possible, and it is the rule that prevents the "I thought we agreed to X" conversation the next morning.

The Live Ops lead is the only person who may call a break-glass change in the channel. The on-call primary may propose one, but the approval line must come from the Live Ops lead. If the Live Ops lead steps away from the war room for any reason, they name a temporary lead in the channel before leaving, and that temporary lead holds break-glass authority until the original lead returns and reclaims it in writing. Handoffs that are not written down did not happen.

Status updates to stakeholders outside the war room — executive pings, partner-facing notes, customer-support coordination — are handled by a designated communicator, not by the operators running the event. This keeps the operators focused on the dashboards and the stream, and it keeps stakeholder communication consistent rather than fragmented across whoever happens to see the ping first.

## Post-event

The Live Ops lead declares the event closed, which ends the freeze. The post-event review covers the timeline, any break-glass changes shipped (with justifications), audience-impacting degradations, and any playbook update needed. Reviews are scheduled before the event begins so they are never skipped under fatigue.

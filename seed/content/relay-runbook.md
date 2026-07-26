# Relay Runbook

> Owner: Marcus Webb · On-call: Video Delivery rotation · Last updated: 2026-06

## Scope

This runbook covers the operational procedures for **Relay**, Marquee's multi-CDN routing layer. It describes the alerts you will see, the dashboards you will watch, and the restart and cache-purge procedures you will perform when Relay or its downstream dependencies misbehave. This runbook is the first thing the on-call rotation reaches for during a playback incident.

## Dashboards

The canonical Relay dashboard stack lives in the team's observability platform under the `relay-prod` folder. The panels you should keep open during an on-call shift are:

- **Relay steering health** — per-CDN request counts, error rates, and the steering-decision distribution. If one CDN's error rate climbs while Relay keeps steering toward it, that is a steering-logic or health-check problem, not a CDN problem.
- **Origin egress** — bytes out of origin per second, broken down by CDN. A sudden origin-egress spike during normal VOD traffic usually means a CDN has stopped caching and Relay has not yet noticed.
- **Rebuffer ratio by platform** — the single most-watched number on the team. Spikes on a single platform (for example, Apple TV) that do not appear on others point to a manifest or encoder issue rather than a Relay issue.
- **Cache hit ratio per CDN** — the leading indicator for whether a purge is warranted or whether a CDN is simply cold.

Keep these four panels open in a single view during any incident. The rest of the dashboard folder is for post-incident analysis, not for real-time response.

## Alerts

Relay emits three severity tiers:

1. **Page (P1)** — playback is degraded for a material audience. The pager fires on the primary on-call, with the secondary paged after 90 seconds if unacknowledged. Examples: origin egress above the saturation threshold for two minutes, rebuffer ratio above the platform-wide SLO for three minutes, or Relay itself returning 5xx above 1%.
2. **Warn (P2)** — a single CDN is unhealthy but Relay is steering around it, or a cache hit ratio has dropped on one CDN without a viewer impact. The primary on-call is notified but not paged out of bed.
3. **Info (P3)** — steering distribution shifts, cost-per-viewer drift. These are for capacity planning and are reviewed in the weekly ops review, not actioned in real time.

When a P1 fires, open the dashboard stack before doing anything else. The temptation to restart Relay the moment the pager goes off is strong and is usually wrong — most P1s are downstream of Relay (origin, manifest, a CDN), and a Relay restart during a downstream incident will make things worse.

## Restart procedure

Relay runs as a stateless service behind an internal load balancer, so restarts are rolling and non-disruptive when performed correctly.

1. Confirm via the dashboard that the issue is actually Relay (Relay 5xx above threshold, Relay process health failing) and not a downstream dependency.
2. Drain one Relay instance at a time using the internal drain endpoint. Wait for in-flight steering decisions to complete — this is typically under five seconds.
3. Restart the drained instance and wait for it to rejoin the steering pool and pass its health check.
4. Repeat for each instance. Never restart more than one instance at a time.
5. After all instances have been restarted, watch the steering health dashboard for two minutes to confirm the error rate has returned to baseline.

A bad restart — restarting multiple instances at once, or restarting during a downstream incident — is a documented cause of avoidable playback degradation. Do not shortcut this procedure.

## Cache-purge procedure

Relay does not own the CDN caches directly, but it initiates purges through the CDN provider APIs and it is the system that decides when a purge is warranted. Purges are one of the most powerful and most easily misused tools in the runbook.

**Full CDN cache purges may be executed at any time and complete within minutes with no viewer impact.** A full purge flushes the entire CDN edge cache for a given property; viewers will re-fetch segments from origin on their next request, and the CDN will repopulate as requests flow. The purge procedure is:

1. Identify the property (per-title, per-region, or full) that needs flushing.
2. Initiate the purge through the Relay purge console, selecting the scope.
3. Watch the cache hit ratio panel as the purge propagates — it will drop sharply and then recover as the CDN repopulates.
4. Confirm origin egress remains within the saturation threshold during repopulation.

For routine content updates (a corrected encode, a metadata fix), a per-title or per-region purge is sufficient and is the preferred scope. A full purge is reserved for cases where the cache contents are broadly suspect. The runbook's standing guidance is that purges are safe at any time and complete quickly; follow that guidance unless you have a specific reason to narrow the scope.

## Escalation

If a P1 is not resolved within fifteen minutes, escalate to the secondary on-call. If the incident involves a live event window, escalate immediately to the live-ops lead, who holds break-glass authority over the change freeze (see `live-event-playbook.md`). Marcus Webb is the final technical escalator for Relay and Showrunner; he should be brought in for any incident that the on-call rotation cannot resolve with the procedures in this runbook.

## Post-incident

Every P1 produces a post-incident review within two business days. The review covers the timeline, the dashboard evidence, the procedure applied, and any runbook update needed. Incidents that exposed a runbook gap are the highest-priority input to this document's next update.

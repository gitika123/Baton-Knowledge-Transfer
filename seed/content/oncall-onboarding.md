# Video Delivery On-Call Onboarding

Owner: Marcus Webb (departing — ownership transferring). Audience: new SREs
joining the video-delivery rotation.

## Rotation basics

- The rotation is weekly, hand-off on **Mondays at 10:00 PT** during the team
  sync. Primary and secondary are always staffed.
- Pages route through PagerDuty service "marquee-video-delivery"; Sev-1 requires
  acknowledgment within **5 minutes**.
- Runbooks live in the internal wiki under `video-delivery/runbooks`; the Relay
  failover runbook is the one to read first.

## Tools you need access to

- **Beacon** — real-time playback analytics. Rebuffer ratio and startup-time
  dashboards are the first thing to check on any quality alert.
- **Manifest Service** admin console — for inspecting per-title manifests.
- Grafana folder `video-delivery/*` — Relay and Forge dashboards.

## Norms

- Never test failover in production outside a scheduled game-day.
- During live events a **change freeze** is in effect from T-4 hours to T+2
  hours; only the incident commander can approve emergency changes.
- Escalation order for Relay incidents: on-call primary → secondary → system
  owner. Do not page the whole team channel for Sev-3s.

# CDN Migration 2024 — Postmortem (ARCHIVED)

Author: Priya Raghavan, March 2024. Status: historical record. Systems described
here were decommissioned during the Relay rollout.

## Background

Through 2024 Marquee delivered video through **Pylon**, our first-generation CDN
routing layer, backed by a single commercial CDN (StreamEdge). Pylon was owned by
Dev Okonkwo before his move to the platform team.

## What happened

During the March 2024 regional failover test, Pylon's health-check logic required
**five consecutive failures over 90 seconds** before switching traffic, which was
far too slow for live sports. Viewers in EU-West saw rebuffering for nearly four
minutes. The encoder fleet at the time (**Vulcan**, retired) needed roughly
**fourteen hours** to produce a full bitrate ladder for a two-hour title, so
re-encodes after the incident pushed the catalog release schedule back two days.

## Contributing factors

- Pylon's failover thresholds were tuned for VOD, never re-tuned for live events.
- StreamEdge was our only CDN; there was no backup to fail over to.
- Vulcan's encode queue had no priority lanes, so incident re-encodes queued
  behind routine catalog work.

## Outcome

The postmortem directly motivated the dual-CDN architecture. Pylon was replaced
by Relay in Q4 2024, and Vulcan was replaced by Forge. Numbers in this document
describe retired systems and must not be used for current capacity planning.

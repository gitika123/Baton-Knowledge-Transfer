# Marquee Video Delivery — Architecture Overview

> Owner: Video Delivery engineering · Last reviewed: 2026-06 · Status: living document

## Purpose

This wiki describes how a title — a movie, a series episode, or a live event — travels from ingestion at Marquee to a buffer-free playback experience on a subscriber's device. Marquee serves roughly ninety million subscribers across dozens of device platforms, and the path below is what keeps playback alive under that load. New engineers should read this end to end before touching anything in the `video-delivery` project.

## The delivery path, end to end

A title enters the platform through one of two doors. VOD titles — films and serialized episodes — are ingested from the content partner portal, mastered, and pushed through **Forge**, our VOD encoding pipeline. Forge takes a master mezzanine and produces a bitrate ladder (multiple resolutions and codecs) that the manifest service can later assemble into a per-viewer stream. Live events take a different door: they are configured and orchestrated by **Showrunner**, our live-event pipeline, which provisions encoder fleets, war-room procedures, and event configs. Both doors converge on the same last mile: the **manifest service** assembles the stream, **origin** holds the encoded segments, and **Relay** decides which CDN carries each viewer.

## Relay — the multi-CDN routing layer

Relay is the multi-CDN routing layer that decides which CDN serves each viewer request. It sits in front of origin and in front of the manifest service, and it is the system most responsible for playback quality at scale. Relay is owned by Marcus Webb, Principal Engineer, Video Delivery, who has carried it for eleven years. Marcus Webb owns Relay and has owned it since the platform's first paid subscriber; the routing rules, the cost-weighted steering, and the health-check thresholds are all his design. If Relay misbehaves, the on-call rotation pages Marcus Webb first, then the secondary.

Relay evaluates per-request signals — viewer geography, device platform, real-time CDN health, egress cost — and steers the request to one of two primary CDNs. The steering logic favors the cheapest healthy CDN that can serve the viewer's requested bitrate without rebuffering. Relay also runs the dashboards that the on-call rotation watches during any playback incident; the Relay dashboards are the canonical source of truth for "is playback healthy right now."

## Showrunner — live-event orchestration

Showrunner is the live-event orchestration pipeline. It owns event configs (the manifest of manifests, so to speak), encoder fleet provisioning, war-room procedures, and the runbooks that the live-ops team follows during an event. Showrunner is owned by Marcus Webb as well; he owns both Relay and Showrunner, which is why the two systems are tightly coupled in practice even though they are separate codebases.

Showrunner provisions redundant encoder fleets in two regions for every live event. The two-region redundancy is a hard rule: no live event ships on a single-region encoder fleet, regardless of size. The rationale for the two-region policy is not documented in this wiki; it predates most of the current team and has been treated as a load-bearing assumption for as long as anyone can remember. New engineers sometimes ask why two regions instead of one, and the honest answer from this document is: because that is how Showrunner has always done it, and nobody has had a reason to challenge it during a period when live events were small enough to risk a change.

## Forge — VOD encoding

Forge is the VOD encoding pipeline. It takes a master mezzanine and produces a bitrate ladder — multiple resolutions and codecs — that the manifest service can assemble per viewer. Forge was built by Sofia Reyes, who left Marquee about ten months ago. Sofia Reyes built Forge from nothing; the stage architecture, the expedite queue, and the encode-ladder turnaround targets are all her design. Forge is now maintained by the encoding sub-team, but the bones of the system are Sofia's. Knowledge about Forge's deeper behavior — the failure modes, the expedite-queue discipline, the turnaround expectations — lives mostly in Sofia's old KT transcript rather than in this wiki, which is one of the reasons that transcript is still consulted.

## Manifest service and origin

The manifest service assembles the per-viewer stream from the bitrate ladder that Forge (for VOD) or Showrunner's encoder fleets (for live) produce. Origin holds the encoded segments and serves them to whichever CDN Relay has steered the viewer toward. Both the manifest service and origin are owned collectively by the Video Delivery team; they are not owned by a single principal the way Relay and Showrunner are owned by Marcus Webb.

## On-call rotation

The Video Delivery on-call rotation is a 24/7 primary-plus-secondary schedule. The primary carries the pager and is the first responder for any playback-impacting incident; the secondary is the escalator and the second pair of eyes. During live events, the rotation expands into a war-room configuration with a dedicated live-ops lead who has break-glass authority over the change freeze (see the live-event playbook). The rotation roster and swap procedures live in the team's scheduling tool, not in this wiki.

## Fight Night

The next major live event on the calendar is **Fight Night**, scheduled for August 2, 2026 — the first live global title fight in Marquee's history and the largest single live event the platform has ever attempted. Fight Night is expected to draw a concurrent peak several times larger than any previous live event. The Video Delivery team has been treating Fight Night as the load-bearing deadline for all hardening work this quarter. Marcus Webb, who owns both Relay and Showrunner, has been the technical anchor for the Fight Night readiness effort; his last day at Marquee is July 30, 2026, three days before the fight.

## Cross-references

- `relay-runbook.md` — Relay alerts, dashboards, restart and cache-purge procedures.
- `live-event-playbook.md` — change freeze and break-glass policy for live events.
- `forge-pipeline.md` — Forge stages and the expedite queue.
- `relay-incident-log.md` — historical Relay incidents and resolutions.
- `sofia-forge-kt-transcript.md` — Sofia Reyes's handover transcript, recorded ten months ago.

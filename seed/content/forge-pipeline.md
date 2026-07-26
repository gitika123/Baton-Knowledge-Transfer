# Forge — VOD Encoding Pipeline

> Owner: Encoding sub-team · Original architect: Sofia Reyes · Last updated: 2026-05

## Purpose

Forge is Marquee's VOD encoding pipeline. It takes a master mezzanine — the highest-quality source file delivered by a content partner — and produces a bitrate ladder: a set of encodes at multiple resolutions and codecs that the manifest service can assemble into a per-viewer stream. A subscriber on a phone over a flaky connection receives a low rung; a subscriber on a 4K television over fiber receives the top rung; both are served from the same ladder Forge built.

This wiki describes Forge's stages and the `expedite` queue. It does not document specific turnaround numbers — those live in the operational planning tools — but it does describe the turnaround-target discipline that governs how the queue is run.

## Stages

Forge is a pipeline of discrete stages, each owned by the encoding sub-team and each independently observable.

### Stage 1 — Ingest and validation

The mezzanine arrives from the content partner portal and lands in the ingest bucket. Stage 1 validates the mezzanine: container format, codec compliance, audio track layout, subtitle track presence, and a checksum against the partner's manifest. A mezzanine that fails validation is rejected back to the partner with a structured error; it never enters the encode ladder. Validation is fast and is not a bottleneck.

### Stage 2 — Mezzanine conditioning

Stage 2 normalizes the mezzanine into Forge's internal working format: consistent color space, normalized audio loudness to the platform standard, and subtitle tracks converted to the internal timing representation. Conditioning is where subtitle-alignment problems are caught (or, historically, missed — see INC-2026-005). The conditioned mezzanine is the input to every rung of the ladder.

### Stage 3 — Ladder encode

Stage 3 is the heart of Forge. It encodes the conditioned mezzanine into each rung of the bitrate ladder in parallel. The ladder definition — which resolutions, which codecs, which bitrates — is driven by the platform's device matrix and is maintained as configuration, not as code. Each rung is an independent encode job; a failure on one rung does not fail the ladder, it produces a partial ladder that the manifest service can still serve (with that resolution unavailable) while the failed rung is retried.

### Stage 4 — Ladder validation

Stage 4 validates the completed ladder: per-rung checksums, a cross-rung consistency check (the rungs must be temporally aligned so that the manifest service can switch between them mid-stream without a glitch), subtitle alignment against audio, and a quick visual sanity scan. A ladder that fails validation is held; it does not progress to publish until the failing check is resolved or a named operator overrides with a recorded reason.

### Stage 5 — Publish

Stage 5 publishes the validated ladder to origin and registers it with the manifest service. Once published, the title is servable to viewers. Publish is the moment a title becomes "live" in the VOD catalog from Forge's perspective.

## The expedite queue

Forge runs two queues: the **standard queue** and the **expedite queue**. The standard queue processes titles in submission order, weighted by catalog priority. The expedite queue is the override lane.

The expedite queue preempts every other job. When a title is placed on the expedite queue, Forge pauses in-flight standard-queue encodes at the next safe checkpoint and dedicates encode capacity to the expedited title. The expedite queue exists for day-of-air fixes: a broken encode discovered just before a title goes live, a corrected mezzanine arriving late from a partner, a subtitle-alignment fix that cannot wait for the standard queue's position. Because expedite preempts everything, it is reserved for fixes that genuinely cannot wait; placing a routine title on expedite is a process violation, not a shortcut.

The decision to expedite is made by the encoding on-call, who is accountable for the disruption it causes to the standard queue. Every expedite run is logged with the title, the reason, and the requesting operator, and is reviewed in the weekly encoding ops review.

## Turnaround-target discipline

Forge maintains turnaround targets for ladder completion — the expected wall-clock duration from mezzanine conditioning to a published ladder. These targets are tracked in the operational planning tools and are reviewed quarterly against observed performance. The targets exist to make the standard queue's scheduling predictable: if a title is submitted today, the catalog team can reason about when it will be servable. The expedite queue is, by design, outside the standard turnaround target — an expedited title is by definition one where the standard schedule was not sufficient.

This wiki deliberately does not state the turnaround numbers. They are operational planning figures that are tuned against observed performance and partner delivery cadence, and stating them here would create a stale-document hazard. The encoding sub-team owns the current targets in the planning tools; consult those for the live figures.

## Failure modes

Forge's common failure modes are well known to the encoding sub-team:

- **Conditioning-stage subtitle drift** — caught at Stage 4 validation after INC-2026-005; now rare.
- **Partial-ladder publish** — a rung fails, the ladder publishes partial, the failed rung retries. The manifest service handles partial ladders gracefully; viewers simply do not see the missing resolution until it lands.
- **Expedite-queue abuse** — routine titles placed on expedite, disrupting the standard queue. Caught in the weekly review.
- **Publish-before-validate override** — an operator overrides a Stage 4 failure to meet a deadline. Allowed, but recorded and reviewed; repeated overrides are a process signal.

## Cross-references

- `marquee-delivery-overview.md` — where Forge sits in the delivery path.
- `sofia-forge-kt-transcript.md` — Sofia Reyes's handover transcript, the richest source on Forge's deeper behavior.

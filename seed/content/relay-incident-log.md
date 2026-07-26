# Relay Incident Log

> Owner: Video Delivery on-call · Format: one `##` section per incident, newest first

This log records the resolved incidents that shaped Relay's current operational posture. It is required reading for the on-call rotation. Each entry follows the same structure: summary, timeline, root cause, resolution, and the runbook or playbook change that came out of it.

## INC-2026-014 — Origin overload during the Crown Heights premiere

**Summary.** During the premiere of *Crown Heights*, origin egress saturated and rebuffer spiked for a subset of viewers in the eastern US for roughly nine minutes.

**Timeline.** The premiere crossed the concurrent-viewer threshold at 20:03 UTC. At 20:07 UTC, an operator initiated a full CDN cache purge to refresh a corrected metadata banner. By 20:09 UTC, origin egress was at saturation and rebuffer ratio on affected platforms had climbed above the SLO. The purge completed and the CDN repopulated by 20:16 UTC, and rebuffer returned to baseline by 20:18 UTC.

**Root cause.** A full cache purge was initiated mid-premiere. The purge flushed the edge cache at the moment of peak concurrent demand, sending the full segment-fetch load back to origin in a wave. Origin, which had been comfortably within headroom, saturated under the simultaneous repopulation demand. The purge itself was a routine operational action executed per the runbook's then-current guidance; the damage came from the timing, not the action.

**Resolution.** The on-call primary steered additional traffic to the secondary CDN to take pressure off origin while the cache repopulated. No break-glass change was required; the event was not inside a live-event freeze window (it was a VOD premiere, not a live event).

**Post-incident change.** The runbook was reviewed for purge-timing guidance. The standing purge procedure was retained, and a note was added that purges during peak concurrent windows should be scoped per-title or per-region rather than full where possible. This incident is the canonical example used in on-call onboarding for why purge scope matters.

## INC-2026-009 — Manifest bitrate mismatch after an encoder restart

**Summary.** A subset of Apple TV viewers saw rebuffering and resolution drops shortly after a Showrunner encoder restart during a live sports broadcast.

**Timeline.** At 18:42 UTC, the encoding on-call restarted a misbehaving encoder in the primary region. By 18:44 UTC, the rebuffer ratio panel showed an Apple-TV-specific spike. Relay steering health was normal; both CDNs were healthy. The spike was isolated to one platform.

**Root cause.** The restarted encoder came back producing a manifest with a bitrate ladder that did not match the manifest the Apple TV clients had already cached. The clients attempted to negotiate against the stale manifest, producing rebuffer and resolution downshifts. Relay and the CDNs were blameless; the issue was a manifest/encoder consistency problem after the restart.

**Resolution.** The encoding on-call forced a manifest refresh for the affected stream, after which Apple TV clients re-negotiated cleanly and rebuffer cleared within two minutes.

**Post-incident change.** Showrunner's encoder restart procedure was updated to include an explicit manifest refresh step. The incident is referenced in the runbook's rebuffer-by-platform diagnostic guidance: an Apple-TV-only rebuffer spike immediately after an encoder restart is almost always a manifest mismatch, not a CDN problem.

## INC-2026-005 — Subtitle desync on a serialized drama release

**Summary.** Viewers on web and Android reported subtitles drifting roughly two seconds behind audio on a newly released episode.

**Timeline.** Reports began at 02:15 UTC, roughly an hour after the episode's global release. The rebuffer ratio was normal; this was purely a subtitle-timing issue.

**Root cause.** A Forge encode-ladder stage had misaligned the subtitle track against the audio track by a consistent offset. The video itself was fine; only the subtitle timing was affected.

**Resolution.** The encoding sub-team re-ran the affected stage through the expedite queue to produce a corrected ladder, then purged the affected title per-region. Subtitles were correct for new viewers within twenty minutes; viewers already mid-session needed to reload.

**Post-incident change.** A subtitle-alignment check was added to the Forge ladder-validation stage.

## INC-2025-031 — Expired edge TLS certificate

**Summary.** A regional CDN edge node began failing TLS handshakes, producing playback failures for viewers in a single European country for roughly forty minutes.

**Timeline.** At 14:05 UTC, Relay's steering health showed an elevated 5xx rate on one CDN in one region. The failures were TLS handshake failures at the edge, not origin or manifest issues.

**Root cause.** An edge TLS certificate on the affected CDN node had expired without being renewed by the CDN provider's automation. Relay's health check had marked the node unhealthy but the regional steering weight had not fully shifted away before viewers experienced failures.

**Resolution.** The on-call primary opened a ticket with the CDN provider, which renewed the certificate. Relay's regional steering was manually weighted away from the affected node until the certificate was confirmed renewed.

**Post-incident change.** A certificate-expiry monitor was added to the dashboard stack, and Relay's regional steering weights were made more aggressive in response to sustained TLS handshake failures.

## INC-2025-022 — Relay steering oscillation during a regional CDN degradation

**Summary.** Relay rapidly alternated steering between the two CDNs for a region during a partial CDN degradation, producing uneven playback quality.

**Timeline.** At 09:30 UTC, one CDN in a region began returning elevated 5xx intermittently. Relay's health check flipped the steering weight to the other CDN, which then absorbed the load; when the first CDN's health check recovered briefly, Relay steered back, then flipped again as 5xx returned.

**Root cause.** The health-check hysteresis was too narrow for a flapping CDN, causing rapid steering oscillation. No CDN was fully down; one was flapping.

**Resolution.** The on-call primary widened the hysteresis on the regional steering weight via a config push, stabilizing steering on the healthy CDN until the degraded CDN's flapping stopped.

**Post-incident change.** The default hysteresis band was widened platform-wide, and a steering-oscillation alert was added.

## INC-2025-017 — Stale CDN cache served a withdrawn promo banner

**Summary.** A promotional banner that had been withdrawn from a title's metadata continued to appear for a slice of viewers for several hours.

**Timeline.** The banner was withdrawn at 11:00 UTC. Viewers continued to report seeing it through 15:00 UTC.

**Root cause.** The CDN edge cache for the metadata endpoint had a long TTL and was not purged when the banner was withdrawn. Relay had no involvement; the issue was a cache-TTL and purge-omission problem on a metadata path.

**Resolution.** A per-title purge of the metadata endpoint cleared the stale banner for new viewers within minutes.

**Post-incident change.** The metadata-change workflow was updated to include a purge step, and the metadata endpoint TTL was shortened.

## INC-2025-004 — Origin headroom miscalculation during a surprise traffic spike

**Summary.** An unannounced viral clip drove a concurrent-viewer spike that pushed origin egress briefly above the comfort headroom threshold.

**Timeline.** At 22:10 UTC, origin egress crossed the warning threshold. No SLO breach occurred, but the headroom that the team expected to hold was consumed faster than modeled.

**Root cause.** The headroom model assumed a smooth concurrent ramp; the viral clip produced a step-function jump that the model did not anticipate.

**Resolution.** No viewer-facing action was required. The on-call primary watched the dashboard stack until egress settled below the warning threshold.

**Post-incident change.** The headroom model was revised to include step-function scenarios, and the origin headroom target for normal traffic was raised.

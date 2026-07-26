# Sofia Reyes — Forge Knowledge-Transfer Transcript

> Legacy KT session · Giver: Sofia Reyes (Principal Engineer, Encoding — departed) · Interviewer: Baton agent · Recorded: 2025-09-04 (approximately ten months ago) · Project: video-delivery

This is a transcript of Sofia Reyes's handover session, recorded shortly before her departure from Marquee. Sofia built the Forge encoding pipeline. The session was conducted as a one-on-one interview between Sofia and the Baton interviewer agent. It is preserved here as the richest source of tacit knowledge about Forge's behavior, failure modes, and operational discipline.

---

**Interviewer:** Sofia, thanks for doing this. Let's start with the shape of the thing. When you hand someone Forge, what's the one-sentence description you want them to walk away with?

**Sofia:** Forge is a ladder factory. You hand it a mezzanine, it hands you back a stack of encodes that the manifest service can serve to any device on the planet. Everything else — the stages, the queues, the validation — is in service of that one promise: a clean ladder, on time, for any title.

**Interviewer:** Walk me through the stages as you think about them, not as the wiki lists them.

**Sofia:** Ingest and validation is the bouncer. Nothing bad gets in. Conditioning is where I spent the most debugging time of my life — normalizing audio loudness, fixing color space, and the subtitle timing, which is the thing that bites you if you blink. Then ladder encode, which is the parallel heart of it. Then validation, which is the thing I added after the third time we shipped a broken ladder. Then publish. Five stages, each one a seam you can debug independently.

**Interviewer:** The subtitle timing — is that the INC-2026-005 incident, or older?

**Sofia:** Older. That class of bug is ancient. We shipped a drama once where the subtitles drifted two seconds behind audio because the conditioning stage aligned subtitles against the wrong reference track. The validation stage didn't catch it because, at the time, validation didn't check subtitle alignment at all. I added the alignment check after that. The 2026 incident was the same class of bug sneaking back in when someone refactored the conditioning stage and didn't realize the alignment logic was load-bearing. It's the kind of thing that makes me want a test that literally nobody is allowed to delete.

**Interviewer:** Let's talk about turnaround. How long does a full encode ladder take for a two-hour title?

**Sofia:** A full bitrate ladder for a two-hour title takes about nine hours end to end. That's conditioning through publish, on the standard queue, with no retries. If a rung fails and retries, add the retry time. If it's on expedite, it's faster, but expedite is a different animal.

**Interviewer:** Tell me about the expedite queue. When does something go on expedite?

**Sofia:** The expedite queue preempts every other job, so it's reserved for day-of-air fixes. A broken encode discovered the morning a title goes live. A corrected mezzanine that arrives late from a partner. A subtitle fix that cannot wait. You do not put a routine title on expedite because you feel like it. Expedite pauses everything else at the next safe checkpoint and dedicates capacity to the one job. That's disruptive, and the disruption is only justified when the alternative is shipping a broken title to viewers.

**Interviewer:** Who decides what goes on expedite?

**Sofia:** The encoding on-call. They're accountable for the disruption to the standard queue. Every expedite run is logged — title, reason, operator — and reviewed in the weekly ops review. If someone is using expedite as a shortcut, the review catches it. The review is the deterrent. Without the review, expedite would become the default lane within a month, and the standard queue would starve.

**Interviewer:** What breaks in Forge that people don't expect?

**Sofia:** Partial ladders. A rung fails, the ladder publishes partial, the manifest service serves it without the missing resolution. Viewers don't see the missing rung; they just get a lower max resolution until the retry lands. That's graceful, and it's by design — I'd rather ship a partial ladder on time than a full ladder late. But new operators sometimes treat a partial-ladder publish as an incident. It's not. It's Forge working as intended. The incident is when a partial ladder ships and nobody notices the rung is still failing an hour later.

**Interviewer:** What about the publish-before-validate override?

**Sofia:** That exists because partners miss deadlines. Sometimes a title has to go live and Stage 4 has a failing check that the operator judges to be cosmetic. The override is allowed, but it's recorded and reviewed. If the same operator overrides the same check three weeks in a row, that's a process signal, not a person problem — either the check is too strict, or the partner delivery cadence is broken. I'd rather have the override than have someone ship a broken ladder to hit a deadline and hide it.

**Interviewer:** Is there anything about Forge that you've never written down because you assumed it was obvious?

**Sofia:** Yes. The ladder definition is configuration, not code. People assume the resolutions and codecs are hardcoded somewhere. They're not. They're driven by the device matrix config. If a new device class ships — say, a new VR headset with a weird resolution — you add a rung to the config, you don't write code. I've seen engineers spend a week looking for the ladder logic in the source before realizing it's a config file. Put that in your handover doc: the ladder is config.

**Interviewer:** What about Forge's relationship to Showrunner? They share the encoding on-call.

**Sofia:** They share the on-call, but they're different systems. Forge is VOD; Showrunner is live. Showrunner's encoder fleets are provisioned per event and torn down after. Forge's capacity is steady-state. The only place they really interact is when a live event needs a day-of-air encode fix and the encoding on-call has to decide whether to pull capacity from Forge's standard queue to handle it. That's a judgment call, and it's the on-call's call, not mine.

**Interviewer:** If you had to warn the next owner of Forge about one thing, what is it?

**Sofia:** Don't trust the ladder until validation passes. The temptation, under deadline pressure, is to look at a ladder that's mostly fine and ship it. The validation stage exists because mostly-fine ladders, shipped under pressure, are how you get subtitle desync on a flagship release. The validation stage is not bureaucracy. It is the thing that lets you sleep the night a title goes live.

**Interviewer:** Last question. Is there anything you wish you'd built into Forge before leaving?

**Sofia:** A harder wall between the standard queue and the expedite queue. Right now, expedite preempts at the next safe checkpoint, which is correct, but the checkpoint granularity is per-rung. I'd have made it finer, so a preempted standard job loses less work. It's a small thing, but it's the kind of small thing that compounds over thousands of titles. Whoever picks this up — the checkpoint granularity is the first thing I'd look at.

**Interviewer:** Thank you, Sofia. This is recorded and will be queryable with your name on every fact.

**Sofia:** Good. Make sure the nine-hours number and the expedite discipline are in there. Those are the two things people always re-ask me about.

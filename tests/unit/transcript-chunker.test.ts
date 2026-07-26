import { describe, it, expect } from "vitest";
import { parseTranscript, chunkTranscript } from "@/lib/ingest/transcript-chunker";

const TRANSCRIPT = `# Sofia Reyes — Forge KT Transcript

> Legacy session

---

**Interviewer:** Sofia, thanks for doing this. Let's start with the shape of the thing.

**Sofia:** Forge is a ladder factory. You hand it a mezzanine, it hands you back a stack of encodes that the manifest service can serve to any device on the planet. Everything else is in service of that one promise: a clean ladder, on time, for any title.

**Interviewer:** Walk me through the stages as you think about them.

**Sofia:** Ingest and validation is the bouncer. Nothing bad gets in. Conditioning is where I spent the most debugging time of my life — normalizing audio loudness, fixing color space, and the subtitle timing. Then ladder encode, which is the parallel heart of it. Then validation, which is the thing I added after the third time we shipped a broken ladder. Then publish. Five stages, each one a seam you can debug independently.

**Interviewer:** The subtitle timing — is that the INC-2026-005 incident?

**Sofia:** Older. That class of bug is ancient. We shipped a drama once where the subtitles drifted two seconds behind audio. The validation stage didn't catch it because validation didn't check subtitle alignment at all. I added the alignment check after that. The 2026 incident was the same class of bug sneaking back in when someone refactored the conditioning stage.

**Interviewer:** Let's talk about turnaround. How long does a full encode ladder take for a two-hour title?

**Sofia:** A full bitrate ladder for a two-hour title takes about nine hours end to end. That's conditioning through publish, on the standard queue, with no retries. If a rung fails and retries, add the retry time. If it's on expedite, it's faster, but expedite is a different animal.

**Interviewer:** Tell me about the expedite queue.

**Sofia:** The expedite queue preempts every other job, so it's reserved for day-of-air fixes. A broken encode discovered the morning a title goes live. A corrected mezzanine that arrives late from a partner. A subtitle fix that cannot wait. You do not put a routine title on expedite because you feel like it.

**Interviewer:** Who decides what goes on expedite?

**Sofia:** The encoding on-call. They're accountable for the disruption to the standard queue. Every expedite run is logged — title, reason, operator — and reviewed in the weekly ops review. If someone is using expedite as a shortcut, the review catches it.

**Interviewer:** What breaks in Forge that people don't expect?

**Sofia:** Partial ladders. A rung fails, the ladder publishes partial, the manifest service serves it without the missing resolution. Viewers don't see the missing rung; they just get a lower max resolution until the retry lands. That's graceful, and it's by design. But new operators sometimes treat a partial-ladder publish as an incident. It's not. It's Forge working as intended.

**Interviewer:** What about the publish-before-validate override?

**Sofia:** That exists because partners miss deadlines. Sometimes a title has to go live and Stage 4 has a failing check that the operator judges to be cosmetic. The override is allowed, but it's recorded and reviewed. If the same operator overrides the same check three weeks in a row, that's a process signal.
`;

describe("transcript chunker", () => {
  it("parseTranscript extracts turns with speaker labels", () => {
    const turns = parseTranscript(TRANSCRIPT);
    expect(turns.length).toBeGreaterThan(0);
    const speakers = new Set(turns.map((t) => t.speaker));
    expect(speakers.has("Interviewer")).toBe(true);
    expect(speakers.has("Sofia")).toBe(true);
  });

  it("never splits mid-turn", () => {
    const chunks = chunkTranscript(TRANSCRIPT, "test");
    for (const chunk of chunks) {
      for (const turn of chunk.turns) {
        // Each turn's text should be intact in the chunk
        expect(chunk.text).toContain(turn.text.slice(0, 50));
      }
    }
  });

  it("windows ≈ 800 tokens", () => {
    const chunks = chunkTranscript(TRANSCRIPT, "test");
    // Most chunks should be under ~1000 tokens (800 target + some overflow for last turn)
    for (const chunk of chunks) {
      expect(chunk.tokenEstimate).toBeLessThanOrEqual(1200);
    }
    // At least one chunk should be close to 800
    if (chunks.length > 1) {
      const maxTokens = Math.max(...chunks.map((c) => c.tokenEstimate));
      expect(maxTokens).toBeGreaterThan(300);
    }
  });

  it("speaker labels preserved per chunk", () => {
    const chunks = chunkTranscript(TRANSCRIPT, "test");
    for (const chunk of chunks) {
      expect(chunk.speakers.length).toBeGreaterThan(0);
      for (const speaker of chunk.speakers) {
        expect(speaker).toBeTruthy();
      }
    }
  });

  it("40-turn transcript yields ≥ 2 windows with correct turn coverage", () => {
    // Generate a 40-turn transcript
    let bigTranscript = "# Big Transcript\n\n---\n\n";
    for (let i = 0; i < 20; i++) {
      bigTranscript += `**Interviewer:** Question number ${i + 1}. ${"This is a question with enough text to be meaningful. ".repeat(3)}\n\n`;
      bigTranscript += `**Sofia:** Answer number ${i + 1}. ${"This is an answer with enough text to be meaningful and to fill up the token window. ".repeat(5)}\n\n`;
    }
    const turns = parseTranscript(bigTranscript);
    expect(turns.length).toBe(40);

    const chunks = chunkTranscript(bigTranscript, "test");
    expect(chunks.length).toBeGreaterThanOrEqual(2);

    // No turn lost: all turn indices should be covered
    const allTurnIndices = chunks.flatMap((c) => c.turns.map((t) => t.turnIndex));
    const expectedIndices = Array.from({ length: 40 }, (_, i) => i);
    expect(allTurnIndices.sort((a, b) => a - b)).toEqual(expectedIndices);

    // No duplicate: each turn index appears exactly once
    expect(new Set(allTurnIndices).size).toBe(allTurnIndices.length);
  });

  it("empty transcript → 0 chunks", () => {
    const chunks = chunkTranscript("# Empty\n\nNo turns here.", "test");
    expect(chunks).toHaveLength(0);
  });
});

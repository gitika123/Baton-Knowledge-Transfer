import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { scoreCandidate, selectCandidate, cosineSim } from "@/lib/interview/scoring";
import type { Candidate } from "@/lib/interview/candidates";
import { _resetConfigCache } from "@/config";

// Helper: create a candidate with a synthetic embedding
function makeCandidate(
  id: string,
  type: Candidate["type"],
  embedding: number[],
  order: number,
  extra: Partial<Candidate> = {},
): Candidate {
  return { id, type, text: id, embedding, order, ...extra };
}

// Helper: create a vector at a specific angle for deterministic cosine
function vec(angle: number, dim: number = 4): number[] {
  const v = new Array(dim).fill(0);
  v[0] = Math.cos(angle);
  v[1] = Math.sin(angle);
  return v;
}

describe("planner scoring (D6.3)", () => {
  beforeAll(() => {
    _resetConfigCache();
  });

  describe("cosineSim", () => {
    it("returns 1 for identical vectors", () => {
      const v = [1, 0, 0, 0];
      expect(cosineSim(v, v)).toBeCloseTo(1, 5);
    });

    it("returns 0 for orthogonal vectors", () => {
      expect(cosineSim([1, 0], [0, 1])).toBeCloseTo(0, 5);
    });

    it("returns -1 for opposite vectors", () => {
      expect(cosineSim([1, 0], [-1, 0])).toBeCloseTo(-1, 5);
    });

    it("returns 0 for empty vectors", () => {
      expect(cosineSim([], [])).toBe(0);
    });
  });

  describe("scoreCandidate — exact arithmetic", () => {
    it("escalation base = 100, no relevance, no repetition", () => {
      const c = makeCandidate("esc-1", "escalation", vec(0), 0);
      const scored = scoreCandidate(c, null, []);
      expect(scored.basePriority).toBe(100);
      expect(scored.relevanceBonus).toBe(0);
      expect(scored.repetitionPenalty).toBe(0);
      expect(scored.score).toBe(100);
    });

    it("contradiction base = 80", () => {
      const c = makeCandidate("contra-1", "contradiction", vec(0), 0);
      const scored = scoreCandidate(c, null, []);
      expect(scored.score).toBe(80);
    });

    it("gap base = 60", () => {
      const c = makeCandidate("gap-1", "gap", vec(0), 0);
      const scored = scoreCandidate(c, null, []);
      expect(scored.score).toBe(60);
    });

    it("followup base = 40", () => {
      const c = makeCandidate("fu-1", "followup", vec(0), 0);
      const scored = scoreCandidate(c, null, []);
      expect(scored.score).toBe(40);
    });

    it("relevanceBonus = 20 × cosine(candidate, lastUtterance)", () => {
      const c = makeCandidate("fu-1", "followup", vec(0), 0);
      const lastUtterance = vec(0); // identical → cosine = 1
      const scored = scoreCandidate(c, lastUtterance, []);
      // 40 + 20×1 - 0 = 60
      expect(scored.relevanceBonus).toBeCloseTo(20, 5);
      expect(scored.score).toBeCloseTo(60, 5);
    });

    it("relevanceBonus = 0 at session start (null lastUtterance)", () => {
      const c = makeCandidate("fu-1", "followup", vec(0), 0);
      const scored = scoreCandidate(c, null, []);
      expect(scored.relevanceBonus).toBe(0);
    });

    it("repetitionPenalty = 50 when cosine ≥ 0.9 vs asked question", () => {
      const c = makeCandidate("fu-1", "followup", vec(0), 0);
      const asked = [vec(0)]; // identical → cosine = 1 ≥ 0.9
      // Use orthogonal last utterance so relevanceBonus = 0
      const lastUtterance = vec(Math.PI / 2); // orthogonal to vec(0)
      const scored = scoreCandidate(c, lastUtterance, asked);
      expect(scored.repetitionPenalty).toBe(50);
      // 40 + 20×0 - 50 = -10
      expect(scored.score).toBeCloseTo(-10, 5);
    });

    it("repetitionPenalty = 0 when cosine < 0.9 vs asked question", () => {
      const c = makeCandidate("fu-1", "followup", vec(0), 0);
      // 90 degree angle → cosine ≈ 0 < 0.9
      const asked = [vec(Math.PI / 2)];
      const scored = scoreCandidate(c, vec(1), asked);
      expect(scored.repetitionPenalty).toBe(0);
    });

    it("sim 0.91 → −50 applied", () => {
      // Create two vectors with cosine ≈ 0.91
      const angle = Math.acos(0.91);
      const c = makeCandidate("fu-1", "followup", vec(0), 0);
      const asked = [vec(angle)]; // cosine = cos(angle) = 0.91
      const scored = scoreCandidate(c, vec(1), asked);
      expect(scored.repetitionPenalty).toBe(50);
    });

    it("sim 0.89 → not applied", () => {
      const angle = Math.acos(0.89);
      const c = makeCandidate("fu-1", "followup", vec(0), 0);
      const asked = [vec(angle)];
      const scored = scoreCandidate(c, vec(1), asked);
      expect(scored.repetitionPenalty).toBe(0);
    });
  });

  describe("selectCandidate", () => {
    it("selects highest score", () => {
      const candidates = [
        makeCandidate("gap-1", "gap", vec(0), 0),
        makeCandidate("esc-1", "escalation", vec(0), 1),
        makeCandidate("fu-1", "followup", vec(0), 2),
      ];
      const selected = selectCandidate(candidates, null, [], 0);
      expect(selected?.candidate.type).toBe("escalation");
      expect(selected?.score).toBe(100);
    });

    it("ties → older first (lower order)", () => {
      const candidates = [
        makeCandidate("gap-1", "gap", vec(0), 0),
        makeCandidate("gap-2", "gap", vec(0), 1),
      ];
      const selected = selectCandidate(candidates, null, [], 0);
      expect(selected?.candidate.id).toBe("gap-1");
    });

    it("empty candidates → null", () => {
      const selected = selectCandidate([], null, [], 0);
      expect(selected).toBeNull();
    });

    it("empty candidates → follow-up fallback (caller responsibility)", () => {
      // The scorer returns null for empty; the caller generates a follow-up fallback
      const selected = selectCandidate([], null, [], 0);
      expect(selected).toBeNull();
    });

    it("escalation starvation: forced at turn 4 (escalationWaitTurns >= 4)", () => {
      // Escalation is NOT top-scored (follow-up has high relevance)
      const candidates = [
        makeCandidate("esc-1", "escalation", vec(0), 0),
        makeCandidate("fu-1", "followup", vec(0), 1),
      ];
      // Follow-up has relevance bonus (identical to last utterance)
      const lastUtterance = vec(0);
      // Without weaving rule: follow-up = 40 + 20 = 60, escalation = 100 → escalation wins
      // But with high relevance for follow-up and low for escalation:
      const candidates2 = [
        makeCandidate("esc-1", "escalation", vec(Math.PI / 2), 0), // orthogonal to utterance
        makeCandidate("fu-1", "followup", vec(0), 1), // identical to utterance → +20
      ];
      // Without weaving: escalation = 100 + 0 = 100, follow-up = 40 + 20 = 60 → escalation wins
      // To make follow-up win, we need escalation to have repetition penalty
      const askedEmbeddings = [vec(Math.PI / 2)]; // matches escalation → -50
      // escalation = 100 + 0 - 50 = 50, follow-up = 40 + 20 - 0 = 60 → follow-up wins
      const selectedNoWeave = selectCandidate(candidates2, lastUtterance, askedEmbeddings, 0);
      expect(selectedNoWeave?.candidate.type).toBe("followup");

      // With weaving rule (waitTurns >= 4): escalation is forced
      const selectedWithWeave = selectCandidate(candidates2, lastUtterance, askedEmbeddings, 4);
      expect(selectedWithWeave?.candidate.type).toBe("escalation");
    });

    it("escalation NOT forced when waitTurns < 4", () => {
      const candidates = [
        makeCandidate("esc-1", "escalation", vec(Math.PI / 2), 0),
        makeCandidate("fu-1", "followup", vec(0), 1),
      ];
      const askedEmbeddings = [vec(Math.PI / 2)];
      const selected = selectCandidate(candidates, vec(0), askedEmbeddings, 3);
      expect(selected?.candidate.type).toBe("followup");
    });
  });
});

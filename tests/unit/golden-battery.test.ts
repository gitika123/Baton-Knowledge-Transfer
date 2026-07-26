import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const BatterySchema = z.object({
  version: z.number(),
  questions: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      expected: z.object({
        class: z.enum(["grounded", "refused"]),
        sourcePattern: z.string().nullable().optional(),
        authorPattern: z.string().nullable().optional(),
        routedToPattern: z.string().nullable().optional(),
        note: z.string().optional(),
      }),
      paraphrases: z.array(z.string()),
    }),
  ),
});

const battery = JSON.parse(
  readFileSync(resolve(process.cwd(), "golden/questions.json"), "utf8"),
);

// Read all seed files for the ungrounded-question grep guard
const seedDir = resolve(process.cwd(), "seed/content");
const seedFiles = readdirSync(seedDir);
const seedContents = seedFiles.map((f) => ({
  filename: f,
  content: readFileSync(resolve(seedDir, f), "utf8"),
}));

describe("golden battery schema and content", () => {
  it("questions.json is schema-valid", () => {
    const parsed = BatterySchema.safeParse(battery);
    expect(parsed.success).toBe(true);
  });

  it("has ≥ 5 paraphrase groups (questions with paraphrases)", () => {
    const withParaphrases = battery.questions.filter((q: any) => q.paraphrases.length > 0);
    expect(withParaphrases.length).toBeGreaterThanOrEqual(5);
  });

  it("has ≥ 5 novel grounded questions", () => {
    const novelGrounded = battery.questions.filter(
      (q: any) => q.id.startsWith("N") && q.expected.class === "grounded",
    );
    expect(novelGrounded.length).toBeGreaterThanOrEqual(5);
  });

  it("has ≥ 5 novel ungrounded questions", () => {
    const novelUngrounded = battery.questions.filter(
      (q: any) => q.id.startsWith("U") && q.expected.class === "refused",
    );
    expect(novelUngrounded.length).toBeGreaterThanOrEqual(5);
  });

  it("every novel-ungrounded question's key terms are ABSENT from all seed files", () => {
    const ungroundedQuestions = battery.questions.filter(
      (q: any) => q.id.startsWith("U") && q.expected.class === "refused",
    );

    const topicPhrases: Record<string, string[]> = {
      U1: ["drm", "drm license", "license renewal"],
      U2: ["mobile-app", "mobile app", "release cadence", "ios app"],
      U3: ["cdn contract", "contract pricing", "per terabyte", "cdn pricing"],
      U4: ["data-retention", "data retention", "retention policy", "watch history"],
      U5: ["billing system", "billing", "refunds", "refund"],
    };

    for (const q of ungroundedQuestions) {
      const phrases = topicPhrases[q.id];
      if (!phrases) continue;

      for (const phrase of phrases) {
        for (const seed of seedContents) {
          const seedLower = seed.content.toLowerCase();
          expect(seedLower).not.toContain(phrase.toLowerCase());
        }
      }
    }
  });

  it("all 5 matrix questions (Q1-Q5) are present", () => {
    const matrixIds = ["Q1", "Q2", "Q3", "Q4", "Q5"];
    for (const id of matrixIds) {
      const found = battery.questions.find((q: any) => q.id === id);
      expect(found).toBeDefined();
    }
  });

  it("Q3 paraphrases include adversarial phrasings from", () => {
    const q3 = battery.questions.find((q: any) => q.id === "Q3");
    expect(q3).toBeDefined();
    const paraphraseTexts = q3!.paraphrases.join(" ").toLowerCase();
    expect(paraphraseTexts).toContain("switch cdns");
    expect(paraphraseTexts).toContain("cdn swap");
  });
});

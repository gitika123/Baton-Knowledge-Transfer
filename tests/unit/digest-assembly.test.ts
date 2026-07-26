import { describe, it, expect } from "vitest";
import { assembleDigest, type QueuedQuestion } from "@/lib/interview/digest";

function makeQuestion(overrides: Partial<QueuedQuestion> & { id: string }): QueuedQuestion {
  return {
    text: `Question ${overrides.id}`,
    askerUserId: "jamie",
    askerName: "Jamie Torres",
    askerAvatarUrl: null,
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("digest assembly (D8.3)", () => {
  it("empty state: zero queued → no hero card data", () => {
    const result = assembleDigest([]);
    expect(result.totalCount).toBe(0);
    expect(result.askerCount).toBe(0);
    expect(result.groups).toEqual([]);
    expect(result.hasQuestions).toBe(false);
  });

  it("groups questions by asker with correct counts", () => {
    const questions: QueuedQuestion[] = [
      makeQuestion({ id: "q1", askerUserId: "jamie", askerName: "Jamie Torres", createdAt: "2026-01-01T00:00:00Z" }),
      makeQuestion({ id: "q2", askerUserId: "jamie", askerName: "Jamie Torres", createdAt: "2026-01-02T00:00:00Z" }),
      makeQuestion({ id: "q3", askerUserId: "alex", askerName: "Alex Chen", createdAt: "2026-01-03T00:00:00Z" }),
    ];
    const result = assembleDigest(questions);
    expect(result.totalCount).toBe(3);
    expect(result.askerCount).toBe(2);
    expect(result.hasQuestions).toBe(true);

    // Jamie has 2 questions, Alex has 1 — Jamie's group comes first
    expect(result.groups[0].askerName).toBe("Jamie Torres");
    expect(result.groups[0].questionCount).toBe(2);
    expect(result.groups[1].askerName).toBe("Alex Chen");
    expect(result.groups[1].questionCount).toBe(1);
  });

  it("sorts groups by question count desc, then asker name asc", () => {
    const questions: QueuedQuestion[] = [
      makeQuestion({ id: "q1", askerUserId: "zoe", askerName: "Zoe Park", createdAt: "2026-01-01T00:00:00Z" }),
      makeQuestion({ id: "q2", askerUserId: "amy", askerName: "Amy Lee", createdAt: "2026-01-02T00:00:00Z" }),
      makeQuestion({ id: "q3", askerUserId: "amy", askerName: "Amy Lee", createdAt: "2026-01-03T00:00:00Z" }),
    ];
    const result = assembleDigest(questions);
    // Amy has 2, Zoe has 1 → Amy first
    expect(result.groups[0].askerName).toBe("Amy Lee");
    expect(result.groups[1].askerName).toBe("Zoe Park");
  });

  it("sorts questions within a group by createdAt asc (oldest first)", () => {
    const questions: QueuedQuestion[] = [
      makeQuestion({ id: "q3", askerUserId: "jamie", askerName: "Jamie Torres", createdAt: "2026-03-01T00:00:00Z" }),
      makeQuestion({ id: "q1", askerUserId: "jamie", askerName: "Jamie Torres", createdAt: "2026-01-01T00:00:00Z" }),
      makeQuestion({ id: "q2", askerUserId: "jamie", askerName: "Jamie Torres", createdAt: "2026-02-01T00:00:00Z" }),
    ];
    const result = assembleDigest(questions);
    expect(result.groups[0].questions.map((q) => q.id)).toEqual(["q1", "q2", "q3"]);
  });

  it("preserves asker avatar URL in groups", () => {
    const questions: QueuedQuestion[] = [
      makeQuestion({ id: "q1", askerUserId: "jamie", askerName: "Jamie Torres", askerAvatarUrl: "https://example.com/avatar.png" }),
    ];
    const result = assembleDigest(questions);
    expect(result.groups[0].askerAvatarUrl).toBe("https://example.com/avatar.png");
  });
});

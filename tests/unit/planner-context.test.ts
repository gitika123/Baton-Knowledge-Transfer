import { describe, it, expect } from "vitest";
import { buildPlannerContext, computeDaysLeft, type OwnedSystem, type OpenGap, type ConversationTurn } from "@/lib/interview/planner-context";
import { buildInterviewerSystemPrompt } from "@/lib/interview/prompt";
import type { Profile } from "@/lib/appdata/port";

const fixtureProfile: Profile = {
  user_id: "marcus",
  email: "marcus@marquee.demo",
  name: "Marcus Webb",
  role: "expert",
  avatar_url: null,
  departure_date: new Date(Date.now() + 24 * 86400000).toISOString().slice(0, 10),
  graph_person_id: "person-marcus",
};

const fixtureSystems: OwnedSystem[] = [
  { id: "system-relay", name: "Relay", factCount: 34 },
  { id: "system-showrunner", name: "Showrunner", factCount: 12 },
];

const fixtureGaps: OpenGap[] = [
  { id: "gap-1", kind: "mentioned_not_elaborated", entityName: "Relay", severity: 8 },
  { id: "gap-2", kind: "risk_without_resolution", entityName: "Forge", severity: 5 },
];

describe("planner context assembler (pure)", () => {
  it("includes owned systems in summary", () => {
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", [], fixtureSystems, fixtureGaps);
    expect(ctx.summary).toContain("Relay");
    expect(ctx.summary).toContain("Showrunner");
    expect(ctx.summary).toContain("34 facts captured");
  });

  it("includes open gaps in summary", () => {
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", [], fixtureSystems, fixtureGaps);
    expect(ctx.summary).toContain("Relay");
    expect(ctx.summary).toContain("severity 8");
    expect(ctx.summary).toContain("mentioned_not_elaborated");
  });

  it("truncates conversation window to last 10 turns", () => {
    const turns: ConversationTurn[] = Array.from({ length: 15 }, (_, i) => ({
      speaker: i % 2 === 0 ? "expert" : "agent" ,
      text: `Turn ${i}`,
    }));
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", turns, fixtureSystems, fixtureGaps);
    expect(ctx.recentTurns.length).toBe(10);
    expect(ctx.recentTurns[0].text).toBe("Turn 5");
    expect(ctx.recentTurns[9].text).toBe("Turn 14");
  });

  it("opening turn has candidateType=opening and targets top gap", () => {
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", [], fixtureSystems, fixtureGaps);
    expect(ctx.candidateType).toBe("opening");
    expect(ctx.target).toContain("Relay");
    expect(ctx.target).toContain("TARGET");
  });

  it("follow-up turn has candidateType=followup and references last expert utterance", () => {
    const turns: ConversationTurn[] = [
      { speaker: "agent", text: "What breaks in Relay?" },
      { speaker: "expert", text: "The CDN steering logic fails when the primary goes down" },
    ];
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", turns, fixtureSystems, fixtureGaps);
    expect(ctx.candidateType).toBe("followup");
    expect(ctx.target).toContain("CDN steering logic fails");
  });

  it("summary includes conversation turns when present", () => {
    const turns: ConversationTurn[] = [
      { speaker: "agent", text: "Hello" },
      { speaker: "expert", text: "Hi there" },
    ];
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", turns, fixtureSystems, fixtureGaps);
    expect(ctx.summary).toContain("agent: Hello");
    expect(ctx.summary).toContain("expert: Hi there");
  });

  it("summary shows opening message when no turns", () => {
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", [], fixtureSystems, fixtureGaps);
    expect(ctx.summary).toContain("this is the opening");
  });

  it("handles empty owned systems gracefully", () => {
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", [], [], fixtureGaps);
    expect(ctx.summary).toContain("no owned systems found");
  });

  it("handles empty gaps gracefully", () => {
    const ctx = buildPlannerContext(fixtureProfile, "video-delivery", [], fixtureSystems, []);
    expect(ctx.summary).toContain("no open gaps");
    expect(ctx.target).toContain("Relay");
  });
});

describe("computeDaysLeft", () => {
  it("computes days from a future date", () => {
    const future = new Date(Date.now() + 24 * 86400000).toISOString().slice(0, 10);
    const days = computeDaysLeft(future);
    expect(days).toBeGreaterThanOrEqual(23);
    expect(days).toBeLessThanOrEqual(25);
  });

  it("returns 0 for null departure", () => {
    expect(computeDaysLeft(null)).toBe(0);
  });

  it("returns 0 for past date", () => {
    const past = "2020-01-01";
    expect(computeDaysLeft(past)).toBe(0);
  });

  it("does not hardcode 24 — computes from actual date", () => {
    const far = new Date(Date.now() + 100 * 86400000).toISOString().slice(0, 10);
    const days = computeDaysLeft(far);
    expect(days).toBeGreaterThan(90);
  });
});

describe("interviewer system prompt interpolation (D6.4)", () => {
  it("fills {company}, {expertName}, {daysLeft} from live data", () => {
    const daysLeft = computeDaysLeft(fixtureProfile.departure_date);
    const prompt = buildInterviewerSystemPrompt({
      company: "Marquee",
      expertName: fixtureProfile.name,
      role: fixtureProfile.role,
      daysLeft,
    });
    expect(prompt).toContain("Marquee");
    expect(prompt).toContain("Marcus Webb");
    expect(prompt).toContain(`${daysLeft} days`);
    // Verify the daysLeft value is computed, not hardcoded — use a different date
    const farProfile: Profile = {
      ...fixtureProfile,
      departure_date: new Date(Date.now() + 100 * 86400000).toISOString().slice(0, 10),
    };
    const farDays = computeDaysLeft(farProfile.departure_date);
    const farPrompt = buildInterviewerSystemPrompt({
      company: "Marquee",
      expertName: farProfile.name,
      role: farProfile.role,
      daysLeft: farDays,
    });
    expect(farPrompt).toContain(`${farDays} days`);
    expect(farDays).toBeGreaterThan(90);
  });

  it("contains the locked D6.4 rules", () => {
    const prompt = buildInterviewerSystemPrompt({
      company: "Marquee",
      expertName: "Test",
      role: "expert",
      daysLeft: 10,
    });
    expect(prompt).toContain("Ask exactly ONE question per turn");
    expect(prompt).toContain("Never fabricate graph content");
    expect(prompt).toContain("Prefer probing over breadth");
  });
});

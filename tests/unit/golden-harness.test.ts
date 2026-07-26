import { describe, it, expect } from "vitest";
import { evaluateResponse, type GoldenResponse, type GoldenExpected } from "@/lib/golden/evaluator";

function makeGroundedResponse(overrides: Partial<GoldenResponse> = {}): GoldenResponse {
  return {
    confidenceBand: "medium",
    citations: [
      {
        factId: "fact-1",
        author: { name: "Sofia Reyes" },
        source: { title: "Sofia Forge KT", filename: "sofia-forge-kt-transcript.md", kind: "Document" },
      },
    ],
    escalation: null,
    ...overrides,
  };
}

function makeRefusedResponse(overrides: Partial<GoldenResponse> = {}): GoldenResponse {
  return {
    confidenceBand: "refused",
    citations: [],
    escalation: {
      routedToName: "Marcus Webb",
      ruleNumber: 1,
    },
    ...overrides,
  };
}

describe("golden harness behavior-class evaluator", () => {
  it("grounded-pass: correct class + citations non-empty + source pattern matches", () => {
    const expected: GoldenExpected = {
      class: "grounded",
      sourcePattern: "sofia",
      authorPattern: "Sofia Reyes",
    };
    const response = makeGroundedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(true);
    expect(result.actualClass).toBe("grounded");
  });

  it("grounded-fail: band refused when grounded expected", () => {
    const expected: GoldenExpected = { class: "grounded" };
    const response = makeRefusedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(false);
    expect(result.actualClass).toBe("refused");
    expect(result.reason).toContain("Expected class grounded");
  });

  it("grounded-fail: citations empty when grounded expected", () => {
    const expected: GoldenExpected = { class: "grounded" };
    const response = makeGroundedResponse({ citations: [] });
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain("citations are empty");
  });

  it("grounded-fail: source pattern not found in citations", () => {
    const expected: GoldenExpected = {
      class: "grounded",
      sourcePattern: "relay-runbook",
    };
    const response = makeGroundedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain("relay-runbook");
  });

  it("grounded-fail: author pattern not found in citations", () => {
    const expected: GoldenExpected = {
      class: "grounded",
      authorPattern: "Marcus Webb",
    };
    const response = makeGroundedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain("Marcus Webb");
  });

  it("refused-pass: correct class + escalation exists + routedTo matches", () => {
    const expected: GoldenExpected = {
      class: "refused",
      routedToPattern: "Marcus",
    };
    const response = makeRefusedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(true);
    expect(result.actualClass).toBe("refused");
  });

  it("refused-fail: answered when refused expected", () => {
    const expected: GoldenExpected = { class: "refused" };
    const response = makeGroundedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(false);
    expect(result.actualClass).toBe("grounded");
  });

  it("refused-fail: no escalation when refused expected", () => {
    const expected: GoldenExpected = { class: "refused" };
    const response = makeRefusedResponse({ escalation: null });
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain("no escalation");
  });

  it("refused-fail: routedTo pattern not matched", () => {
    const expected: GoldenExpected = {
      class: "refused",
      routedToPattern: "Sofia",
    };
    const response = makeRefusedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain("Sofia");
  });

  it("source-pattern match logic: case-insensitive", () => {
    const expected: GoldenExpected = {
      class: "grounded",
      sourcePattern: "SOFIA",
    };
    const response = makeGroundedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(true);
  });

  it("author-pattern match logic: partial match", () => {
    const expected: GoldenExpected = {
      class: "grounded",
      authorPattern: "Sofia",
    };
    const response = makeGroundedResponse();
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(true);
  });

  it("high band counts as grounded", () => {
    const expected: GoldenExpected = { class: "grounded" };
    const response = makeGroundedResponse({ confidenceBand: "high" });
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(true);
    expect(result.actualClass).toBe("grounded");
  });

  it("source-pattern matches on filename when title does not match", () => {
    const expected: GoldenExpected = {
      class: "grounded",
      sourcePattern: "sofia-forge-kt",
    };
    const response = makeGroundedResponse({
      citations: [
        {
          factId: "fact-x",
          author: { name: "Sofia Reyes" },
          source: { title: "Some Other Title", filename: "sofia-forge-kt-transcript.md", kind: "Document" },
        },
      ],
    });
    const result = evaluateResponse(expected, response);
    expect(result.pass).toBe(true);
  });
});

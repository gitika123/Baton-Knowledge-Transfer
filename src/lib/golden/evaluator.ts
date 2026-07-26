/**
 * Golden harness behavior-class evaluator (spec Testing Decisions).
 * Pure functions that evaluate an API response against expected behavior.
 */

export interface GoldenExpected {
  class: "grounded" | "refused";
  sourcePattern?: string | null;
  authorPattern?: string | null;
  routedToPattern?: string | null;
}

export interface GoldenResponse {
  confidenceBand: "high" | "medium" | "refused";
  citations: Array<{
    factId: string;
    author: { name: string } | null;
    source: { title: string | null; filename: string | null; kind: string } | null;
  }>;
  escalation?: {
    routedToName: string;
    ruleNumber: number;
  } | null;
  relatedFacts?: Array<{
    factId: string;
    author: { name: string } | null;
    source: { title: string | null; filename: string | null; kind: string } | null;
  }>;
}

export interface EvalResult {
  pass: boolean;
  actualClass: "grounded" | "refused";
  reason: string;
  sourceMatched: boolean;
  authorMatched: boolean;
  routedToMatched: boolean;
}

function matchesPattern(value: string | null | undefined, pattern: string): boolean {
  if (!value) return false;
  return value.toLowerCase().includes(pattern.toLowerCase());
}

function citationsContainPattern(
  citations: GoldenResponse["citations"],
  sourcePattern: string,
): boolean {
  return citations.some((c) => {
    if (c.source?.title && matchesPattern(c.source.title, sourcePattern)) return true;
    if (c.source?.filename && matchesPattern(c.source.filename, sourcePattern)) return true;
    return false;
  });
}

function citationsContainAuthor(
  citations: GoldenResponse["citations"],
  authorPattern: string,
): boolean {
  return citations.some((c) => c.author && matchesPattern(c.author.name, authorPattern));
}

/**
 * Evaluate a golden response against expected behavior.
 */
export function evaluateResponse(
  expected: GoldenExpected,
  response: GoldenResponse,
): EvalResult {
  const actualClass: "grounded" | "refused" =
    response.confidenceBand === "refused" ? "refused" : "grounded";

  // Class check
  if (expected.class !== actualClass) {
    return {
      pass: false,
      actualClass,
      reason: `Expected class ${expected.class} but got ${actualClass} (band: ${response.confidenceBand})`,
      sourceMatched: false,
      authorMatched: false,
      routedToMatched: false,
    };
  }

  // For grounded: check citations non-empty
  if (expected.class === "grounded") {
    if (response.citations.length === 0) {
      return {
        pass: false,
        actualClass,
        reason: "Expected grounded but citations are empty",
        sourceMatched: false,
        authorMatched: false,
        routedToMatched: false,
      };
    }
  }

  // For refused: check escalation exists
  if (expected.class === "refused") {
    if (!response.escalation) {
      return {
        pass: false,
        actualClass,
        reason: "Expected refused but no escalation in response",
        sourceMatched: false,
        authorMatched: false,
        routedToMatched: false,
      };
    }
  }

  // Source pattern check (for grounded)
  let sourceMatched = true;
  if (expected.sourcePattern && expected.class === "grounded") {
    sourceMatched = citationsContainPattern(response.citations, expected.sourcePattern);
    if (!sourceMatched) {
      return {
        pass: false,
        actualClass,
        reason: `Expected source pattern "${expected.sourcePattern}" not found in citations`,
        sourceMatched,
        authorMatched: true,
        routedToMatched: true,
      };
    }
  }

  // Author pattern check (for grounded)
  let authorMatched = true;
  if (expected.authorPattern && expected.class === "grounded") {
    authorMatched = citationsContainAuthor(response.citations, expected.authorPattern);
    if (!authorMatched) {
      return {
        pass: false,
        actualClass,
        reason: `Expected author pattern "${expected.authorPattern}" not found in citations`,
        sourceMatched,
        authorMatched,
        routedToMatched: true,
      };
    }
  }

  // Routed-to pattern check (for refused)
  let routedToMatched = true;
  if (expected.routedToPattern && expected.class === "refused") {
    routedToMatched = response.escalation
      ? matchesPattern(response.escalation.routedToName, expected.routedToPattern)
      : false;
    if (!routedToMatched) {
      return {
        pass: false,
        actualClass,
        reason: `Expected routedTo pattern "${expected.routedToPattern}" not matched (got: ${response.escalation?.routedToName ?? "none"})`,
        sourceMatched,
        authorMatched,
        routedToMatched,
      };
    }
  }

  return {
    pass: true,
    actualClass,
    reason: `Class ${actualClass} matches expected`,
    sourceMatched,
    authorMatched,
    routedToMatched,
  };
}

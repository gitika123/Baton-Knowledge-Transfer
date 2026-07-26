/**
 * Default fake-LLM fixtures.
 * Loaded into the shared FakeLlmClient only when
 * `BATON_LOAD_DEFAULT_FIXTURES=true` (set by the Playwright webServer env so
 * the e2e dev server has scripted responses). Integration tests never set the
 * flag — they install their own fixtures via `installFakeFixtures`, preserving
 * the throw-on-empty contract.
 */
import type { FakeFixtures } from "./fake";

function extractionJson(facts: Array<{ text: string; verbatimQuote: string; concerns: Array<{ name: string; kind: string }> }>): string {
  return JSON.stringify({
    facts: facts.map((f) => ({ text: f.text, verbatimQuote: f.verbatimQuote, confidence: 0.9, concerns: f.concerns })),
    entities: Array.from(new Set(facts.flatMap((f) => f.concerns.map((c) => c.name)))).map((name) => {
      const kind = facts.flatMap((f) => f.concerns).find((c) => c.name === name)!.kind;
      return { name, kind };
    }),
    relations: [],
    contradictions: [],
  });
}

export function getDefaultFakeFixtures(): FakeFixtures {
  return {
    interviewer: [
      "What breaks in Relay when the primary CDN goes down?",
      "Why is the CDN steering done this way?",
      "Who else knows the Relay purge procedure?",
      "What would a new person get wrong about Showrunner?",
      "What's the decision rationale behind the per-title purge procedure?",
      "Walk me through the Crown Heights incident — what did you learn?",
      "What happens if the encoder fleet fails mid-event?",
      "What's the one thing you'd want a backfill to know on day one?",
      "Are there any unwritten rules about change freezes during events?",
      "What would a new person get wrong about the manifest service?",
    ],
    "extract-live": [
      extractionJson([
        { text: "Relay steers between multiple CDNs using health checks", verbatimQuote: "Relay steers between multiple CDNs using health checks", concerns: [{ name: "Relay", kind: "System" }] },
        { text: "Relay picks the cheapest healthy CDN per viewer", verbatimQuote: "picks the cheapest healthy CDN per viewer", concerns: [{ name: "Relay", kind: "System" }] },
      ]),
      extractionJson([
        { text: "Relay cache purges should never be executed during an event window", verbatimQuote: "never purge during an event window", concerns: [{ name: "Relay", kind: "System" }] },
        { text: "The per-title purge procedure requires war-room approval", verbatimQuote: "per-title purge procedure requires war-room approval", concerns: [{ name: "Relay", kind: "System" }] },
      ]),
      extractionJson([
        { text: "The Crown Heights outage was caused by a stale cache on the primary CDN", verbatimQuote: "Crown Heights outage was a stale cache on the primary CDN", concerns: [{ name: "Relay", kind: "System" }] },
        { text: "After Crown Heights Marcus added an automated purge-before-event check", verbatimQuote: "added an automated purge-before-event check", concerns: [{ name: "Relay", kind: "System" }] },
      ]),
      extractionJson([
        { text: "Showrunner provisions redundant encoder fleets in two regions for every live event", verbatimQuote: "redundant encoder fleets in two regions", concerns: [{ name: "Showrunner", kind: "System" }] },
        { text: "Showrunner war-room procedures require a dry run 24 hours before air", verbatimQuote: "dry run 24 hours before air", concerns: [{ name: "Showrunner", kind: "System" }] },
      ]),
    ],
    extract: [
      extractionJson([
        { text: "Relay is the multi-CDN routing layer", verbatimQuote: "Relay is the multi-CDN routing layer", concerns: [{ name: "Relay", kind: "System" }] },
      ]),
    ],
    "judge-contra": [JSON.stringify({ contradicts: false, reason: "No contradiction detected." })],
    "judge-verify": [JSON.stringify({ answersQuestion: true, factId: null, reason: "The facts address the question." })],
    "judge-followup": [JSON.stringify({ probe: "Can you say more about that?" })],
    "judge-memory": [JSON.stringify({ relevant: false, reason: "Default fixture — refuse by default." })],
    answerer: [
      JSON.stringify({ answerable: true, answer: "Relay steers between multiple CDNs using health checks.", citations: [], groundingScore: 0.8 }),
    ],
  };
}

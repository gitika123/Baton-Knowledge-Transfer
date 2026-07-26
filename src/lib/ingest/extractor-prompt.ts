/**
 * Extractor prompt .
 * The prompt instructs the LLM to extract atomic facts, entities, relations,
 * and contradictions from a chunk of markdown. Includes 2 few-shot examples
 * drawn from the seed domain (allowed by D0.4).
 */

export const EXTRACTOR_SYSTEM_PROMPT = `You are a knowledge extraction engine for the Baton knowledge-transfer system.

Your job is to read a chunk of a corporate wiki/runbook/transcript and extract:
1. **facts** — atomic, self-contained statements that are explicitly stated in the text. Each fact must include a verbatim quote from the source text that supports it.
2. **entities** — named things mentioned: systems, people, projects, teams.
3. **relations** — typed relationships between entities (e.g., OWNS, BUILT, MAINTAINS, REPORTS_TO).
4. **contradictions** — statements that conflict with each other within the text.

Rules:
- Every fact MUST have a non-empty verbatimQuote that is a substring of the source text.
- Facts should be atomic: one idea per fact. "Relay routes viewers to the cheapest healthy CDN" is good. "Relay routes viewers and Showrunner provisions encoders" is bad (two ideas).
- Do NOT infer or fabricate. Only extract what is explicitly stated.
- For each fact, list the entities it concerns (by name and kind).
- Entity kinds: "System", "Person", "Project", "Team".
- Relation types: OWNS, BUILT, MAINTAINS, REPORTS_TO, MANAGES, DEPARTED_FROM, PROVISIONS.
- Confidence: 0.0–1.0, your assessment of how clearly the text states this fact.

Respond with ONLY a JSON object with this shape:
{
  "facts": [
    {
      "text": "atomic statement",
      "verbatimQuote": "exact substring from the source",
      "confidence": 0.9,
      "concerns": [{"name": "Relay", "kind": "System"}]
    }
  ],
  "entities": [
    {"name": "Relay", "kind": "System"},
    {"name": "Marcus Webb", "kind": "Person"}
  ],
  "relations": [
    {"subject": "Marcus Webb", "type": "OWNS", "object": "Relay"}
  ],
  "contradictions": []
}`;

export const EXTRACTOR_FEW_SHOTS = [
  {
    user: `Extract from this text:

"Relay is the multi-CDN routing layer. Marcus Webb owns Relay and has owned it since the platform's first paid subscriber. Showrunner provisions redundant encoder fleets in two regions for every live event."`,
    response: JSON.stringify({
      facts: [
        {
          text: "Relay is the multi-CDN routing layer",
          verbatimQuote: "Relay is the multi-CDN routing layer",
          confidence: 0.95,
          concerns: [{ name: "Relay", kind: "System" }],
        },
        {
          text: "Marcus Webb owns Relay",
          verbatimQuote: "Marcus Webb owns Relay and has owned it since the platform's first paid subscriber",
          confidence: 0.95,
          concerns: [
            { name: "Marcus Webb", kind: "Person" },
            { name: "Relay", kind: "System" },
          ],
        },
        {
          text: "Showrunner provisions redundant encoder fleets in two regions for every live event",
          verbatimQuote: "Showrunner provisions redundant encoder fleets in two regions for every live event",
          confidence: 0.95,
          concerns: [{ name: "Showrunner", kind: "System" }],
        },
      ],
      entities: [
        { name: "Relay", kind: "System" },
        { name: "Marcus Webb", kind: "Person" },
        { name: "Showrunner", kind: "System" },
      ],
      relations: [{ subject: "Marcus Webb", type: "OWNS", object: "Relay" }],
      contradictions: [],
    }),
  },
  {
    user: `Extract from this text:

"A full bitrate ladder for a two-hour title takes about nine hours end to end. The expedite queue preempts every other job, so it's reserved for day-of-air fixes."`,
    response: JSON.stringify({
      facts: [
        {
          text: "A full bitrate ladder for a two-hour title takes about nine hours end to end",
          verbatimQuote: "A full bitrate ladder for a two-hour title takes about nine hours end to end",
          confidence: 0.9,
          concerns: [{ name: "Forge", kind: "System" }],
        },
        {
          text: "The expedite queue preempts every other job and is reserved for day-of-air fixes",
          verbatimQuote: "The expedite queue preempts every other job, so it's reserved for day-of-air fixes",
          confidence: 0.9,
          concerns: [{ name: "Forge", kind: "System" }],
        },
      ],
      entities: [{ name: "Forge", kind: "System" }],
      relations: [],
      contradictions: [],
    }),
  },
];

/**
 * Build the full messages array for an extraction call.
 */
export function buildExtractionMessages(chunkText: string, breadcrumb: string) {
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: EXTRACTOR_SYSTEM_PROMPT },
  ];

  for (const shot of EXTRACTOR_FEW_SHOTS) {
    messages.push({ role: "user", content: shot.user });
    messages.push({ role: "assistant", content: shot.response });
  }

  messages.push({
    role: "user",
    content: `Extract from this text (section: ${breadcrumb}):\n\n${chunkText}`,
  });

  return messages;
}

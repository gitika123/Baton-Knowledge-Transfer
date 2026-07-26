import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SEED_DOCS } from "../../seed/manifest";
import { PERSONAS } from "../../seed/personas";

function readDoc(filename: string): string {
  return readFileSync(resolve(process.cwd(), "seed/content", filename), "utf8");
}

function norm(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** True if ANY occurrence of `anchor` has `targetRegexp` matching within ±radius chars. */
function anyWindowMatches(text: string, anchor: string, radius: number, targetRegexp: RegExp): boolean {
  let from = 0;
  while (true) {
    const idx = text.indexOf(anchor, from);
    if (idx === -1) return false;
    const win = text.slice(Math.max(0, idx - radius), idx + anchor.length + radius);
    if (targetRegexp.test(win)) return true;
    from = idx + anchor.length;
  }
}

/** Return the window starting at the first occurrence of `anchor` for length `length`. */
function windowAfter(text: string, anchor: string, length: number): string | null {
  const idx = text.indexOf(anchor);
  if (idx === -1) return null;
  return text.slice(idx, idx + length);
}

const overview = readDoc("marquee-delivery-overview.md");
const runbook = readDoc("relay-runbook.md");
const playbook = readDoc("live-event-playbook.md");
const incidents = readDoc("relay-incident-log.md");
const forge = readDoc("forge-pipeline.md");
const transcript = readDoc("sofia-forge-kt-transcript.md");

const ALL = [overview, runbook, playbook, incidents, forge, transcript];

describe("seed content pack — D13 enforcement", () => {
  describe("file presence + word counts", () => {
    it("all 6 seed files exist and are registered in the manifest", () => {
      expect(SEED_DOCS).toHaveLength(6);
      for (const doc of SEED_DOCS) {
        const text = readFileSync(doc.path, "utf8");
        expect(text.length).toBeGreaterThan(0);
      }
    });

    it("every file word count is in [800, 2500]", () => {
      for (const text of ALL) {
        const wc = wordCount(text);
        expect(wc, `word count ${wc} outside [800,2500]`).toBeGreaterThanOrEqual(800);
        expect(wc).toBeLessThanOrEqual(2500);
      }
    });
  });

  describe("marquee-delivery-overview.md", () => {
    const n = norm(overview);
    it("mentions Marcus Webb", () => expect(n).toMatch(/marcus webb/));
    it("has owns/owner/owned-by within 200 chars of some Relay mention", () => {
      expect(anyWindowMatches(n, "relay", 200, /owns|owner|owned by/)).toBe(true);
    });
    it("mentions Sofia Reyes near some Forge mention", () => {
      expect(anyWindowMatches(n, "forge", 300, /sofia reyes/)).toBe(true);
    });
    it("mentions two regions", () => expect(n).toMatch(/two regions/));
    it("mentions Fight Night", () => expect(n).toMatch(/fight night/));
  });

  describe("relay-runbook.md", () => {
    const n = norm(runbook);
    it("contains the planted purge phrase", () => expect(n).toContain("may be executed at any time"));
    it("mentions purge", () => expect(n).toMatch(/purge/));
  });

  describe("live-event-playbook.md", () => {
    const n = norm(playbook);
    it("has 4/four hours near freeze", () => {
      expect(anyWindowMatches(n, "freeze", 300, /4 hours|four hours/)).toBe(true);
    });
    it("mentions break-glass", () => expect(n).toMatch(/break-?glass/));
    it("mentions live ops", () => expect(n).toMatch(/live ops/));
  });

  describe("relay-incident-log.md", () => {
    it("has 6–8 ## incident headings", () => {
      const headings = incidents.split(/\r?\n/).filter((l) => /^##\s/.test(l)).length;
      expect(headings).toBeGreaterThanOrEqual(6);
      expect(headings).toBeLessThanOrEqual(8);
    });
    it("does NOT mention failover / fail over", () => {
      expect(norm(incidents)).not.toMatch(/fail[\s-]?over/);
    });
    it("mentions purge in the Crown Heights incident", () => {
      const w = windowAfter(norm(incidents), "crown heights", 1500);
      expect(w).not.toBeNull();
      expect(w).toMatch(/purge/);
    });
  });

  describe("forge-pipeline.md", () => {
    const n = norm(forge);
    it("mentions expedite", () => expect(n).toMatch(/expedite/));
    it("does NOT state timing numbers (no N hours / nine hours)", () => {
      expect(n).not.toMatch(/\b(nine|[0-9]+)\s*(hours?|hrs?)\b/);
    });
  });

  describe("sofia-forge-kt-transcript.md", () => {
    const n = norm(transcript);
    it("has at least 12 Sofia: turns", () => {
      const turns = (transcript.match(/Sofia:/g) ?? []).length;
      expect(turns).toBeGreaterThanOrEqual(12);
    });
    it("mentions nine hours", () => expect(n).toMatch(/nine hours/));
    it("mentions expedite", () => expect(n).toMatch(/expedite/));
    it("mentions day-of-air", () => expect(n).toMatch(/day-of-air/));
  });

  describe("personas fixture", () => {
    it("has exactly 5 personas", () => expect(PERSONAS).toHaveLength(5));
    it("Sofia is departed with no account", () => {
      const sofia = PERSONAS.find((p) => p.name === "Sofia Reyes");
      expect(sofia).toBeDefined();
      expect(sofia?.status).toBe("departed");
      expect(sofia?.hasAccount).toBe(false);
      expect(sofia?.email).toBeNull();
    });
    it("Marcus owns Relay and Showrunner", () => {
      const marcus = PERSONAS.find((p) => p.name === "Marcus Webb");
      expect(marcus).toBeDefined();
      expect(marcus?.owns).toEqual(["Relay", "Showrunner"]);
      expect(marcus?.role).toBe("expert");
      expect(marcus?.status).toBe("departing");
    });
    it("Jamie and Alex are receivers with accounts", () => {
      const jamie = PERSONAS.find((p) => p.name === "Jamie Torres");
      const alex = PERSONAS.find((p) => p.name === "Alex Kim");
      expect(jamie?.role).toBe("receiver");
      expect(jamie?.hasAccount).toBe(true);
      expect(alex?.role).toBe("receiver");
      expect(alex?.hasAccount).toBe(true);
    });
  });
});

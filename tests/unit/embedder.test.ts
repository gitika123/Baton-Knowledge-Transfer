import { describe, it, expect, beforeAll } from "vitest";
import { embed, embedOne, cosineSim, _resetEmbedder } from "@/lib/embed";
import { loadConfig, _resetConfigCache } from "@/config";

// Ensure config loads from .env for the embedder
beforeAll(() => {
  _resetConfigCache();
  _resetEmbedder();
  // Load .env manually for unit tests
  const { readFileSync } = require("node:fs");
  const { resolve } = require("node:path");
  try {
    for (const line of readFileSync(resolve(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq === -1) continue;
      const k = t.slice(0, eq).trim();
      let v = t.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch {}
  _resetConfigCache();
});

describe("local embedder (all-MiniLM-L6-v2, 384-dim)", () => {
  it("output dim is 384", async () => {
    const [vec] = await embed(["hello"]);
    expect(vec).toHaveLength(384);
  });

  it("unit norm (|v| ≈ 1)", async () => {
    const [vec] = await embed(["hello world"]);
    const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1, 4);
  });

  it("same text twice → cosine > 0.999", async () => {
    const [a, b] = await embed(["cache purge during live event", "cache purge during live event"]);
    expect(cosineSim(a, b)).toBeGreaterThan(0.999);
  });

  it("batch of 3 == 3 single calls elementwise (tolerance 1e-5)", async () => {
    const texts = ["relay routes viewers", "forge encodes ladders", "showrunner provisions encoders"];
    const batch = await embed(texts);
    const singles: number[][] = [];
    for (const t of texts) singles.push(await embedOne(t));
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 384; j++) {
        expect(Math.abs(batch[i][j] - singles[i][j])).toBeLessThan(1e-5);
      }
    }
  });

  it('"cache purge during live event" vs "purging caches mid-event" cosine > 0.7', async () => {
    const [a, b] = await embed(["cache purge during live event", "purging caches mid-event"]);
    expect(cosineSim(a, b)).toBeGreaterThan(0.7);
  });

  it('vs "employee onboarding paperwork" cosine < 0.5', async () => {
    const [a, b] = await embed(["cache purge during live event", "employee onboarding paperwork"]);
    expect(cosineSim(a, b)).toBeLessThan(0.5);
  });
});

import { describe, it, expect, beforeEach } from "vitest";
import { loadConfig, ConfigError, _resetConfigCache } from "@/config";
import { validEnv } from "../helpers/setup";

const REQUIRED = [
  "NEO4J_URI",
  "NEO4J_USERNAME",
  "NEO4J_PASSWORD",
  "LLM_ROUTER_BASE_URL",
  "LLM_ROUTER_API_KEY",
  "DEEPGRAM_API_KEY",
  "DEMO_SHARED_PASSWORD",
];

describe("config module", () => {
  beforeEach(() => _resetConfigCache());

  it("parses a valid env without error", () => {
    const cfg = loadConfig(validEnv());
    expect(cfg.neo4j.uri).toBeTruthy();
    expect(cfg.router.baseUrl).toBeTruthy();
  });

  for (const key of REQUIRED) {
    it(`throws naming ${key} when it is missing`, () => {
      const env = validEnv();
      delete env[key];
      expect(() => loadConfig(env)).toThrow(ConfigError);
      try {
        loadConfig(env);
      } catch (e) {
        expect((e as Error).message).toContain(key);
      }
    });
  }

  it("applies defaults: tau=0.70, dedupe=0.92, LLM_BUDGET_USD=70", () => {
    const env = validEnv();
    delete env.CONFIDENCE_TAU;
    delete env.DEDUPE_THRESHOLD;
    delete env.LLM_BUDGET_USD;
    const cfg = loadConfig(env);
    expect(cfg.confidence.tau).toBe(0.70);
    expect(cfg.dedupe.threshold).toBe(0.92);
    expect(cfg.budget.usd).toBe(70);
  });

  it("applies embedding defaults (model id + dim 384)", () => {
    const env = validEnv();
    delete env.EMBED_MODEL_ID;
    delete env.EMBED_DIM;
    const cfg = loadConfig(env);
    expect(cfg.embed.modelId).toBe("Xenova/all-MiniLM-L6-v2");
    expect(cfg.embed.dim).toBe(384);
  });

  it("hard-stop fraction is 0.9 of budget", () => {
    const cfg = loadConfig(validEnv());
    expect(cfg.budget.hardStopFraction).toBe(0.9);
  });
});

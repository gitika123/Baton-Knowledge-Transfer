import { z } from "zod";

/**
 * Baton configuration — single typed module .
 * Every tunable lives here; env-var driven with defaults.
 * Missing required var → startup error naming the exact var.
 */

const num = z.coerce.number();
const bool = z.preprocess((v) => {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v === "true" || v === "1";
  return undefined;
}, z.boolean());

const EnvSchema = z.object({
  // ── Neo4j Aura (required) ──
  NEO4J_URI: z.string().min(1, "NEO4J_URI is required"),
  NEO4J_USERNAME: z.string().min(1, "NEO4J_USERNAME is required"),
  NEO4J_PASSWORD: z.string().min(1, "NEO4J_PASSWORD is required"),
  NEO4J_DATABASE: z.string().default("neo4j"),

  // ── LLM router (required, primary chat provider) ──
  LLM_ROUTER_BASE_URL: z.string().min(1, "LLM_ROUTER_BASE_URL is required"),
  LLM_ROUTER_API_KEY: z.string().min(1, "LLM_ROUTER_API_KEY is required"),

  // ── Deepgram (required) ──
  DEEPGRAM_API_KEY: z.string().min(1, "DEEPGRAM_API_KEY is required"),

  // ── Auth (required) ──
  DEMO_SHARED_PASSWORD: z.string().min(1, "DEMO_SHARED_PASSWORD is required"),

  // ── Model IDs (defaults: Claude Sonnet-class via router) ──
  MODEL_INTERVIEWER: z.string().default("anthropic/claude-sonnet-4"),
  MODEL_ANSWERER: z.string().default("anthropic/claude-sonnet-4"),
  MODEL_JUDGE: z.string().default("anthropic/claude-sonnet-4"),
  MODEL_EXTRACT_BATCH: z.string().default("openai/gpt-4o-mini"),
  MODEL_EXTRACT_LIVE: z.string().default("anthropic/claude-sonnet-4"),

  // ── Swap-in adapter config (optional until swap) ──
  AWS_REGION: z.string().optional(),
  BEDROCK_MODEL_ID: z.string().optional(),
  NEBIUS_API_KEY: z.string().optional(),
  NEBIUS_BASE_URL: z.string().optional(),

  // ── Embeddings (local in-process) ──
  EMBED_MODEL_ID: z.string().default("Xenova/all-MiniLM-L6-v2"),
  EMBED_DIM: num.default(384),

  // ── App store ──
  APPDATA_BACKEND: z.enum(["sqlite", "butterbase"]).default("sqlite"),
  BUTTERBASE_APP_ID: z.string().optional(),
  BUTTERBASE_API_URL: z.string().optional(),
  BUTTERBASE_API_KEY: z.string().optional(),

  // ── Auth ──
  AUTH_BACKEND: z.enum(["local", "butterbase"]).default("local"),

  // ── Storage ──
  STORAGE_BACKEND: z.enum(["local", "butterbase"]).default("local"),

  // ── Tunables ──
  LLM_BUDGET_USD: num.default(70),
  CONFIDENCE_TAU: num.default(0.70),
  RETRIEVAL_TOP_K: num.default(8),
  DEDUPE_THRESHOLD: num.default(0.92),
  CONTRADICTION_BAND: num.default(0.80),

  // ── Planner scoring (D6.3) ──
  PLANNER_BASE_ESCALATION: num.default(100),
  PLANNER_BASE_CONTRADICTION: num.default(80),
  PLANNER_BASE_GAP: num.default(60),
  PLANNER_BASE_FOLLOWUP: num.default(40),
  PLANNER_RELEVANCE_WEIGHT: num.default(20),
  PLANNER_REPETITION_PENALTY: num.default(50),
  PLANNER_REPETITION_THRESHOLD: num.default(0.9),
  PLANNER_ESCALATION_WAIT_TURNS: num.default(4),

  // ── Gap heuristics (D6.2, shared with D5 stage 6) ──
  GAP_FACT_THRESHOLD: num.default(3),
  GAP_FAILURE_LANGUAGE: z.string().default("failure|break|crash|outage|incident|down|broke"),
  GAP_RATIONALE_LANGUAGE: z.string().default("because|rationale|reason|decided|chose|why"),

  // ── Demo / voice ──
  DEMO_ALLOW_RESET: bool.default(false),
  DEMO_BILLING_REHEARSAL: bool.default(false),
  VOICE_TTS_ENABLED: bool.default(true),
  // Server + client flag: when true, the Interview Room and Ask portal walk
  // a fixed, turn-indexed script (see src/lib/demo/script.ts) instead of
  // calling the live LLM/graph pipeline — guarantees deterministic output
  // for the stage demo regardless of what's typed/spoken.
  NEXT_PUBLIC_DEMO_MODE: bool.default(false),

  // ── Realtime — client bundle reads NEXT_PUBLIC_* directly via
  // literal `process.env.NEXT_PUBLIC_*` in src/lib/realtime/** for correct
  // Next.js inlining; these are also validated here for server-side use. ──
  NEXT_PUBLIC_REALTIME_BACKEND: z.enum(["poll", "butterbase"]).default("poll"),
  NEXT_PUBLIC_BUTTERBASE_APP_ID: z.string().optional(),
});

export type BatonConfig = z.infer<typeof EnvSchema> & {
  confidence: { tau: number; bandHigh: number; bandMedium: number; weights: { maxSim: number; meanTop3: number; grounding: number } };
  retrieval: { topK: number };
  dedupe: { threshold: number };
  contradiction: { band: number };
  planner: {
    baseEscalation: number;
    baseContradiction: number;
    baseGap: number;
    baseFollowup: number;
    relevanceWeight: number;
    repetitionPenalty: number;
    repetitionThreshold: number;
    escalationWaitTurns: number;
  };
  gaps: {
    factThreshold: number;
    failureLanguage: string;
    rationaleLanguage: string;
  };
  models: {
    interviewer: string;
    answerer: string;
    judge: string;
    extractorBatch: string;
    extractorLive: string;
  };
  embed: { modelId: string; dim: number };
  budget: { usd: number; hardStopFraction: number };
  appdata: {
    backend: "sqlite" | "butterbase";
    butterbase?: { apiUrl: string; appId: string; apiKey: string };
  };
  auth: {
    backend: "local" | "butterbase";
    butterbase?: { apiUrl: string; appId: string };
  };
  storage: {
    backend: "local" | "butterbase";
    butterbase?: { apiUrl: string; appId: string; apiKey: string };
  };
  demo: { allowReset: boolean; sharedPassword: string; billingRehearsal: boolean; mode: boolean };
  voice: { ttsEnabled: boolean };
  neo4j: { uri: string; username: string; password: string; database: string };
  router: { baseUrl: string; apiKey: string };
  deepgram: { apiKey: string };
  realtime: { backend: "poll" | "butterbase"; appId: string | null };
};

export class ConfigError extends Error {
  constructor(
    message: string,
    readonly missingVars: string[] = [],
  ) {
    super(message);
    this.name = "ConfigError";
  }
}

/**
 * Load and validate config from an env record (defaults to process.env).
 * Throws ConfigError naming the first missing/invalid required var.
 */
export function loadConfig(envInput: Record<string, string | undefined> = process.env): BatonConfig {
  // Collect missing required vars up front so the error names the var.
  const required = [
    "NEO4J_URI",
    "NEO4J_USERNAME",
    "NEO4J_PASSWORD",
    "LLM_ROUTER_BASE_URL",
    "LLM_ROUTER_API_KEY",
    "DEEPGRAM_API_KEY",
    "DEMO_SHARED_PASSWORD",
  ];
  if (envInput.APPDATA_BACKEND === "butterbase") {
    required.push("BUTTERBASE_API_URL", "BUTTERBASE_APP_ID", "BUTTERBASE_API_KEY");
  }
  if (envInput.AUTH_BACKEND === "butterbase") {
    // Auth (signup/login/JWKS) is unauthenticated/public on Butterbase's side — no API key needed.
    required.push("BUTTERBASE_API_URL", "BUTTERBASE_APP_ID");
  }
  if (envInput.STORAGE_BACKEND === "butterbase") {
    required.push("BUTTERBASE_API_URL", "BUTTERBASE_APP_ID", "BUTTERBASE_API_KEY");
  }
  const missing = [...new Set(required)].filter((k) => !envInput[k] || String(envInput[k]).trim() === "");
  if (missing.length > 0) {
    throw new ConfigError(`Missing required environment variable: ${missing[0]}`, missing);
  }

  const parsed = EnvSchema.safeParse(envInput);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const varName = first.path.length ? String(first.path[0]) : "unknown";
    throw new ConfigError(`Invalid environment variable ${varName}: ${first.message}`, [varName]);
  }

  const e = parsed.data;
  return {
    ...e,
    neo4j: { uri: e.NEO4J_URI, username: e.NEO4J_USERNAME, password: e.NEO4J_PASSWORD, database: e.NEO4J_DATABASE },
    router: { baseUrl: e.LLM_ROUTER_BASE_URL, apiKey: e.LLM_ROUTER_API_KEY },
    deepgram: { apiKey: e.DEEPGRAM_API_KEY },
    confidence: {
      tau: e.CONFIDENCE_TAU,
      bandHigh: e.CONFIDENCE_TAU + 0.15,
      bandMedium: e.CONFIDENCE_TAU,
      weights: { maxSim: 0.45, meanTop3: 0.25, grounding: 0.30 },
    },
    retrieval: { topK: e.RETRIEVAL_TOP_K },
    dedupe: { threshold: e.DEDUPE_THRESHOLD },
    contradiction: { band: e.CONTRADICTION_BAND },
    planner: {
      baseEscalation: e.PLANNER_BASE_ESCALATION,
      baseContradiction: e.PLANNER_BASE_CONTRADICTION,
      baseGap: e.PLANNER_BASE_GAP,
      baseFollowup: e.PLANNER_BASE_FOLLOWUP,
      relevanceWeight: e.PLANNER_RELEVANCE_WEIGHT,
      repetitionPenalty: e.PLANNER_REPETITION_PENALTY,
      repetitionThreshold: e.PLANNER_REPETITION_THRESHOLD,
      escalationWaitTurns: e.PLANNER_ESCALATION_WAIT_TURNS,
    },
    gaps: {
      factThreshold: e.GAP_FACT_THRESHOLD,
      failureLanguage: e.GAP_FAILURE_LANGUAGE,
      rationaleLanguage: e.GAP_RATIONALE_LANGUAGE,
    },
    models: {
      interviewer: e.MODEL_INTERVIEWER,
      answerer: e.MODEL_ANSWERER,
      judge: e.MODEL_JUDGE,
      extractorBatch: e.MODEL_EXTRACT_BATCH,
      extractorLive: e.MODEL_EXTRACT_LIVE,
    },
    embed: { modelId: e.EMBED_MODEL_ID, dim: e.EMBED_DIM },
    budget: { usd: e.LLM_BUDGET_USD, hardStopFraction: 0.9 },
    appdata: {
      backend: e.APPDATA_BACKEND,
      ...(e.APPDATA_BACKEND === "butterbase"
        ? { butterbase: { apiUrl: e.BUTTERBASE_API_URL!, appId: e.BUTTERBASE_APP_ID!, apiKey: e.BUTTERBASE_API_KEY! } }
        : {}),
    },
    auth: {
      backend: e.AUTH_BACKEND,
      ...(e.AUTH_BACKEND === "butterbase"
        ? { butterbase: { apiUrl: e.BUTTERBASE_API_URL!, appId: e.BUTTERBASE_APP_ID! } }
        : {}),
    },
    storage: {
      backend: e.STORAGE_BACKEND,
      ...(e.STORAGE_BACKEND === "butterbase"
        ? { butterbase: { apiUrl: e.BUTTERBASE_API_URL!, appId: e.BUTTERBASE_APP_ID!, apiKey: e.BUTTERBASE_API_KEY! } }
        : {}),
    },
    demo: {
      allowReset: e.DEMO_ALLOW_RESET,
      sharedPassword: e.DEMO_SHARED_PASSWORD,
      billingRehearsal: e.DEMO_BILLING_REHEARSAL,
      mode: e.NEXT_PUBLIC_DEMO_MODE,
    },
    voice: { ttsEnabled: e.VOICE_TTS_ENABLED },
    realtime: { backend: e.NEXT_PUBLIC_REALTIME_BACKEND, appId: e.NEXT_PUBLIC_BUTTERBASE_APP_ID ?? null },
  };
}

let _cached: BatonConfig | null = null;

/** Singleton accessor — loads once from process.env. */
export function getConfig(): BatonConfig {
  if (!_cached) _cached = loadConfig();
  return _cached;
}

/** Test-only: reset the cached singleton. */
export function _resetConfigCache(): void {
  _cached = null;
}

import type { ZodSchema } from "zod";

/**
 * LLM provider port . One port, three capabilities. The local
 * `embed` arrives in as a separate module. Every request carries
 * a call-site `tag` (for model selection, spend attribution, and fixtures).
 */

export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

/** Call-site tags — used for model selection, spend breakdown, and fake fixtures. */
export type CallTag =
  | "extract"
  | "extract-live"
  | "interviewer"
  | "answerer"
  | "judge-contra"
  | "judge-verify"
  | "judge-followup"
  | "judge-memory"
  | "route-extract"
  | "live-smoke"
  | "golden"
  | "preflight";

export interface CompleteRequest {
  system: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  tag: CallTag;
}

export interface ExtractRequest {
  system: string;
  user: string;
  schema: ZodSchema<unknown>;
  tag: CallTag;
  /** Max tokens for the extraction call. */
  maxTokens?: number;
}

export interface LlmClient {
  /** Non-streaming completion. Returns the full assistant text. */
  complete(req: CompleteRequest): Promise<string>;
  /** Streaming completion. Yields text chunks in order. */
  completeStream(req: CompleteRequest): AsyncIterable<string>;
  /** Structured extraction: request JSON, parse, zod-validate, one repair attempt. */
  extractJson<T>(req: ExtractRequest): Promise<ExtractionResult<T>>;
}

export interface ExtractionResult<T> {
  data: T;
  repairCount: number;
  rawResponses: string[];
}

// ── errors ──

export class LlmError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmError";
  }
}

export class ProviderError extends LlmError {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export class TimeoutError extends LlmError {
  constructor(message = "LLM call timed out") {
    super(message);
    this.name = "TimeoutError";
  }
}

export class ExtractionFailedError extends LlmError {
  constructor(
    message: string,
    readonly rawResponses: string[],
  ) {
    super(message);
    this.name = "ExtractionFailedError";
  }
}

export class BudgetExceededError extends LlmError {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

// ── tag → model-key mapping (D14 config.models) ──
export type ModelKey = "interviewer" | "answerer" | "judge" | "extractorBatch" | "extractorLive";

export function modelKeyForTag(tag: CallTag): ModelKey {
  switch (tag) {
    case "interviewer":
      return "interviewer";
    case "answerer":
    case "live-smoke":
    case "golden":
    case "preflight":
      return "answerer";
    case "judge-contra":
    case "judge-verify":
    case "judge-followup":
    case "judge-memory":
      return "judge";
    case "extract":
    case "route-extract":
      return "extractorBatch";
    case "extract-live":
      return "extractorLive";
    default:
      return "answerer";
  }
}

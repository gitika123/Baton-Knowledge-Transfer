import {
  ProviderError,
  TimeoutError,
  type LlmClient,
  type CompleteRequest,
  type ExtractRequest,
  type ExtractionResult,
  type ChatMessage,
  type ModelKey,
  modelKeyForTag,
} from "./port";
import { extractJsonWithRepair } from "./extract";
import type { BudgetGuard } from "./budget";
import { estimateUsd } from "./prices";

const DEFAULT_TIMEOUT_MS = 30000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface RouterModels {
  interviewer: string;
  answerer: string;
  judge: string;
  extractorBatch: string;
  extractorLive: string;
}

/**
 * Router adapter — OpenAI-compatible LLM router . Streaming via SSE,
 * per-tag model selection from config.models, 30s timeout (AbortController),
 * one retry with exponential backoff on 5xx/timeout, never retry 4xx. Every
 * live call goes through the budget guard.
 */
export class RouterLlmClient implements LlmClient {
  constructor(
    private baseUrl: string,
    private apiKey: string,
    private models: RouterModels,
    private budget: BudgetGuard,
    private timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ) {}

  private modelForTag(tag: CompleteRequest["tag"]): string {
    const key: ModelKey = modelKeyForTag(tag);
    return this.models[key];
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  async complete(req: CompleteRequest): Promise<string> {
    this.budget.assertLiveAllowed();
    const model = this.modelForTag(req.tag);
    const body = {
      model,
      max_tokens: req.maxTokens ?? 1024,
      temperature: req.temperature ?? 0.3,
      stream: false,
      messages: [{ role: "system", content: req.system }, ...req.messages],
    };
    const res = await this.fetchWithRetry(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    const json = await res.json();
    const content = json.choices?.[0]?.message?.content ?? "";
    const inTokens = json.usage?.prompt_tokens ?? estimateInTokens(req.system, req.messages);
    const outTokens = json.usage?.completion_tokens ?? Math.ceil(content.length / 4);
    this.budget.record({
      ts: new Date().toISOString(),
      tag: req.tag,
      model,
      inTokens,
      outTokens,
      estUsd: estimateUsd(model, inTokens, outTokens),
    });
    return content;
  }

  async *completeStream(req: CompleteRequest): AsyncIterable<string> {
    this.budget.assertLiveAllowed();
    const model = this.modelForTag(req.tag);
    const body = {
      model,
      max_tokens: req.maxTokens ?? 1024,
      temperature: req.temperature ?? 0.3,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: "system", content: req.system }, ...req.messages],
    };
    const res = await this.fetchWithRetry(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!res.body) {
      // Fallback: some environments don't expose body as a stream; read as text
      const text = await res.text();
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") return;
        if (!payload) continue;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch { /* skip */ }
      }
      return;
    }
    let assembled = "";
    let inTokens = estimateInTokens(req.system, req.messages);
    let outTokens = 0;
    for await (const chunk of parseSseStream(res.body)) {
      if (!chunk) continue;
      let parsed: { choices?: Array<{ delta?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      try {
        parsed = JSON.parse(chunk);
      } catch {
        continue;
      }
      const delta = parsed.choices?.[0]?.delta?.content;
      if (delta) {
        assembled += delta;
        outTokens += Math.ceil(delta.length / 4);
        yield delta;
      }
      if (parsed.usage) {
        if (parsed.usage.prompt_tokens) inTokens = parsed.usage.prompt_tokens;
        if (parsed.usage.completion_tokens) outTokens = parsed.usage.completion_tokens;
      }
    }
    this.budget.record({
      ts: new Date().toISOString(),
      tag: req.tag,
      model,
      inTokens,
      outTokens,
      estUsd: estimateUsd(model, inTokens, outTokens),
    });
    void assembled;
  }

  async extractJson<T>(req: ExtractRequest): Promise<ExtractionResult<T>> {
    return extractJsonWithRepair<T>(
      async (opts) => {
        const systemPrompt = `${opts.system}\n\nYou MUST respond with ONLY valid JSON. No prose, no explanation, no code fences. Start your response with { and end with }.`;
        const userContent = opts.repairErrors
          ? `${opts.user}\n\nThe JSON was invalid: ${opts.repairErrors}. Return corrected JSON only, starting with { and ending with }.`
          : `${opts.user}\n\nRespond with ONLY the JSON object, starting with { and ending with }.`;
        return this.complete({
          system: systemPrompt,
          messages: [{ role: "user", content: userContent }],
          maxTokens: req.maxTokens ?? 2048,
          temperature: 0,
          tag: req.tag,
        });
      },
      req,
    );
  }

  private async fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
    let lastStatus = 0;
    let lastBody = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await fetch(url, { ...init, signal: controller.signal });
        clearTimeout(timer);
        if (res.status >= 500) {
          lastStatus = res.status;
          lastBody = await res.text();
          if (attempt === 0) {
            await sleep(200 * 2 ** attempt);
            continue;
          }
          throw new ProviderError(`router ${res.status}`, res.status, lastBody);
        }
        if (res.status >= 400) {
          const body = await res.text();
          throw new ProviderError(`router ${res.status}`, res.status, body);
        }
        return res;
      } catch (e) {
        clearTimeout(timer);
        if (e instanceof ProviderError) throw e;
        // abort / network / timeout
        if (attempt === 0) {
          await sleep(200 * 2 ** attempt);
          continue;
        }
        throw new TimeoutError(`router call timed out or failed: ${(e as Error).message}`);
      }
    }
    throw new ProviderError(`router ${lastStatus}`, lastStatus, lastBody);
  }
}

function estimateInTokens(system: string, messages: ChatMessage[]): number {
  const text = system + messages.map((m) => m.content).join("");
  return Math.ceil(text.length / 4);
}

/** Parse an SSE byte stream into `data:` payload strings (skips `[DONE]`). */
async function* parseSseStream(body: ReadableStream<Uint8Array> | NodeJS.ReadableStream): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  // Web ReadableStream path
  if (typeof (body as ReadableStream<Uint8Array>).getReader === "function") {
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line.startsWith("data:")) {
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") return;
          if (payload) yield payload;
        }
      }
    }
    // flush remaining buffer
    if (buffer.trim().startsWith("data:")) {
      const payload = buffer.trim().slice(5).trim();
      if (payload && payload !== "[DONE]") yield payload;
    }
    return;
  }
  // Node Readable stream path (fallback)
  for await (const chunk of body as any) {
    buffer += decoder.decode(chunk as Uint8Array, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line.startsWith("data:")) {
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") return;
        if (payload) yield payload;
      }
    }
  }
}

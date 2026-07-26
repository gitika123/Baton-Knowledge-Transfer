/**
 * Local in-process embedder .
 * Uses @xenova/transformers with all-MiniLM-L6-v2 (384-dim).
 * Singleton pipeline loaded once per process; batch-capable.
 * Mean-pooled + L2-normalized. No network I/O after first model load
 * (model cached in .cache/ gitignored).
 */

import { getConfig } from "@/config";

let _pipeline: any = null;
let _modelId: string | null = null;

async function getPipeline(): Promise<any> {
  const cfg = getConfig();
  if (_pipeline && _modelId === cfg.embed.modelId) return _pipeline;
  // Dynamic import — @xenova/transformers is ESM-only
  const { pipeline, env } = await import("@xenova/transformers");
  // Cache models locally in .cache/ (gitignored)
  env.cacheDir = process.env.TRANSFORMERS_CACHE ?? "./.cache/transformers";
  _pipeline = await pipeline("feature-extraction", cfg.embed.modelId);
  _modelId = cfg.embed.modelId;
  return _pipeline;
}

/**
 * Embed an array of texts. Returns one 384-dim unit-normalized vector per text.
 * Batch-capable: accepts an array and processes each text through the model.
 * Each text is processed individually to ensure batch == single-call results
 * (batch padding can introduce numerical differences in attention/pooling).
 */
export async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const cfg = getConfig();
  const pipe = await getPipeline();
  const dims = cfg.embed.dim;
  const result: number[][] = [];
  for (const text of texts) {
    const output = await pipe(text, { pooling: "mean", normalize: true });
    const data = output.data as Float32Array | number[];
    result.push(Array.from(data.slice(0, dims)));
  }
  return result;
}

/** Embed a single text (convenience wrapper). */
export async function embedOne(text: string): Promise<number[]> {
  const [vec] = await embed([text]);
  return vec;
}

/** Cosine similarity between two equal-length vectors. */
export function cosineSim(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error(`cosineSim: length mismatch ${a.length} vs ${b.length}`);
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // vectors are already L2-normalized, so dot product = cosine
}

/** Test-only: reset the pipeline singleton (for dimension-change tests). */
export function _resetEmbedder(): void {
  _pipeline = null;
  _modelId = null;
}

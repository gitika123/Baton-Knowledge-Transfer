/**
 * Confidence computation .
 *
 * confidence = 0.45 × maxRetrievalSimilarity
 *            + 0.25 × meanTop3RetrievalSimilarity
 *            + 0.30 × groundingScore
 * if answerable == false → confidence = min(confidence, τ − 0.05)
 *
 * Weights, τ, and band bounds live in config.confidence.
 */

import { getConfig } from "@/config";

export interface ConfidenceInput {
  maxSim: number;
  meanTop3Sim: number;
  groundingScore: number;
  answerable: boolean;
}

export interface ConfidenceResult {
  confidence: number;
  band: "high" | "medium" | "refused";
  components: {
    maxSim: number;
    meanTop3Sim: number;
    groundingScore: number;
    maxSimWeighted: number;
    meanTop3Weighted: number;
    groundingWeighted: number;
  };
}

/**
 * Compute confidence from retrieval similarities and model-reported grounding score.
 * Pure function — no side effects, no I/O.
 */
export function computeConfidence(input: ConfidenceInput): ConfidenceResult {
  const { weights, tau, bandHigh, bandMedium } = getConfig().confidence;

  const maxSimWeighted = weights.maxSim * input.maxSim;
  const meanTop3Weighted = weights.meanTop3 * input.meanTop3Sim;
  const groundingWeighted = weights.grounding * input.groundingScore;

  let confidence = maxSimWeighted + meanTop3Weighted + groundingWeighted;

  // Clamp to τ − 0.05 if not answerable
  if (!input.answerable) {
    confidence = Math.min(confidence, tau - 0.05);
  }

  // Determine band
  let band: "high" | "medium" | "refused";
  if (confidence >= bandHigh) {
    band = "high";
  } else if (confidence >= bandMedium) {
    band = "medium";
  } else {
    band = "refused";
  }

  return {
    confidence,
    band,
    components: {
      maxSim: input.maxSim,
      meanTop3Sim: input.meanTop3Sim,
      groundingScore: input.groundingScore,
      maxSimWeighted,
      meanTop3Weighted,
      groundingWeighted,
    },
  };
}

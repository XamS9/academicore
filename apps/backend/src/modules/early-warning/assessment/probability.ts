import type { ActiveModel, Estimate, FeatureVector, IndicatorCode } from "./types";

/**
 * Domain direction of each indicator (+1: a higher value is a risk, −1: a lower
 * value is, 0: never a reason by itself) and a typical value. They come from the
 * former RULES weights, written before any data was generated. They are no longer
 * used to compute a number: they only decide which model contributions may be
 * shown as reasons, so a trained coefficient with an odd sign cannot present
 * «sin retiros» or a light load as a risk.
 */
export const DOMAIN_REFERENCE: Record<IndicatorCode, { direction: -1 | 0 | 1; mean: number }> = {
  GW: { direction: 0, mean: 50 },
  AVG: { direction: -1, mean: 72 },
  TREND: { direction: -1, mean: 0 },
  MISS: { direction: 1, mean: 0.3 },
  ATT: { direction: 1, mean: 1.2 },
  PRE: { direction: -1, mean: 75 },
  GPA: { direction: -1, mean: 74 },
  FAILS: { direction: 1, mean: 0.5 },
  LOAD: { direction: 1, mean: 0.65 },
  DROPS: { direction: 1, mean: 0.2 },
  REQ: { direction: 1, mean: 50 },
  ABSENCE_PCT: { direction: 1, mean: 8 },
  ABSENCE_COUNT: { direction: 1, mean: 1 },
  CONSECUTIVE_ABSENCES: { direction: 1, mean: 0.5 },
  LATE_SUBMISSIONS: { direction: 1, mean: 0.3 },
  MISS_PCT: { direction: 1, mean: 5 },
};

export function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** A null indicator (or a constant one) carries no information: z = 0. */
export function standardize(
  value: number | null,
  spec: { mean: number; std: number } | undefined,
): number {
  if (value === null || !spec || spec.std === 0) return 0;
  return (value - spec.mean) / spec.std;
}

/**
 * 2.5 under MODEL — p = σ(β0 + Σ βi·zi), keeping each contribution βi·zi. Indicators
 * the model was not trained on (an older version) contribute nothing.
 */
export function estimateProbability(features: FeatureVector, model: ActiveModel): Estimate {
  let logit = model.intercept;
  const contributions: Partial<Record<IndicatorCode, number>> = {};
  for (const [code, beta] of Object.entries(model.coefficients) as [IndicatorCode, number][]) {
    if (!(code in features)) continue;
    const contribution = beta * standardize(features[code], model.featureSpec[code]);
    contributions[code] = contribution;
    logit += contribution;
  }
  return { p: sigmoid(logit), method: "MODEL", modelId: model.id, contributions };
}

/** Under RULES there is no probability: the number shown is the criteria index. */
export const rulesEstimate = (): Estimate => ({ p: null, method: "RULES", modelId: null, contributions: {} });

/** R3 and its mirror under MODEL: the result is already decided, so 2.5 is skipped. */
export function decidedEstimate(outcome: "FAIL" | "PASS", model: ActiveModel): Estimate {
  return { p: outcome === "FAIL" ? 1 : 0, method: "MODEL", modelId: model.id, contributions: {} };
}

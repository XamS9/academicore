import {
  INDICATOR_CODES,
  type ActiveModel,
  type Estimate,
  type FeatureVector,
  type IndicatorCode,
  type LogisticSpec,
} from "./types";

/**
 * Fixed weights of the RULES method. They were set from domain reasoning before
 * any data was generated and are NOT fitted: RULES is the baseline that a trained
 * model must beat, so tuning it on the same data would make the comparison void.
 * GW has weight 0 because progress only matters through REQ.
 */
export const RULES_SPEC: LogisticSpec = {
  intercept: -1.4,
  coefficients: {
    GW: 0,
    AVG: -0.7,
    TREND: -0.15,
    MISS: 0.35,
    ATT: 0.25,
    PRE: -0.2,
    GPA: -0.45,
    FAILS: 0.25,
    LOAD: 0.15,
    DROPS: 0.1,
    REQ: 0.9,
  },
  featureSpec: {
    GW: { mean: 50, std: 25 },
    AVG: { mean: 72, std: 14 },
    TREND: { mean: 0, std: 10 },
    MISS: { mean: 0.3, std: 0.8 },
    ATT: { mean: 1.2, std: 0.5 },
    PRE: { mean: 75, std: 9 },
    GPA: { mean: 74, std: 9 },
    FAILS: { mean: 0.5, std: 1 },
    LOAD: { mean: 0.65, std: 0.2 },
    DROPS: { mean: 0.2, std: 0.5 },
    REQ: { mean: 50, std: 20 },
  },
};

export function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** A null indicator (or a constant one) carries no information: z = 0. */
export function standardize(
  value: number | null,
  spec: { mean: number; std: number },
): number {
  if (value === null || spec.std === 0) return 0;
  return (value - spec.mean) / spec.std;
}

/** 2.5 — p = σ(β0 + Σ βi·zi), keeping each contribution βi·zi. */
export function estimateProbability(
  features: FeatureVector,
  model: ActiveModel | null,
): Estimate {
  const spec = model ?? RULES_SPEC;
  let logit = spec.intercept;
  const contributions: Partial<Record<IndicatorCode, number>> = {};
  for (const code of INDICATOR_CODES) {
    const contribution =
      spec.coefficients[code] * standardize(features[code], spec.featureSpec[code]);
    contributions[code] = contribution;
    logit += contribution;
  }
  return {
    p: sigmoid(logit),
    method: model ? "MODEL" : "RULES",
    modelId: model?.id ?? null,
    contributions,
  };
}

/** R3 and its mirror: the result is already decided, so 2.5 is skipped. */
export function decidedEstimate(outcome: "FAIL" | "PASS"): Estimate {
  return {
    p: outcome === "FAIL" ? 1 : 0,
    method: "RULES",
    modelId: null,
    contributions: {},
  };
}

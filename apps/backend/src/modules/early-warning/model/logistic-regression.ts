import { sigmoid, standardize } from "../assessment/probability";
import {
  INDICATOR_CODES,
  type IndicatorCode,
  type LogisticSpec,
} from "../assessment/types";
import type { TrainingRow } from "./training-dataset";

export interface TrainingOptions {
  l2?: number;
  learningRate?: number;
  maxIterations?: number;
  tolerance?: number;
}

export interface TrainingResult extends LogisticSpec {
  iterations: number;
  converged: boolean;
}

function computeFeatureSpec(rows: TrainingRow[]): LogisticSpec["featureSpec"] {
  const spec = {} as LogisticSpec["featureSpec"];
  for (const code of INDICATOR_CODES) {
    const values = rows.map((r) => r.features[code]).filter((v): v is number => v !== null);
    const mean = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
    const variance = values.length
      ? values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length
      : 0;
    const std = Math.sqrt(variance);
    spec[code] = { mean, std: std < 1e-9 ? 0 : std };
  }
  return spec;
}

/**
 * L2-regularized logistic regression by batch gradient descent. The intercept is
 * not regularized. Yields to the event loop so the API keeps answering meanwhile.
 */
export async function trainLogisticRegression(
  rows: TrainingRow[],
  { l2 = 0.001, learningRate = 0.3, maxIterations = 4000, tolerance = 1e-5 }: TrainingOptions = {},
): Promise<TrainingResult> {
  const featureSpec = computeFeatureSpec(rows);
  const d = INDICATOR_CODES.length;
  const n = rows.length;
  const x = new Float64Array(n * d);
  const y = new Float64Array(n);
  rows.forEach((row, i) => {
    y[i] = row.failed ? 1 : 0;
    INDICATOR_CODES.forEach((code, j) => {
      x[i * d + j] = standardize(row.features[code], featureSpec[code]);
    });
  });

  const beta = new Float64Array(d);
  const gradient = new Float64Array(d);
  let intercept = 0;
  let iterations = 0;
  let converged = false;

  while (iterations < maxIterations && !converged) {
    gradient.fill(0);
    let gradient0 = 0;
    for (let i = 0; i < n; i++) {
      let logit = intercept;
      for (let j = 0; j < d; j++) logit += beta[j] * x[i * d + j];
      const error = sigmoid(logit) - y[i];
      gradient0 += error;
      for (let j = 0; j < d; j++) gradient[j] += error * x[i * d + j];
    }
    let largest = Math.abs(gradient0 / n);
    intercept -= (learningRate * gradient0) / n;
    for (let j = 0; j < d; j++) {
      const g = gradient[j] / n + l2 * beta[j];
      largest = Math.max(largest, Math.abs(g));
      beta[j] -= learningRate * g;
    }
    converged = largest < tolerance;
    iterations += 1;
    if (iterations % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
  }

  return {
    intercept,
    coefficients: Object.fromEntries(
      INDICATOR_CODES.map((code, j) => [code, beta[j]]),
    ) as Record<IndicatorCode, number>,
    featureSpec,
    iterations,
    converged,
  };
}

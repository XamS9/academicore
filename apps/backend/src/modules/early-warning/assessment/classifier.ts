import {
  factorText,
  FAILED_FINAL_TEXT,
  HIGH_REQUIRED_TEXT,
  NO_FACTORS_TEXT,
  requiredText,
  UNREACHABLE_TEXT,
} from "./factor-templates";
import type {
  ClassifiedResult,
  Estimate,
  FeatureVector,
  IndicatorCode,
  Projection,
  RiskConfig,
  RiskFactor,
} from "./types";

export const HIGH_REQUIRED_AVERAGE = 85;

/** Level decision table N1–N5; the first rule that matches wins. */
export function decideLevel(
  p: number,
  projection: Projection,
  config: RiskConfig,
): Pick<ClassifiedResult, "level" | "levelRule"> {
  if (projection.outcome === "FAIL") return { level: "HIGH", levelRule: "N1" };
  if (p >= config.highThreshold) return { level: "HIGH", levelRule: "N2" };
  if (p >= config.mediumThreshold) return { level: "MEDIUM", levelRule: "N3" };
  if (projection.REQ !== null && projection.REQ > HIGH_REQUIRED_AVERAGE) {
    return { level: "MEDIUM", levelRule: "N4" };
  }
  return { level: "LOW", levelRule: "N5" };
}

function explain(
  estimate: Estimate,
  features: FeatureVector,
  projection: Projection,
  levelRule: ClassifiedResult["levelRule"],
): RiskFactor[] {
  const factors: RiskFactor[] = [];
  if (levelRule === "N1") {
    factors.push({
      code: "UNREACHABLE",
      contribution: 1,
      text: projection.REQ === null ? FAILED_FINAL_TEXT : UNREACHABLE_TEXT,
    });
  } else if (levelRule === "N4") {
    factors.push({
      code: "REQ_HIGH",
      contribution: Math.max(0, estimate.contributions.REQ ?? 0),
      text: HIGH_REQUIRED_TEXT,
    });
  }

  const positive = (Object.entries(estimate.contributions) as [IndicatorCode, number][])
    .filter(([, c]) => c > 0)
    .map(([code, contribution]) => ({
      code,
      contribution,
      text: code === "REQ" ? "" : factorText(code, features),
    }))
    .filter((f): f is { code: IndicatorCode; contribution: number; text: string } => f.text !== null)
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 3)
    .filter((f) => f.code !== "REQ")
    .slice(0, 3 - factors.length);
  factors.push(...positive);

  // The required grade is always shown, whatever its contribution.
  const required = requiredText(projection);
  if (required) {
    factors.push({
      code: "REQ",
      contribution: estimate.contributions.REQ ?? 0,
      text: required,
    });
  }

  if (factors.length === 0) {
    factors.push({ code: "NONE", contribution: 0, text: NO_FACTORS_TEXT });
  }
  return factors.map((f) => ({ ...f, contribution: Number(f.contribution.toFixed(4)) }));
}

/** 2.6 — Level, sufficient evidence (C4) and explanation. */
export function classify(
  estimate: Estimate,
  projection: Projection,
  features: FeatureVector,
  config: RiskConfig,
): ClassifiedResult {
  const { level, levelRule } = decideLevel(estimate.p, projection, config);
  return {
    features,
    projection,
    estimate,
    level,
    levelRule,
    sufficientEvidence: projection.GW + 1e-9 >= config.minGradedWeightPct,
    factors: explain(estimate, features, projection, levelRule),
  };
}

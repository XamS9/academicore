import {
  activeLevels,
  bandLevel,
  evaluateCriteria,
  floorOf,
  maxByRank,
  resolveCriteria,
  riskIndex,
} from "./criteria";
import { NO_FACTORS_TEXT, requiredText } from "./factor-templates";
import type {
  ClassifiedResult,
  Estimate,
  FeatureVector,
  PartialInput,
  Projection,
  RiskConfig,
  RiskFactor,
  SeverityLevelConfig,
  SeveritySource,
  TriggeredCriterion,
} from "./types";

const MAX_CRITERIA_FACTORS = 3;

/** Short explanation for lists: the counted criteria with most points, then the required grade. */
function explain(triggered: TriggeredCriterion[], projection: Projection): RiskFactor[] {
  const factors: RiskFactor[] = triggered
    .filter((t) => t.counted && t.points > 0)
    .slice(0, MAX_CRITERIA_FACTORS)
    .map((t) => ({ code: t.code, contribution: t.points, text: t.text }));
  const required = requiredText(projection);
  if (required) factors.push({ code: "REQ", contribution: 0, text: required });
  if (factors.length === 0) factors.push({ code: "NONE", contribution: 0, text: NO_FACTORS_TEXT });
  return factors;
}

/**
 * 2.6 — severity, sufficient evidence (C4) and explanation.
 *
 * severity = max(level whose band contains the score, highest floor of the fired criteria),
 * with score = risk index (RULES) or p × 100 (MODEL).
 *
 * Without sufficient evidence the assessment opens no alert unless a criterion with
 * forces_alert fired. Then only those criteria set the severity: the index of a period
 * that has barely started is not trusted, which is why the minimum evidence exists.
 */
export function classify(
  estimate: Estimate,
  projection: Projection,
  features: FeatureVector,
  config: RiskConfig,
  careerId: string | null,
  input: PartialInput | null,
): ClassifiedResult {
  const levels = activeLevels(config.levels);
  if (levels.length === 0) throw new Error("SATA has no active severity level");
  const triggered = evaluateCriteria(
    resolveCriteria(config.criteria, careerId),
    features,
    input,
    projection.outcome,
  );
  const index = riskIndex(triggered);
  const score = estimate.method === "MODEL" && estimate.p !== null ? estimate.p * 100 : index;
  const band = bandLevel(levels, score);
  const sufficientEvidence = projection.GW + 1e-9 >= config.minGradedWeightPct;
  const forcedAlert = triggered.some((t) => t.forcesAlert);

  let severity: SeverityLevelConfig = band;
  let source: SeveritySource = projection.outcome === "PASS" ? "DECIDED_PASS" : "BAND";
  if (!sufficientEvidence && forcedAlert) {
    severity = floorOf(triggered, levels, true)!;
    source = "FORCED";
  } else {
    const floor = floorOf(triggered, levels, false);
    if (floor && floor.rank > band.rank) {
      severity = maxByRank(band, floor);
      source = triggered.some((t) => t.forcesAlert) && !band.opensAlert ? "FORCED" : "FLOOR";
    }
  }

  return {
    features,
    projection,
    estimate,
    riskIndex: index,
    score,
    severity,
    bandSeverity: band,
    severitySource: source,
    sufficientEvidence,
    forcedAlert,
    triggered,
    factors: explain(triggered, projection),
  };
}

/** Whether 3.0 may act on the assessment (C4, or a criterion that forces the alert). */
export const isAlertRelevant = (r: Pick<ClassifiedResult, "sufficientEvidence" | "forcedAlert">) =>
  r.sufficientEvidence || r.forcedAlert;

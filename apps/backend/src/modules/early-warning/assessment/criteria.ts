import { computeEvidenceIndicators } from "./partial-indicators";
import type {
  CriterionConfig,
  DecidedOutcome,
  EvidenceIndicators,
  FeatureVector,
  IndicatorCode,
  Operator,
  PartialInput,
  SeverityLevelConfig,
  TriggeredCriterion,
} from "./types";

/** The criterion that replaces rule N1 / R3: no grade on what is left can reach the minimum. */
export const SYSTEM_UNREACHABLE_CODE = "REQ_UNREACHABLE";

/**
 * Indicators that measure the same thing. Only the criterion with the most points
 * of a group counts toward the index, so 5 absences are not scored three times as
 * a count, a percentage and a run.
 */
const INDICATOR_GROUP: Partial<Record<IndicatorCode, string>> = {
  ABSENCE_COUNT: "ATTENDANCE",
  ABSENCE_PCT: "ATTENDANCE",
  CONSECUTIVE_ABSENCES: "ATTENDANCE",
  MISS: "MISSED_WORK",
  MISS_PCT: "MISSED_WORK",
};
export const groupOf = (indicator: IndicatorCode): string => INDICATOR_GROUP[indicator] ?? indicator;

/** Indicators whose value a criterion can restrict to the last N days. */
export const WINDOWED_INDICATORS: readonly IndicatorCode[] = [
  "MISS",
  "MISS_PCT",
  "LATE_SUBMISSIONS",
  "ABSENCE_COUNT",
  "ABSENCE_PCT",
];
/** Indicators that can be restricted to some evaluation types. */
export const TYPE_FILTERED_INDICATORS: readonly IndicatorCode[] = ["MISS", "MISS_PCT", "LATE_SUBMISSIONS"];
/** Indicators where LATE may count as an absence. */
export const ATTENDANCE_INDICATORS: readonly IndicatorCode[] = [
  "ABSENCE_COUNT",
  "ABSENCE_PCT",
  "CONSECUTIVE_ABSENCES",
];

const EPSILON = 1e-9;

export function compare(value: number, operator: Operator, threshold: number): boolean {
  switch (operator) {
    case "GT":
      return value > threshold + EPSILON;
    case "GTE":
      return value >= threshold - EPSILON;
    case "LT":
      return value < threshold - EPSILON;
    case "LTE":
      return value <= threshold + EPSILON;
    case "EQ":
      return Math.abs(value - threshold) <= EPSILON;
  }
}

/**
 * Criteria in force for a student: the career's overrides where they exist and the
 * global criteria otherwise, matched by code. Inactive ones are dropped after the
 * match, so an inactive override switches a global criterion off for that career.
 */
export function resolveCriteria(all: CriterionConfig[], careerId: string | null): CriterionConfig[] {
  const byCode = new Map<string, CriterionConfig>();
  for (const c of all) if (c.careerId === null) byCode.set(c.code, c);
  if (careerId) for (const c of all) if (c.careerId === careerId) byCode.set(c.code, c);
  return [...byCode.values()].filter((c) => c.isActive);
}

const one = (n: number) => (Math.round(n * 10) / 10).toString();

/** Fills {value}, {threshold} and {window} in the Spanish template of a criterion. */
export function fillTemplate(template: string, value: number | null, criterion: CriterionConfig): string {
  return template
    .split("{value}")
    .join(value === null ? "—" : one(value))
    .split("{threshold}")
    .join(one(criterion.threshold))
    .split("{window}")
    .join(criterion.windowDays === null ? "el período" : `${criterion.windowDays} días`);
}

function needsOwnCount(c: CriterionConfig): boolean {
  return (
    c.windowDays !== null ||
    (c.evaluationTypeFilter.length > 0 && TYPE_FILTERED_INDICATORS.includes(c.indicator)) ||
    (c.countLateAsAbsence && ATTENDANCE_INDICATORS.includes(c.indicator))
  );
}

/** Value of the indicator as this criterion counts it; null = no data, the criterion is skipped. */
export function indicatorValue(
  c: CriterionConfig,
  features: FeatureVector,
  input: PartialInput | null,
): number | null {
  if (input && needsOwnCount(c) && c.indicator in DEFAULT_EVIDENCE_KEYS) {
    const evidence = computeEvidenceIndicators(input, {
      windowDays: WINDOWED_INDICATORS.includes(c.indicator) ? c.windowDays : null,
      evaluationTypeFilter: TYPE_FILTERED_INDICATORS.includes(c.indicator) ? c.evaluationTypeFilter : [],
      countLateAsAbsence: ATTENDANCE_INDICATORS.includes(c.indicator) && c.countLateAsAbsence,
    });
    return evidence[c.indicator as keyof EvidenceIndicators];
  }
  return features[c.indicator];
}

const DEFAULT_EVIDENCE_KEYS: Record<keyof EvidenceIndicators, true> = {
  MISS: true,
  MISS_PCT: true,
  LATE_SUBMISSIONS: true,
  ABSENCE_COUNT: true,
  ABSENCE_PCT: true,
  CONSECUTIVE_ABSENCES: true,
};

export const UNREACHABLE_FINAL_TEXT = "Todo está calificado y no alcanza la nota mínima";

/**
 * Criteria that fire for an enrollment, with the band rule applied: in each group of
 * indicators only the criterion with the most points is counted. Every fired criterion
 * keeps its floor and its forces_alert, counted or not.
 *
 * A result already decided as PASS fires nothing. A decided FAIL with nothing left to
 * grade (REQ is null) also fires the system criterion, which covers both cases of N1.
 */
export function evaluateCriteria(
  criteria: CriterionConfig[],
  features: FeatureVector,
  input: PartialInput | null,
  outcome: DecidedOutcome,
): TriggeredCriterion[] {
  if (outcome === "PASS") return [];
  const fired: TriggeredCriterion[] = [];
  for (const c of criteria) {
    const value = indicatorValue(c, features, input);
    const decidedFail = c.code === SYSTEM_UNREACHABLE_CODE && outcome === "FAIL" && value === null;
    if (!decidedFail && (value === null || !compare(value, c.operator, c.threshold))) continue;
    fired.push({
      criterionId: c.id ?? null,
      code: c.code,
      name: c.name,
      indicator: c.indicator,
      group: groupOf(c.indicator),
      value: value === null ? null : Number(value.toFixed(4)),
      operator: c.operator,
      threshold: c.threshold,
      points: c.points,
      counted: false,
      floorSeverity: c.minSeverityCode,
      forcesAlert: c.forcesAlert,
      text: decidedFail ? UNREACHABLE_FINAL_TEXT : fillTemplate(c.factorText, value, c),
    });
  }

  const best = new Map<string, TriggeredCriterion>();
  for (const t of fired) {
    const current = best.get(t.group);
    if (!current || t.points > current.points || (t.points === current.points && t.code < current.code)) {
      best.set(t.group, t);
    }
  }
  for (const t of best.values()) t.counted = true;
  return fired.sort((a, b) => Number(b.counted) - Number(a.counted) || b.points - a.points || a.code.localeCompare(b.code));
}

/** min(100, Σ points of the counted criteria). */
export function riskIndex(triggered: TriggeredCriterion[]): number {
  return Math.min(100, triggered.filter((t) => t.counted).reduce((sum, t) => sum + t.points, 0));
}

/** Active levels ordered by their lower bound. */
export function activeLevels(levels: SeverityLevelConfig[]): SeverityLevelConfig[] {
  return levels.filter((l) => l.isActive).sort((a, b) => a.minIndex - b.minIndex);
}

/** Level whose band contains the score. `levels` must be active and ordered. */
export function bandLevel(levels: SeverityLevelConfig[], score: number): SeverityLevelConfig {
  let found = levels[0];
  for (const l of levels) if (score + EPSILON >= l.minIndex) found = l;
  return found;
}

export function lowestAlertLevel(levels: SeverityLevelConfig[]): SeverityLevelConfig | null {
  return [...levels].filter((l) => l.opensAlert).sort((a, b) => a.rank - b.rank)[0] ?? null;
}

export const maxByRank = (a: SeverityLevelConfig, b: SeverityLevelConfig) => (b.rank > a.rank ? b : a);

/**
 * Floor of each fired criterion: its minimum severity and, when it forces the alert,
 * the lowest severity that opens alerts. `onlyForcing` keeps the criteria with
 * forces_alert (used when the evidence is not sufficient).
 */
export function floorOf(
  triggered: TriggeredCriterion[],
  levels: SeverityLevelConfig[],
  onlyForcing: boolean,
): SeverityLevelConfig | null {
  const byCode = new Map(levels.map((l) => [l.code, l]));
  const lowestAlert = lowestAlertLevel(levels);
  let floor: SeverityLevelConfig | null = null;
  for (const t of triggered) {
    if (onlyForcing && !t.forcesAlert) continue;
    const candidates = [
      t.floorSeverity ? byCode.get(t.floorSeverity) : undefined,
      t.forcesAlert ? lowestAlert : undefined,
    ];
    for (const c of candidates) if (c) floor = floor ? maxByRank(floor, c) : c;
  }
  return floor;
}

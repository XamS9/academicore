import type {
  DecidedOutcome,
  FeatureVector,
  HistoryIndicators,
  PartialIndicators,
  Projection,
} from "./types";

const EPSILON = 1e-9;

function decideOutcome(
  partial: PartialIndicators,
  req: number | null,
  passingGrade: number,
): DecidedOutcome {
  if (req === null) {
    if (partial.AVG === null) return null;
    return partial.AVG + EPSILON >= passingGrade ? "PASS" : "FAIL";
  }
  if (req > 100 + EPSILON) return "FAIL";
  // A passing grade of 0 makes REQ 0 before anything is graded; that decides nothing.
  if (req <= EPSILON && partial.AVG !== null) return "PASS";
  return null;
}

/** 2.4 — Required average on the remaining weight and projected final grade. */
export function projectGrade(
  partial: PartialIndicators,
  history: HistoryIndicators,
  passingGrade: number,
): { features: FeatureVector; projection: Projection } {
  const REQ =
    partial.remainingWeight === 0
      ? null
      : (passingGrade * partial.totalWeight - partial.points) / partial.remainingWeight;

  const f = partial.GW / 100;
  let projectedGrade: number | null;
  if (partial.AVG !== null && history.GPA !== null) {
    projectedGrade = f * partial.AVG + (1 - f) * history.GPA;
  } else {
    projectedGrade = partial.AVG ?? history.GPA;
  }

  return {
    features: {
      GW: partial.GW,
      AVG: partial.AVG,
      TREND: partial.TREND,
      MISS: partial.MISS,
      MISS_PCT: partial.MISS_PCT,
      LATE_SUBMISSIONS: partial.LATE_SUBMISSIONS,
      ABSENCE_COUNT: partial.ABSENCE_COUNT,
      ABSENCE_PCT: partial.ABSENCE_PCT,
      CONSECUTIVE_ABSENCES: partial.CONSECUTIVE_ABSENCES,
      ATT: history.ATT,
      PRE: history.PRE,
      GPA: history.GPA,
      FAILS: history.FAILS,
      LOAD: history.LOAD,
      DROPS: history.DROPS,
      REQ,
    },
    projection: {
      projectedGrade,
      REQ,
      GW: partial.GW,
      AVG: partial.AVG,
      outcome: decideOutcome(partial, REQ, passingGrade),
    },
  };
}

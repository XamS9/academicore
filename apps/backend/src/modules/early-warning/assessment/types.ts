/** Shared types of process 2.0 (Evaluar riesgo académico). */

export const INDICATOR_CODES = [
  "GW",
  "AVG",
  "TREND",
  "MISS",
  "ATT",
  "PRE",
  "GPA",
  "FAILS",
  "LOAD",
  "DROPS",
  "REQ",
] as const;
export type IndicatorCode = (typeof INDICATOR_CODES)[number];
export type FeatureVector = Record<IndicatorCode, number | null>;

export type Level = "LOW" | "MEDIUM" | "HIGH";
export type Method = "RULES" | "MODEL";

export interface EnrollmentToAssess {
  studentId: string;
  groupId: string;
  subjectId: string;
  academicPeriodId: string;
}

export interface EvaluationData {
  id: string;
  weight: number;
  maxScore: number;
  dueDate: Date | null;
}

export interface GradeData {
  evaluationId: string;
  score: number;
  gradedAt: Date;
}

export interface PartialInput {
  evaluations: EvaluationData[];
  grades: GradeData[];
  submittedEvaluationIds: ReadonlySet<string>;
  /**
   * Weight the group is expected to reach. While a period is OPEN, teachers may
   * still be adding evaluations, so the defined weights alone overstate progress.
   */
  plannedWeight: number;
  asOf: Date;
}

export interface PartialIndicators {
  GW: number;
  AVG: number | null;
  TREND: number | null;
  MISS: number;
  points: number;
  totalWeight: number;
  remainingWeight: number;
}

export interface PriorRecord {
  subjectId: string;
  credits: number;
  finalGrade: number;
  passed: boolean;
  periodStart: Date;
}

export interface HistoryInput {
  subjectId: string;
  /** Records of periods that started before the assessed one. */
  priorRecords: PriorRecord[];
  prerequisiteIds: string[];
  enrolledCredits: number;
  droppedCount: number;
  maxCreditsReference: number;
}

export interface HistoryIndicators {
  ATT: number;
  PRE: number | null;
  GPA: number | null;
  FAILS: number;
  LOAD: number;
  DROPS: number;
}

/** FAIL / PASS when the remaining weight can no longer change the result. */
export type DecidedOutcome = "FAIL" | "PASS" | null;

export interface Projection {
  projectedGrade: number | null;
  REQ: number | null;
  GW: number;
  AVG: number | null;
  outcome: DecidedOutcome;
}

export interface LogisticSpec {
  intercept: number;
  coefficients: Record<IndicatorCode, number>;
  featureSpec: Record<IndicatorCode, { mean: number; std: number }>;
}

export interface ActiveModel extends LogisticSpec {
  id: string;
}

export interface Estimate {
  p: number;
  method: Method;
  modelId: string | null;
  contributions: Partial<Record<IndicatorCode, number>>;
}

export type FactorCode = IndicatorCode | "UNREACHABLE" | "REQ_HIGH" | "NONE";

export interface RiskFactor {
  code: FactorCode;
  contribution: number;
  text: string;
}

export interface RiskConfig {
  passingGrade: number;
  minGradedWeightPct: number;
  mediumThreshold: number;
  highThreshold: number;
  maxCreditsReference: number;
}

export interface ClassifiedResult {
  features: FeatureVector;
  projection: Projection;
  estimate: Estimate;
  level: Level;
  levelRule: "N1" | "N2" | "N3" | "N4" | "N5";
  sufficientEvidence: boolean;
  factors: RiskFactor[];
}

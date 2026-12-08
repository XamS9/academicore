/** Shared types of process 2.0 (Evaluar riesgo académico). */

/** The original 11 indicators; the trained model and its feature spec use these and the new ones. */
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
  "ABSENCE_PCT",
  "ABSENCE_COUNT",
  "CONSECUTIVE_ABSENCES",
  "LATE_SUBMISSIONS",
  "MISS_PCT",
] as const;
export type IndicatorCode = (typeof INDICATOR_CODES)[number];
export type FeatureVector = Record<IndicatorCode, number | null>;

export type Method = "RULES" | "MODEL";
export type Operator = "GT" | "GTE" | "LT" | "LTE" | "EQ";
export type AttendanceStatus = "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";

export interface EnrollmentToAssess {
  studentId: string;
  groupId: string;
  subjectId: string;
  academicPeriodId: string;
}

export interface EvaluationData {
  id: string;
  /** evaluation_types.id; null in data built before types were loaded. */
  typeId?: string | null;
  weight: number;
  maxScore: number;
  dueDate: Date | null;
}

export interface GradeData {
  evaluationId: string;
  score: number;
  gradedAt: Date;
}

/** One session of the group with the status recorded for the student. */
export interface AttendanceEntry {
  date: Date;
  status: AttendanceStatus;
}

export interface PartialInput {
  evaluations: EvaluationData[];
  grades: GradeData[];
  /** Submission time by evaluation id. */
  submissions: ReadonlyMap<string, Date>;
  /** Sessions of the group where the student has a record, any order. */
  attendance: AttendanceEntry[];
  /**
   * Weight the group is expected to reach. While a period is OPEN, teachers may
   * still be adding evaluations, so the defined weights alone overstate progress.
   */
  plannedWeight: number;
  asOf: Date;
}

/** Options of a criterion that change how an evidence indicator is counted. */
export interface EvidenceOptions {
  windowDays: number | null;
  evaluationTypeFilter: readonly string[];
  countLateAsAbsence: boolean;
}

export interface EvidenceIndicators {
  MISS: number;
  MISS_PCT: number | null;
  LATE_SUBMISSIONS: number;
  ABSENCE_COUNT: number | null;
  ABSENCE_PCT: number | null;
  CONSECUTIVE_ABSENCES: number | null;
}

export interface PartialIndicators extends EvidenceIndicators {
  GW: number;
  AVG: number | null;
  TREND: number | null;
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
  coefficients: Partial<Record<IndicatorCode, number>>;
  featureSpec: Partial<Record<IndicatorCode, { mean: number; std: number }>>;
}

export interface ActiveModel extends LogisticSpec {
  id: string;
}

export interface Estimate {
  /** Null under RULES: the number shown is the risk index. */
  p: number | null;
  method: Method;
  modelId: string | null;
  contributions: Partial<Record<IndicatorCode, number>>;
}

// ── Configuration (process 8.0) ─────────────────────────────────────────────

export interface SeverityLevelConfig {
  id?: string;
  code: string;
  name: string;
  color: string;
  rank: number;
  minIndex: number;
  opensAlert: boolean;
  autoResolves: boolean;
  notifyTeacher: boolean;
  notifyCoordinators: boolean;
  responseDays: number | null;
  isActive: boolean;
}

export interface CriterionConfig {
  id?: string;
  code: string;
  name: string;
  indicator: IndicatorCode;
  operator: Operator;
  threshold: number;
  points: number;
  /** Code of the minimum severity forced when the criterion fires. */
  minSeverityCode: string | null;
  forcesAlert: boolean;
  windowDays: number | null;
  evaluationTypeFilter: string[];
  countLateAsAbsence: boolean;
  factorText: string;
  careerId: string | null;
  isActive: boolean;
  isSystem: boolean;
}

export interface RiskParameters {
  enabled: boolean;
  minGradedWeightPct: number;
  maxCreditsReference: number;
}

/** Contents of risk_config_versions.snapshot. */
export interface ConfigSnapshot {
  parameters: RiskParameters;
  levels: SeverityLevelConfig[];
  criteria: CriterionConfig[];
}

/** Everything 2.2–2.6 need besides the evidence. */
export interface RiskConfig {
  passingGrade: number;
  minGradedWeightPct: number;
  maxCreditsReference: number;
  /** Active levels, ordered by min_index. */
  levels: SeverityLevelConfig[];
  /** Every criterion, global and per career; resolved per student. */
  criteria: CriterionConfig[];
  configVersionId: string | null;
}

// ── Result ───────────────────────────────────────────────────────────────────

export type FactorCode = string;

export interface RiskFactor {
  code: FactorCode;
  /** Points of the criterion (or contribution under MODEL for REQ). */
  contribution: number;
  text: string;
}

/** One fired criterion, as stored in risk_assessments.triggered_criteria. */
export interface TriggeredCriterion {
  criterionId: string | null;
  code: string;
  name: string;
  indicator: IndicatorCode;
  group: string;
  value: number | null;
  operator: Operator;
  threshold: number;
  points: number;
  /** False when another criterion of the same group scored more (band rule). */
  counted: boolean;
  floorSeverity: string | null;
  forcesAlert: boolean;
  text: string;
}

export type SeveritySource = "BAND" | "FLOOR" | "FORCED" | "DECIDED_PASS";

export interface ClassifiedResult {
  features: FeatureVector;
  projection: Projection;
  estimate: Estimate;
  riskIndex: number;
  /** Number compared with the bands: the index (RULES) or p × 100 (MODEL). */
  score: number;
  severity: SeverityLevelConfig;
  /** Severity of the band alone, before floors. */
  bandSeverity: SeverityLevelConfig;
  severitySource: SeveritySource;
  sufficientEvidence: boolean;
  forcedAlert: boolean;
  triggered: TriggeredCriterion[];
  factors: RiskFactor[];
}

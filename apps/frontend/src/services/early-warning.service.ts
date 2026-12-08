import { api } from "./api";

export type AlertStatus =
  | "OPEN"
  | "ACKNOWLEDGED"
  | "IN_INTERVENTION"
  | "RESOLVED"
  | "DISMISSED"
  | "EXPIRED";
export type Method = "RULES" | "MODEL";

/** A row of risk_severity_levels as the API returns it. */
export interface Severity {
  id?: string;
  code: string;
  name: string;
  color: string;
  rank?: number;
  opensAlert: boolean;
}

export interface RiskFactor {
  code: string;
  contribution: number;
  text: string;
}

export interface CareerRef {
  id: string;
  code: string;
  name: string;
}

export interface CatalogRef {
  id?: string;
  code: string;
  label: string;
}

export interface GroupRiskStudent {
  studentId: string;
  studentCode: string;
  name: string;
  assessment: {
    id: string;
    severity: Severity;
    method: Method;
    score: number;
    riskIndex: number;
    probability: number | null;
    sufficientEvidence: boolean;
    forcedAlert: boolean;
    gradedWeightPct: number;
    currentAvg: number | null;
    requiredAvgRemaining: number | null;
    projectedGrade: number | null;
    factors: RiskFactor[];
    computedAt: string;
  } | null;
}

export interface GroupRisk {
  riskEnabled: boolean;
  minGradedWeightPct: number;
  students: GroupRiskStudent[];
}

export interface RiskAlert {
  id: string;
  severity: Severity;
  status: AlertStatus;
  openedAt: string;
  resolvedAt: string | null;
  escalatedAt: string | null;
  responseDueAt: string | null;
  responseOverdue: boolean;
  resolutionNote: string | null;
  closeReason: CatalogRef | null;
  outcomePassed: boolean | null;
  student: { id: string; code: string; name: string; career: CareerRef };
  group: { id: string; code: string; subject: { code: string; name: string } } | null;
  academicPeriod: { id: string; name: string; status: string };
  assignee: { id: string; name: string } | null;
  method: Method;
  score: number;
  riskIndex: number;
  probability: number | null;
  requiredAvgRemaining: number | null;
  factors: RiskFactor[];
  nextFollowUpOn: string | null;
  followUpOverdue: boolean;
  pendingCommitments: number;
  overdueCommitments: number;
}

export interface AlertList {
  items: RiskAlert[];
  total: number;
  page: number;
  pageSize: number;
  careers: CareerRef[];
  severities: Severity[];
}

export interface AlertAction {
  allowed: boolean;
  reason: string | null;
}

export interface TrajectoryPoint {
  computedAt: string;
  method: Method;
  score: number;
  severity: Severity;
  currentAvg: number | null;
  gradedWeightPct: number;
  sufficientEvidence: boolean;
}

export interface TriggeredCriterion {
  code: string;
  name: string;
  indicator: string;
  group: string;
  operator: string;
  threshold: number;
  value: number | null;
  points: number;
  counted: boolean;
  floorSeverity: string | null;
  /** Present in explanations: the level name for floorSeverity. */
  floorSeverityName?: string | null;
  forcesAlert: boolean;
  text: string;
}

/** «¿Cómo se calculó?» */
export interface Explanation {
  assessmentId: string;
  computedAt: string;
  method: Method;
  legacy: boolean;
  score: number;
  riskIndex: number;
  probability: number | null;
  sufficientEvidence: boolean;
  forcedAlert: boolean;
  minGradedWeightPct: number | null;
  gradedWeightPct: number;
  indicators: { code: string; label: string; description: string; unit: string; value: number | null }[];
  criteria: TriggeredCriterion[];
  sum: number;
  cap: number;
  band: { code: string; name: string; color: string; minIndex: number; maxIndex: number } | null;
  severity: Severity;
  raisedByFloor: boolean;
  floors: { code: string; name: string; floorSeverity: string | null; floorSeverityName: string | null; forcesAlert: boolean }[];
  configVersion: { id: string; version: number; createdAt: string } | null;
  model: {
    version: number | null;
    topContributions: { code: string; label: string; contribution: number; text: string }[];
    calibration: { meanPredicted: number; observed: number; n: number; outOfTen: number; text: string } | null;
  } | null;
}

export type CommitmentStatus = "PENDING" | "MET" | "PARTIALLY_MET" | "NOT_MET" | "CANCELLED";
export type Participant = "STUDENT" | "TEACHER" | "ORIENTATION" | "FAMILY";
export type Responsible = "STUDENT" | "TEACHER" | "ORIENTATION" | "COORDINATOR";

export interface Intervention {
  id: string;
  type: CatalogRef;
  channel: CatalogRef | null;
  outcome: CatalogRef | null;
  referralTarget: CatalogRef | null;
  causes: CatalogRef[];
  participants: Participant[];
  durationMinutes: number | null;
  nextFollowUpOn: string | null;
  parentInterventionId: string | null;
  performedOn: string;
  notes: string | null;
  performedBy: string;
  recordedBy: string | null;
  createdAt: string;
}

export interface Commitment {
  id: string;
  interventionId: string;
  type: CatalogRef;
  description: string | null;
  responsible: Responsible;
  dueOn: string;
  status: CommitmentStatus;
  overdue: boolean;
  statusNote: string | null;
  statusUpdatedAt: string | null;
  updates: { fromStatus: CommitmentStatus | null; toStatus: CommitmentStatus; note: string | null; by: string; at: string }[];
}

export interface TimelineEntry {
  at: string;
  kind: "ASSESSMENT" | "EVENT" | "INTERVENTION" | "COMMITMENT";
  title: string;
  detail: string | null;
  by: string | null;
  severity?: Severity | null;
}

export interface RiskAlertDetail extends RiskAlert {
  explanation: Explanation;
  assessment: {
    computedAt: string;
    method: Method;
    modelVersion: number | null;
    sufficientEvidence: boolean;
    gradedWeightPct: number;
    currentAvg: number | null;
    requiredAvgRemaining: number | null;
    projectedGrade: number | null;
    factors: RiskFactor[];
  };
  trajectory: TrajectoryPoint[];
  interventions: Intervention[];
  commitments: Commitment[];
  timeline: TimelineEntry[];
  actions: Record<"acknowledge" | "intervene" | "resolve" | "dismiss" | "updateCommitments", AlertAction> & {
    pendingCommitments: number;
  };
}

export type CatalogName =
  | "INTERVENTION_TYPE"
  | "INTERVENTION_CHANNEL"
  | "INTERVENTION_OUTCOME"
  | "REFERRAL_TARGET"
  | "CAUSE_CATEGORY"
  | "COMMITMENT_TYPE"
  | "RESOLVE_REASON"
  | "DISMISS_REASON";

export interface CatalogItem {
  id: string;
  catalog: CatalogName;
  code: string;
  label: string;
  description: string | null;
  sortOrder: number;
  requiresNote: boolean;
  isSystem: boolean;
  isActive: boolean;
  inUse: boolean | null;
}

export interface Catalogs {
  catalogs: { catalog: CatalogName; label: string; items: CatalogItem[] }[];
}

export interface InterventionInput {
  typeId: string;
  channelId?: string | null;
  outcomeId: string;
  causeIds: string[];
  referralTargetId?: string | null;
  participants: Participant[];
  durationMinutes?: number | null;
  nextFollowUpOn?: string | null;
  parentInterventionId?: string | null;
  performedOn: string;
  notes?: string | null;
  commitments: { typeId: string; description?: string | null; responsible: Responsible; dueOn: string }[];
}

export type Operator = "GT" | "GTE" | "LT" | "LTE" | "EQ";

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
  indicator: string;
  operator: Operator;
  threshold: number;
  points: number;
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

export interface ConfigDraft {
  parameters: { enabled: boolean; minGradedWeightPct: number; maxCreditsReference: number };
  levels: SeverityLevelConfig[];
  criteria: CriterionConfig[];
}

export interface IndicatorInfo {
  code: string;
  label: string;
  description: string;
  unit: string;
  group: string | null;
  supportsWindow: boolean;
  supportsTypeFilter: boolean;
  supportsLateAsAbsence: boolean;
}

export interface RiskConfigResponse {
  config: ConfigDraft;
  version: { id: string; version: number; createdAt: string; createdBy: string };
  versions: { id: string; version: number; createdAt: string; createdBy: string }[];
  defaults: { levels: SeverityLevelConfig[]; criteria: CriterionConfig[] };
  systemCriteria: string[];
  indicators: IndicatorInfo[];
  evaluationTypes: { id: string; name: string }[];
  careers: CareerRef[];
}

export interface SimulationResult {
  enrollments: number;
  activeAlerts: number;
  bySeverity: { code: string; name: string; color: string; opensAlert: boolean; count: number; currentCount: number }[];
  wouldOpen: number;
  wouldReopen: number;
  wouldResolve: number;
  wouldEscalate: number;
  wouldDeEscalate: number;
  withoutEvidence: number;
  durationMs: number;
}

export interface EffectivenessReport {
  alerts: number;
  alertsBySeverity: { code: string; name: string; color: string; rank: number; count: number }[];
  medianDaysToFirstIntervention: number | null;
  alertsWithIntervention: number;
  handledWithinResponse: { rate: number | null; inTime: number; withDeadline: number };
  interventionsByTypeAndOutcome: { type: string; outcome: string; count: number }[];
  commitments: {
    total: number;
    met: number;
    partiallyMet: number;
    notMet: number;
    pending: number;
    cancelled: number;
    fulfilmentRate: number | null;
  };
  passRateByInterventionType: { label: string; alerts: number; passed: number; rate: number | null }[];
  passRateByOutcome: { label: string; alerts: number; passed: number; rate: number | null }[];
  passRateWithoutIntervention: { label: string; alerts: number; passed: number; rate: number | null } | null;
  dismissalsByReason: { reason: string; code: string | null; count: number }[];
  tuningSignalRate: number | null;
}

export interface ReassessmentJob {
  id: string;
  status: "RUNNING" | "DONE" | "FAILED";
  total: number;
  processed: number;
  summary: {
    evaluated: number;
    severityChanges: number;
    alertsEscalated: number;
    failed: number;
    alertsOpened: number;
    alertsResolved: number;
  };
  durationMs: number | null;
}

type ModelVsBaseline = { model: number | null; rules: number | null };
export interface CutMetrics {
  n: number;
  failures: number;
  auc: ModelVsBaseline & { average: number | null };
  brier: ModelVsBaseline;
  recallTop15: ModelVsBaseline;
}

export interface RiskModel {
  id: string;
  explainedCoefficients: {
    code: string;
    label: string;
    step: number;
    oddsRatio: number;
    direction: "UP" | "DOWN" | "NONE";
    text: string;
  }[];
  version: number;
  trainedAt: string;
  trainedBy: string;
  trainingPeriods: string[];
  isActive: boolean;
  activatedAt: string | null;
  gate: { canActivate: boolean; reasons: string[] };
  metrics: {
    cuts: Record<"30" | "50" | "70", CutMetrics>;
    calibration: { meanPredicted: number; observed: number; n: number }[];
    careers: {
      career: string;
      n: number;
      failures: number;
      falseNegativeRate: number | null;
      compared: boolean;
    }[];
    falseNegativeGap: number | null;
    medianFirstHighPct: ModelVsBaseline;
    testPeriodId: string;
    trainingEnrollments: number;
    testEnrollments: number;
    durationMs: number;
  };
}

export interface ModelList {
  models: RiskModel[];
  closedPeriods: { id: string; name: string; startDate: string; records: number }[];
}

export interface Coordinator {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  isActive: boolean;
  careers: CareerRef[];
}

export interface CoordinatorList {
  coordinators: Coordinator[];
  careersWithoutCoordinator: CareerRef[];
}

const BASE = "/early-warning";
const data = <T>(request: Promise<{ data: T }>) => request.then((r) => r.data);

export const earlyWarningService = {
  getGroupRisk: (groupId: string) => data<GroupRisk>(api.get(`${BASE}/groups/${groupId}/risk`)),

  listAlerts: (params: Record<string, string | number | undefined>) =>
    data<AlertList>(api.get(`${BASE}/alerts`, { params })),
  getAlert: (id: string) => data<RiskAlertDetail>(api.get(`${BASE}/alerts/${id}`)),
  acknowledge: (id: string) => data<RiskAlertDetail>(api.patch(`${BASE}/alerts/${id}/acknowledge`, {})),
  resolve: (id: string, reasonItemId: string, note: string | null) =>
    data<RiskAlertDetail>(api.patch(`${BASE}/alerts/${id}/resolve`, { reasonItemId, note })),
  dismiss: (id: string, reasonItemId: string, note: string | null) =>
    data<RiskAlertDetail>(api.patch(`${BASE}/alerts/${id}/dismiss`, { reasonItemId, note })),
  createIntervention: (id: string, body: InterventionInput) =>
    data<RiskAlertDetail>(api.post(`${BASE}/alerts/${id}/interventions`, body)),
  updateCommitment: (id: string, status: CommitmentStatus, note: string | null) =>
    data<RiskAlertDetail>(api.patch(`${BASE}/commitments/${id}`, { status, note })),
  getExplanation: (assessmentId: string) =>
    data<Explanation>(api.get(`${BASE}/assessments/${assessmentId}/explanation`)),
  getEffectiveness: (params: { academicPeriodId?: string; careerId?: string }) =>
    data<EffectivenessReport>(api.get(`${BASE}/reports/effectiveness`, { params })),

  listCatalogs: (includeInactive = false) =>
    data<Catalogs>(api.get(`${BASE}/catalogs`, { params: includeInactive ? { includeInactive: "true" } : {} })),
  createCatalogItem: (body: { catalog: CatalogName; code: string; label: string; requiresNote?: boolean; sortOrder?: number }) =>
    data<CatalogItem>(api.post(`${BASE}/catalogs/items`, body)),
  updateCatalogItem: (id: string, body: Partial<Pick<CatalogItem, "label" | "requiresNote" | "sortOrder" | "isActive">>) =>
    data<CatalogItem>(api.patch(`${BASE}/catalogs/items/${id}`, body)),
  deleteCatalogItem: (id: string) => api.delete(`${BASE}/catalogs/items/${id}`),

  getConfig: () => data<RiskConfigResponse>(api.get(`${BASE}/config`)),
  getConfigVersion: (id: string) => data<{ id: string; version: number; snapshot: ConfigDraft }>(api.get(`${BASE}/config/versions/${id}`)),
  saveConfig: (config: ConfigDraft, reassessPeriodId?: string) =>
    data<{ version: { id: string; version: number }; job: ReassessmentJob | null }>(
      api.put(`${BASE}/config`, { ...config, reassessPeriodId }),
    ),
  simulate: (academicPeriodId: string, config: ConfigDraft, careerId?: string) =>
    data<SimulationResult>(api.post(`${BASE}/config/simulate`, { academicPeriodId, careerId, config })),

  previewReassessment: (academicPeriodId: string, careerId?: string) =>
    data<{ enrollments: number }>(
      api.get(`${BASE}/reassess/preview`, { params: { academicPeriodId, careerId } }),
    ),
  reassess: (academicPeriodId: string, careerId?: string) =>
    data<ReassessmentJob>(api.post(`${BASE}/reassess`, { academicPeriodId, careerId })),
  getReassessment: (jobId: string) => data<ReassessmentJob>(api.get(`${BASE}/reassess/${jobId}`)),

  listModels: () => data<ModelList>(api.get(`${BASE}/models`)),
  trainModel: (trainingPeriodIds: string[], testPeriodId: string) =>
    data<RiskModel>(api.post(`${BASE}/models/train`, { trainingPeriodIds, testPeriodId })),
  setModelActive: (id: string, active: boolean) =>
    data<RiskModel>(api.post(`${BASE}/models/${id}/${active ? "activate" : "deactivate"}`)),

  listCoordinators: () => data<CoordinatorList>(api.get(`${BASE}/coordinators`)),
  assignCareers: (userId: string, careerIds: string[]) =>
    data<CoordinatorList>(api.put(`${BASE}/coordinators/${userId}/careers`, { careerIds })),
};

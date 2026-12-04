import { api } from "./api";

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH";
export type AlertStatus =
  | "OPEN"
  | "ACKNOWLEDGED"
  | "IN_INTERVENTION"
  | "RESOLVED"
  | "DISMISSED"
  | "EXPIRED";
export type InterventionType =
  | "MEETING"
  | "TUTORING"
  | "MESSAGE"
  | "LOAD_ADJUSTMENT"
  | "REFERRAL"
  | "OTHER";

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

export interface GroupRiskStudent {
  studentId: string;
  studentCode: string;
  name: string;
  assessment: {
    level: RiskLevel;
    probability: number;
    sufficientEvidence: boolean;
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
  level: RiskLevel;
  status: AlertStatus;
  openedAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  outcomePassed: boolean | null;
  student: { id: string; code: string; name: string; career: CareerRef };
  group: { id: string; code: string; subject: { code: string; name: string } } | null;
  academicPeriod: { id: string; name: string; status: string };
  assignee: { id: string; name: string } | null;
  probability: number;
  requiredAvgRemaining: number | null;
  factors: RiskFactor[];
}

export interface AlertList {
  items: RiskAlert[];
  total: number;
  page: number;
  pageSize: number;
  careers: CareerRef[];
}

export interface AlertAction {
  allowed: boolean;
  reason: string | null;
}

export interface TrajectoryPoint {
  computedAt: string;
  probability: number;
  level: RiskLevel;
  currentAvg: number | null;
  gradedWeightPct: number;
  sufficientEvidence: boolean;
}

export interface RiskAlertDetail extends RiskAlert {
  assessment: {
    computedAt: string;
    level: RiskLevel;
    method: "RULES" | "MODEL";
    modelVersion: number | null;
    probability: number;
    sufficientEvidence: boolean;
    gradedWeightPct: number;
    currentAvg: number | null;
    requiredAvgRemaining: number | null;
    projectedGrade: number | null;
    features: Record<string, number | null>;
    factors: RiskFactor[];
  };
  trajectory: TrajectoryPoint[];
  interventions: {
    id: string;
    type: InterventionType;
    performedOn: string;
    notes: string;
    performedBy: string;
    createdAt: string;
  }[];
  history: { at: string; status: AlertStatus; transition: string; performedBy: string | null }[];
  actions: Record<"acknowledge" | "intervene" | "resolve" | "dismiss", AlertAction>;
}

export interface ReassessmentJob {
  id: string;
  status: "RUNNING" | "DONE" | "FAILED";
  total: number;
  processed: number;
  summary: {
    evaluated: number;
    levelChanges: number;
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
  resolve: (id: string, note: string) =>
    data<RiskAlertDetail>(api.patch(`${BASE}/alerts/${id}/resolve`, { note })),
  dismiss: (id: string, reason: string) =>
    data<RiskAlertDetail>(api.patch(`${BASE}/alerts/${id}/dismiss`, { reason })),
  createIntervention: (
    id: string,
    body: { type: InterventionType; performedOn: string; notes: string },
  ) => data<RiskAlertDetail>(api.post(`${BASE}/alerts/${id}/interventions`, body)),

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

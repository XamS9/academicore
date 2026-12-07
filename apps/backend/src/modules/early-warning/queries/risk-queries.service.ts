import { Prisma, type RiskAlertStatus } from "@prisma/client";
import type { JwtPayload } from "../../../middleware/auth.middleware";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import { ACTIVE_STATUSES, decideTransition, type AlertEvent } from "../alerts/alert-transitions";
import { loadRiskSettings } from "../assessment/assessment.repository";
import type { AlertsQueryDto } from "../early-warning.dto";
import { assertReadsGroup, coordinatesCareer, readableCareerIds } from "./risk-scope";

const num = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;

const alertInclude = {
  student: {
    select: {
      id: true,
      studentCode: true,
      user: { select: { firstName: true, lastName: true } },
      career: { select: { id: true, code: true, name: true } },
    },
  },
  group: { select: { id: true, groupCode: true, subject: { select: { code: true, name: true } } } },
  academicPeriod: { select: { id: true, name: true, status: true } },
  assignee: { select: { id: true, firstName: true, lastName: true } },
  lastAssessment: {
    select: {
      id: true,
      probability: true,
      requiredAvgRemaining: true,
      method: true,
      factors: true,
      computedAt: true,
    },
  },
} satisfies Prisma.RiskAlertInclude;

type AlertRow = Prisma.RiskAlertGetPayload<{ include: typeof alertInclude }>;

function toAlertDto(a: AlertRow) {
  return {
    id: a.id,
    level: a.level,
    status: a.status,
    openedAt: a.openedAt,
    resolvedAt: a.resolvedAt,
    resolutionNote: a.resolutionNote,
    outcomePassed: a.outcomePassed,
    student: {
      id: a.student.id,
      code: a.student.studentCode,
      name: fullName(a.student.user),
      career: a.student.career,
    },
    group: a.group && { id: a.group.id, code: a.group.groupCode, subject: a.group.subject },
    academicPeriod: a.academicPeriod,
    assignee: a.assignee && { id: a.assignee.id, name: fullName(a.assignee) },
    probability: Number(a.lastAssessment.probability),
    requiredAvgRemaining: num(a.lastAssessment.requiredAvgRemaining),
    factors: a.lastAssessment.factors,
  };
}

function statusFilter(status: AlertsQueryDto["status"]): Prisma.RiskAlertWhereInput {
  if (status === "ALL") return {};
  if (status === "ACTIVE") return { status: { in: ACTIVE_STATUSES } };
  return { status };
}

/** Process 5.0 — read only. The scope is applied before any alert is read. */
export class RiskQueriesService {
  /** P-02 — HIGH first, then probability, then age. */
  async listAlerts(query: AlertsQueryDto, user: JwtPayload) {
    const scope = await readableCareerIds(prisma, user);
    if (scope && query.careerId && !scope.includes(query.careerId)) {
      throw new HttpError(403, "No tiene asignada esa carrera");
    }
    const careerFilter = query.careerId
      ? { careerId: query.careerId }
      : scope
        ? { careerId: { in: scope } }
        : {};
    const words = query.search ? query.search.split(/\s+/) : [];
    const where: Prisma.RiskAlertWhereInput = {
      ...statusFilter(query.status),
      ...(query.level ? { level: query.level } : {}),
      ...(query.academicPeriodId ? { academicPeriodId: query.academicPeriodId } : {}),
      student: {
        ...careerFilter,
        AND: words.map((word) => {
          const contains = { contains: word, mode: "insensitive" as const };
          return {
            OR: [
              { studentCode: contains },
              { user: { firstName: contains } },
              { user: { lastName: contains } },
            ],
          };
        }),
      },
    };

    const [careers, total, alerts] = await Promise.all([
      prisma.career.findMany({
        where: scope ? { id: { in: scope } } : { deletedAt: null },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
      }),
      prisma.riskAlert.count({ where }),
      prisma.riskAlert.findMany({
        where,
        include: alertInclude,
        orderBy: [
          { level: "desc" },
          { lastAssessment: { probability: "desc" } },
          { openedAt: "asc" },
          { id: "asc" },
        ],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { items: alerts.map(toAlertDto), total, page: query.page, pageSize: query.pageSize, careers };
  }

  /** P-03 — alert, current assessment, trajectory, interventions and status history. */
  async getAlert(id: string, user: JwtPayload) {
    const scope = await readableCareerIds(prisma, user);
    const alert = await prisma.riskAlert.findUnique({ where: { id }, include: alertInclude });
    if (!alert) throw new HttpError(404, "Alerta no encontrada");
    if (scope && !scope.includes(alert.student.career.id)) {
      throw new HttpError(403, "La alerta es de una carrera que no tiene asignada");
    }

    const [assessments, interventions, events, canAct] = await Promise.all([
      prisma.riskAssessment.findMany({
        where: { studentId: alert.studentId, groupId: alert.groupId ?? undefined },
        include: { model: { select: { version: true } } },
        orderBy: { computedAt: "asc" },
      }),
      prisma.riskIntervention.findMany({
        where: { alertId: id },
        include: { performer: { select: { firstName: true, lastName: true } } },
        orderBy: [{ performedOn: "desc" }, { createdAt: "desc" }],
      }),
      prisma.auditLog.findMany({
        where: { entityType: "risk_alert", entityId: id },
        include: { user: { select: { firstName: true, lastName: true } } },
        orderBy: { createdAt: "asc" },
      }),
      coordinatesCareer(prisma, user.sub, alert.student.career.id),
    ]);
    const current = assessments.find((a) => a.isLatest) ?? assessments[assessments.length - 1];

    return {
      ...toAlertDto(alert),
      assessment: {
        computedAt: current.computedAt,
        level: current.level,
        method: current.method,
        modelVersion: current.model?.version ?? null,
        probability: Number(current.probability),
        sufficientEvidence: current.sufficientEvidence,
        gradedWeightPct: Number(current.gradedWeightPct),
        currentAvg: num(current.currentAvg),
        requiredAvgRemaining: num(current.requiredAvgRemaining),
        projectedGrade: num(current.projectedGrade),
        features: current.features,
        factors: current.factors,
      },
      trajectory: assessments.map((a) => ({
        computedAt: a.computedAt,
        probability: Number(a.probability),
        level: a.level,
        currentAvg: num(a.currentAvg),
        gradedWeightPct: Number(a.gradedWeightPct),
        sufficientEvidence: a.sufficientEvidence,
      })),
      interventions: interventions.map((i) => ({
        id: i.id,
        type: i.type,
        performedOn: i.performedOn.toISOString().slice(0, 10),
        notes: i.notes,
        performedBy: fullName(i.performer),
        createdAt: i.createdAt,
      })),
      history: events.map((e) => {
        const values = e.newValues as { status: RiskAlertStatus; transition: string };
        return {
          at: e.createdAt,
          status: values.status,
          transition: values.transition,
          performedBy: e.user ? fullName(e.user) : null,
        };
      }),
      actions: this.describeActions(alert.status, interventions.length > 0, canAct),
    };
  }

  /** Which buttons P-03 enables and, for the others, why not. */
  private describeActions(status: RiskAlertStatus, hasInterventions: boolean, canAct: boolean) {
    const describe = (event: AlertEvent) => {
      if (!canAct) {
        return { allowed: false, reason: "Solo el coordinador de la carrera puede actuar sobre la alerta" };
      }
      const decision = decideTransition(status, event);
      return decision.kind === "rejected"
        ? { allowed: false, reason: decision.reason }
        : { allowed: true, reason: null };
    };
    return {
      acknowledge: describe({ type: "ACKNOWLEDGE" }),
      intervene: describe({ type: "INTERVENTION" }),
      resolve: describe({ type: "RESOLVE" }),
      dismiss: describe({ type: "DISMISS", hasInterventions }),
    };
  }

  /** P-01 — every student enrolled in the group with their current assessment. */
  async getGroupRisk(groupId: string, user: JwtPayload) {
    await assertReadsGroup(prisma, user, groupId);
    const [settings, enrollments, assessments] = await Promise.all([
      loadRiskSettings(prisma),
      prisma.enrollmentSubject.findMany({
        where: { groupId, status: { not: "DROPPED" } },
        select: {
          enrollment: {
            select: {
              student: {
                select: {
                  id: true,
                  studentCode: true,
                  user: { select: { firstName: true, lastName: true } },
                },
              },
            },
          },
        },
      }),
      prisma.riskAssessment.findMany({ where: { groupId, isLatest: true } }),
    ]);
    const byStudent = new Map(assessments.map((a) => [a.studentId, a]));
    const order = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    const rank = (a: { level: keyof typeof order; sufficientEvidence: boolean } | null) =>
      a === null ? 4 : a.sufficientEvidence ? order[a.level] : 3;

    const students = enrollments
      .map(({ enrollment: { student } }) => {
        const a = byStudent.get(student.id);
        return {
          studentId: student.id,
          studentCode: student.studentCode,
          name: fullName(student.user),
          assessment: a
            ? {
                level: a.level,
                probability: Number(a.probability),
                sufficientEvidence: a.sufficientEvidence,
                gradedWeightPct: Number(a.gradedWeightPct),
                currentAvg: num(a.currentAvg),
                requiredAvgRemaining: num(a.requiredAvgRemaining),
                projectedGrade: num(a.projectedGrade),
                factors: a.factors,
                computedAt: a.computedAt,
              }
            : null,
        };
      })
      .sort(
        (x, y) =>
          rank(x.assessment) - rank(y.assessment) ||
          (y.assessment?.probability ?? 0) - (x.assessment?.probability ?? 0) ||
          x.studentCode.localeCompare(y.studentCode),
      );
    return {
      riskEnabled: settings?.enabled ?? false,
      minGradedWeightPct: settings?.minGradedWeightPct ?? 0,
      students,
    };
  }
}

export const riskQueriesService = new RiskQueriesService();

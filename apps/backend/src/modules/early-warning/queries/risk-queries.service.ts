import { Prisma, type RiskAlertStatus } from "@prisma/client";
import type { JwtPayload } from "../../../middleware/auth.middleware";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import { utcDayNumber } from "../../../shared/enrollment-phase";
import { ACTIVE_STATUSES, decideTransition, type AlertEvent } from "../alerts/alert-transitions";
import { loadRiskSettings } from "../assessment/assessment.repository";
import type { AlertsQueryDto } from "../early-warning.dto";
import { buildExplanation, explanationInclude, scoreOf } from "./explanation";
import { assertReadsGroup, coordinatesCareer, isAdmin, readableCareerIds } from "./risk-scope";

const num = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const REASON_LABELS: Record<string, string> = {
  INDEX_THRESHOLD: "El índice alcanzó un nivel que abre alertas",
  CRITERION_FLOOR: "Un criterio fijó una gravedad mínima",
  GRADE_UNREACHABLE: "Ya no alcanza la nota mínima",
  SEVERITY_INCREASED: "Subió la gravedad",
  SEVERITY_DECREASED: "Bajó la gravedad",
  RISK_DECREASED: "El riesgo bajó",
  PERIOD_CLOSED: "Cerró el período",
  SELF_ASSIGNED: "Se asignó la alerta",
  ASSIGNED_TO_OTHER: "Asignó la alerta a otro coordinador",
  INTERVENTION_RECORDED: "Registró una intervención",
  MANUAL_RESOLVE: "Resolvió la alerta",
  MANUAL_DISMISS: "Descartó la alerta",
};

export const TRANSITION_LABELS: Record<string, string> = {
  T1: "Alerta abierta",
  T2: "Alerta tomada",
  T3: "En intervención",
  T4: "En intervención",
  T5: "Resuelta",
  T6: "Descartada",
  T7: "Expirada",
  T8: "Reabierta",
  T9: "Reabierta",
  T10: "Resultado final",
  ESCALATE: "Escalada",
  DE_ESCALATE: "Bajó de gravedad",
};

const severitySelect = { id: true, code: true, name: true, color: true, rank: true, opensAlert: true } as const;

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
  severity: { select: severitySelect },
  closeReason: { select: { id: true, code: true, label: true } },
  lastAssessment: {
    select: {
      id: true,
      probability: true,
      riskIndex: true,
      requiredAvgRemaining: true,
      method: true,
      factors: true,
      computedAt: true,
    },
  },
} satisfies Prisma.RiskAlertInclude;

type AlertRow = Prisma.RiskAlertGetPayload<{ include: typeof alertInclude }>;

interface FollowUp {
  nextFollowUpOn: Date | null;
  pendingCommitments: number;
  overdueCommitments: number;
}

function isOverdue(due: Date | null, today: number) {
  return due !== null && utcDayNumber(due) < today;
}

function toAlertDto(a: AlertRow, follow: FollowUp | undefined, now: Date) {
  const today = utcDayNumber(now);
  const active = ACTIVE_STATUSES.includes(a.status);
  return {
    id: a.id,
    severity: a.severity,
    status: a.status,
    openedAt: a.openedAt,
    resolvedAt: a.resolvedAt,
    escalatedAt: a.escalatedAt,
    responseDueAt: a.responseDueAt,
    responseOverdue: active && a.responseDueAt !== null && a.responseDueAt < now,
    resolutionNote: a.resolutionNote,
    closeReason: a.closeReason,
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
    method: a.lastAssessment.method,
    score: Number(scoreOf(a.lastAssessment).toFixed(2)),
    riskIndex: Number(a.lastAssessment.riskIndex),
    probability: a.lastAssessment.method === "MODEL" ? num(a.lastAssessment.probability) : null,
    requiredAvgRemaining: num(a.lastAssessment.requiredAvgRemaining),
    factors: a.lastAssessment.factors,
    nextFollowUpOn: day(follow?.nextFollowUpOn ?? null),
    followUpOverdue: active && isOverdue(follow?.nextFollowUpOn ?? null, today),
    pendingCommitments: follow?.pendingCommitments ?? 0,
    overdueCommitments: follow?.overdueCommitments ?? 0,
  };
}

function statusFilter(status: AlertsQueryDto["status"]): Prisma.RiskAlertWhereInput {
  if (status === "ALL") return {};
  if (status === "ACTIVE") return { status: { in: ACTIVE_STATUSES } };
  return { status };
}

/**
 * Follow-up state of each alert: the next follow-up is the one set by the latest
 * intervention (a later intervention replaces it), and pending commitments.
 */
async function loadFollowUps(alertIds: string[], now: Date): Promise<Map<string, FollowUp>> {
  if (alertIds.length === 0) return new Map();
  const today = utcDayNumber(now);
  const [interventions, commitments] = await Promise.all([
    prisma.riskIntervention.findMany({
      where: { alertId: { in: alertIds } },
      select: { alertId: true, nextFollowUpOn: true, performedOn: true, createdAt: true },
      orderBy: [{ performedOn: "asc" }, { createdAt: "asc" }],
    }),
    prisma.riskCommitment.findMany({
      where: { alertId: { in: alertIds }, status: "PENDING" },
      select: { alertId: true, dueOn: true },
    }),
  ]);
  const result = new Map<string, FollowUp>();
  const get = (id: string) => {
    let f = result.get(id);
    if (!f) result.set(id, (f = { nextFollowUpOn: null, pendingCommitments: 0, overdueCommitments: 0 }));
    return f;
  };
  for (const i of interventions) get(i.alertId).nextFollowUpOn = i.nextFollowUpOn;
  for (const c of commitments) {
    const f = get(c.alertId);
    f.pendingCommitments += 1;
    if (utcDayNumber(c.dueOn) < today) f.overdueCommitments += 1;
  }
  return result;
}

/** Process 5.0 — read only. The scope is applied before any alert is read. */
export class RiskQueriesService {
  /**
   * P-02 — most severe first, then overdue response, then the highest score, then age.
   * The order depends on values from three tables, so the matching alerts are sorted
   * here and only the page is loaded in full.
   */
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
      ...(query.severity ? { severity: { code: query.severity } } : {}),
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

    const now = new Date();
    const [careers, severities, candidates] = await Promise.all([
      prisma.career.findMany({
        where: scope ? { id: { in: scope } } : { deletedAt: null },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
      }),
      prisma.riskSeverityLevel.findMany({ select: severitySelect, orderBy: { rank: "desc" } }),
      prisma.riskAlert.findMany({
        where,
        select: {
          id: true,
          status: true,
          openedAt: true,
          responseDueAt: true,
          severity: { select: { rank: true } },
          lastAssessment: { select: { method: true, riskIndex: true, probability: true } },
        },
      }),
    ]);
    const follow = await loadFollowUps(candidates.map((c) => c.id), now);
    const today = utcDayNumber(now);
    const overdue = (c: (typeof candidates)[number]) =>
      ACTIVE_STATUSES.includes(c.status) && c.responseDueAt !== null && c.responseDueAt < now;

    const filtered = candidates.filter((c) => {
      const f = follow.get(c.id);
      const active = ACTIVE_STATUSES.includes(c.status);
      if (query.responseOverdue && !overdue(c)) return false;
      if (query.followUpOverdue && !(active && isOverdue(f?.nextFollowUpOn ?? null, today))) return false;
      if (query.commitmentOverdue && !((f?.overdueCommitments ?? 0) > 0)) return false;
      return true;
    });
    filtered.sort(
      (a, b) =>
        b.severity.rank - a.severity.rank ||
        Number(overdue(b)) - Number(overdue(a)) ||
        scoreOf(b.lastAssessment) - scoreOf(a.lastAssessment) ||
        a.openedAt.getTime() - b.openedAt.getTime() ||
        a.id.localeCompare(b.id),
    );
    const pageIds = filtered
      .slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
      .map((c) => c.id);
    const rows = await prisma.riskAlert.findMany({ where: { id: { in: pageIds } }, include: alertInclude });
    const byId = new Map(rows.map((r) => [r.id, r]));

    return {
      items: pageIds.map((id) => toAlertDto(byId.get(id)!, follow.get(id), now)),
      total: filtered.length,
      page: query.page,
      pageSize: query.pageSize,
      careers,
      severities,
    };
  }

  /** P-03 — alert, explanation, trajectory, interventions, commitments and one timeline. */
  async getAlert(id: string, user: JwtPayload) {
    const scope = await readableCareerIds(prisma, user);
    const alert = await prisma.riskAlert.findUnique({ where: { id }, include: alertInclude });
    if (!alert) throw new HttpError(404, "Alerta no encontrada");
    if (scope && !scope.includes(alert.student.career.id)) {
      throw new HttpError(403, "La alerta es de una carrera que no tiene asignada");
    }

    const now = new Date();
    const [assessments, current, interventions, commitments, events, canAct, levels, follow] = await Promise.all([
      prisma.riskAssessment.findMany({
        where: { studentId: alert.studentId, groupId: alert.groupId ?? undefined },
        include: { model: { select: { version: true } }, severity: { select: severitySelect } },
        orderBy: { computedAt: "asc" },
      }),
      prisma.riskAssessment.findUniqueOrThrow({
        where: { id: alert.lastAssessmentId },
        include: explanationInclude,
      }),
      prisma.riskIntervention.findMany({
        where: { alertId: id },
        include: {
          performer: { select: { firstName: true, lastName: true } },
          recorder: { select: { firstName: true, lastName: true } },
          typeItem: { select: { code: true, label: true } },
          channel: { select: { code: true, label: true } },
          outcome: { select: { code: true, label: true } },
          referralTarget: { select: { code: true, label: true } },
          causes: { select: { item: { select: { id: true, code: true, label: true } } } },
        },
        orderBy: [{ performedOn: "desc" }, { createdAt: "desc" }],
      }),
      prisma.riskCommitment.findMany({
        where: { alertId: id },
        include: {
          type: { select: { code: true, label: true } },
          updates: {
            include: { performer: { select: { firstName: true, lastName: true } } },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: [{ dueOn: "asc" }, { createdAt: "asc" }],
      }),
      prisma.riskAlertEvent.findMany({
        where: { alertId: id },
        include: {
          performer: { select: { firstName: true, lastName: true } },
          toSeverity: { select: severitySelect },
          fromSeverity: { select: severitySelect },
          reasonItem: { select: { code: true, label: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      coordinatesCareer(prisma, user.sub, alert.student.career.id),
      prisma.riskSeverityLevel.findMany(),
      loadFollowUps([id], now),
    ]);
    const today = utcDayNumber(now);

    const timeline: {
      at: Date;
      kind: "ASSESSMENT" | "EVENT" | "INTERVENTION" | "COMMITMENT";
      title: string;
      detail: string | null;
      by: string | null;
      severity?: { code: string; name: string; color: string } | null;
    }[] = [];
    let previous: string | null = null;
    for (const a of assessments) {
      if (a.severity.code === previous) continue;
      previous = a.severity.code;
      timeline.push({
        at: a.computedAt,
        kind: "ASSESSMENT",
        title: `Gravedad ${a.severity.name}`,
        detail: `${a.method === "MODEL" ? "Probabilidad" : "Índice"} ${Math.round(scoreOf(a))}${a.method === "MODEL" ? " %" : "/100"}${a.sufficientEvidence ? "" : " · sin evidencia suficiente"}`,
        by: null,
        severity: a.severity,
      });
    }
    for (const e of events) {
      const reason = e.reasonItem?.label ?? (e.reasonCode ? REASON_LABELS[e.reasonCode] : null);
      timeline.push({
        at: e.createdAt,
        kind: "EVENT",
        title:
          e.transition === "ESCALATE" || e.transition === "DE_ESCALATE"
            ? `${TRANSITION_LABELS[e.transition]}: ${e.fromSeverity?.name ?? "—"} → ${e.toSeverity?.name ?? "—"}`
            : (TRANSITION_LABELS[e.transition] ?? e.transition),
        detail: [reason, e.note].filter(Boolean).join(" — ") || null,
        by: e.performer ? fullName(e.performer) : "Sistema",
        severity: e.toSeverity,
      });
    }
    for (const i of interventions) {
      timeline.push({
        at: i.createdAt,
        kind: "INTERVENTION",
        title: `Intervención: ${i.typeItem.label}`,
        detail: [i.outcome?.label, i.notes].filter(Boolean).join(" — ") || null,
        by: fullName(i.performer),
      });
    }
    for (const c of commitments) {
      for (const u of c.updates) {
        timeline.push({
          at: u.createdAt,
          kind: "COMMITMENT",
          title: `Compromiso «${c.type.label}»: ${u.toStatus}`,
          detail: u.note,
          by: u.performer ? fullName(u.performer) : "Sistema",
        });
      }
    }
    timeline.sort((a, b) => b.at.getTime() - a.at.getTime());

    const pending = commitments.filter((c) => c.status === "PENDING").length;
    return {
      ...toAlertDto(alert, follow.get(id), now),
      explanation: buildExplanation(current, levels),
      assessment: {
        computedAt: current.computedAt,
        method: current.method,
        modelVersion: current.model?.version ?? null,
        sufficientEvidence: current.sufficientEvidence,
        gradedWeightPct: Number(current.gradedWeightPct),
        currentAvg: num(current.currentAvg),
        requiredAvgRemaining: num(current.requiredAvgRemaining),
        projectedGrade: num(current.projectedGrade),
        factors: current.factors,
      },
      trajectory: assessments.map((a) => ({
        computedAt: a.computedAt,
        method: a.method,
        score: Number(scoreOf(a).toFixed(2)),
        severity: a.severity,
        currentAvg: num(a.currentAvg),
        gradedWeightPct: Number(a.gradedWeightPct),
        sufficientEvidence: a.sufficientEvidence,
      })),
      interventions: interventions.map((i) => ({
        id: i.id,
        type: i.typeItem,
        channel: i.channel,
        outcome: i.outcome,
        referralTarget: i.referralTarget,
        causes: i.causes.map((c) => c.item),
        participants: i.participants,
        durationMinutes: i.durationMinutes,
        nextFollowUpOn: day(i.nextFollowUpOn),
        parentInterventionId: i.parentInterventionId,
        performedOn: day(i.performedOn),
        notes: i.notes,
        performedBy: fullName(i.performer),
        recordedBy: fullName(i.recorder),
        createdAt: i.createdAt,
      })),
      commitments: commitments.map((c) => ({
        id: c.id,
        interventionId: c.interventionId,
        type: c.type,
        description: c.description,
        responsible: c.responsible,
        dueOn: day(c.dueOn),
        status: c.status,
        overdue: c.status === "PENDING" && utcDayNumber(c.dueOn) < today,
        statusNote: c.statusNote,
        statusUpdatedAt: c.statusUpdatedAt,
        updates: c.updates.map((u) => ({
          fromStatus: u.fromStatus,
          toStatus: u.toStatus,
          note: u.note,
          by: u.performer ? fullName(u.performer) : "Sistema",
          at: u.createdAt,
        })),
      })),
      timeline,
      actions: this.describeActions(alert.status, interventions.length > 0, canAct, pending),
    };
  }

  /** Which buttons P-03 enables and, for the others, why not. */
  private describeActions(status: RiskAlertStatus, hasInterventions: boolean, canAct: boolean, pendingCommitments: number) {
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
      updateCommitments: { allowed: canAct && status !== "EXPIRED", reason: null },
      pendingCommitments,
    };
  }

  /** «¿Cómo se calculó?» for one assessment: teachers of the group, coordinators of the career, admins. */
  async explainAssessment(id: string, user: JwtPayload) {
    const a = await prisma.riskAssessment.findUnique({
      where: { id },
      include: { ...explanationInclude, student: { select: { careerId: true } } },
    });
    if (!a) throw new HttpError(404, "Evaluación no encontrada");
    if (!isAdmin(user)) {
      const isTeacher = user.roles.includes("TEACHER") || user.userType === "TEACHER";
      if (isTeacher) {
        await assertReadsGroup(prisma, user, a.groupId);
      } else {
        const scope = await readableCareerIds(prisma, user);
        if (scope && !scope.includes(a.student.careerId)) {
          throw new HttpError(403, "La evaluación es de una carrera que no tiene asignada");
        }
      }
    }
    return buildExplanation(a, await prisma.riskSeverityLevel.findMany());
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
      prisma.riskAssessment.findMany({
        where: { groupId, isLatest: true },
        include: { severity: { select: severitySelect } },
      }),
    ]);
    const byStudent = new Map(assessments.map((a) => [a.studentId, a]));
    const rank = (a: { severity: { rank: number }; sufficientEvidence: boolean; forcedAlert: boolean } | null) =>
      a === null ? -2 : a.sufficientEvidence || a.forcedAlert ? a.severity.rank : -1;

    const students = enrollments
      .map(({ enrollment: { student } }) => {
        const a = byStudent.get(student.id) ?? null;
        return {
          studentId: student.id,
          studentCode: student.studentCode,
          name: fullName(student.user),
          sortRank: rank(a),
          assessment: a
            ? {
                id: a.id,
                severity: a.severity,
                method: a.method,
                score: Number(scoreOf(a).toFixed(2)),
                riskIndex: Number(a.riskIndex),
                probability: a.method === "MODEL" ? num(a.probability) : null,
                sufficientEvidence: a.sufficientEvidence,
                forcedAlert: a.forcedAlert,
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
          y.sortRank - x.sortRank ||
          (y.assessment?.score ?? 0) - (x.assessment?.score ?? 0) ||
          x.studentCode.localeCompare(y.studentCode),
      )
      .map(({ sortRank: _rank, ...s }) => s);
    return {
      riskEnabled: settings?.enabled ?? false,
      minGradedWeightPct: settings?.minGradedWeightPct ?? 0,
      students,
    };
  }
}

export const riskQueriesService = new RiskQueriesService();

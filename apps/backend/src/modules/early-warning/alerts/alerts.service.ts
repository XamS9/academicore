import { randomUUID } from "node:crypto";
import {
  Prisma,
  type RiskAlert,
  type RiskAlertStatus,
  type RiskReasonCode,
} from "@prisma/client";
import type { JwtPayload } from "../../../middleware/auth.middleware";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import { notificationsService } from "../../notifications/notifications.service";
import { SYSTEM_UNREACHABLE_CODE } from "../assessment/criteria";
import type {
  EnrollmentToAssess,
  Method,
  SeverityLevelConfig,
  SeveritySource,
  TriggeredCriterion,
} from "../assessment/types";
import { requireCatalogItem } from "../catalogs/catalogs.service";
import { assertActsOnCareer, coordinatesCareer } from "../queries/risk-scope";
import {
  ACTIVE_STATUSES,
  decideTransition,
  type AlertEvent,
  type SeverityTransition,
  type TransitionId,
} from "./alert-transitions";

type Tx = Prisma.TransactionClient;

/** What 2.0 sends to 3.0 («evaluación de riesgo» plus CS1). */
export interface AssessmentOutput extends EnrollmentToAssess {
  assessmentId: string;
  careerId: string;
  severity: SeverityLevelConfig;
  severitySource: SeveritySource;
  score: number;
  method: Method;
  triggered: TriggeredCriterion[];
  /** Sufficient evidence, or a criterion that forces the alert. */
  alertRelevant: boolean;
  /** CS1 */ severityChanged: boolean;
}

export interface AlertChanges {
  alertsOpened: number;
  alertsResolved: number;
  alertsEscalated: number;
}

export const AUTO_RESOLUTION_NOTE = "Resuelta automáticamente: el riesgo bajó.";
export const EXPIRY_COMMITMENT_NOTE = "Cancelado automáticamente: el período terminó.";
const TX_OPTIONS = { maxWait: 15_000, timeout: 60_000 };
const DAY_MS = 86_400_000;

export interface EventEntry {
  alertId: string;
  transition: TransitionId | SeverityTransition;
  from: Pick<RiskAlert, "status" | "assignedTo" | "resolutionNote" | "severityId"> | null;
  toStatus: RiskAlertStatus;
  toSeverityId: string | null;
  reasonCode: RiskReasonCode | null;
  reasonItemId?: string | null;
  note?: string | null;
  assessmentId?: string | null;
  performedBy: string | null;
  extra?: Record<string, string | number | boolean | null>;
}

/** Insert-only history (risk_alert_events) plus the audit row of every transition (OC2). */
export async function recordEvents(tx: Tx, entries: EventEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await tx.riskAlertEvent.createMany({
    data: entries.map((e) => ({
      alertId: e.alertId,
      transition: e.transition,
      fromStatus: e.from?.status ?? null,
      toStatus: e.toStatus,
      fromSeverityId: e.from?.severityId ?? null,
      toSeverityId: e.toSeverityId,
      reasonCode: e.reasonCode,
      reasonItemId: e.reasonItemId ?? null,
      note: e.note ?? null,
      assessmentId: e.assessmentId ?? null,
      performedBy: e.performedBy,
    })),
  });
  await tx.auditLog.createMany({
    data: entries.map((e) => ({
      entityType: "risk_alert",
      entityId: e.alertId,
      action: "STATUS_CHANGE" as const,
      performedBy: e.performedBy,
      oldValues: e.from
        ? {
            status: e.from.status,
            assignedTo: e.from.assignedTo,
            resolutionNote: e.from.resolutionNote,
            severityId: e.from.severityId,
          }
        : Prisma.DbNull,
      newValues: {
        status: e.toStatus,
        transition: e.transition,
        severityId: e.toSeverityId,
        reasonCode: e.reasonCode,
        reasonItemId: e.reasonItemId ?? null,
        ...e.extra,
      },
    })),
  });
}

const responseDue = (now: Date, level: { responseDays: number | null }) =>
  level.responseDays === null ? null : new Date(now.getTime() + level.responseDays * DAY_MS);

/** Why the system opened (or reopened) an alert. */
function openReason(o: AssessmentOutput): RiskReasonCode {
  if (o.triggered.some((t) => t.code === SYSTEM_UNREACHABLE_CODE)) return "GRADE_UNREACHABLE";
  if (o.severitySource === "FLOOR" || o.severitySource === "FORCED") return "CRITERION_FLOOR";
  return "INDEX_THRESHOLD";
}

interface Notice {
  output: AssessmentOutput;
  alertId: string;
  kind: "OPENED" | "ESCALATED";
}

/** Process 3.0 — the only writer of risk_alerts. */
export class AlertsService {
  /** Runs inside the transaction of 2.7, which already holds the enrollment locks. */
  async receiveAssessments(tx: Tx, outputs: AssessmentOutput[]): Promise<AlertChanges> {
    const relevant = outputs.filter((o) => o.alertRelevant);
    const changes: AlertChanges = { alertsOpened: 0, alertsResolved: 0, alertsEscalated: 0 };
    if (relevant.length === 0) return changes;

    // Every level, inactive included: an alert may still point to one that was deactivated.
    const allLevels = new Map((await tx.riskSeverityLevel.findMany()).map((l) => [l.id, l]));
    const alerts = await this.lockAlertsOf(tx, relevant);
    const entries: EventEntry[] = [];
    const created: Prisma.RiskAlertCreateManyInput[] = [];
    const notices: Notice[] = [];
    const now = new Date();

    for (const o of relevant) {
      const alert = alerts.get(`${o.studentId}:${o.groupId}`) ?? null;
      const alertLevel = alert ? allLevels.get(alert.severityId) : undefined;
      const decision = decideTransition(alert?.status ?? null, {
        type: "ASSESSED",
        severity: o.severity,
        changed: o.severityChanged,
        alertRank: alertLevel?.rank ?? null,
      });
      const severityId = o.severity.id!;
      const base = { lastAssessmentId: o.assessmentId, severityId };
      const event = (
        transition: EventEntry["transition"],
        toStatus: RiskAlertStatus,
        reasonCode: RiskReasonCode,
        alertId: string,
      ): EventEntry => ({
        alertId,
        transition,
        from: alert,
        toStatus,
        toSeverityId: severityId,
        reasonCode,
        assessmentId: o.assessmentId,
        performedBy: null,
        extra: { severity: o.severity.code, score: Number(o.score.toFixed(2)), method: o.method },
      });

      if (decision.kind === "stay" || decision.kind === "rejected") {
        // An active alert always points to the current assessment.
        if (alert && ACTIVE_STATUSES.includes(alert.status)) {
          await tx.riskAlert.update({ where: { id: alert.id }, data: { lastAssessmentId: o.assessmentId } });
        }
        continue;
      }

      if (decision.kind === "severity") {
        const up = decision.id === "ESCALATE";
        await tx.riskAlert.update({
          where: { id: alert!.id },
          data: up ? { ...base, escalatedAt: now, responseDueAt: responseDue(now, o.severity) } : base,
        });
        entries.push(event(decision.id, alert!.status, up ? "SEVERITY_INCREASED" : "SEVERITY_DECREASED", alert!.id));
        if (up) {
          changes.alertsEscalated += 1;
          notices.push({ output: o, alertId: alert!.id, kind: "ESCALATED" });
        }
        continue;
      }

      const alertId = alert?.id ?? randomUUID();
      if (decision.to === "OPEN") {
        const opening = {
          ...base,
          status: "OPEN" as const,
          openedAt: now,
          responseDueAt: responseDue(now, o.severity),
          escalatedAt: null,
        };
        if (alert) {
          await tx.riskAlert.update({
            where: { id: alert.id },
            data: { ...opening, assignedTo: null, resolvedAt: null, resolutionNote: null, closeReasonItemId: null },
          });
        } else {
          created.push({
            ...opening,
            id: alertId,
            studentId: o.studentId,
            groupId: o.groupId,
            academicPeriodId: o.academicPeriodId,
          });
        }
        changes.alertsOpened += 1;
        notices.push({ output: o, alertId, kind: "OPENED" });
        entries.push(event(decision.id, "OPEN", openReason(o), alertId));
      } else {
        await tx.riskAlert.update({
          where: { id: alertId },
          data: { ...base, status: decision.to, resolvedAt: now, resolutionNote: AUTO_RESOLUTION_NOTE },
        });
        changes.alertsResolved += 1;
        entries.push({ ...event(decision.id, decision.to, "RISK_DECREASED", alertId), note: AUTO_RESOLUTION_NOTE });
      }
    }

    if (created.length > 0) await tx.riskAlert.createMany({ data: created });
    await recordEvents(tx, entries);
    await this.notify(tx, notices);
    return changes;
  }

  /** Last alert of each enrollment, locked against concurrent coordinator actions. */
  private async lockAlertsOf(tx: Tx, outputs: AssessmentOutput[]): Promise<Map<string, RiskAlert>> {
    const ids = await tx.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM risk_alerts a
      JOIN unnest(${outputs.map((o) => o.studentId)}::uuid[], ${outputs.map((o) => o.groupId)}::uuid[])
        AS k(student_id, group_id) ON a.student_id = k.student_id AND a.group_id = k.group_id
      ORDER BY a.id FOR UPDATE OF a`;
    if (ids.length === 0) return new Map();
    const alerts = await tx.riskAlert.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      orderBy: { openedAt: "asc" },
    });
    return new Map(alerts.map((a) => [`${a.studentId}:${a.groupId}`, a]));
  }

  /**
   * Who is told is decided by the severity (notify_teacher, notify_coordinators). Only
   * the severity and the subject are written: causes and interventions never reach a
   * notification, because teachers read them too.
   */
  private async notify(tx: Tx, notices: Notice[]): Promise<void> {
    if (notices.length === 0) return;
    const groups = await tx.group.findMany({
      where: { id: { in: notices.map((n) => n.output.groupId) } },
      select: {
        id: true,
        groupCode: true,
        subject: { select: { name: true } },
        teacher: { select: { user: { select: { id: true, isActive: true, deletedAt: true } } } },
      },
    });
    const students = await tx.student.findMany({
      where: { id: { in: notices.map((n) => n.output.studentId) } },
      select: { id: true, studentCode: true, user: { select: { firstName: true, lastName: true } } },
    });
    const coordinators = await tx.coordinatorCareer.findMany({
      where: {
        careerId: { in: [...new Set(notices.map((n) => n.output.careerId))] },
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true, careerId: true },
    });
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const studentById = new Map(students.map((s) => [s.id, s]));

    for (const { output, alertId, kind } of notices) {
      const group = groupById.get(output.groupId)!;
      const student = studentById.get(output.studentId)!;
      const who = `${student.user.firstName} ${student.user.lastName} (${student.studentCode})`;
      const what = `${group.subject.name}, grupo ${group.groupCode}`;
      const severity = output.severity.name.toLocaleUpperCase("es");
      const content =
        kind === "OPENED"
          ? {
              title: "Alerta de riesgo académico",
              message: `${who} tiene riesgo ${severity} de reprobar ${what}.`,
            }
          : {
              title: "Alerta de riesgo escalada",
              message: `El riesgo de ${who} en ${what} subió a ${severity}.`,
            };
      const teacher = group.teacher.user;
      // Teachers cannot open an alert, so their notice links to the group.
      if (output.severity.notifyTeacher && teacher.isActive && !teacher.deletedAt) {
        await notificationsService.createBulk(
          [teacher.id],
          { ...content, type: "RISK_ALERT", relatedEntity: "group", relatedEntityId: group.id },
          tx,
        );
      }
      if (output.severity.notifyCoordinators) {
        await notificationsService.createBulk(
          coordinators.filter((c) => c.careerId === output.careerId).map((c) => c.userId),
          { ...content, type: "RISK_ALERT", relatedEntity: "risk_alert", relatedEntityId: alertId },
          tx,
        );
      }
    }
  }

  /** Locks an alert, checks that the user coordinates its career and applies an event. */
  async act(
    alertId: string,
    user: JwtPayload,
    buildEvent: (tx: Tx, alert: RiskAlert) => Promise<AlertEvent>,
    buildChange: (tx: Tx, alert: RiskAlert, careerId: string) => Promise<{
      data: Prisma.RiskAlertUncheckedUpdateInput;
      reasonCode: RiskReasonCode | null;
      reasonItemId?: string | null;
      note?: string | null;
      extra?: EventEntry["extra"];
    }>,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM risk_alerts WHERE id = ${alertId}::uuid FOR UPDATE`;
      const alert = await tx.riskAlert.findUnique({
        where: { id: alertId },
        include: { student: { select: { careerId: true } } },
      });
      if (!alert) throw new HttpError(404, "Alerta no encontrada");
      await assertActsOnCareer(tx, user, alert.student.careerId);

      const decision = decideTransition(alert.status, await buildEvent(tx, alert));
      if (decision.kind === "rejected") throw new HttpError(409, decision.reason);
      const change = await buildChange(tx, alert, alert.student.careerId);
      if (decision.kind !== "transition") return;
      await tx.riskAlert.update({ where: { id: alertId }, data: { ...change.data, status: decision.to } });
      await recordEvents(tx, [
        {
          alertId,
          transition: decision.id,
          from: alert,
          toStatus: decision.to,
          toSeverityId: alert.severityId,
          reasonCode: change.reasonCode,
          reasonItemId: change.reasonItemId,
          note: change.note,
          performedBy: user.sub,
          extra: change.extra,
        },
      ]);
    }, TX_OPTIONS);
  }

  /** T2 — takes the alert, or assigns it to another coordinator of the same career. */
  async acknowledge(alertId: string, user: JwtPayload, assignedTo = user.sub): Promise<void> {
    await this.act(
      alertId,
      user,
      async () => ({ type: "ACKNOWLEDGE" }),
      async (tx, _alert, careerId) => {
        const self = assignedTo === user.sub;
        if (!self && !(await coordinatesCareer(tx, assignedTo, careerId))) {
          throw new HttpError(400, "El responsable debe ser coordinador de la carrera del estudiante");
        }
        return {
          data: { assignedTo },
          reasonCode: self ? "SELF_ASSIGNED" : "ASSIGNED_TO_OTHER",
          extra: { assignedTo },
        };
      },
    );
  }

  /** T5 by a coordinator, with a RESOLVE_REASON. */
  async resolve(alertId: string, user: JwtPayload, reasonItemId: string, note?: string | null): Promise<void> {
    await this.act(
      alertId,
      user,
      async () => ({ type: "RESOLVE" }),
      async (tx) => {
        const item = await requireCatalogItem(tx, "RESOLVE_REASON", reasonItemId, note);
        if (item.code === "COMMITMENTS_MET") {
          const pending = await tx.riskCommitment.count({ where: { alertId, status: "PENDING" } });
          if (pending > 0) {
            throw new HttpError(
              409,
              `No se puede resolver por «${item.label}»: hay ${pending} compromiso(s) pendiente(s). Ciérrelos o cancélelos primero.`,
            );
          }
        }
        const cleanNote = note?.trim() || null;
        return {
          data: { resolvedAt: new Date(), resolutionNote: cleanNote, closeReasonItemId: item.id },
          reasonCode: "MANUAL_RESOLVE",
          reasonItemId: item.id,
          note: cleanNote,
        };
      },
    );
  }

  /** T6, with a DISMISS_REASON. */
  async dismiss(alertId: string, user: JwtPayload, reasonItemId: string, note?: string | null): Promise<void> {
    await this.act(
      alertId,
      user,
      async (tx) => ({
        type: "DISMISS",
        hasInterventions: (await tx.riskIntervention.count({ where: { alertId } })) > 0,
      }),
      async (tx) => {
        const item = await requireCatalogItem(tx, "DISMISS_REASON", reasonItemId, note);
        const cleanNote = note?.trim() || null;
        return {
          data: { resolvedAt: new Date(), resolutionNote: cleanNote, closeReasonItemId: item.id },
          reasonCode: "MANUAL_DISMISS",
          reasonItemId: item.id,
          note: cleanNote,
        };
      },
    );
  }

  /**
   * T7 and T10 — final results of a closed period. Safe to repeat: alerts that are
   * already EXPIRED or have their outcome are left as they are. Pending commitments of
   * an alert that expires are cancelled, with a trace.
   */
  async receivePeriodResults(academicPeriodId: string, performedBy: string): Promise<number> {
    const period = await prisma.academicPeriod.findUnique({ where: { id: academicPeriodId } });
    if (!period) throw new HttpError(404, "Período académico no encontrado");
    if (period.status !== "CLOSED") throw new HttpError(400, "El período no está cerrado");

    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM risk_alerts WHERE academic_period_id = ${academicPeriodId}::uuid ORDER BY id FOR UPDATE`;
      const alerts = await tx.riskAlert.findMany({
        where: { academicPeriodId, status: { not: "EXPIRED" } },
      });
      const records = await tx.academicRecord.findMany({
        where: { academicPeriodId, studentId: { in: alerts.map((a) => a.studentId) } },
        select: { studentId: true, groupId: true, passed: true },
      });
      const passed = new Map(records.map((r) => [`${r.studentId}:${r.groupId}`, r.passed]));
      const now = new Date();
      const entries: EventEntry[] = [];
      const expired: string[] = [];

      for (const alert of alerts) {
        const decision = decideTransition(alert.status, { type: "PERIOD_RESULTS" });
        if (decision.kind !== "transition") continue;
        // Without a record (the subject was dropped) the outcome stays unknown.
        const outcomePassed = passed.get(`${alert.studentId}:${alert.groupId}`) ?? null;
        const expires = decision.id === "T7";
        await tx.riskAlert.update({
          where: { id: alert.id },
          data: { outcomePassed, ...(expires ? { status: decision.to, resolvedAt: now } : {}) },
        });
        if (expires) {
          expired.push(alert.id);
          entries.push({
            alertId: alert.id,
            transition: "T7",
            from: alert,
            toStatus: decision.to,
            toSeverityId: alert.severityId,
            reasonCode: "PERIOD_CLOSED",
            performedBy,
            extra: { outcomePassed },
          });
        }
      }
      await recordEvents(tx, entries);
      await this.cancelPendingCommitments(tx, expired, now);
      return entries.length;
    }, TX_OPTIONS);
  }

  private async cancelPendingCommitments(tx: Tx, alertIds: string[], now: Date): Promise<void> {
    if (alertIds.length === 0) return;
    const pending = await tx.riskCommitment.findMany({
      where: { alertId: { in: alertIds }, status: "PENDING" },
      select: { id: true },
    });
    if (pending.length === 0) return;
    await tx.riskCommitment.updateMany({
      where: { id: { in: pending.map((c) => c.id) } },
      data: { status: "CANCELLED", statusNote: EXPIRY_COMMITMENT_NOTE, statusUpdatedBy: null, statusUpdatedAt: now },
    });
    await tx.riskCommitmentUpdate.createMany({
      data: pending.map((c) => ({
        commitmentId: c.id,
        fromStatus: "PENDING" as const,
        toStatus: "CANCELLED" as const,
        note: EXPIRY_COMMITMENT_NOTE,
        performedBy: null,
        createdAt: now,
      })),
    });
  }
}

export const alertsService = new AlertsService();

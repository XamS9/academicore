import { randomUUID } from "node:crypto";
import { Prisma, type RiskAlert, type RiskAlertStatus } from "@prisma/client";
import type { JwtPayload } from "../../../middleware/auth.middleware";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import { notificationsService } from "../../notifications/notifications.service";
import type { EnrollmentToAssess, Level } from "../assessment/types";
import { assertActsOnCareer, coordinatesCareer } from "../queries/risk-scope";
import {
  ACTIVE_STATUSES,
  decideTransition,
  type AlertEvent,
  type TransitionId,
} from "./alert-transitions";

type Tx = Prisma.TransactionClient;

/** What 2.0 sends to 3.0 («evaluación de riesgo» plus CS1). */
export interface AssessmentOutput extends EnrollmentToAssess {
  assessmentId: string;
  careerId: string;
  level: Level;
  probability: number;
  sufficientEvidence: boolean;
  /** CS1 */ levelChanged: boolean;
}

export interface AlertChanges {
  alertsOpened: number;
  alertsResolved: number;
}

const AUTO_RESOLUTION_NOTE = "Resuelta automáticamente: el riesgo bajó a BAJO.";
const TX_OPTIONS = { maxWait: 15_000, timeout: 60_000 };

interface AuditEntry {
  alertId: string;
  transition: TransitionId;
  performedBy: string | null;
  from: Pick<RiskAlert, "status" | "assignedTo" | "resolutionNote"> | null;
  to: RiskAlertStatus;
  extra?: Record<string, string | number | boolean | null>;
}

async function audit(tx: Tx, entries: AuditEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await tx.auditLog.createMany({
    data: entries.map((e) => ({
      entityType: "risk_alert",
      entityId: e.alertId,
      action: "STATUS_CHANGE" as const,
      performedBy: e.performedBy,
      oldValues: e.from
        ? { status: e.from.status, assignedTo: e.from.assignedTo, resolutionNote: e.from.resolutionNote }
        : Prisma.DbNull,
      newValues: { status: e.to, transition: e.transition, ...e.extra },
    })),
  });
}

/** Process 3.0 — the only writer of risk_alerts. */
export class AlertsService {
  /** Runs inside the transaction of 2.7, which already holds the enrollment locks. */
  async receiveAssessments(tx: Tx, outputs: AssessmentOutput[]): Promise<AlertChanges> {
    const relevant = outputs.filter((o) => o.sufficientEvidence);
    const changes: AlertChanges = { alertsOpened: 0, alertsResolved: 0 };
    if (relevant.length === 0) return changes;

    const alerts = await this.lockAlertsOf(tx, relevant);
    const entries: AuditEntry[] = [];
    const created: Prisma.RiskAlertCreateManyInput[] = [];
    const opened: { output: AssessmentOutput; alertId: string }[] = [];
    const now = new Date();

    for (const o of relevant) {
      const alert = alerts.get(`${o.studentId}:${o.groupId}`) ?? null;
      const decision = o.levelChanged
        ? decideTransition(alert?.status ?? null, { type: "LEVEL_CHANGED", level: o.level })
        : ({ kind: "stay" } as const);
      const current = { level: o.level, lastAssessmentId: o.assessmentId };

      if (decision.kind !== "transition") {
        // An active alert always points to the current assessment.
        if (alert && ACTIVE_STATUSES.includes(alert.status)) {
          await tx.riskAlert.update({ where: { id: alert.id }, data: current });
        }
        continue;
      }

      const alertId = alert?.id ?? randomUUID();
      if (decision.to === "OPEN") {
        if (alert) {
          await tx.riskAlert.update({
            where: { id: alert.id },
            data: {
              ...current,
              status: "OPEN",
              openedAt: now,
              assignedTo: null,
              resolvedAt: null,
              resolutionNote: null,
            },
          });
        } else {
          created.push({
            ...current,
            id: alertId,
            studentId: o.studentId,
            groupId: o.groupId,
            academicPeriodId: o.academicPeriodId,
            openedAt: now,
          });
        }
        changes.alertsOpened += 1;
        opened.push({ output: o, alertId });
      } else {
        await tx.riskAlert.update({
          where: { id: alertId },
          data: {
            ...current,
            status: decision.to,
            resolvedAt: now,
            resolutionNote: AUTO_RESOLUTION_NOTE,
          },
        });
        changes.alertsResolved += 1;
      }
      entries.push({
        alertId,
        transition: decision.id,
        performedBy: null,
        from: alert,
        to: decision.to,
        extra: { level: o.level, probability: Number(o.probability.toFixed(4)) },
      });
    }

    if (created.length > 0) await tx.riskAlert.createMany({ data: created });
    await audit(tx, entries);
    await this.notifyOpened(tx, opened);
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

  private async notifyOpened(
    tx: Tx,
    opened: { output: AssessmentOutput; alertId: string }[],
  ): Promise<void> {
    if (opened.length === 0) return;
    const groups = await tx.group.findMany({
      where: { id: { in: opened.map((o) => o.output.groupId) } },
      select: {
        id: true,
        groupCode: true,
        subject: { select: { name: true } },
        teacher: { select: { user: { select: { id: true, isActive: true, deletedAt: true } } } },
      },
    });
    const students = await tx.student.findMany({
      where: { id: { in: opened.map((o) => o.output.studentId) } },
      select: { id: true, studentCode: true, user: { select: { firstName: true, lastName: true } } },
    });
    const coordinators = await tx.coordinatorCareer.findMany({
      where: {
        careerId: { in: [...new Set(opened.map((o) => o.output.careerId))] },
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true, careerId: true },
    });
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const studentById = new Map(students.map((s) => [s.id, s]));

    for (const { output, alertId } of opened) {
      const group = groupById.get(output.groupId)!;
      const student = studentById.get(output.studentId)!;
      const content = {
        title: "Alerta de riesgo académico",
        message:
          `${student.user.firstName} ${student.user.lastName} (${student.studentCode}) tiene riesgo ALTO de reprobar ` +
          `${group.subject.name}, grupo ${group.groupCode}.`,
        type: "RISK_ALERT" as const,
      };
      const teacher = group.teacher.user;
      // Teachers cannot open an alert, so their notice links to the group.
      if (teacher.isActive && !teacher.deletedAt) {
        await notificationsService.createBulk(
          [teacher.id],
          { ...content, relatedEntity: "group", relatedEntityId: group.id },
          tx,
        );
      }
      await notificationsService.createBulk(
        coordinators.filter((c) => c.careerId === output.careerId).map((c) => c.userId),
        { ...content, relatedEntity: "risk_alert", relatedEntityId: alertId },
        tx,
      );
    }
  }

  /** Locks an alert, checks that the user coordinates its career and applies an event. */
  async act(
    alertId: string,
    user: JwtPayload,
    buildEvent: (tx: Tx, alert: RiskAlert) => Promise<AlertEvent>,
    buildChange: (tx: Tx, alert: RiskAlert, careerId: string) => Promise<{
      data: Prisma.RiskAlertUncheckedUpdateInput;
      extra?: AuditEntry["extra"];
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
      const { data, extra } = await buildChange(tx, alert, alert.student.careerId);
      if (decision.kind === "stay") return;
      await tx.riskAlert.update({ where: { id: alertId }, data: { ...data, status: decision.to } });
      await audit(tx, [
        { alertId, transition: decision.id, performedBy: user.sub, from: alert, to: decision.to, extra },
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
        if (assignedTo !== user.sub && !(await coordinatesCareer(tx, assignedTo, careerId))) {
          throw new HttpError(400, "El responsable debe ser coordinador de la carrera del estudiante");
        }
        return { data: { assignedTo }, extra: { assignedTo } };
      },
    );
  }

  /** T5, by a coordinator. */
  async resolve(alertId: string, user: JwtPayload, note: string): Promise<void> {
    await this.act(
      alertId,
      user,
      async () => ({ type: "RESOLVE" }),
      async () => ({
        data: { resolvedAt: new Date(), resolutionNote: note },
        extra: { resolutionNote: note },
      }),
    );
  }

  /** T6 */
  async dismiss(alertId: string, user: JwtPayload, reason: string): Promise<void> {
    await this.act(
      alertId,
      user,
      async (tx) => ({
        type: "DISMISS",
        hasInterventions: (await tx.riskIntervention.count({ where: { alertId } })) > 0,
      }),
      async () => ({
        data: { resolvedAt: new Date(), resolutionNote: reason },
        extra: { resolutionNote: reason },
      }),
    );
  }

  /**
   * T7 and T10 — final results of a closed period. Safe to repeat: alerts that are
   * already EXPIRED or have their outcome are left as they are.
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
      const entries: AuditEntry[] = [];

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
          entries.push({
            alertId: alert.id,
            transition: "T7",
            performedBy,
            from: alert,
            to: decision.to,
            extra: { outcomePassed },
          });
        }
      }
      await audit(tx, entries);
      return entries.length;
    }, TX_OPTIONS);
  }
}

export const alertsService = new AlertsService();

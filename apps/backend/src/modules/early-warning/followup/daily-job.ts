import { prisma } from "../../../shared/prisma.client";
import { notificationsService } from "../../notifications/notifications.service";
import { ACTIVE_STATUSES } from "../alerts/alert-transitions";
import { assessmentService, type AssessmentSummary } from "../assessment/assessment.service";
import { uniqueSorted, type EnrollmentKey } from "../assessment/enrollment-selector";
import { currentVersion } from "../config/config.repository";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Midnight UTC of the day of `d`, the unit of every due date and session date. */
export const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export interface DailyJobResult {
  ranAt: Date;
  since: Date;
  enrollments: number;
  assessment: AssessmentSummary | null;
  reminders: number;
}

/**
 * Enrollments whose indicators changed with time alone since `since`:
 * - an evaluation became overdue (MISS grows without any grade being saved);
 * - attendance was recorded or imported;
 * - a session or due date left the window of a windowed criterion.
 * Only ENROLLED rows of periods that are not closed (the same filter as CE2).
 */
export async function selectTimeSensitiveEnrollments(since: Date, now: Date): Promise<EnrollmentKey[]> {
  const from = startOfUtcDay(since);
  const today = startOfUtcDay(now);
  const version = await currentVersion();
  const windows = version.snapshot.criteria
    .filter((c) => c.isActive && c.windowDays !== null)
    .map((c) => c.windowDays!);
  const maxWindow = windows.length > 0 ? Math.max(...windows) : 0;
  const openPeriod = { academicPeriod: { status: { not: "CLOSED" as const } } };

  const leaving = maxWindow > 0
    ? { gte: new Date(from.getTime() - maxWindow * DAY_MS), lt: new Date(today.getTime() - maxWindow * DAY_MS + DAY_MS) }
    : null;
  const [overdue, sessions, leftWindow, sessionsLeftWindow] = await Promise.all([
    prisma.evaluation.findMany({
      where: { dueDate: { gte: from, lt: today }, group: openPeriod },
      select: { groupId: true },
    }),
    prisma.attendanceSession.findMany({
      where: { updatedAt: { gt: since }, group: openPeriod },
      select: { groupId: true },
    }),
    leaving
      ? prisma.evaluation.findMany({ where: { dueDate: leaving, group: openPeriod }, select: { groupId: true } })
      : Promise.resolve([]),
    leaving
      ? prisma.attendanceSession.findMany({ where: { sessionDate: leaving, group: openPeriod }, select: { groupId: true } })
      : Promise.resolve([]),
  ]);
  const groupIds = [...new Set([...overdue, ...sessions, ...leftWindow, ...sessionsLeftWindow].map((r) => r.groupId))];
  if (groupIds.length === 0) return [];
  const rows = await prisma.enrollmentSubject.findMany({
    where: { status: "ENROLLED", groupId: { in: groupIds } },
    select: { groupId: true, enrollment: { select: { studentId: true } } },
  });
  return uniqueSorted(rows.map((r) => ({ studentId: r.enrollment.studentId, groupId: r.groupId })));
}

/**
 * Reminders for the coordinator responsible for each active alert (all the career's
 * coordinators while nobody took it): follow-ups due today or overdue, and pending
 * commitments due today or overdue. The text names dates and counts only, never
 * causes or notes.
 */
export async function sendFollowUpReminders(now: Date): Promise<number> {
  const endOfToday = new Date(startOfUtcDay(now).getTime() + DAY_MS);
  const alerts = await prisma.riskAlert.findMany({
    where: { status: { in: ACTIVE_STATUSES } },
    select: {
      id: true,
      assignedTo: true,
      student: { select: { careerId: true, studentCode: true, user: { select: { firstName: true, lastName: true } } } },
      group: { select: { subject: { select: { name: true } } } },
      interventions: {
        select: { nextFollowUpOn: true },
        orderBy: [{ performedOn: "desc" }, { createdAt: "desc" }],
        take: 1,
      },
      commitments: { where: { status: "PENDING", dueOn: { lt: endOfToday } }, select: { id: true } },
    },
  });
  const due = alerts.filter((a) => {
    const next = a.interventions[0]?.nextFollowUpOn ?? null;
    return (next !== null && next < endOfToday) || a.commitments.length > 0;
  });
  if (due.length === 0) return 0;

  const coordinators = await prisma.coordinatorCareer.findMany({
    where: { careerId: { in: [...new Set(due.map((a) => a.student.careerId))] }, user: { isActive: true, deletedAt: null } },
    select: { userId: true, careerId: true },
  });
  let sent = 0;
  for (const a of due) {
    const next = a.interventions[0]?.nextFollowUpOn ?? null;
    const parts: string[] = [];
    if (next && next < endOfToday) parts.push(`seguimiento previsto para el ${next.toISOString().slice(0, 10)}`);
    if (a.commitments.length > 0) parts.push(`${a.commitments.length} compromiso(s) vencido(s) o para hoy`);
    const recipients = a.assignedTo
      ? [a.assignedTo]
      : coordinators.filter((c) => c.careerId === a.student.careerId).map((c) => c.userId);
    if (recipients.length === 0) continue;
    await notificationsService.createBulk(recipients, {
      title: "Seguimiento pendiente",
      message:
        `${a.student.user.firstName} ${a.student.user.lastName} (${a.student.studentCode})` +
        `${a.group ? `, ${a.group.subject.name}` : ""}: ${parts.join(" y ")}.`,
      type: "RISK_FOLLOW_UP",
      relatedEntity: "risk_alert",
      relatedEntityId: a.id,
    });
    sent += recipients.length;
  }
  return sent;
}

/** The daily job: CE2 scoped to the enrollments that changed with time, then reminders. */
export async function runDailyJob(now = new Date()): Promise<DailyJobResult> {
  const settings = await prisma.systemSettings.findFirstOrThrow({
    select: { id: true, riskEnabled: true, riskLastDailyRunAt: true },
  });
  const since = settings.riskLastDailyRunAt ?? new Date(now.getTime() - DAY_MS);
  let assessment: AssessmentSummary | null = null;
  let enrollments = 0;
  if (settings.riskEnabled) {
    const keys = await selectTimeSensitiveEnrollments(since, now);
    enrollments = keys.length;
    if (keys.length > 0) assessment = await assessmentService.reassessEnrollments(keys);
  }
  const reminders = settings.riskEnabled ? await sendFollowUpReminders(now) : 0;
  await prisma.systemSettings.update({ where: { id: settings.id }, data: { riskLastDailyRunAt: now } });
  return { ranAt: now, since, enrollments, assessment, reminders };
}

let timer: NodeJS.Timeout | null = null;

/**
 * Checks every hour whether today's run is pending and runs it once. In-process,
 * like the CE1 queue (L-04): with several API instances each one would check, and
 * the stored last-run date keeps a second run of the same day from doing anything.
 */
export function startDailyJob(): void {
  if (timer) return;
  const tick = async () => {
    try {
      const s = await prisma.systemSettings.findFirst({ select: { riskLastDailyRunAt: true } });
      const last = s?.riskLastDailyRunAt;
      if (!last || startOfUtcDay(last).getTime() < startOfUtcDay(new Date()).getTime()) {
        const r = await runDailyJob();
        console.log(`[SATA] Daily job: ${r.enrollments} enrollments re-evaluated, ${r.reminders} reminders`);
      }
    } catch (err) {
      console.error("[SATA] Daily job failed:", err);
    }
  };
  setTimeout(() => void tick(), 30_000).unref();
  timer = setInterval(() => void tick(), HOUR_MS);
  timer.unref();
}

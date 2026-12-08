/**
 * SATA — demo seeder: leaves the early-warning screens as they look after a few weeks of use,
 * so nothing has to be created by hand. Run the normal seed first (it turns SATA on and
 * creates the ISC coordinator).
 *
 * Usage: npm run sata:demo            creates the demo data (replaces a previous demo run)
 *        npm run sata:demo -- --clean removes it
 *
 * Nothing is inserted into the SATA tables directly. Grades are written one evaluation at a
 * time, each followed by the real engine (CE1), and coordinator actions go through the real
 * alert and intervention services. Severities, criteria, trajectories, notifications and audit
 * rows are therefore exactly what the application would produce.
 *
 * What it leaves, in period 2026-1 unless noted:
 *   BD101 group «SATA-DEMO» (prof.garcia, ISC): one student per alert status — OPEN Crítico and
 *     Alto (absences), ACKNOWLEDGED, IN_INTERVENTION (with causes and commitments, one met),
 *     RESOLVED by the coordinator, DISMISSED, RESOLVED automatically after recovering — plus
 *     students at low risk, and 8 class sessions of attendance.
 *   RED101 group «SATA-DEMO» (prof.garcia, ISC): only 10 % graded, so evidence is insufficient.
 *   ADM110 group «SATA-DEMO» (prof.lopez, LAE): an OPEN alert that only the admin sees.
 *   Period «Demo SATA 2026-V», closed: an alert in intervention that expired with the close.
 *
 * Demo students log in as <name>.sata@academicore.test / student123.
 * Refuses to run with NODE_ENV=production.
 */
import bcrypt from "bcryptjs";
import { prisma } from "../src/shared/prisma.client";
import type { JwtPayload } from "../src/middleware/auth.middleware";
import { assessmentService } from "../src/modules/early-warning/assessment/assessment.service";
import { alertsService } from "../src/modules/early-warning/alerts/alerts.service";
import { interventionsService } from "../src/modules/early-warning/interventions/interventions.service";
import { academicPeriodsService } from "../src/modules/academic-periods/academic-periods.service";

const GROUP_CODE = "SATA-DEMO";
const CODE_PREFIX = "DEMO-SATA-";
const EMAIL_SUFFIX = ".sata@academicore.test";
const CLOSED_PERIOD = "Demo SATA 2026-V";
const OPEN_PERIOD = "2026-1";

const DAY = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

/** Catalog codes (risk_catalog_items); see the migration for the full lists. */
type Step =
  | { do: "acknowledge" }
  | {
      do: "intervene";
      type: string;
      outcome: string;
      channel?: string;
      causes?: string[];
      daysAgo: number;
      notes: string;
      /** Days from today; required by PLAN_AGREED and FOLLOW_UP_PENDING. */
      nextFollowUp?: number;
      commitments?: { type: string; dueIn: number; met?: boolean }[];
    }
  | { do: "resolve"; reason: string; note?: string }
  | { do: "dismiss"; reason: string; note?: string };

interface DemoStudent {
  first: string;
  last: string;
  career: "ISC" | "LAE";
  /** Scores in evaluation order; the rest stay ungraded. */
  scores: number[];
  /** Evaluations (by index) with no submission: they count as missed once due. */
  missed?: number[];
  /** Absent at the last N of the group's class sessions (attendance tab). */
  absences?: number;
  /** Coordinator actions, after the grades. */
  steps?: Step[];
  /** What the run must leave, checked at the end. */
  expect: string;
}

interface DemoGroup {
  subject: string;
  teacher: string;
  /** Weights (sum 100) and due dates in days from today, one per evaluation. */
  evaluations: { name: string; weight: number; due: number }[];
  students: DemoStudent[];
}

const PARTIALS = [
  { name: "Parcial 1", weight: 25, due: -49 },
  { name: "Parcial 2", weight: 25, due: -35 },
  { name: "Proyecto", weight: 25, due: -21 },
  { name: "Examen final", weight: 25, due: 14 },
];

const OPEN_GROUPS: DemoGroup[] = [
  {
    subject: "BD101",
    teacher: "prof.garcia@academicore.com",
    evaluations: PARTIALS,
    students: [
      { first: "Valeria", last: "Ríos", career: "ISC", scores: [38, 30, 25], expect: "OPEN CRITICO" },
      { first: "Mateo", last: "Herrera", career: "ISC", scores: [33, 66, 68], absences: 3, expect: "OPEN ALTO" },
      {
        first: "Camila", last: "Torres", career: "ISC", scores: [52, 41, 36],
        steps: [{ do: "acknowledge" }],
        expect: "ACKNOWLEDGED",
      },
      {
        first: "Diego", last: "Navarro", career: "ISC", scores: [48, 39], missed: [2], absences: 3,
        steps: [
          { do: "acknowledge" },
          {
            do: "intervene", type: "MEETING", outcome: "PLAN_AGREED", channel: "IN_PERSON", daysAgo: 18,
            causes: ["WORK_SCHEDULE", "MISSING_WORK"], nextFollowUp: -4,
            notes: "Trabaja medio tiempo y no entregó el proyecto. Acordamos un plan de entregas.",
            commitments: [
              { type: "SUBMIT_PENDING_WORK", dueIn: -8, met: true },
              { type: "ATTEND_TUTORING", dueIn: -2 },
            ],
          },
          {
            do: "intervene", type: "TUTORING", outcome: "FOLLOW_UP_PENDING", channel: "IN_PERSON", daysAgo: 10,
            causes: ["ACADEMIC_DIFFICULTY"], nextFollowUp: 5,
            notes: "Tutoría semanal con el monitor de Base de Datos, martes y jueves.",
          },
        ],
        expect: "IN_INTERVENTION",
      },
      {
        first: "Lucía", last: "Fernández", career: "ISC", scores: [55, 47, 44],
        steps: [
          { do: "intervene", type: "MESSAGE", outcome: "NO_ACTION_NEEDED", channel: "IN_APP", daysAgo: 16, causes: ["ACADEMIC_DIFFICULTY"], notes: "Mensaje con el plan de recuperación y los horarios de asesoría." },
          { do: "resolve", reason: "PLAN_IN_PROGRESS", note: "Asiste a asesorías y presentará el examen final con el material de repaso." },
        ],
        expect: "RESOLVED",
      },
      {
        first: "Andrés", last: "Molina", career: "ISC", scores: [58, 48, 40],
        steps: [{ do: "dismiss", reason: "JUSTIFIED_SITUATION", note: "Incapacidad médica justificada; el profesor reprogramó sus evaluaciones." }],
        expect: "DISMISSED",
      },
      { first: "Sofía", last: "Castillo", career: "ISC", scores: [25, 40, 100], expect: "RESOLVED (automatic)" },
      { first: "Gabriel", last: "Ortiz", career: "ISC", scores: [88, 92, 85], expect: "BAJO, no alert" },
      { first: "Elena", last: "Vargas", career: "ISC", scores: [79, 76, 84], absences: 1, expect: "BAJO, no alert" },
    ],
  },
  {
    subject: "RED101",
    teacher: "prof.garcia@academicore.com",
    evaluations: [
      { name: "Quiz 1", weight: 10, due: -20 },
      { name: "Parcial", weight: 40, due: 10 },
      { name: "Examen final", weight: 50, due: 30 },
    ],
    students: [
      { first: "Tomás", last: "Aguilar", career: "ISC", scores: [35], expect: "insufficient evidence, no alert" },
      { first: "Renata", last: "Silva", career: "ISC", scores: [90], expect: "insufficient evidence, no alert" },
    ],
  },
  {
    subject: "ADM110",
    teacher: "prof.lopez@academicore.com",
    evaluations: PARTIALS,
    students: [
      { first: "Paula", last: "Medina", career: "LAE", scores: [45, 34, 31], expect: "OPEN CRITICO (LAE, admin only)" },
    ],
  },
];

/** Graded completely, then the period is closed: the active alert expires with the result. */
const CLOSED_GROUP: DemoGroup = {
  subject: "MAT102",
  teacher: "prof.garcia@academicore.com",
  evaluations: [
    { name: "Parcial 1", weight: 30, due: -150 },
    { name: "Parcial 2", weight: 30, due: -135 },
    { name: "Examen final", weight: 40, due: -120 },
  ],
  students: [
    {
      first: "Ricardo", last: "Peña", career: "ISC", scores: [42, 38, 45],
      steps: [
        {
          do: "intervene", type: "TUTORING", outcome: "PLAN_AGREED", daysAgo: 140, nextFollowUp: -130,
          causes: ["ACADEMIC_DIFFICULTY"], notes: "Tutoría de álgebra dos veces por semana hasta el final.",
          commitments: [{ type: "ATTEND_TUTORING", dueIn: -125 }],
        },
      ],
      expect: "EXPIRED (failed)",
    },
    { first: "Isabel", last: "Romero", career: "ISC", scores: [81, 85, 88], expect: "BAJO, no alert" },
  ],
};

const slug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");

async function clean() {
  await prisma.$transaction(
    async (tx) => {
      // Only demo users: another student may share the e-mail suffix (e.g. manual tests).
      const users = `SELECT id FROM users WHERE email LIKE '%${EMAIL_SUFFIX}' AND id NOT IN (SELECT user_id FROM students WHERE student_code NOT LIKE '${CODE_PREFIX}%')`;
      const students = `SELECT id FROM students WHERE student_code LIKE '${CODE_PREFIX}%'`;
      const periods = `SELECT id FROM academic_periods WHERE name = '${CLOSED_PERIOD}'`;
      const groups = `SELECT id FROM groups WHERE group_code = '${GROUP_CODE}' OR academic_period_id IN (${periods})`;
      const alerts = `SELECT id FROM risk_alerts WHERE student_id IN (${students})`;
      for (const sql of [
        `DELETE FROM notifications WHERE related_entity_id IN (${alerts}) OR related_entity_id IN (${groups}) OR user_id IN (${users})`,
        `DELETE FROM risk_commitment_updates WHERE commitment_id IN (SELECT id FROM risk_commitments WHERE alert_id IN (${alerts}))`,
        `DELETE FROM risk_commitments WHERE alert_id IN (${alerts})`,
        `DELETE FROM risk_intervention_causes WHERE intervention_id IN (SELECT id FROM risk_interventions WHERE alert_id IN (${alerts}))`,
        `DELETE FROM risk_interventions WHERE alert_id IN (${alerts})`,
        `DELETE FROM risk_alert_events WHERE alert_id IN (${alerts})`,
        `DELETE FROM attendance_records WHERE student_id IN (${students})`,
        `DELETE FROM attendance_sessions WHERE group_id IN (${groups})`,
        `DELETE FROM risk_alerts WHERE student_id IN (${students})`,
        `DELETE FROM risk_assessments WHERE student_id IN (${students})`,
        `DELETE FROM academic_records WHERE student_id IN (${students})`,
        `DELETE FROM student_submissions WHERE student_id IN (${students})`,
        `DELETE FROM grades WHERE student_id IN (${students})`,
        `DELETE FROM evaluations WHERE group_id IN (${groups})`,
        `DELETE FROM enrollment_subjects WHERE group_id IN (${groups})`,
        `DELETE FROM enrollments WHERE student_id IN (${students})`,
        `DELETE FROM groups WHERE group_code = '${GROUP_CODE}' OR academic_period_id IN (${periods})`,
        `DELETE FROM academic_periods WHERE name = '${CLOSED_PERIOD}'`,
        `DELETE FROM students WHERE student_code LIKE '${CODE_PREFIX}%'`,
        `DELETE FROM user_roles WHERE user_id IN (${users})`,
        `DELETE FROM users WHERE id IN (${users})`,
      ]) {
        await tx.$executeRawUnsafe(sql);
      }
    },
    { timeout: 60_000 },
  );
}

async function jwtOf(email: string): Promise<JwtPayload> {
  const user = await prisma.user.findUnique({
    where: { email },
    include: { userRoles: { include: { role: true } } },
  });
  if (!user) throw new Error(`${email} not found. Run the normal seed first.`);
  return {
    sub: user.id,
    email: user.email,
    roles: user.userRoles.map((r) => r.role.name),
    userType: user.userType,
  };
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run in production");
  await clean();
  if (process.argv.includes("--clean")) {
    console.log("SATA demo data removed.");
    return;
  }

  const settings = await prisma.systemSettings.findFirst();
  if (!settings?.riskEnabled) {
    throw new Error("SATA is off. Turn it on in Configuración → Alerta temprana, or run the normal seed.");
  }
  const admin = await jwtOf("admin@academicore.com");
  const coordinator = await jwtOf("coord.sistemas@academicore.com");
  const careers = new Map((await prisma.career.findMany()).map((c) => [c.code, c.id]));
  const studentRole = await prisma.role.findUniqueOrThrow({ where: { name: "STUDENT" } });
  const evaluationType = await prisma.evaluationType.findFirstOrThrow({ orderBy: { name: "asc" } });
  const passwordHash = await bcrypt.hash("student123", 10);
  const openPeriod = await prisma.academicPeriod.findFirst({ where: { name: OPEN_PERIOD } });
  if (openPeriod?.status !== "OPEN") throw new Error(`Period ${OPEN_PERIOD} must exist and be OPEN.`);

  const catalog = new Map(
    (await prisma.riskCatalogItem.findMany()).map((i) => [`${i.catalog}.${i.code}`, i.id]),
  );
  const itemId = (name: string, code: string) => {
    const id = catalog.get(`${name}.${code}`);
    if (!id) throw new Error(`Catalog item ${name}.${code} not found; run the migrations.`);
    return id;
  };
  let serial = 0;
  const results: { name: string; studentId: string; groupId: string; expect: string }[] = [];

  async function build(group: DemoGroup, periodId: string) {
    const subject = await prisma.subject.findUniqueOrThrow({ where: { code: group.subject } });
    const teacherUser = await prisma.user.findUniqueOrThrow({
      where: { email: group.teacher },
      include: { teacher: true },
    });
    const row = await prisma.group.create({
      data: {
        subjectId: subject.id,
        academicPeriodId: periodId,
        teacherId: teacherUser.teacher!.id,
        groupCode: GROUP_CODE,
        maxStudents: 30,
        currentStudents: group.students.length,
      },
    });
    const evaluations = [];
    for (const e of group.evaluations) {
      evaluations.push(
        await prisma.evaluation.create({
          data: {
            groupId: row.id,
            evaluationTypeId: evaluationType.id,
            name: e.name,
            weight: e.weight,
            maxScore: 100,
            dueDate: new Date(`${dateOnly(daysFromNow(e.due))}T00:00:00Z`),
          },
        }),
      );
    }

    for (const s of group.students) {
      serial += 1;
      const user = await prisma.user.create({
        data: {
          userType: "STUDENT",
          firstName: s.first,
          lastName: s.last,
          email: `${slug(s.first)}.${slug(s.last)}${EMAIL_SUFFIX}`,
          passwordHash,
          userRoles: { create: { roleId: studentRole.id } },
        },
      });
      const student = await prisma.student.create({
        data: {
          userId: user.id,
          studentCode: `${CODE_PREFIX}${String(serial).padStart(2, "0")}`,
          careerId: careers.get(s.career)!,
        },
      });
      const enrollment = await prisma.enrollment.create({
        data: { studentId: student.id, academicPeriodId: periodId },
      });
      await prisma.enrollmentSubject.create({ data: { enrollmentId: enrollment.id, groupId: row.id } });

      // Work handed in for everything due except the missed ones.
      for (const [i, e] of evaluations.entries()) {
        if (group.evaluations[i].due > 0 || s.missed?.includes(i)) continue;
        await prisma.studentSubmission.create({
          data: {
            studentId: student.id,
            evaluationId: e.id,
            title: `Entrega de ${e.name}`,
            type: "TEXT",
            content: "Entrega de demostración",
            submittedAt: daysFromNow(group.evaluations[i].due - 1),
          },
        });
      }

      // Class sessions twice a week over the last 4 weeks (open periods only).
      if (group.evaluations.some((e) => e.due > 0)) {
        const sessions = [-27, -24, -20, -17, -13, -10, -6, -3];
        for (const [i, offset] of sessions.entries()) {
          const sessionDate = new Date(`${dateOnly(daysFromNow(offset))}T00:00:00Z`);
          const session = await prisma.attendanceSession.upsert({
            where: { groupId_sessionDate: { groupId: row.id, sessionDate } },
            create: { groupId: row.id, sessionDate, createdBy: teacherUser.id },
            update: {},
          });
          const absent = i >= sessions.length - (s.absences ?? 0);
          await prisma.attendanceRecord.create({
            data: { sessionId: session.id, studentId: student.id, status: absent ? "ABSENT" : i === 2 && s.absences ? "LATE" : "PRESENT" },
          });
        }
      }

      // One grade at a time, two days after its due date, then the engine (CE1).
      for (const [i, score] of s.scores.entries()) {
        if (s.missed?.includes(i)) continue;
        await prisma.grade.create({
          data: {
            evaluationId: evaluations[i].id,
            studentId: student.id,
            score,
            gradedBy: teacherUser.id,
            gradedAt: daysFromNow(group.evaluations[i].due + 2),
          },
        });
        await assessmentService.assessEnrollment(student.id, row.id);
      }

      for (const step of s.steps ?? []) {
        const alert = await prisma.riskAlert.findFirst({
          where: { studentId: student.id, groupId: row.id },
          orderBy: { openedAt: "desc" },
        });
        if (!alert) throw new Error(`${s.first} ${s.last} has no alert; adjust the scores.`);
        if (step.do === "acknowledge") await alertsService.acknowledge(alert.id, coordinator);
        if (step.do === "resolve") {
          await alertsService.resolve(alert.id, coordinator, itemId("RESOLVE_REASON", step.reason), step.note ?? null);
        }
        if (step.do === "dismiss") {
          await alertsService.dismiss(alert.id, coordinator, itemId("DISMISS_REASON", step.reason), step.note ?? null);
        }
        if (step.do === "intervene") {
          await interventionsService.create(
            alert.id,
            {
              typeId: itemId("INTERVENTION_TYPE", step.type),
              outcomeId: itemId("INTERVENTION_OUTCOME", step.outcome),
              channelId: step.channel ? itemId("INTERVENTION_CHANNEL", step.channel) : null,
              causeIds: (step.causes ?? []).map((c) => itemId("CAUSE_CATEGORY", c)),
              participants: ["STUDENT"],
              durationMinutes: 30,
              nextFollowUpOn: step.nextFollowUp === undefined ? null : dateOnly(daysFromNow(step.nextFollowUp)),
              performedOn: dateOnly(daysFromNow(-step.daysAgo)),
              notes: step.notes,
              commitments: (step.commitments ?? []).map((c) => ({
                typeId: itemId("COMMITMENT_TYPE", c.type),
                responsible: "STUDENT" as const,
                dueOn: dateOnly(daysFromNow(c.dueIn)),
              })),
            },
            coordinator,
          );
          for (const c of step.commitments ?? []) {
            if (!c.met) continue;
            const created = await prisma.riskCommitment.findFirstOrThrow({
              where: { alertId: alert.id, type: { code: c.type } },
              orderBy: { createdAt: "desc" },
            });
            await interventionsService.updateCommitment(created.id, { status: "MET", note: "Entregó lo pendiente." }, coordinator);
          }
        }
      }
      results.push({ name: `${s.first} ${s.last}`, studentId: student.id, groupId: row.id, expect: s.expect });
    }
  }

  for (const group of OPEN_GROUPS) await build(group, openPeriod.id);

  // The closed period: created OPEN so the engine evaluates it, then closed for real.
  const closed = await academicPeriodsService.create({
    name: CLOSED_PERIOD,
    startDate: dateOnly(daysFromNow(-170)),
    endDate: dateOnly(daysFromNow(-110)),
    enrollmentOpen: false,
  } as Parameters<typeof academicPeriodsService.create>[0]);
  await build(CLOSED_GROUP, closed.id);
  await academicPeriodsService.startGrading(closed.id, admin.sub);
  await academicPeriodsService.closePeriod(closed.id, admin.sub);

  // Report what the engine and the services produced.
  console.log("\nSATA demo data:\n");
  let mismatches = 0;
  for (const r of results) {
    const latest = await prisma.riskAssessment.findFirst({
      where: { studentId: r.studentId, groupId: r.groupId, isLatest: true },
      include: { severity: true },
    });
    const alert = await prisma.riskAlert.findFirst({
      where: { studentId: r.studentId, groupId: r.groupId },
      orderBy: { openedAt: "desc" },
      include: { severity: true },
    });
    const level = latest
      ? latest.sufficientEvidence || latest.forcedAlert ? latest.severity.code : "insufficient evidence"
      : "not assessed";
    const p = latest ? `${Math.round(Number(latest.riskIndex))}/100` : "";
    const got = alert ? `${alert.status} ${alert.severity.code}` : "no alert";
    const ok = matches(r.expect, level, alert?.status ?? null, alert?.severity.code ?? null);
    if (!ok) mismatches += 1;
    console.log(`${ok ? "  " : "✗ "}${r.name.padEnd(18)} ${level.padEnd(22)} ${p.padStart(7)}  ${got.padEnd(24)} expected ${r.expect}`);
  }
  console.log(
    `\nCoordinator: coord.sistemas@academicore.com / coord123 · Teacher: prof.garcia@academicore.com / teacher123` +
      `\nStudents: <name>.<surname>${EMAIL_SUFFIX} / student123`,
  );
  if (mismatches > 0) {
    throw new Error(`${mismatches} student(s) did not end as expected; the scores need adjusting.`);
  }
}

function matches(expect: string, level: string, status: string | null, alertLevel: string | null): boolean {
  if (expect.startsWith("insufficient")) return level === "insufficient evidence" && !status;
  if (expect.startsWith("BAJO") || expect.startsWith("MODERADO")) return level === expect.split(",")[0] && !status;
  const [wantStatus, wantLevel] = expect.split(" ");
  if (status !== wantStatus) return false;
  return !wantLevel || wantLevel.startsWith("(") || wantLevel === alertLevel;
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });

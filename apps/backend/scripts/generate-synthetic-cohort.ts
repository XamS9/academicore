/**
 * SATA — loads the synthetic cohort into the database and completes the ISC (9 semesters)
 * and LAE (8) career plans. Run the normal seed first.
 *
 * Usage: npm run sata:cohort -- --confirm [--students 600] [--periods 6] [--open 0.5] [--seed 20261201]
 *        npm run sata:cohort -- --confirm --clean      removes the cohort (not the career plans)
 *
 *   --open 0.5   adds an OPEN period «SIN Actual» halfway through its evaluations
 *
 * Students are SIN-xxxxx and cannot log in. Teachers are docente.sinNN@academicore.test / teacher123.
 * Refuses to run with NODE_ENV=production.
 */
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../src/shared/prisma.client";
import { CAREER_PLANS } from "../src/modules/early-warning/synthetic/career-plans";
import { generateCohort } from "../src/modules/early-warning/synthetic/cohort-generator";

const TEACHERS = 12;
const PERIOD_PREFIX = "SIN ";
const CODE_PREFIX = "SIN-";
const EMAIL_DOMAIN = "academicore.test";

const flag = (name: string) => process.argv.includes(`--${name}`);
function option(name: string): number | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const value = Number(process.argv[i + 1]);
  if (!Number.isFinite(value)) throw new Error(`--${name} needs a number`);
  return value;
}

async function inBatches<T>(items: T[], insert: (batch: T[]) => Promise<unknown>, size = 2000) {
  for (let i = 0; i < items.length; i += size) await insert(items.slice(i, i + size));
}

async function clean() {
  await prisma.$transaction(
    async (tx) => {
      const periods = `SELECT id FROM academic_periods WHERE name LIKE '${PERIOD_PREFIX}%'`;
      const groups = `SELECT id FROM groups WHERE academic_period_id IN (${periods})`;
      const evaluations = `SELECT id FROM evaluations WHERE group_id IN (${groups})`;
      const alerts = `SELECT id FROM risk_alerts WHERE academic_period_id IN (${periods})`;
      const users = `SELECT id FROM users WHERE email LIKE '%.sin%@${EMAIL_DOMAIN}'`;
      for (const sql of [
        `DELETE FROM notifications WHERE related_entity_id IN (${alerts}) OR related_entity_id IN (${groups}) OR user_id IN (${users})`,
        `DELETE FROM risk_alert_events WHERE alert_id IN (${alerts})`,
        `DELETE FROM risk_commitment_updates WHERE commitment_id IN (SELECT id FROM risk_commitments WHERE alert_id IN (${alerts}))`,
        `DELETE FROM risk_commitments WHERE alert_id IN (${alerts})`,
        `DELETE FROM risk_intervention_causes WHERE intervention_id IN (SELECT id FROM risk_interventions WHERE alert_id IN (${alerts}))`,
        `DELETE FROM risk_interventions WHERE alert_id IN (${alerts})`,
        `DELETE FROM risk_alerts WHERE academic_period_id IN (${periods})`,
        `DELETE FROM risk_assessments WHERE academic_period_id IN (${periods})`,
        `DELETE FROM academic_records WHERE academic_period_id IN (${periods})`,
        `DELETE FROM student_submissions WHERE evaluation_id IN (${evaluations})`,
        `DELETE FROM grades WHERE evaluation_id IN (${evaluations})`,
        `DELETE FROM attendance_records WHERE session_id IN (SELECT id FROM attendance_sessions WHERE group_id IN (${groups}))`,
        `DELETE FROM attendance_sessions WHERE group_id IN (${groups})`,
        `DELETE FROM evaluations WHERE group_id IN (${groups})`,
        `DELETE FROM enrollment_subjects WHERE group_id IN (${groups})`,
        `DELETE FROM enrollments WHERE academic_period_id IN (${periods})`,
        `DELETE FROM groups WHERE academic_period_id IN (${periods})`,
        `DELETE FROM academic_periods WHERE name LIKE '${PERIOD_PREFIX}%'`,
        `DELETE FROM students WHERE student_code LIKE '${CODE_PREFIX}%'`,
        `DELETE FROM teachers WHERE employee_code LIKE '${CODE_PREFIX}%'`,
        `DELETE FROM user_roles WHERE user_id IN (${users})`,
        `DELETE FROM users WHERE email LIKE '%.sin%@${EMAIL_DOMAIN}'`,
      ]) {
        await tx.$executeRawUnsafe(sql);
      }
    },
    { timeout: 600_000 },
  );
}

/** Adds what is missing. Subjects that already exist keep their name and credits. */
async function applyCareerPlans() {
  const subjectIds = new Map<string, string>();
  const careerIds = new Map<string, string>();
  for (const career of CAREER_PLANS) {
    const row = await prisma.career.upsert({
      where: { code: career.code },
      update: {},
      create: { code: career.code, name: career.name, totalSemesters: career.semesters },
    });
    careerIds.set(career.code, row.id);
    for (const s of career.plan) {
      const subject = await prisma.subject.upsert({
        where: { code: s.code },
        update: {},
        create: { code: s.code, name: s.name, credits: s.credits },
      });
      subjectIds.set(s.code, subject.id);
      await prisma.careerSubject.upsert({
        where: { careerId_subjectId: { careerId: row.id, subjectId: subject.id } },
        update: { semesterNumber: s.semester },
        create: { careerId: row.id, subjectId: subject.id, semesterNumber: s.semester },
      });
    }
    for (const s of career.plan) {
      for (const q of s.prerequisites) {
        const pair = { subjectId: subjectIds.get(s.code)!, prerequisiteId: subjectIds.get(q)! };
        await prisma.subjectPrerequisite.upsert({
          where: { subjectId_prerequisiteId: pair },
          update: {},
          create: pair,
        });
      }
    }
  }
  return { subjectIds, careerIds };
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run in production");
  if (!flag("confirm")) throw new Error("This writes thousands of rows. Add --confirm to continue.");
  if (flag("clean")) {
    await clean();
    console.log("Synthetic cohort removed.");
    return;
  }
  if (await prisma.academicPeriod.count({ where: { name: { startsWith: PERIOD_PREFIX } } })) {
    throw new Error("There is already a synthetic cohort. Run with --clean first.");
  }

  const started = Date.now();
  const cohort = generateCohort({
    seed: option("seed"),
    students: option("students"),
    closedPeriods: option("periods"),
    openProgress: option("open") ?? null,
    now: new Date(),
  });
  const { subjectIds, careerIds } = await applyCareerPlans();
  const roles = new Map((await prisma.role.findMany()).map((r) => [r.name, r.id]));
  const types = await Promise.all(
    [["EXAM", "Examen"], ["PRACTICE", "Práctica"], ["PROJECT", "Proyecto"]].map(async ([kind, name]) => {
      const type = await prisma.evaluationType.upsert({ where: { name }, update: {}, create: { name } });
      return [kind, type.id] as const;
    }),
  );
  const typeIds = new Map(types);

  const teacherHash = await bcrypt.hash("teacher123", 10);
  const teacherIds: string[] = [];
  for (let i = 1; i <= TEACHERS; i++) {
    const n = String(i).padStart(2, "0");
    const teacher = await prisma.teacher.create({
      data: {
        employeeCode: `${CODE_PREFIX}D${n}`,
        user: {
          create: {
            userType: "TEACHER",
            firstName: "Docente",
            lastName: `Sintético ${n}`,
            email: `docente.sin${n}@${EMAIL_DOMAIN}`,
            passwordHash: teacherHash,
            userRoles: { create: { roleId: roles.get("TEACHER")! } },
          },
        },
      },
      select: { id: true, userId: true },
    });
    teacherIds.push(teacher.id);
  }
  const grader = await prisma.teacher.findUniqueOrThrow({ where: { id: teacherIds[0] } });

  // Same id for user and student: they live in different tables and it avoids a lookup.
  await inBatches(cohort.students, (b) =>
    prisma.user.createMany({
      data: b.map((s) => ({
        id: s.id, userType: "STUDENT" as const, firstName: s.firstName, lastName: s.lastName,
        email: `est.${s.code.toLowerCase().replace("-", "")}@${EMAIL_DOMAIN}`, passwordHash: "!",
      })),
    }));
  await inBatches(cohort.students, (b) =>
    prisma.userRole.createMany({ data: b.map((s) => ({ userId: s.id, roleId: roles.get("STUDENT")! })) }));
  await inBatches(cohort.students, (b) =>
    prisma.student.createMany({
      data: b.map((s) => ({
        id: s.id, userId: s.id, studentCode: s.code, careerId: careerIds.get(s.careerCode)!, enrollmentDate: s.entry,
      })),
    }));
  await prisma.academicPeriod.createMany({
    data: cohort.periods.map((p) => ({
      id: p.id, name: p.name, startDate: p.start, endDate: p.end, status: p.status, isActive: p.status === "OPEN",
    })),
  });
  const status = new Map(cohort.periods.map((p) => [p.id, p.status]));
  await prisma.group.createMany({
    data: cohort.groups.map((g, i) => ({
      id: g.id, subjectId: subjectIds.get(g.subjectCode)!, academicPeriodId: g.periodId,
      teacherId: teacherIds[i % teacherIds.length], groupCode: g.code, maxStudents: 30,
      currentStudents: g.size, isActive: status.get(g.periodId) === "OPEN",
    })),
  });
  await prisma.evaluation.createMany({
    data: cohort.evaluations.map((e) => ({
      id: e.id, groupId: e.groupId, evaluationTypeId: typeIds.get(e.kind)!, name: e.name,
      weight: e.weight, maxScore: e.maxScore, dueDate: e.dueDate,
    })),
  });

  const headers = [...new Map(cohort.enrollments.map((e) => [`${e.studentId}:${e.periodId}`, e])).values()];
  await inBatches(headers, (b) =>
    prisma.enrollment.createMany({
      data: b.map((e) => ({
        studentId: e.studentId, academicPeriodId: e.periodId,
        status: status.get(e.periodId) === "OPEN" ? ("ACTIVE" as const) : ("CLOSED" as const),
      })),
    }));
  const enrollmentIds = new Map(
    (await prisma.enrollment.findMany({
      where: { academicPeriod: { name: { startsWith: PERIOD_PREFIX } } },
      select: { id: true, studentId: true, academicPeriodId: true },
    })).map((e) => [`${e.studentId}:${e.academicPeriodId}`, e.id]),
  );
  await inBatches(cohort.enrollments, (b) =>
    prisma.enrollmentSubject.createMany({
      data: b.map((e) => ({
        enrollmentId: enrollmentIds.get(`${e.studentId}:${e.periodId}`)!, groupId: e.groupId, status: e.status,
        ...(e.droppedAt ? { updatedAt: e.droppedAt } : {}),
      })),
    }));
  await inBatches(cohort.submissions, (b) =>
    prisma.studentSubmission.createMany({
      data: b.map((s) => ({ ...s, title: "Entrega", type: "TEXT" as const, content: "Entrega sintética" })),
    }));

  // One session per group and date; its records are the students' statuses.
  const sessionIds = new Map<string, string>();
  const groupTeacher = new Map(cohort.groups.map((g, i) => [g.id, teacherIds[i % teacherIds.length]]));
  const teacherUser = new Map(
    (await prisma.teacher.findMany({ where: { id: { in: teacherIds } }, select: { id: true, userId: true } })).map((t) => [t.id, t.userId]),
  );
  const sessions = [...new Map(cohort.attendance.map((a) => [`${a.groupId}:${a.date.toISOString()}`, a])).values()].map((a) => {
    const id = randomUUID();
    sessionIds.set(`${a.groupId}:${a.date.toISOString()}`, id);
    return { id, groupId: a.groupId, sessionDate: a.date, createdBy: teacherUser.get(groupTeacher.get(a.groupId)!)! };
  });
  await inBatches(sessions, (b) => prisma.attendanceSession.createMany({ data: b }));
  await inBatches(cohort.attendance, (b) =>
    prisma.attendanceRecord.createMany({
      data: b.map((a) => ({
        sessionId: sessionIds.get(`${a.groupId}:${a.date.toISOString()}`)!,
        studentId: a.studentId,
        status: a.status,
      })),
    }));

  // In grading order, so fn_generate_academic_record creates records and attempts as in real use.
  const grades = [...cohort.grades].sort((a, b) => a.gradedAt.getTime() - b.gradedAt.getTime());
  await inBatches(grades, (b) =>
    prisma.grade.createMany({ data: b.map((g) => ({ ...g, gradedBy: grader.userId })) }));

  // The generator and the database trigger implement the same rule: check that they agree.
  const stored = await prisma.academicRecord.findMany({
    where: { academicPeriod: { name: { startsWith: PERIOD_PREFIX }, status: "CLOSED" } },
    select: { studentId: true, groupId: true, finalGrade: true, passed: true, attemptNumber: true },
  });
  const expected = new Map(cohort.records.map((r) => [`${r.studentId}:${r.groupId}`, r]));
  const different = stored.filter((r) => {
    const e = expected.get(`${r.studentId}:${r.groupId}`);
    return !e || Math.abs(Number(r.finalGrade) - e.finalGrade) > 0.011 || r.passed !== e.passed || r.attemptNumber !== e.attempt;
  });

  console.log({
    students: cohort.students.length,
    groups: cohort.groups.length,
    enrollmentSubjects: cohort.enrollments.length,
    openEnrollments: cohort.enrollments.filter((e) => e.status === "ENROLLED").length,
    grades: cohort.grades.length,
    records: stored.length,
    expectedRecords: cohort.records.length,
    recordsThatDifferFromTrigger: different.length,
    seconds: Math.round((Date.now() - started) / 1000),
  });
  if (different.length > 0) console.log("Examples:", different.slice(0, 3));
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect().then(() => process.exit()));

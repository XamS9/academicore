/**
 * SATA integration tests — opt-in: npm run test:integration
 * Real PostgreSQL and the real Express app over HTTP.
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import type { Prisma } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const run = process.env.RUN_INTEGRATION === "1";

describe.skipIf(!run)("integration: SATA", () => {
  let prisma: import("@prisma/client").PrismaClient;
  let assessment: typeof import("../../modules/early-warning/assessment/assessment.service").assessmentService;
  let alerts: typeof import("../../modules/early-warning/alerts/alerts.service").alertsService;
  let secret: string;
  let server: Server;
  let base: string;
  let originalSettings: Awaited<ReturnType<typeof prisma.systemSettings.findFirstOrThrow>>;
  const tag = `s${Date.now().toString(36)}`;
  let counter = 0;
  const next = () => `${tag}${(counter++).toString(36)}`;

  type U = { id: string; token: string };
  let admin: U, teacher: U, otherTeacher: U, coordinator: U, otherCoordinator: U, studentUser: U;
  let teacherId: string, careerId: string, otherCareerId: string, evaluationTypeId: string;
  const created = { users: [] as string[], periods: [] as string[], subjects: [] as string[] };

  async function user(type: "ADMIN" | "TEACHER" | "STUDENT" | "COORDINATOR"): Promise<U> {
    const email = `${next()}@sata.test`;
    const u = await prisma.user.create({
      data: {
        userType: type, firstName: "Sata", lastName: type, email, passwordHash: "!",
        userRoles: { create: { role: { connect: { name: type } } } },
      },
    });
    created.users.push(u.id);
    return { id: u.id, token: jwt.sign({ sub: u.id, email, roles: [type], userType: type }, secret) };
  }

  async function call(u: U | null, method: string, path: string, body?: unknown) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(u ? { Authorization: `Bearer ${u.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  }

  /** A period with one group, `weights` evaluations and `n` enrolled students. */
  async function course(weights: number[], n = 1, opts: { maxScore?: number; career?: string; status?: "OPEN" | "GRADING" } = {}) {
    const subject = await prisma.subject.create({ data: { name: `Materia ${next()}`, code: next().slice(-18), credits: 4 } });
    created.subjects.push(subject.id);
    const period = await prisma.academicPeriod.create({
      data: { name: next(), startDate: new Date("2030-01-10"), endDate: new Date("2030-05-10"), status: opts.status ?? "OPEN" },
    });
    created.periods.push(period.id);
    const group = await prisma.group.create({
      data: { subjectId: subject.id, academicPeriodId: period.id, teacherId, groupCode: "A", maxStudents: 30 },
    });
    const evaluations = [];
    for (const [i, weight] of weights.entries()) {
      evaluations.push(await prisma.evaluation.create({
        data: { groupId: group.id, evaluationTypeId, name: `E${i + 1}`, weight, maxScore: opts.maxScore ?? 100, dueDate: new Date(`2030-0${i + 2}-01`) },
      }));
    }
    const students = [];
    for (let i = 0; i < n; i++) {
      const u = await user("STUDENT");
      const student = await prisma.student.create({ data: { userId: u.id, studentCode: next(), careerId: opts.career ?? careerId } });
      await prisma.enrollment.create({
        data: { studentId: student.id, academicPeriodId: period.id, enrollmentSubjects: { create: { groupId: group.id } } },
      });
      students.push({ ...student, user: u });
    }
    return { subject, period, group, evaluations, students, s: students[0], e: evaluations.map((x) => x.id) };
  }

  async function grade(studentId: string, evaluationId: string, score: number) {
    const r = await call(teacher, "POST", "/grades", { studentId, evaluationId, score });
    await assessment.drain();
    return r;
  }
  const alertOf = (studentId: string) => prisma.riskAlert.findFirst({ where: { studentId } });
  /** Severity code of the student's alert. */
  const severityOf = async (studentId: string) =>
    (await prisma.riskAlert.findFirst({ where: { studentId }, include: { severity: true } }))?.severity.code ?? null;
  const latestOf = (studentId: string) =>
    prisma.riskAssessment.findFirstOrThrow({ where: { studentId, isLatest: true }, include: { severity: true } });
  /** Catalog item id by catalog and code. */
  let items: Record<string, string> = {};
  const item = (catalog: string, code: string) => items[`${catalog}.${code}`];
  const today = () => new Date().toISOString().slice(0, 10);
  const intervention = (over: Record<string, unknown> = {}) => ({
    typeId: item("INTERVENTION_TYPE", "TUTORING"),
    outcomeId: item("INTERVENTION_OUTCOME", "NO_ACTION_NEEDED"),
    performedOn: today(),
    notes: "Tutoría semanal con el monitor",
    ...over,
  });
  const resolveBody = (code = "PERFORMANCE_IMPROVED", note: string | null = null) => ({ reasonItemId: item("RESOLVE_REASON", code), note });
  const dismissBody = (code = "GRADE_ERROR", note: string | null = null) => ({ reasonItemId: item("DISMISS_REASON", code), note });
  const auditOf = async (id: string) =>
    (await prisma.auditLog.findMany({ where: { entityType: "risk_alert", entityId: id }, orderBy: { createdAt: "asc" } })).map(
      (a) => ({ action: a.action, by: a.performedBy, ...(a.newValues as { transition: string; status: string }) }),
    );

  beforeAll(async () => {
    ({ prisma } = await import("../../shared/prisma.client"));
    ({ assessmentService: assessment } = await import("../../modules/early-warning/assessment/assessment.service"));
    ({ alertsService: alerts } = await import("../../modules/early-warning/alerts/alerts.service"));
    secret = (await import("../../config/env")).env.JWT_SECRET;
    const { app } = await import("../../app");
    await new Promise<void>((resolve) => { server = app.listen(0, "127.0.0.1", () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

    originalSettings = await prisma.systemSettings.findFirstOrThrow();
    const careers = await Promise.all([0, 1].map(() => prisma.career.create({ data: { name: "Carrera SATA", code: next().slice(-18), totalSemesters: 8 } })));
    [careerId, otherCareerId] = careers.map((c) => c.id);
    evaluationTypeId = (await prisma.evaluationType.findFirstOrThrow()).id;
    [admin, teacher, otherTeacher, coordinator, otherCoordinator, studentUser] = await Promise.all(
      (["ADMIN", "TEACHER", "TEACHER", "COORDINATOR", "COORDINATOR", "STUDENT"] as const).map(user),
    );
    await prisma.riskCriterion.deleteMany({ where: { career: { name: "Carrera SATA" } } });
    items = Object.fromEntries(
      (await prisma.riskCatalogItem.findMany()).map((i) => [`${i.catalog}.${i.code}`, i.id]),
    );
    teacherId = (await prisma.teacher.create({ data: { userId: teacher.id, employeeCode: next() } })).id;
    await prisma.teacher.create({ data: { userId: otherTeacher.id, employeeCode: next() } });
    expect((await call(admin, "PUT", `/early-warning/coordinators/${coordinator.id}/careers`, { careerIds: [careerId] })).status).toBe(200);
    expect((await call(admin, "PUT", `/early-warning/coordinators/${otherCoordinator.id}/careers`, { careerIds: [otherCareerId] })).status).toBe(200);
  });

  beforeEach(async () => {
    await prisma.systemSettings.update({
      where: { id: originalSettings.id },
      data: { passingGrade: 60, maxEvaluationWeight: 100, riskEnabled: true, riskMinGradedWeightPct: 20, riskMaxCreditsReference: 30 },
    });
  });

  afterAll(async () => {
    if (!server) return;
    await new Promise((resolve) => server.close(resolve));
    await prisma.systemSettings.update({
      where: { id: originalSettings.id },
      data: {
        passingGrade: originalSettings.passingGrade, maxEvaluationWeight: originalSettings.maxEvaluationWeight,
        riskEnabled: originalSettings.riskEnabled, riskMinGradedWeightPct: originalSettings.riskMinGradedWeightPct,
        riskMediumThreshold: originalSettings.riskMediumThreshold, riskHighThreshold: originalSettings.riskHighThreshold,
        riskMaxCreditsReference: originalSettings.riskMaxCreditsReference,
      },
    });
    const inPeriods = { academicPeriodId: { in: created.periods } };
    const byUser = { userId: { in: created.users } };
    await prisma.riskCommitmentUpdate.deleteMany({ where: { commitment: { alert: inPeriods } } });
    await prisma.riskCommitment.deleteMany({ where: { alert: inPeriods } });
    await prisma.riskInterventionCause.deleteMany({ where: { intervention: { alert: inPeriods } } });
    await prisma.riskIntervention.deleteMany({ where: { alert: inPeriods } });
    await prisma.riskAlertEvent.deleteMany({ where: { alert: inPeriods } });
    // Items the catalogs test creates (also those left by earlier runs, now unreferenced).
    await prisma.riskCatalogItem.deleteMany({
      where: { isSystem: false, code: { startsWith: "T_" }, label: "Causa de prueba", interventionCauses: { none: {} } },
    });
    await prisma.attendanceRecord.deleteMany({ where: { session: { group: inPeriods } } });
    await prisma.attendanceSession.deleteMany({ where: { group: inPeriods } });
    await prisma.riskAlert.deleteMany({ where: inPeriods });
    await prisma.riskAssessment.deleteMany({ where: inPeriods });
    await prisma.academicRecord.deleteMany({ where: inPeriods });
    await prisma.grade.deleteMany({ where: { evaluation: { group: inPeriods } } });
    await prisma.evaluation.deleteMany({ where: { group: inPeriods } });
    await prisma.enrollmentSubject.deleteMany({ where: { group: inPeriods } });
    await prisma.enrollment.deleteMany({ where: inPeriods });
    await prisma.group.deleteMany({ where: inPeriods });
    await prisma.academicPeriod.deleteMany({ where: { id: { in: created.periods } } });
    await prisma.subject.deleteMany({ where: { id: { in: created.subjects } } });
    await prisma.notification.deleteMany({ where: byUser });
    await prisma.auditLog.deleteMany({ where: { performedBy: { in: created.users } } });
    await prisma.coordinatorCareer.deleteMany({ where: byUser });
    await prisma.student.deleteMany({ where: byUser });
    await prisma.teacher.deleteMany({ where: byUser });
    await prisma.career.deleteMany({ where: { id: { in: [careerId, otherCareerId] } } });
    await prisma.userRole.deleteMany({ where: byUser });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
  });

  describe("final-grade rule", () => {
    it("normalizes by max_score and reads the passing grade from the settings", async () => {
      const c = await course([40, 60], 2, { maxScore: 50 });
      for (const s of c.students) await grade(s.id, c.e[0], 40);
      await grade(c.students[0].id, c.e[1], 30); // 80*.4 + 60*.6 = 68
      await prisma.systemSettings.update({ where: { id: originalSettings.id }, data: { passingGrade: 70 } });
      await grade(c.students[1].id, c.e[1], 30);
      const records = await prisma.academicRecord.findMany({ where: { groupId: c.group.id } });
      const of = (id: string) => records.find((r) => r.studentId === id)!;
      expect(Number(of(c.students[0].id).finalGrade)).toBe(68);
      expect(of(c.students[0].id).passed).toBe(true);
      expect(of(c.students[1].id).passed).toBe(false);
    });

    it("bounds the score by max_score, in single and bulk, and protects max_score", async () => {
      const c = await course([100], 2, { maxScore: 20 });
      const tooHigh = { studentId: c.s.id, evaluationId: c.e[0], score: 20.01 };
      expect(await call(teacher, "POST", "/grades", tooHigh)).toMatchObject({ status: 400, body: { error: expect.stringContaining("supera la puntuación máxima") } });
      const bulk = await call(teacher, "POST", "/grades/bulk", { grades: [{ ...tooHigh, studentId: c.students[1].id, score: 10 }, tooHigh] });
      expect(bulk.status).toBe(400);
      expect(await prisma.grade.count({ where: { evaluationId: c.e[0] } })).toBe(0);
      expect((await call(teacher, "POST", "/grades", { ...tooHigh, evaluationId: crypto.randomUUID(), score: 1 })).status).toBe(404);
      await grade(c.s.id, c.e[0], 15);
      expect((await call(teacher, "PATCH", `/evaluations/${c.e[0]}`, { maxScore: 10 })).status).toBe(400);
    });
  });

  describe("1.0 → 2.0", () => {
    it("a single grade creates an explained assessment and replaces the previous one", async () => {
      const c = await course([30, 70]);
      await grade(c.s.id, c.e[0], 45);
      await grade(c.s.id, c.e[0], 50);
      const rows = await prisma.riskAssessment.findMany({ where: { studentId: c.s.id }, orderBy: { computedAt: "asc" } });
      expect(rows.map((r) => r.isLatest)).toEqual([false, true]);
      expect(Number(rows[1].gradedWeightPct)).toBe(30);
      expect(Number(rows[1].requiredAvgRemaining)).toBeCloseTo((6000 - 1500) / 70, 1);
      expect(Object.keys(rows[1].features as object)).toHaveLength(16);
      expect(rows[1].configVersionId).not.toBeNull();
      expect(Number(rows[1].riskIndex)).toBe(20); // AVG 50 < 60 → 20 points
      expect((rows[1].triggeredCriteria as { code: string }[]).map((t) => t.code)).toEqual(["AVG_LT_60"]);
      expect((rows[1].factors as { text: string }[]).at(-1)!.text).toBe("Necesita 65 en el 70 % restante");
      expect(rows[1].method).toBe("RULES");
    });

    it("bulk save evaluates every student once and keeps gradedAt of unchanged grades", async () => {
      const c = await course([30, 70], 3);
      const grades = c.students.map((s, i) => ({ studentId: s.id, evaluationId: c.e[0], score: 30 * i }));
      expect((await call(teacher, "POST", "/grades/bulk", { grades })).status).toBe(200);
      await assessment.drain();
      expect(await prisma.riskAssessment.count({ where: { groupId: c.group.id, isLatest: true } })).toBe(3);
      const before = await prisma.grade.findMany({ where: { evaluationId: c.e[0] }, orderBy: { studentId: "asc" } });
      await call(teacher, "POST", "/grades/bulk", { grades: grades.map((g, i) => (i === 0 ? { ...g, score: 5 } : g)) });
      await assessment.drain();
      const after = await prisma.grade.findMany({ where: { evaluationId: c.e[0] }, orderBy: { studentId: "asc" } });
      const changed = after.filter((g, i) => g.gradedAt.getTime() !== before[i].gradedAt.getTime());
      expect(changed.map((g) => g.studentId)).toEqual([c.students[0].id]);
    });

    it("the grade is saved even when SATA fails", async () => {
      const c = await course([50, 50]);
      const spy = vi.spyOn(alerts, "receiveAssessments").mockRejectedValue(new Error("boom"));
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const r = await grade(c.s.id, c.e[0], 10);
      spy.mockRestore();
      log.mockRestore();
      expect(r.status).toBe(200);
      expect(await prisma.grade.count({ where: { studentId: c.s.id } })).toBe(1);
      // Nothing half-done: the assessment was rolled back with the alert…
      expect(await prisma.riskAssessment.count({ where: { studentId: c.s.id } })).toBe(0);
      // …so the next event still opens it.
      await assessment.assessEnrollment(c.s.id, c.group.id);
      expect((await alertOf(c.s.id))!.status).toBe("OPEN");
    });

    it("concurrent evaluations leave one current row and one alert", async () => {
      const c = await course([50, 50]);
      await prisma.grade.create({ data: { studentId: c.s.id, evaluationId: c.e[0], score: 10, gradedBy: teacher.id } });
      await Promise.all(Array.from({ length: 8 }, () => assessment.assessEnrollment(c.s.id, c.group.id)));
      expect(await prisma.riskAssessment.count({ where: { studentId: c.s.id } })).toBe(8);
      expect(await prisma.riskAssessment.count({ where: { studentId: c.s.id, isLatest: true } })).toBe(1);
      expect(await prisma.riskAlert.count({ where: { studentId: c.s.id } })).toBe(1);
      expect(await auditOf((await alertOf(c.s.id))!.id)).toHaveLength(1);
    });

    it("R1, R2 and R4: disabled, closed, dropped or little evidence", async () => {
      const c = await course([10, 90]);
      await prisma.systemSettings.update({ where: { id: originalSettings.id }, data: { riskEnabled: false } });
      await grade(c.s.id, c.e[0], 0);
      expect(await prisma.riskAssessment.count({ where: { studentId: c.s.id } })).toBe(0);
      await prisma.systemSettings.update({ where: { id: originalSettings.id }, data: { riskEnabled: true } });
      await grade(c.s.id, c.e[0], 0);
      const row = await prisma.riskAssessment.findFirstOrThrow({ where: { studentId: c.s.id } });
      expect(row.sufficientEvidence).toBe(false);
      expect(await alertOf(c.s.id)).toBeNull();
      await prisma.enrollmentSubject.updateMany({ where: { groupId: c.group.id }, data: { status: "DROPPED" } });
      expect((await assessment.assessEnrollment(c.s.id, c.group.id)).evaluated).toBe(0);
      await prisma.enrollmentSubject.updateMany({ where: { groupId: c.group.id }, data: { status: "ENROLLED" } });
      await prisma.academicPeriod.update({ where: { id: c.period.id }, data: { status: "CLOSED" } });
      expect((await assessment.assessEnrollment(c.s.id, c.group.id)).evaluated).toBe(0);
    });

    it("CE2 reevaluates a period in the background and reports a summary", async () => {
      const c = await course([50, 50], 3);
      await prisma.grade.createMany({ data: c.students.map((s, i) => ({ studentId: s.id, evaluationId: c.e[0], score: i * 45, gradedBy: teacher.id })) });
      const q = `academicPeriodId=${c.period.id}`;
      expect((await call(admin, "GET", `/early-warning/reassess/preview?${q}`)).body).toEqual({ enrollments: 3 });
      expect((await call(admin, "GET", `/early-warning/reassess/preview?${q}&careerId=${otherCareerId}`)).body).toEqual({ enrollments: 0 });
      const started = await call(admin, "POST", "/early-warning/reassess", { academicPeriodId: c.period.id });
      expect(started.status).toBe(202);
      let job = started.body;
      while (job.status === "RUNNING") job = (await call(admin, "GET", `/early-warning/reassess/${job.id}`)).body;
      expect(job).toMatchObject({ status: "DONE", total: 3, processed: 3, summary: { evaluated: 3, severityChanges: 3, failed: 0 } });
      expect(job.summary.alertsOpened).toBe(await prisma.riskAlert.count({ where: { academicPeriodId: c.period.id } }));
      await prisma.academicPeriod.update({ where: { id: c.period.id }, data: { status: "CLOSED" } });
      expect((await call(admin, "POST", "/early-warning/reassess", { academicPeriodId: c.period.id })).status).toBe(400);
    });
  });

  describe("3.0, 4.0 and 6.0", () => {
    it("T1: opens once, notifies the teacher and only the coordinators of the career", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const alert = (await alertOf(c.s.id))!;
      expect(alert).toMatchObject({ status: "OPEN", assignedTo: null });
      expect(await severityOf(c.s.id)).toBe("CRITICO");
      // Crítico: 2 days to respond
      expect(alert.responseDueAt!.getTime() - alert.openedAt.getTime()).toBeCloseTo(2 * 86_400_000, -4);
      expect(await auditOf(alert.id)).toMatchObject([{ action: "STATUS_CHANGE", transition: "T1", by: null, reasonCode: "GRADE_UNREACHABLE" }]);
      expect(await prisma.riskAlertEvent.count({ where: { alertId: alert.id } })).toBe(1);
      const sent = await prisma.notification.findMany({ where: { type: "RISK_ALERT", relatedEntityId: { in: [alert.id, c.group.id] } } });
      expect(sent.map((n) => [n.userId, n.relatedEntity]).sort()).toEqual([[coordinator.id, "risk_alert"], [teacher.id, "group"]].sort());
      await grade(c.s.id, c.e[0], 6);
      expect(await prisma.riskAlert.count({ where: { studentId: c.s.id } })).toBe(1);
      const latest = await prisma.riskAssessment.findFirstOrThrow({ where: { studentId: c.s.id, isLatest: true } });
      expect((await alertOf(c.s.id))!.lastAssessmentId).toBe(latest.id);
    });

    it("T2, T3, T5, T8 and T7: acknowledge, intervene, resolve, reopen and expire on close", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const { id } = (await alertOf(c.s.id))!;
      const url = `/early-warning/alerts/${id}`;
      expect((await call(coordinator, "PATCH", `${url}/acknowledge`, {})).body).toMatchObject({ status: "ACKNOWLEDGED", assignee: { id: coordinator.id } });
      expect((await call(coordinator, "PATCH", `${url}/acknowledge`, {})).status).toBe(409);

      const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      expect((await call(coordinator, "POST", `${url}/interventions`, intervention({ performedOn: future }))).status).toBe(400);
      expect((await call(coordinator, "POST", `${url}/interventions`, intervention({ typeId: item("INTERVENTION_TYPE", "OTHER"), notes: "corto" }))).status).toBe(400);
      expect((await call(coordinator, "POST", `${url}/interventions`, intervention({ typeId: item("RESOLVE_REASON", "OTHER") }))).status).toBe(400);
      const done = await call(coordinator, "POST", `${url}/interventions`, intervention());
      expect(done).toMatchObject({ status: 201, body: { status: "IN_INTERVENTION", interventions: [{ type: { code: "TUTORING" } }], actions: { dismiss: { allowed: false, reason: "No se puede descartar: tiene intervenciones" } } } });
      expect((await call(coordinator, "POST", `${url}/interventions`, intervention())).body.interventions).toHaveLength(2);
      expect((await call(coordinator, "PATCH", `${url}/dismiss`, dismissBody())).status).toBe(409);
      expect((await call(coordinator, "PATCH", `${url}/resolve`, {})).status).toBe(400);
      expect((await call(coordinator, "PATCH", `${url}/resolve`, resolveBody("OTHER", "corta"))).status).toBe(400);
      expect((await call(coordinator, "PATCH", `${url}/resolve`, resolveBody("PERFORMANCE_IMPROVED"))).body.status).toBe("RESOLVED");

      // Down to MEDIUM or LOW and up to HIGH again → T8
      await grade(c.s.id, c.e[0], 100);
      await grade(c.s.id, c.e[0], 5);
      expect(await alertOf(c.s.id)).toMatchObject({ id, status: "OPEN", assignedTo: null, resolutionNote: null, resolvedAt: null });

      await grade(c.s.id, c.e[1], 10);
      await call(admin, "PATCH", `/academic-periods/${c.period.id}/start-grading`);
      const close = await call(admin, "POST", `/academic-periods/${c.period.id}/close`, {});
      expect(close).toMatchObject({ status: 200, body: { expiredAlerts: 1 } });
      expect(await alertOf(c.s.id)).toMatchObject({ status: "EXPIRED", outcomePassed: false });
      expect((await auditOf(id)).map((a) => a.transition)).toEqual(["T1", "T2", "T3", "T5", "T8", "T7"]);
      expect((await call(coordinator, "PATCH", `${url}/resolve`, resolveBody())).status).toBe(409);
      // Repeating the hook changes nothing.
      expect((await call(admin, "POST", `/early-warning/periods/${c.period.id}/expire-alerts`)).body).toEqual({ expiredAlerts: 0 });
      // SATA never touches the student.
      expect((await prisma.student.findUniqueOrThrow({ where: { id: c.s.id } })).academicStatus).toBe("ACTIVE");
    });

    it("T4, automatic T5 and T10 with the outcome", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const { id } = (await alertOf(c.s.id))!;
      const r = await call(coordinator, "POST", `/early-warning/alerts/${id}/interventions`, intervention({ typeId: item("INTERVENTION_TYPE", "MEETING"), performedOn: "2026-01-01" }));
      expect(r.body).toMatchObject({ status: "IN_INTERVENTION", assignee: { id: coordinator.id } });
      await grade(c.s.id, c.e[0], 100);
      expect(await alertOf(c.s.id)).toMatchObject({ status: "RESOLVED", resolutionNote: expect.stringContaining("automáticamente") });
      expect(await severityOf(c.s.id)).toBe("BAJO");
      await grade(c.s.id, c.e[1], 90);
      await call(admin, "PATCH", `/academic-periods/${c.period.id}/start-grading`);
      expect((await call(admin, "POST", `/academic-periods/${c.period.id}/close`, {})).body.expiredAlerts).toBe(0);
      expect(await alertOf(c.s.id)).toMatchObject({ status: "RESOLVED", outcomePassed: true });
      expect((await auditOf(id)).map((a) => a.transition)).toEqual(["T1", "T4", "T5"]);
    });

    it("T6 and T9: dismiss and reopen", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const { id } = (await alertOf(c.s.id))!;
      expect((await call(coordinator, "PATCH", `/early-warning/alerts/${id}/dismiss`, dismissBody())).body.status).toBe("DISMISSED");
      await grade(c.s.id, c.e[0], 100);
      expect((await alertOf(c.s.id))!.status).toBe("DISMISSED");
      await grade(c.s.id, c.e[0], 5);
      expect((await auditOf(id)).map((a) => a.transition)).toEqual(["T1", "T6", "T9"]);
    });

    it("the close succeeds when SATA fails, and the administrator can repeat the hook", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      await grade(c.s.id, c.e[1], 5);
      await call(admin, "PATCH", `/academic-periods/${c.period.id}/start-grading`);
      const spy = vi.spyOn(alerts, "receivePeriodResults").mockRejectedValueOnce(new Error("boom"));
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const close = await call(admin, "POST", `/academic-periods/${c.period.id}/close`, {});
      spy.mockRestore();
      log.mockRestore();
      expect(close).toMatchObject({ status: 200, body: { expiredAlerts: null } });
      expect((await call(admin, "POST", `/early-warning/periods/${c.period.id}/expire-alerts`)).body).toEqual({ expiredAlerts: 1 });
    });
  });

  describe("5.0 and access control", () => {
    it("lists only the careers of the coordinator, HIGH and most probable first", async () => {
      const mine = await course([50, 50], 3);
      const theirs = await course([50, 50], 1, { career: otherCareerId });
      await grade(mine.students[0].id, mine.e[0], 15);
      await grade(mine.students[1].id, mine.e[0], 5);
      await grade(mine.students[2].id, mine.e[0], 25);
      await grade(theirs.s.id, theirs.e[0], 5);
      const q = `status=ALL&academicPeriodId=${mine.period.id}`;
      const list = (await call(coordinator, "GET", `/early-warning/alerts?${q}`)).body;
      expect(list.total).toBe(3);
      expect(list.careers.map((c: { id: string }) => c.id)).toEqual([careerId]);
      // Most severe first, then the highest index.
      const keys = list.items.map((a: { severity: { rank: number }; score: number }) => a.severity.rank * 1000 + a.score);
      expect(keys).toEqual([...keys].sort((a, b) => b - a));
      expect(list.items[0].severity.code).toBe("CRITICO");
      expect(list.items[2]).toMatchObject({ severity: { code: "ALTO" }, riskIndex: 50, probability: null });
      const critical = (await call(coordinator, "GET", `/early-warning/alerts?${q}&severity=CRITICO`)).body;
      expect(critical.total).toBe(2);
      const code = mine.students[1].studentCode;
      expect((await call(coordinator, "GET", `/early-warning/alerts?${q}&search=${code}`)).body.items[0].student.code).toBe(code);
      expect((await call(coordinator, "GET", `/early-warning/alerts?academicPeriodId=${theirs.period.id}`)).body.total).toBe(0);
      expect((await call(coordinator, "GET", `/early-warning/alerts?careerId=${otherCareerId}`)).status).toBe(403);
      expect((await call(admin, "GET", `/early-warning/alerts?academicPeriodId=${theirs.period.id}`)).body.total).toBe(1);
    });

    it("OC3: role × resource matrix", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const { id } = (await alertOf(c.s.id))!;
      const a = `/early-warning/alerts/${id}`;
      const note = { ...resolveBody(), ...intervention({ performedOn: "2026-01-01" }) };
      const matrix: [string, string, unknown, Record<string, number>][] = [
        ["GET", "/early-warning/alerts", undefined, { admin: 200, coordinator: 200, otherCoordinator: 200, teacher: 403, student: 403 }],
        ["GET", a, undefined, { admin: 200, coordinator: 200, otherCoordinator: 403, teacher: 403, student: 403 }],
        ["PATCH", `${a}/acknowledge`, {}, { admin: 403, otherCoordinator: 403, teacher: 403, student: 403 }],
        ["PATCH", `${a}/resolve`, note, { admin: 403, otherCoordinator: 403, teacher: 403, student: 403 }],
        ["PATCH", `${a}/dismiss`, note, { admin: 403, otherCoordinator: 403, teacher: 403, student: 403 }],
        ["POST", `${a}/interventions`, note, { admin: 403, otherCoordinator: 403, teacher: 403, student: 403 }],
        ["GET", `/early-warning/groups/${c.group.id}/risk`, undefined, { admin: 200, coordinator: 403, teacher: 200, otherTeacher: 403, student: 403 }],
        ["POST", "/early-warning/reassess", { academicPeriodId: crypto.randomUUID() }, { admin: 404, coordinator: 403, teacher: 403, student: 403 }],
        ["GET", `/early-warning/reassess/preview?academicPeriodId=${c.period.id}`, undefined, { admin: 200, coordinator: 403, teacher: 403, student: 403 }],
        ["GET", "/early-warning/models", undefined, { admin: 200, coordinator: 403, teacher: 403, student: 403 }],
        ["POST", "/early-warning/models/train", {}, { admin: 400, coordinator: 403, teacher: 403, student: 403 }],
        ["POST", `/early-warning/models/${crypto.randomUUID()}/activate`, {}, { admin: 404, coordinator: 403, teacher: 403, student: 403 }],
        ["POST", `/early-warning/models/${crypto.randomUUID()}/deactivate`, {}, { admin: 404, coordinator: 403, teacher: 403, student: 403 }],
        ["POST", `/early-warning/periods/${c.period.id}/expire-alerts`, {}, { admin: 400, coordinator: 403, teacher: 403, student: 403 }],
        ["GET", "/early-warning/coordinators", undefined, { admin: 200, coordinator: 403, teacher: 403, student: 403 }],
        ["PUT", `/early-warning/coordinators/${coordinator.id}/careers`, { careerIds: [otherCareerId] }, { coordinator: 403, teacher: 403, student: 403 }],
        ["GET", "/early-warning/config", undefined, { admin: 200, coordinator: 200, teacher: 403, student: 403 }],
        ["PUT", "/early-warning/config", {}, { admin: 400, coordinator: 403, teacher: 403, student: 403 }],
        ["POST", "/early-warning/config/simulate", {}, { admin: 400, coordinator: 403, teacher: 403, student: 403 }],
        ["GET", "/early-warning/catalogs", undefined, { admin: 200, coordinator: 200, teacher: 403, student: 403 }],
        ["POST", "/early-warning/catalogs/items", {}, { admin: 400, coordinator: 403, teacher: 403, student: 403 }],
        ["GET", "/early-warning/reports/effectiveness", undefined, { admin: 200, coordinator: 200, teacher: 403, student: 403 }],
        ["POST", "/early-warning/daily-job/run", {}, { coordinator: 403, teacher: 403, student: 403 }],
        ["GET", `/attendance/groups/${c.group.id}`, undefined, { admin: 200, coordinator: 403, teacher: 200, otherTeacher: 403, student: 403 }],
        // A coordinator is not a teacher nor an administrator
        ["POST", "/grades", { studentId: c.s.id, evaluationId: c.e[0], score: 1 }, { coordinator: 403 }],
        ["PATCH", "/configuracion", {}, { coordinator: 403 }],
        ["GET", "/users", undefined, { coordinator: 403 }],
      ];
      const users: Record<string, U> = { admin, coordinator, otherCoordinator, teacher, otherTeacher, student: studentUser };
      for (const [method, path, body, expected] of matrix) {
        expect((await call(null, method, path, body)).status, `anonymous ${method} ${path}`).toBe(401);
        for (const [who, status] of Object.entries(expected)) {
          expect((await call(users[who], method, path, body)).status, `${who} ${method} ${path}`).toBe(status);
        }
      }
      expect((await alertOf(c.s.id))!.status).toBe("OPEN");
      expect((await call(coordinator, "GET", "/early-warning/alerts/not-a-uuid")).status).toBe(400);
    });

    it("losing the career removes access at once, even with a valid token", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const { id } = (await alertOf(c.s.id))!;
      await call(admin, "PUT", `/early-warning/coordinators/${coordinator.id}/careers`, { careerIds: [] });
      expect((await call(coordinator, "GET", `/early-warning/alerts/${id}`)).status).toBe(403);
      expect((await call(coordinator, "PATCH", `/early-warning/alerts/${id}/acknowledge`, {})).status).toBe(403);
      await call(admin, "PUT", `/early-warning/coordinators/${coordinator.id}/careers`, { careerIds: [careerId] });
      expect((await call(coordinator, "GET", `/early-warning/alerts/${id}`)).status).toBe(200);
    });

    it("the teacher sees the whole group, without model internals", async () => {
      const c = await course([50, 50], 2);
      await grade(c.s.id, c.e[0], 5);
      const r = (await call(teacher, "GET", `/early-warning/groups/${c.group.id}/risk`)).body;
      expect(r).toMatchObject({ riskEnabled: true, minGradedWeightPct: 20 });
      expect(r.students[0]).toMatchObject({ studentId: c.s.id, assessment: { severity: { code: "CRITICO" } } });
      expect(r.students[1].assessment).toBeNull();
      expect(r.students[0].assessment).not.toHaveProperty("features");
      expect(r.students[0].assessment).not.toHaveProperty("modelContributions");
    });
  });

  describe("8.0", () => {
    const patch = (body: object) => call(admin, "PATCH", "/configuracion", body);
    it("validates the parameters against the stored ones and audits the change", async () => {
      // The risk parameters moved to P-06 (PUT /early-warning/config).
      await prisma.systemSettings.update({ where: { id: originalSettings.id }, data: { riskMinGradedWeightPct: 30 } });
      expect((await patch({ passingGrade: 85 })).body.error).toBe("Con nota mínima 85 la evidencia mínima de SATA (30 %) no puede superar 15 %");
      expect((await patch({ passingGrade: 70 })).status).toBe(200);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { entityType: "system_settings", performedBy: admin.id }, orderBy: { createdAt: "desc" } });
      expect(log.newValues).toEqual({ passingGrade: 70 });
      await prisma.systemSettings.update({ where: { id: originalSettings.id }, data: { riskEnabled: false } });
      expect((await patch({ passingGrade: 85 })).status).toBe(200);
    });

    it("hides the risk parameters from students", async () => {
      expect(Object.keys((await call(studentUser, "GET", "/configuracion")).body).filter((k) => k.startsWith("risk"))).toEqual([]);
      expect((await call(teacher, "GET", "/configuracion")).body).toHaveProperty("riskEnabled");
    });

    it("assigns careers only to coordinators, and users cannot be converted", async () => {
      expect((await call(admin, "PUT", `/early-warning/coordinators/${teacher.id}/careers`, { careerIds: [careerId] })).status).toBe(400);
      expect((await call(admin, "PUT", `/early-warning/coordinators/${coordinator.id}/careers`, { careerIds: [crypto.randomUUID()] })).status).toBe(404);
      expect((await call(admin, "PATCH", `/users/${teacher.id}`, { userType: "COORDINATOR" })).status).toBe(400);
      expect((await call(admin, "PATCH", `/users/${coordinator.id}`, { userType: "ADMIN" })).status).toBe(400);
      const email = `${next()}@sata.test`;
      const r = await call(admin, "POST", "/users", { userType: "COORDINATOR", firstName: "N", lastName: "C", email, password: "secret1" });
      expect(r.status).toBe(201);
      created.users.push(r.body.id);
      const listed = (await call(admin, "GET", "/early-warning/coordinators")).body.coordinators;
      expect(listed.find((x: { id: string }) => x.id === r.body.id)).toMatchObject({ careers: [] });
    });
  });

  describe("7.0", () => {
    const CODES = ["GW", "AVG", "TREND", "MISS", "ATT", "PRE", "GPA", "FAILS", "LOAD", "DROPS", "REQ"];
    /** Only the intercept matters, so p is known: σ(intercept). */
    async function version(intercept: number, auc: number) {
      const last = await prisma.riskModel.aggregate({ _max: { version: true } });
      const cut = { auc: { model: auc, rules: 0.8, average: 0.75 } };
      return prisma.riskModel.create({
        data: {
          version: (last._max.version ?? 0) + 1, trainedBy: admin.id, trainingPeriods: [],
          featureSpec: Object.fromEntries(CODES.map((c) => [c, { mean: 0, std: 1 }])),
          coefficients: { intercept, ...Object.fromEntries(CODES.map((c) => [c, 0])) },
          metrics: { cuts: { 30: cut, 50: cut, 70: cut }, falseNegativeGap: 0.02 },
        },
      });
    }

    it("R6: the gate, activation, evaluation with the model and back to the rules", async () => {
      const wasActive = await prisma.riskModel.findFirst({ where: { isActive: true } });
      const worse = await version(0, 0.79);
      const first = await version(2, 0.9);
      const second = await version(-3, 0.9);
      const url = "/early-warning/models";
      try {
        expect(await call(admin, "POST", `${url}/${worse.id}/activate`)).toMatchObject({ status: 409, body: { error: expect.stringContaining("no supera") } });
        expect((await call(admin, "POST", `${url}/${first.id}/activate`)).body).toMatchObject({ isActive: true });
        const c = await course([50, 50]);
        await grade(c.s.id, c.e[0], 75);
        const latest = () => latestOf(c.s.id);
        expect(await latest()).toMatchObject({ method: "MODEL", modelId: first.id, severity: { code: "CRITICO" } });
        expect(Number((await latest()).probability)).toBeCloseTo(0.8808, 4);

        // A single active version
        expect((await call(admin, "POST", `${url}/${second.id}/activate`)).status).toBe(200);
        expect((await prisma.riskModel.findMany({ where: { isActive: true } })).map((m) => m.id)).toEqual([second.id]);
        await grade(c.s.id, c.e[0], 75);
        expect(await latest()).toMatchObject({ modelId: second.id, severity: { code: "BAJO" } });
        expect((await alertOf(c.s.id))!.status).toBe("RESOLVED");

        expect((await call(admin, "POST", `${url}/${second.id}/deactivate`)).body.isActive).toBe(false);
        await grade(c.s.id, c.e[0], 75);
        expect(await latest()).toMatchObject({ method: "RULES", modelId: null });
        expect(await prisma.auditLog.count({ where: { entityType: "risk_model", performedBy: admin.id } })).toBe(3);
      } finally {
        const ids = [worse.id, first.id, second.id];
        await prisma.riskAssessment.updateMany({ where: { modelId: { in: ids } }, data: { modelId: null } });
        await prisma.riskModel.deleteMany({ where: { id: { in: ids } } });
        if (wasActive) await prisma.riskModel.update({ where: { id: wasActive.id }, data: { isActive: true } });
      }
    });

    it("rejects periods that cannot train a model", async () => {
      const [a, b] = [await course([100]), await course([100])];
      const train = (trainingPeriodIds: string[], testPeriodId: string) =>
        call(admin, "POST", "/early-warning/models/train", { trainingPeriodIds, testPeriodId });
      expect((await train([a.period.id], a.period.id)).status).toBe(400);
      expect((await train([a.period.id], crypto.randomUUID())).status).toBe(404);
      expect((await train([a.period.id], b.period.id)).body.error).toContain("períodos cerrados");
      await prisma.academicPeriod.updateMany({ where: { id: { in: [a.period.id, b.period.id] } }, data: { status: "CLOSED" } });
      expect((await train([a.period.id], b.period.id)).body.error).toContain("posterior");
      await prisma.academicPeriod.update({ where: { id: b.period.id }, data: { startDate: new Date("2031-01-01") } });
      expect((await train([a.period.id], b.period.id)).body.error).toContain("suficientes");
    });
  });

  describe("feedback changes (FB-1, FB-2, FB-3, follow-up)", () => {
    // Config changes are global: every test that saves restores the defaults.
    const draft = async () => {
      const { config } = (await call(admin, "GET", "/early-warning/config")).body;
      return config as { parameters: Record<string, unknown>; levels: Record<string, unknown>[]; criteria: Record<string, unknown>[] };
    };
    const restore = async () => {
      const { defaults } = (await call(admin, "GET", "/early-warning/config")).body;
      const r = await call(admin, "PUT", "/early-warning/config", {
        parameters: { enabled: true, minGradedWeightPct: 20, maxCreditsReference: 30 },
        levels: defaults.levels,
        criteria: defaults.criteria,
      });
      expect(r.status).toBe(200);
    };
    const pastDay = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

    it("attendance: 5 absences force an Alto alert before any grade, and EXCUSED never counts", async () => {
      const c = await course([50, 50], 2);
      const [a, b] = c.students;
      for (let d = 10; d >= 6; d--) {
        const r = await call(teacher, "PUT", `/attendance/groups/${c.group.id}/sessions`, {
          sessionDate: pastDay(d),
          records: [{ studentId: a.id, status: "ABSENT" }, { studentId: b.id, status: "EXCUSED" }],
        });
        expect(r.status).toBe(200);
      }
      await assessment.drain();
      const latest = await latestOf(a.id);
      expect(latest).toMatchObject({ sufficientEvidence: false, forcedAlert: true, severity: { code: "ALTO" } });
      expect(await alertOf(a.id)).toMatchObject({ status: "OPEN" });
      expect(await alertOf(b.id)).toBeNull();
      expect((await call(otherTeacher, "PUT", `/attendance/groups/${c.group.id}/sessions`, { sessionDate: pastDay(1), records: [{ studentId: a.id, status: "PRESENT" }] })).status).toBe(403);
      expect((await call(teacher, "PUT", `/attendance/groups/${c.group.id}/sessions`, { sessionDate: "2099-01-01", records: [{ studentId: a.id, status: "PRESENT" }] })).status).toBe(400);
    });

    it("attendance CSV import is all or nothing", async () => {
      const c = await course([100], 1);
      const code = c.s.studentCode;
      const bad = await call(teacher, "POST", `/attendance/groups/${c.group.id}/import`, { csv: `${code},${pastDay(3)},P\nNOPE,${pastDay(3)},A` });
      expect(bad.status).toBe(400);
      expect(await prisma.attendanceSession.count({ where: { groupId: c.group.id } })).toBe(0);
      const ok = await call(teacher, "POST", `/attendance/groups/${c.group.id}/import`, { csv: `codigo,fecha,estado\n${code},${pastDay(3)},ausente\n${code},${pastDay(2)},tarde` });
      expect(ok.status).toBe(200);
      expect(await prisma.attendanceRecord.count({ where: { studentId: c.s.id } })).toBe(2);
      // Bodies above express.json's default 100 kB are accepted (the DTO allows 2 MB).
      const big = await call(teacher, "POST", `/attendance/groups/${c.group.id}/import`, { csv: `${code},${pastDay(4)},P` + "\n".repeat(300_000) });
      expect(big.status).toBe(200);
    });

    it("escalates and de-escalates an active alert, and records it", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 25); // AVG 25 → 30, REQ 95 → 20 = 50 → Alto
      expect(await severityOf(c.s.id)).toBe("ALTO");
      await grade(c.s.id, c.e[0], 5); // unreachable → Crítico
      const alert = (await alertOf(c.s.id))!;
      expect(await severityOf(c.s.id)).toBe("CRITICO");
      expect(alert.escalatedAt).not.toBeNull();
      await grade(c.s.id, c.e[0], 25);
      expect(await severityOf(c.s.id)).toBe("ALTO");
      const events = await prisma.riskAlertEvent.findMany({ where: { alertId: alert.id }, orderBy: { createdAt: "asc" } });
      expect(events.map((e) => e.reasonCode)).toEqual(["INDEX_THRESHOLD", "SEVERITY_INCREASED", "SEVERITY_DECREASED"]);
      const detail = (await call(coordinator, "GET", `/early-warning/alerts/${alert.id}`)).body;
      expect(detail.explanation).toMatchObject({ method: "RULES", riskIndex: 50 });
      expect(detail.timeline.length).toBeGreaterThanOrEqual(3);
    });

    it("commitments: history, COMMITMENTS_MET blocked while pending, cancelled on expiry", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const { id } = (await alertOf(c.s.id))!;
      const url = `/early-warning/alerts/${id}`;
      // An agreed plan needs the next follow-up date.
      expect((await call(coordinator, "POST", `${url}/interventions`, intervention({ outcomeId: item("INTERVENTION_OUTCOME", "PLAN_AGREED") }))).status).toBe(400);
      const commitment = (code: string) => ({ typeId: item("COMMITMENT_TYPE", code), responsible: "STUDENT", dueOn: pastDay(-7) });
      const r = await call(coordinator, "POST", `${url}/interventions`, intervention({
        outcomeId: item("INTERVENTION_OUTCOME", "PLAN_AGREED"),
        nextFollowUpOn: pastDay(-7),
        causeIds: [item("CAUSE_CATEGORY", "ACADEMIC_DIFFICULTY")],
        commitments: [commitment("ATTEND_TUTORING"), commitment("SUBMIT_PENDING_WORK")],
      }));
      expect(r.status).toBe(201);
      expect(r.body.commitments).toHaveLength(2);
      const [first, second] = r.body.commitments;
      expect((await call(coordinator, "PATCH", `${url}/resolve`, resolveBody("COMMITMENTS_MET"))).status).toBe(409);
      expect((await call(coordinator, "PATCH", `/early-warning/commitments/${first.id}`, { status: "MET" })).status).toBe(200);
      expect((await call(coordinator, "PATCH", `/early-warning/commitments/${first.id}`, { status: "PENDING" })).status).toBe(400);
      expect(await prisma.riskCommitmentUpdate.count({ where: { commitmentId: first.id } })).toBe(1);
      // The teacher never sees interventions, causes or commitments.
      const group = JSON.stringify((await call(teacher, "GET", `/early-warning/groups/${c.group.id}/risk`)).body);
      expect(group).not.toMatch(/intervention|commitment|cause/i);
      expect((await call(teacher, "GET", url)).status).toBe(403);

      await grade(c.s.id, c.e[1], 10);
      await call(admin, "PATCH", `/academic-periods/${c.period.id}/start-grading`);
      await call(admin, "POST", `/academic-periods/${c.period.id}/close`, {});
      expect((await prisma.riskCommitment.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("CANCELLED");
      expect((await prisma.riskCommitment.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("MET");
    });

    it("catalogs: OTHER requires a note, items in use or of the system cannot be deleted", async () => {
      const created = await call(admin, "POST", "/early-warning/catalogs/items", { catalog: "CAUSE_CATEGORY", code: `T_${next().toUpperCase()}`.slice(0, 30), label: "Causa de prueba" });
      expect(created.status).toBe(201);
      expect((await call(admin, "DELETE", `/early-warning/catalogs/items/${item("CAUSE_CATEGORY", "OTHER")}`)).status).toBe(409);
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const { id } = (await alertOf(c.s.id))!;
      expect((await call(coordinator, "POST", `/early-warning/alerts/${id}/interventions`, intervention({ causeIds: [created.body.id] }))).status).toBe(201);
      expect((await call(admin, "DELETE", `/early-warning/catalogs/items/${created.body.id}`)).status).toBe(409);
      expect((await call(coordinator, "PATCH", `/early-warning/alerts/${id}/resolve`, resolveBody("OTHER"))).status).toBe(400);
      expect((await call(coordinator, "PATCH", `/early-warning/alerts/${id}/resolve`, resolveBody("OTHER", "Explicación suficiente del cierre"))).status).toBe(200);
      expect(await prisma.riskAlertEvent.findFirst({ where: { alertId: id, reasonCode: "MANUAL_RESOLVE" } })).toMatchObject({ note: "Explicación suficiente del cierre" });
    });

    it("config: validation, versions stamped on assessments, audit, dry run without writes", async () => {
      try {
        const base = await draft();
        const bad = { ...base, levels: base.levels.map((l) => (l.code === "BAJO" ? { ...l, minIndex: 10 } : l)) };
        expect((await call(admin, "PUT", "/early-warning/config", bad)).body.error).toContain("empezar en 0");
        const noSystem = { ...base, criteria: base.criteria.filter((x) => x.code !== "REQ_UNREACHABLE") };
        expect((await call(admin, "PUT", "/early-warning/config", noSystem)).status).toBe(400);

        const c = await course([50, 50], 3);
        await prisma.grade.createMany({ data: c.students.map((st, i) => ({ studentId: st.id, evaluationId: c.e[0], score: [5, 25, 45][i], gradedBy: teacher.id })) });
        const rowsBefore = await prisma.riskAssessment.count();
        // Moderado opens alerts too: the dry run says one more alert would open.
        const draftConfig = { ...base, levels: base.levels.map((l) => (l.code === "MODERADO" ? { ...l, opensAlert: true, responseDays: 7 } : l)) };
        const sim = await call(admin, "POST", "/early-warning/config/simulate", { academicPeriodId: c.period.id, config: draftConfig });
        expect(sim.status).toBe(200);
        expect(sim.body).toMatchObject({ enrollments: 3, wouldOpen: 3 });
        expect(await prisma.riskAssessment.count()).toBe(rowsBefore);
        expect(await prisma.riskAlert.count({ where: { academicPeriodId: c.period.id } })).toBe(0);

        const saved = await call(admin, "PUT", "/early-warning/config", { ...draftConfig, reassessPeriodId: c.period.id });
        expect(saved.status).toBe(200);
        let job = saved.body.job;
        while (job?.status === "RUNNING") job = (await call(admin, "GET", `/early-warning/reassess/${job.id}`)).body;
        const row = await latestOf(c.students[2].id); // 45 → AVG_LT_50 only = 30
        expect(row.configVersionId).toBe(saved.body.version.id);
        expect(row.severity.code).toBe("MODERADO");
        expect(await prisma.riskAlert.count({ where: { academicPeriodId: c.period.id } })).toBe(3);
        expect(await prisma.auditLog.count({ where: { entityType: "risk_config", entityId: saved.body.version.id } })).toBe(1);
        expect((await call(coordinator, "GET", `/early-warning/config/versions/${saved.body.version.id}`)).status).toBe(200);
      } finally {
        await restore();
      }
    });

    it("a career override replaces the global criterion with the same code", async () => {
      try {
        const base = await draft();
        const global = base.criteria.find((x) => x.code === "AVG_LT_60")!;
        const { id: _id, ...copy } = global;
        const r = await call(admin, "PUT", "/early-warning/config", { ...base, criteria: [...base.criteria, { ...copy, careerId: otherCareerId, points: 60 }] });
        expect(r.status).toBe(200);
        const [mine, theirs] = [await course([50, 50]), await course([50, 50], 1, { career: otherCareerId })];
        await grade(mine.s.id, mine.e[0], 55);
        await grade(theirs.s.id, theirs.e[0], 55);
        expect(Number((await latestOf(mine.s.id)).riskIndex)).toBe(20);
        expect(Number((await latestOf(theirs.s.id)).riskIndex)).toBe(60);
      } finally {
        await restore();
      }
    });

    it("the daily job reassesses enrollments with work that became overdue", async () => {
      const c = await course([20, 80]);
      await grade(c.s.id, c.e[0], 90);
      await prisma.evaluation.update({ where: { id: c.e[1] }, data: { dueDate: new Date(Date.now() - 86_400_000) } });
      await prisma.systemSettings.update({ where: { id: originalSettings.id }, data: { riskLastDailyRunAt: new Date(Date.now() - 3 * 86_400_000) } });
      const r = await call(admin, "POST", "/early-warning/daily-job/run", {});
      expect(r.status).toBe(200);
      await assessment.drain();
      expect((await latestOf(c.s.id)).features).toMatchObject({ MISS: 1 });
    });

    it("effectiveness report and explanation endpoint", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const latest = await latestOf(c.s.id);
      const ex = await call(coordinator, "GET", `/early-warning/assessments/${latest.id}/explanation`);
      expect(ex.status).toBe(200);
      expect(ex.body.criteria.find((t: { code: string }) => t.code === "REQ_UNREACHABLE")).toMatchObject({ floorSeverity: "CRITICO", floorSeverityName: "Crítico" });
      expect((await call(teacher, "GET", `/early-warning/assessments/${latest.id}/explanation`)).status).toBe(200);
      expect((await call(otherTeacher, "GET", `/early-warning/assessments/${latest.id}/explanation`)).status).toBe(403);
      const rep = await call(coordinator, "GET", `/early-warning/reports/effectiveness?academicPeriodId=${c.period.id}`);
      expect(rep.status).toBe(200);
    });
  });

  it("database constraints back the invariants", async () => {
    const c = await course([50, 50]);
    await grade(c.s.id, c.e[0], 5);
    const row = await prisma.riskAssessment.findFirstOrThrow({ where: { studentId: c.s.id } });
    const { id: _id, ...copy } = row;
    const again = { ...copy, features: {}, factors: [], triggeredCriteria: [], modelContributions: undefined } as Prisma.RiskAssessmentUncheckedCreateInput;
    await expect(prisma.riskAssessment.create({ data: again })).rejects.toThrow();
    await expect(prisma.riskAssessment.create({ data: { ...again, isLatest: false, probability: 1.1 } })).rejects.toThrow();
    const alert = (await alertOf(c.s.id))!;
    const { id: _a, ...alertCopy } = alert;
    await expect(prisma.riskAlert.create({ data: alertCopy })).rejects.toThrow();
    await expect(prisma.riskAssessment.update({ where: { id: row.id }, data: { riskIndex: 101 } })).rejects.toThrow();
    await expect(prisma.riskAssessment.update({ where: { id: row.id }, data: { method: "MODEL", probability: null } })).rejects.toThrow();
  });
});

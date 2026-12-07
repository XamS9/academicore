/**
 * SATA integration tests — opt-in: npm run test:integration
 * Real PostgreSQL and the real Express app over HTTP.
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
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
    teacherId = (await prisma.teacher.create({ data: { userId: teacher.id, employeeCode: next() } })).id;
    await prisma.teacher.create({ data: { userId: otherTeacher.id, employeeCode: next() } });
    expect((await call(admin, "PUT", `/early-warning/coordinators/${coordinator.id}/careers`, { careerIds: [careerId] })).status).toBe(200);
    expect((await call(admin, "PUT", `/early-warning/coordinators/${otherCoordinator.id}/careers`, { careerIds: [otherCareerId] })).status).toBe(200);
  });

  beforeEach(async () => {
    await prisma.systemSettings.update({
      where: { id: originalSettings.id },
      data: { passingGrade: 60, maxEvaluationWeight: 100, riskEnabled: true, riskMinGradedWeightPct: 20, riskMediumThreshold: 0.35, riskHighThreshold: 0.6, riskMaxCreditsReference: 30 },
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
    await prisma.riskIntervention.deleteMany({ where: { alert: inPeriods } });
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
      expect(Object.keys(rows[1].features as object)).toHaveLength(11);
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
      expect(job).toMatchObject({ status: "DONE", total: 3, processed: 3, summary: { evaluated: 3, levelChanges: 3, failed: 0 } });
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
      expect(alert).toMatchObject({ status: "OPEN", level: "HIGH", assignedTo: null });
      expect(await auditOf(alert.id)).toMatchObject([{ action: "STATUS_CHANGE", transition: "T1", by: null }]);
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

      const intervention = { type: "TUTORING", performedOn: new Date().toISOString().slice(0, 10), notes: "Tutoría semanal con el monitor" };
      const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      expect((await call(coordinator, "POST", `${url}/interventions`, { ...intervention, performedOn: future })).status).toBe(400);
      expect((await call(coordinator, "POST", `${url}/interventions`, { ...intervention, notes: "corto     " })).status).toBe(400);
      const done = await call(coordinator, "POST", `${url}/interventions`, intervention);
      expect(done).toMatchObject({ status: 201, body: { status: "IN_INTERVENTION", interventions: [{ type: "TUTORING" }], actions: { dismiss: { allowed: false, reason: "No se puede descartar: tiene intervenciones" } } } });
      expect((await call(coordinator, "POST", `${url}/interventions`, intervention)).body.interventions).toHaveLength(2);
      expect((await call(coordinator, "PATCH", `${url}/dismiss`, { reason: "No corresponde al caso" })).status).toBe(409);
      expect((await call(coordinator, "PATCH", `${url}/resolve`, { note: "corta" })).status).toBe(400);
      expect((await call(coordinator, "PATCH", `${url}/resolve`, { note: "Mejoró tras dos tutorías" })).body.status).toBe("RESOLVED");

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
      expect((await call(coordinator, "PATCH", `${url}/resolve`, { note: "Demasiado tarde ya" })).status).toBe(409);
      // Repeating the hook changes nothing.
      expect((await call(admin, "POST", `/early-warning/periods/${c.period.id}/expire-alerts`)).body).toEqual({ expiredAlerts: 0 });
      // SATA never touches the student.
      expect((await prisma.student.findUniqueOrThrow({ where: { id: c.s.id } })).academicStatus).toBe("ACTIVE");
    });

    it("T4, automatic T5 and T10 with the outcome", async () => {
      const c = await course([50, 50]);
      await grade(c.s.id, c.e[0], 5);
      const { id } = (await alertOf(c.s.id))!;
      const r = await call(coordinator, "POST", `/early-warning/alerts/${id}/interventions`, { type: "MEETING", performedOn: "2026-01-01", notes: "Reunión con el estudiante" });
      expect(r.body).toMatchObject({ status: "IN_INTERVENTION", assignee: { id: coordinator.id } });
      await grade(c.s.id, c.e[0], 100);
      expect(await alertOf(c.s.id)).toMatchObject({ status: "RESOLVED", level: "LOW", resolutionNote: expect.stringContaining("automáticamente") });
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
      expect((await call(coordinator, "PATCH", `/early-warning/alerts/${id}/dismiss`, { reason: "Nota mal digitada" })).body.status).toBe("DISMISSED");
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
      const ps = list.items.map((a: { probability: number }) => a.probability);
      expect(ps).toEqual([...ps].sort((a, b) => b - a));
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
      const note = { note: "Nota de resolución", reason: "Motivo de descarte", type: "OTHER", performedOn: "2026-01-01", notes: "Detalle suficiente" };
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
      expect(r.students[0]).toMatchObject({ studentId: c.s.id, assessment: { level: "HIGH" } });
      expect(r.students[1].assessment).toBeNull();
      expect(r.students[0].assessment).not.toHaveProperty("features");
      expect(r.students[0].assessment).not.toHaveProperty("method");
    });
  });

  describe("8.0", () => {
    const patch = (body: object) => call(admin, "PATCH", "/configuracion", body);
    it("validates the parameters against the stored ones and audits the change", async () => {
      expect((await patch({ riskMediumThreshold: 0.6 })).status).toBe(400);
      expect((await patch({ riskHighThreshold: 0.35 })).status).toBe(400);
      expect((await patch({ riskHighThreshold: 1 })).status).toBe(400);
      expect((await patch({ riskMinGradedWeightPct: 41 })).body.error).toBe("Con nota mínima 60 la evidencia no puede superar 40 %");
      expect((await patch({ passingGrade: 85 })).status).toBe(400);
      expect((await patch({ riskMinGradedWeightPct: 25, riskHighThreshold: 0.7 })).status).toBe(200);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { entityType: "system_settings", performedBy: admin.id }, orderBy: { createdAt: "desc" } });
      expect(log.oldValues).toEqual({ riskMinGradedWeightPct: 20, riskHighThreshold: 0.6 });
      expect(log.newValues).toEqual({ riskMinGradedWeightPct: 25, riskHighThreshold: 0.7 });
      // With SATA off its parameters do not block the passing grade…
      expect((await patch({ riskEnabled: false })).status).toBe(200);
      expect((await patch({ passingGrade: 85 })).status).toBe(200);
      // …but they are checked again when it is turned on.
      expect((await patch({ riskEnabled: true })).status).toBe(400);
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
        const latest = () => prisma.riskAssessment.findFirstOrThrow({ where: { studentId: c.s.id, isLatest: true } });
        expect(await latest()).toMatchObject({ method: "MODEL", modelId: first.id, level: "HIGH" });
        expect(Number((await latest()).probability)).toBeCloseTo(0.8808, 4);

        // A single active version
        expect((await call(admin, "POST", `${url}/${second.id}/activate`)).status).toBe(200);
        expect((await prisma.riskModel.findMany({ where: { isActive: true } })).map((m) => m.id)).toEqual([second.id]);
        await grade(c.s.id, c.e[0], 75);
        expect(await latest()).toMatchObject({ modelId: second.id, level: "LOW" });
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

  it("database constraints back the invariants", async () => {
    const c = await course([50, 50]);
    await grade(c.s.id, c.e[0], 5);
    const row = await prisma.riskAssessment.findFirstOrThrow({ where: { studentId: c.s.id } });
    const { id: _id, ...copy } = row;
    const again = { ...copy, features: {}, factors: [] };
    await expect(prisma.riskAssessment.create({ data: again })).rejects.toThrow();
    await expect(prisma.riskAssessment.create({ data: { ...again, isLatest: false, probability: 1.1 } })).rejects.toThrow();
    const alert = (await alertOf(c.s.id))!;
    const { id: _a, ...alertCopy } = alert;
    await expect(prisma.riskAlert.create({ data: alertCopy })).rejects.toThrow();
    await expect(prisma.riskAlert.update({ where: { id: alert.id }, data: { resolutionNote: "corta" } })).rejects.toThrow();
  });
});

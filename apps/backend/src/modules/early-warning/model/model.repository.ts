import type { Db } from "../assessment/enrollment-selector";
import type { ClosedEnrollment } from "./training-dataset";

function index<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

/** Every finished enrollment of the given closed periods, labelled by academic_records. */
export async function loadClosedEnrollments(db: Db, periodIds: string[]): Promise<ClosedEnrollment[]> {
  const inPeriods = { group: { academicPeriodId: { in: periodIds } } };
  const records = await db.academicRecord.findMany({
    where: { academicPeriodId: { in: periodIds } },
    select: {
      studentId: true,
      groupId: true,
      academicPeriodId: true,
      passed: true,
      academicPeriod: { select: { startDate: true } },
      group: { select: { subjectId: true } },
      student: { select: { career: { select: { id: true, code: true } } } },
    },
  });
  // All records of any period are needed as history; filtering by a list of student
  // ids would exceed the parameter limit of PostgreSQL in a large institution.
  const history = await db.academicRecord.findMany({
    select: {
      studentId: true,
      finalGrade: true,
      passed: true,
      academicPeriod: { select: { startDate: true } },
      group: { select: { subjectId: true, subject: { select: { credits: true } } } },
    },
  });
  const evaluations = await db.evaluation.findMany({
    where: inPeriods,
    select: { id: true, groupId: true, weight: true, maxScore: true, dueDate: true },
  });
  const grades = await db.grade.findMany({
    where: { evaluation: inPeriods },
    select: { studentId: true, evaluationId: true, score: true, gradedAt: true },
  });
  const submissions = await db.studentSubmission.findMany({
    where: { evaluation: inPeriods },
    select: { studentId: true, evaluationId: true, submittedAt: true },
  });
  const attendance = await db.attendanceRecord.findMany({
    where: { session: inPeriods },
    select: { studentId: true, status: true, session: { select: { groupId: true, sessionDate: true } } },
  });
  const prerequisites = await db.subjectPrerequisite.findMany({
    select: { subjectId: true, prerequisiteId: true },
  });
  const load = await db.enrollmentSubject.findMany({
    where: { enrollment: { academicPeriodId: { in: periodIds } } },
    select: {
      status: true,
      updatedAt: true,
      enrollment: { select: { studentId: true, academicPeriodId: true } },
      group: { select: { subject: { select: { credits: true } } } },
    },
  });

  const groupOf = new Map(evaluations.map((e) => [e.id, e.groupId]));
  const enrollmentOf = (r: { studentId: string; evaluationId: string }) =>
    `${r.studentId}:${groupOf.get(r.evaluationId)}`;
  const historyByStudent = index(history, (h) => h.studentId);
  const evaluationsByGroup = index(evaluations, (e) => e.groupId);
  const gradesByKey = index(grades, enrollmentOf);
  const submissionsByKey = index(submissions, enrollmentOf);
  const prerequisitesBySubject = index(prerequisites, (p) => p.subjectId);
  const attendanceByKey = index(attendance, (a) => `${a.studentId}:${a.session.groupId}`);
  const loadByStudent = index(load, (l) => `${l.enrollment.studentId}:${l.enrollment.academicPeriodId}`);

  return records.map((r) => {
    const key = `${r.studentId}:${r.groupId}`;
    return {
      studentId: r.studentId,
      careerCode: r.student.career.code,
      careerId: r.student.career.id,
      periodId: r.academicPeriodId,
      subjectId: r.group.subjectId,
      passed: r.passed,
      evaluations: (evaluationsByGroup.get(r.groupId) ?? []).map((e) => ({
        id: e.id,
        weight: Number(e.weight),
        maxScore: Number(e.maxScore),
        dueDate: e.dueDate,
      })),
      grades: (gradesByKey.get(key) ?? []).map((g) => ({
        evaluationId: g.evaluationId,
        score: Number(g.score),
        gradedAt: g.gradedAt,
      })),
      submissions: submissionsByKey.get(key) ?? [],
      attendance: (attendanceByKey.get(key) ?? []).map((a) => ({ date: a.session.sessionDate, status: a.status })),
      priorRecords: (historyByStudent.get(r.studentId) ?? [])
        .filter((h) => h.academicPeriod.startDate < r.academicPeriod.startDate)
        .map((h) => ({
          subjectId: h.group.subjectId,
          credits: h.group.subject.credits,
          finalGrade: Number(h.finalGrade),
          passed: h.passed,
          periodStart: h.academicPeriod.startDate,
        })),
      prerequisiteIds: (prerequisitesBySubject.get(r.group.subjectId) ?? []).map((p) => p.prerequisiteId),
      load: (loadByStudent.get(`${r.studentId}:${r.academicPeriodId}`) ?? []).map((l) => ({
        credits: l.group.subject.credits,
        droppedAt: l.status === "DROPPED" ? l.updatedAt : null,
      })),
    };
  });
}

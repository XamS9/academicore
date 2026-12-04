import { randomUUID } from "node:crypto";
import { Prisma, type PeriodStatus } from "@prisma/client";
import type { Db, EnrollmentKey } from "./enrollment-selector";
import { keyOf } from "./enrollment-selector";
import {
  INDICATOR_CODES,
  type ActiveModel,
  type ClassifiedResult,
  type EnrollmentToAssess,
  type HistoryInput,
  type Level,
  type LogisticSpec,
  type PartialInput,
  type RiskConfig,
} from "./types";

type Tx = Prisma.TransactionClient;

/** Serializes assessments of the same enrollment until the transaction ends. */
export async function lockEnrollments(tx: Tx, keys: EnrollmentKey[]): Promise<void> {
  const names = keys.map((k) => `sata:${keyOf(k)}`);
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(name, 0))
    FROM unnest(${names}::text[]) WITH ORDINALITY AS t(name, n) ORDER BY n`;
}

export interface LoadedEnrollment {
  enrollment: EnrollmentToAssess;
  careerId: string;
  periodStatus: PeriodStatus;
}

/** ENROLLED rows only. Holds the period in share mode so it cannot close meanwhile. */
export async function loadEnrollments(tx: Tx, keys: EnrollmentKey[]): Promise<LoadedEnrollment[]> {
  const groupIds = [...new Set(keys.map((k) => k.groupId))];
  await tx.$queryRaw`
    SELECT id FROM academic_periods
    WHERE id IN (SELECT academic_period_id FROM groups WHERE id = ANY(${groupIds}::uuid[]))
    ORDER BY id FOR SHARE`;
  const rows = await tx.enrollmentSubject.findMany({
    where: {
      status: "ENROLLED",
      groupId: { in: groupIds },
      enrollment: { studentId: { in: [...new Set(keys.map((k) => k.studentId))] } },
    },
    select: {
      groupId: true,
      enrollment: { select: { studentId: true, student: { select: { careerId: true } } } },
      group: {
        select: { subjectId: true, academicPeriodId: true, academicPeriod: { select: { status: true } } },
      },
    },
  });
  const wanted = new Set(keys.map(keyOf));
  return rows
    .map((r) => ({
      enrollment: {
        studentId: r.enrollment.studentId,
        groupId: r.groupId,
        subjectId: r.group.subjectId,
        academicPeriodId: r.group.academicPeriodId,
      },
      careerId: r.enrollment.student.careerId,
      periodStatus: r.group.academicPeriod.status,
    }))
    .filter((r) => wanted.has(keyOf(r.enrollment)));
}

export interface RiskSettings extends RiskConfig {
  enabled: boolean;
  maxEvaluationWeight: number;
}

export async function loadRiskSettings(db: Db): Promise<RiskSettings | null> {
  const s = await db.systemSettings.findFirst({
    select: {
      passingGrade: true,
      maxEvaluationWeight: true,
      riskEnabled: true,
      riskMinGradedWeightPct: true,
      riskMediumThreshold: true,
      riskHighThreshold: true,
      riskMaxCreditsReference: true,
    },
  });
  return (
    s && {
      enabled: s.riskEnabled,
      passingGrade: Number(s.passingGrade),
      maxEvaluationWeight: Number(s.maxEvaluationWeight),
      minGradedWeightPct: Number(s.riskMinGradedWeightPct),
      mediumThreshold: Number(s.riskMediumThreshold),
      highThreshold: Number(s.riskHighThreshold),
      maxCreditsReference: s.riskMaxCreditsReference,
    }
  );
}

export async function loadActiveModel(db: Db): Promise<ActiveModel | null> {
  const m = await db.riskModel.findFirst({
    where: { isActive: true },
    select: { id: true, coefficients: true, featureSpec: true },
  });
  if (!m) return null;
  const { intercept, ...coefficients } = m.coefficients as unknown as {
    intercept: number;
  } & LogisticSpec["coefficients"];
  return {
    id: m.id,
    intercept,
    coefficients: coefficients as LogisticSpec["coefficients"],
    featureSpec: m.featureSpec as unknown as LogisticSpec["featureSpec"],
  };
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

/** Evidence of a batch of enrollments, in a fixed number of queries. */
export async function loadInputs(
  db: Db,
  loaded: LoadedEnrollment[],
  settings: RiskSettings,
  asOf: Date,
): Promise<Map<string, { partial: PartialInput; history: HistoryInput }>> {
  const studentIds = [...new Set(loaded.map((l) => l.enrollment.studentId))];
  const groupIds = [...new Set(loaded.map((l) => l.enrollment.groupId))];
  const subjectIds = [...new Set(loaded.map((l) => l.enrollment.subjectId))];
  const periodIds = [...new Set(loaded.map((l) => l.enrollment.academicPeriodId))];
  const ofBatch = { studentId: { in: studentIds }, evaluation: { groupId: { in: groupIds } } };

  const periods = await db.academicPeriod.findMany({
    where: { id: { in: periodIds } },
    select: { id: true, startDate: true },
  });
  const evaluations = await db.evaluation.findMany({
    where: { groupId: { in: groupIds } },
    select: { id: true, groupId: true, weight: true, maxScore: true, dueDate: true },
  });
  const grades = await db.grade.findMany({
    where: ofBatch,
    select: { studentId: true, evaluationId: true, score: true, gradedAt: true },
  });
  const submissions = await db.studentSubmission.findMany({
    where: ofBatch,
    select: { studentId: true, evaluationId: true },
  });
  const records = await db.academicRecord.findMany({
    where: { studentId: { in: studentIds } },
    select: {
      studentId: true,
      finalGrade: true,
      passed: true,
      academicPeriod: { select: { startDate: true } },
      group: { select: { subjectId: true, subject: { select: { credits: true } } } },
    },
  });
  const prerequisites = await db.subjectPrerequisite.findMany({
    where: { subjectId: { in: subjectIds } },
    select: { subjectId: true, prerequisiteId: true },
  });
  const load = await db.enrollmentSubject.findMany({
    where: {
      status: { in: ["ENROLLED", "DROPPED"] },
      enrollment: { studentId: { in: studentIds }, academicPeriodId: { in: periodIds } },
    },
    select: {
      status: true,
      enrollment: { select: { studentId: true, academicPeriodId: true } },
      group: { select: { subject: { select: { credits: true } } } },
    },
  });

  const periodStart = new Map(periods.map((p) => [p.id, p.startDate]));
  const groupOfEvaluation = new Map(evaluations.map((e) => [e.id, e.groupId]));
  const enrollmentOf = (r: { studentId: string; evaluationId: string }) =>
    `${r.studentId}:${groupOfEvaluation.get(r.evaluationId)}`;
  const evaluationsByGroup = groupBy(evaluations, (e) => e.groupId);
  const gradesByKey = groupBy(grades, enrollmentOf);
  const submissionsByKey = groupBy(submissions, enrollmentOf);
  const recordsByStudent = groupBy(records, (r) => r.studentId);
  const prerequisitesBySubject = groupBy(prerequisites, (p) => p.subjectId);
  const loadByStudent = groupBy(load, (l) => `${l.enrollment.studentId}:${l.enrollment.academicPeriodId}`);

  return new Map(
    loaded.map(({ enrollment: e, periodStatus }) => {
      const key = keyOf(e);
      const start = periodStart.get(e.academicPeriodId)!;
      const taken = loadByStudent.get(`${e.studentId}:${e.academicPeriodId}`) ?? [];
      return [
        key,
        {
          partial: {
            evaluations: (evaluationsByGroup.get(e.groupId) ?? []).map((ev) => ({
              id: ev.id,
              weight: Number(ev.weight),
              maxScore: Number(ev.maxScore),
              dueDate: ev.dueDate,
            })),
            grades: (gradesByKey.get(key) ?? []).map((g) => ({
              evaluationId: g.evaluationId,
              score: Number(g.score),
              gradedAt: g.gradedAt,
            })),
            submittedEvaluationIds: new Set(
              (submissionsByKey.get(key) ?? []).map((s) => s.evaluationId),
            ),
            // In GRADING the evaluation plan is final, as in the final-grade rule.
            plannedWeight: periodStatus === "OPEN" ? settings.maxEvaluationWeight : 0,
            asOf,
          },
          history: {
            subjectId: e.subjectId,
            priorRecords: (recordsByStudent.get(e.studentId) ?? [])
              .filter((r) => r.academicPeriod.startDate < start)
              .map((r) => ({
                subjectId: r.group.subjectId,
                credits: r.group.subject.credits,
                finalGrade: Number(r.finalGrade),
                passed: r.passed,
                periodStart: r.academicPeriod.startDate,
              })),
            prerequisiteIds: (prerequisitesBySubject.get(e.subjectId) ?? []).map((p) => p.prerequisiteId),
            enrolledCredits: taken
              .filter((t) => t.status === "ENROLLED")
              .reduce((sum, t) => sum + t.group.subject.credits, 0),
            droppedCount: taken.filter((t) => t.status === "DROPPED").length,
            maxCreditsReference: settings.maxCreditsReference,
          },
        },
      ];
    }),
  );
}

/** Level of the last assessment with sufficient evidence of each enrollment. */
export async function loadPreviousLevels(tx: Tx, keys: EnrollmentKey[]): Promise<Map<string, Level>> {
  const rows = await tx.$queryRaw<{ student_id: string; group_id: string; level: Level }[]>`
    SELECT k.student_id, k.group_id, last.level::text AS level
    FROM unnest(${keys.map((k) => k.studentId)}::uuid[], ${keys.map((k) => k.groupId)}::uuid[])
      AS k(student_id, group_id)
    CROSS JOIN LATERAL (
      SELECT level FROM risk_assessments a
      WHERE a.student_id = k.student_id AND a.group_id = k.group_id AND a.sufficient_evidence
      ORDER BY a.computed_at DESC LIMIT 1
    ) last`;
  return new Map(rows.map((r) => [`${r.student_id}:${r.group_id}`, r.level]));
}

const decimal = (v: number | null, digits: number, limit: number) =>
  v === null ? null : new Prisma.Decimal(Math.max(-limit, Math.min(limit, v)).toFixed(digits));

const rounded = (v: number | null) => (v === null ? null : Number(v.toFixed(4)));

/** 2.7 — Replaces the current assessment of each enrollment. Returns the new ids by key. */
export async function saveAssessments(
  tx: Tx,
  items: { enrollment: EnrollmentToAssess; result: ClassifiedResult }[],
  computedAt: Date,
): Promise<Map<string, string>> {
  const ids = new Map(items.map((i) => [keyOf(i.enrollment), randomUUID() as string]));
  await tx.$executeRaw`
    UPDATE risk_assessments a SET is_latest = FALSE
    FROM unnest(${items.map((i) => i.enrollment.studentId)}::uuid[], ${items.map((i) => i.enrollment.groupId)}::uuid[])
      AS k(student_id, group_id)
    WHERE a.student_id = k.student_id AND a.group_id = k.group_id AND a.is_latest`;
  await tx.riskAssessment.createMany({
    data: items.map(({ enrollment: e, result: r }) => ({
      id: ids.get(keyOf(e))!,
      studentId: e.studentId,
      groupId: e.groupId,
      academicPeriodId: e.academicPeriodId,
      modelId: r.estimate.modelId,
      computedAt,
      gradedWeightPct: decimal(r.projection.GW, 2, 100)!,
      currentAvg: decimal(r.projection.AVG, 2, 999.99),
      requiredAvgRemaining: decimal(r.projection.REQ, 2, 99_999.99),
      projectedGrade: decimal(r.projection.projectedGrade, 2, 999.99),
      probability: decimal(r.estimate.p, 4, 1)!,
      level: r.level,
      method: r.estimate.method,
      sufficientEvidence: r.sufficientEvidence,
      features: Object.fromEntries(INDICATOR_CODES.map((c) => [c, rounded(r.features[c])])),
      factors: r.factors as unknown as Prisma.InputJsonValue,
    })),
  });
  return ids;
}

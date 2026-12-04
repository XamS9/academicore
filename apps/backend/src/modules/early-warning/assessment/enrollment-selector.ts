import type { Prisma, PrismaClient } from "@prisma/client";

export type Db = PrismaClient | Prisma.TransactionClient;

export interface EnrollmentKey {
  studentId: string;
  groupId: string;
}

export const keyOf = (k: EnrollmentKey) => `${k.studentId}:${k.groupId}`;

/** Deterministic order: every transaction takes its locks in the same sequence. */
export function uniqueSorted(keys: EnrollmentKey[]): EnrollmentKey[] {
  return [...new Map(keys.map((k) => [keyOf(k), k])).entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, k]) => k);
}

function periodFilter(academicPeriodId: string, careerId?: string): Prisma.EnrollmentSubjectWhereInput {
  return {
    status: "ENROLLED",
    group: { academicPeriodId, academicPeriod: { status: { not: "CLOSED" } } },
    enrollment: { academicPeriodId, ...(careerId ? { student: { careerId } } : {}) },
  };
}

/** 2.1 for CE2 — every ENROLLED row of a non-closed period, optionally of one career. */
export async function selectPeriodEnrollments(
  db: Db,
  academicPeriodId: string,
  careerId?: string,
): Promise<EnrollmentKey[]> {
  const rows = await db.enrollmentSubject.findMany({
    where: periodFilter(academicPeriodId, careerId),
    select: { groupId: true, enrollment: { select: { studentId: true } } },
  });
  return uniqueSorted(rows.map((r) => ({ studentId: r.enrollment.studentId, groupId: r.groupId })));
}

export function countPeriodEnrollments(db: Db, academicPeriodId: string, careerId?: string) {
  return db.enrollmentSubject.count({ where: periodFilter(academicPeriodId, careerId) });
}

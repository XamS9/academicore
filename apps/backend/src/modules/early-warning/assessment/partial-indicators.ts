import { utcDayNumber } from "../../../shared/enrollment-phase";
import type {
  EvidenceIndicators,
  EvidenceOptions,
  PartialIndicators,
  PartialInput,
} from "./types";

/** Least-squares slope of a series against its index (points per evaluation). */
export function slope(values: number[]): number | null {
  const n = values.length;
  if (n < 2) return null;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  values.forEach((y, x) => {
    num += (x - meanX) * (y - meanY);
    den += (x - meanX) ** 2;
  });
  return num / den;
}

const DAY_MS = 86_400_000;

export const DEFAULT_EVIDENCE_OPTIONS: EvidenceOptions = {
  windowDays: null,
  evaluationTypeFilter: [],
  countLateAsAbsence: false,
};

/**
 * Missed work and attendance, counted as one criterion asks: only the last
 * `windowDays` days, only some evaluation types, LATE as an absence or not.
 *
 * - MISS: evaluations past due, without a grade and without a submission.
 * - MISS_PCT: MISS / evaluations past due × 100; null while none is past due.
 * - LATE_SUBMISSIONS: submissions made on a day after the due date.
 * - Attendance indicators are null while the student has no session recorded.
 *   EXCUSED never counts as an absence; LATE counts only when the option says so.
 * - CONSECUTIVE_ABSENCES: the run of absences that ends at the latest session; a
 *   PRESENT, EXCUSED or uncounted LATE session ends it.
 */
export function computeEvidenceIndicators(
  input: PartialInput,
  options: EvidenceOptions = DEFAULT_EVIDENCE_OPTIONS,
): EvidenceIndicators {
  // utcDayNumber is the timestamp of midnight UTC, so days are counted in milliseconds.
  const today = utcDayNumber(input.asOf);
  const from = options.windowDays === null ? -Infinity : today - options.windowDays * DAY_MS;
  const types = options.evaluationTypeFilter;
  const graded = new Set(input.grades.map((g) => g.evaluationId));

  let pastDue = 0;
  let missed = 0;
  let late = 0;
  for (const e of input.evaluations) {
    if (types.length > 0 && !(e.typeId && types.includes(e.typeId))) continue;
    if (!e.dueDate) continue;
    const due = utcDayNumber(e.dueDate);
    const submittedAt = input.submissions.get(e.id);
    if (submittedAt && utcDayNumber(submittedAt) > due && utcDayNumber(submittedAt) > from) late += 1;
    if (due >= today || due < from) continue;
    pastDue += 1;
    if (!graded.has(e.id) && !submittedAt) missed += 1;
  }

  const isAbsence = (status: string) =>
    status === "ABSENT" || (options.countLateAsAbsence && status === "LATE");
  const sessions = input.attendance
    .filter((a) => utcDayNumber(a.date) <= today)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  const inWindow = sessions.filter((a) => utcDayNumber(a.date) > from);
  const absences = inWindow.filter((a) => isAbsence(a.status)).length;
  let run = 0;
  for (let i = sessions.length - 1; i >= 0 && isAbsence(sessions[i].status); i--) run += 1;

  return {
    MISS: missed,
    MISS_PCT: pastDue > 0 ? (missed / pastDue) * 100 : null,
    LATE_SUBMISSIONS: late,
    ABSENCE_COUNT: sessions.length > 0 ? absences : null,
    ABSENCE_PCT: inWindow.length > 0 ? (absences / inWindow.length) * 100 : null,
    CONSECUTIVE_ABSENCES: sessions.length > 0 ? run : null,
  };
}

/** 2.2 — GW, AVG, TREND and the evidence indicators of one group. */
export function computePartialIndicators(input: PartialInput): PartialIndicators {
  const gradeByEvaluation = new Map(input.grades.map((g) => [g.evaluationId, g]));

  let definedWeight = 0;
  let gradedWeight = 0;
  let points = 0;
  const graded: { score: number; due: number; gradedAt: number }[] = [];

  for (const e of input.evaluations) {
    definedWeight += e.weight;
    const grade = gradeByEvaluation.get(e.id);
    if (grade) {
      const normalized = (grade.score / e.maxScore) * 100;
      gradedWeight += e.weight;
      points += normalized * e.weight;
      graded.push({
        score: normalized,
        // Undated evaluations sort after dated ones, then by grading time.
        due: e.dueDate ? e.dueDate.getTime() : Number.MAX_SAFE_INTEGER,
        gradedAt: grade.gradedAt.getTime(),
      });
    }
  }

  graded.sort((a, b) => a.due - b.due || a.gradedAt - b.gradedAt);
  const totalWeight = Math.max(definedWeight, input.plannedWeight);
  const remaining = totalWeight - gradedWeight;

  return {
    GW: totalWeight > 0 ? (gradedWeight / totalWeight) * 100 : 0,
    AVG: gradedWeight > 0 ? points / gradedWeight : null,
    TREND: slope(graded.slice(-3).map((g) => g.score)),
    ...computeEvidenceIndicators(input),
    points,
    totalWeight,
    remainingWeight: remaining > 1e-9 ? remaining : 0,
  };
}

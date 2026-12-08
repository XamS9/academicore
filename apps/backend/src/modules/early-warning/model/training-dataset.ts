import { evaluateEnrollment } from "../assessment/evaluate";
import type {
  ActiveModel,
  AttendanceEntry,
  ClassifiedResult,
  EvaluationData,
  FeatureVector,
  GradeData,
  HistoryInput,
  PartialInput,
  PriorRecord,
  RiskConfig,
} from "../assessment/types";

import { breathe } from "./breathe";

export const CUTS = [30, 50, 70] as const;
export type Cut = (typeof CUTS)[number];

/** An enrollment of a closed period with everything needed to replay it. */
export interface ClosedEnrollment {
  studentId: string;
  careerCode: string;
  /** For the career overrides of the criteria; absent in synthetic data. */
  careerId?: string;
  periodId: string;
  subjectId: string;
  passed: boolean;
  evaluations: EvaluationData[];
  grades: GradeData[];
  submissions: { evaluationId: string; submittedAt: Date }[];
  /** Sessions of the group with the student's status. */
  attendance?: AttendanceEntry[];
  priorRecords: PriorRecord[];
  prerequisiteIds: string[];
  /** Credits the student was taking in the period, with the date of each drop. */
  load: { credits: number; droppedAt: Date | null }[];
}

export interface Snapshot {
  partial: PartialInput;
  history: HistoryInput;
}

/** Grades in the order they were published, ties broken by due date. */
function gradingOrder(e: ClosedEnrollment): GradeData[] {
  const due = new Map(e.evaluations.map((ev) => [ev.id, ev.dueDate?.getTime() ?? Infinity]));
  return [...e.grades].sort(
    (a, b) =>
      a.gradedAt.getTime() - b.gradedAt.getTime() ||
      (due.get(a.evaluationId)! < due.get(b.evaluationId)! ? -1 : 1),
  );
}

/**
 * State of the enrollment with its first `gradedCount` grades published, at the
 * moment the last of them was (`"after"`) or just before the following one
 * (`"beforeNext"`, when an evaluation may already be overdue).
 */
export function snapshotAt(
  e: ClosedEnrollment,
  gradedCount: number,
  config: RiskConfig,
  moment: "after" | "beforeNext" = "after",
): Snapshot {
  const ordered = gradingOrder(e);
  const grades = ordered.slice(0, gradedCount);
  const next = ordered[gradedCount];
  let asOf = grades.length > 0 ? grades[grades.length - 1].gradedAt : new Date(0);
  if (moment === "beforeNext" && next) {
    asOf = new Date(Math.max(asOf.getTime(), next.gradedAt.getTime() - 1));
  }
  const droppedBy = (l: { droppedAt: Date | null }) =>
    l.droppedAt !== null && l.droppedAt <= asOf;
  return {
    partial: {
      evaluations: e.evaluations,
      grades,
      submissions: new Map(
        e.submissions.filter((s) => s.submittedAt <= asOf).map((s) => [s.evaluationId, s.submittedAt]),
      ),
      attendance: (e.attendance ?? []).filter((a) => a.date <= asOf),
      plannedWeight: 0,
      asOf,
    },
    history: {
      subjectId: e.subjectId,
      priorRecords: e.priorRecords,
      prerequisiteIds: e.prerequisiteIds,
      enrolledCredits: e.load
        .filter((l) => !droppedBy(l))
        .reduce((sum, l) => sum + l.credits, 0),
      droppedCount: e.load.filter(droppedBy).length,
      maxCreditsReference: config.maxCreditsReference,
    },
  };
}

/** Number of grades needed to reach `cut` percent of the group's weight. */
export function gradesForCut(e: ClosedEnrollment, cut: number): number {
  const weight = new Map(e.evaluations.map((ev) => [ev.id, ev.weight]));
  const total = e.evaluations.reduce((sum, ev) => sum + ev.weight, 0);
  let graded = 0;
  let count = 0;
  for (const g of gradingOrder(e)) {
    graded += weight.get(g.evaluationId) ?? 0;
    count += 1;
    if (graded + 1e-9 >= (total * cut) / 100) break;
  }
  return count;
}

export interface TrainingRow {
  features: FeatureVector;
  failed: boolean;
}

/**
 * Rows to fit the regression: one per distinct cut, label = NOT passed. Rows whose
 * result is already decided are left out because 2.5 never runs for them.
 *
 * In a closed period every evaluation ends up graded, so right after a grade nothing
 * is overdue and MISS would always be 0. A second row is added when the same state,
 * seen just before the next grade, has missed evaluations; without it the model could
 * not learn MISS and would ignore it in live evaluations.
 */
export async function buildTrainingRows(
  enrollments: ClosedEnrollment[],
  config: RiskConfig,
): Promise<TrainingRow[]> {
  const rows: TrainingRow[] = [];
  for (const [i, e] of enrollments.entries()) {
    await breathe(i);
    if (e.grades.length === 0) continue;
    const counts = new Set(CUTS.map((cut) => gradesForCut(e, cut)));
    for (const count of counts) {
      for (const moment of ["after", "beforeNext"] as const) {
        const { partial, history } = snapshotAt(e, count, config, moment);
        const result = evaluateEnrollment(partial, history, config, null, e.careerId ?? null);
        if (result.projection.outcome !== null) break;
        if (moment === "beforeNext" && result.features.MISS === rows[rows.length - 1].features.MISS) break;
        rows.push({ features: result.features, failed: !e.passed });
      }
    }
  }
  return rows;
}

export function replay(
  e: ClosedEnrollment,
  gradedCount: number,
  config: RiskConfig,
  model: ActiveModel | null,
): ClassifiedResult {
  const { partial, history } = snapshotAt(e, gradedCount, config);
  return evaluateEnrollment(partial, history, config, model, e.careerId ?? null);
}

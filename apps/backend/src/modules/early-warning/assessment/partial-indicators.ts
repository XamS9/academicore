import { utcDayNumber } from "../../../shared/enrollment-phase";
import type { PartialIndicators, PartialInput } from "./types";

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

/** 2.2 — GW, AVG, TREND and MISS from the evaluations of one group. */
export function computePartialIndicators(input: PartialInput): PartialIndicators {
  const gradeByEvaluation = new Map(input.grades.map((g) => [g.evaluationId, g]));
  const today = utcDayNumber(input.asOf);

  let definedWeight = 0;
  let gradedWeight = 0;
  let points = 0;
  let missed = 0;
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
    } else if (
      e.dueDate &&
      utcDayNumber(e.dueDate) < today &&
      !input.submittedEvaluationIds.has(e.id)
    ) {
      missed += 1;
    }
  }

  graded.sort((a, b) => a.due - b.due || a.gradedAt - b.gradedAt);
  const totalWeight = Math.max(definedWeight, input.plannedWeight);
  const remaining = totalWeight - gradedWeight;

  return {
    GW: totalWeight > 0 ? (gradedWeight / totalWeight) * 100 : 0,
    AVG: gradedWeight > 0 ? points / gradedWeight : null,
    TREND: slope(graded.slice(-3).map((g) => g.score)),
    MISS: missed,
    points,
    totalWeight,
    remainingWeight: remaining > 1e-9 ? remaining : 0,
  };
}

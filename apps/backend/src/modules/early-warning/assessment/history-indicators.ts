import type { HistoryIndicators, HistoryInput, PriorRecord } from "./types";

function countPendingFails(records: PriorRecord[]): number {
  const pending = new Set<string>();
  const ordered = [...records].sort(
    (a, b) => a.periodStart.getTime() - b.periodStart.getTime(),
  );
  for (const r of ordered) {
    if (r.passed) pending.delete(r.subjectId);
    else pending.add(r.subjectId);
  }
  return pending.size;
}

/** 2.3 — ATT, PRE, GPA, FAILS, LOAD and DROPS. */
export function computeHistoryIndicators(input: HistoryInput): HistoryIndicators {
  const { priorRecords: prior } = input;

  const prerequisites = new Set(input.prerequisiteIds);
  const prerequisiteGrades = prior
    .filter((r) => r.passed && prerequisites.has(r.subjectId))
    .map((r) => r.finalGrade);

  const credits = prior.reduce((sum, r) => sum + r.credits, 0);

  return {
    ATT: prior.filter((r) => r.subjectId === input.subjectId).length + 1,
    PRE: prerequisiteGrades.length > 0 ? Math.min(...prerequisiteGrades) : null,
    GPA:
      credits > 0
        ? prior.reduce((sum, r) => sum + r.finalGrade * r.credits, 0) / credits
        : null,
    FAILS: countPendingFails(prior),
    LOAD: input.enrolledCredits / input.maxCreditsReference,
    DROPS: input.droppedCount,
  };
}

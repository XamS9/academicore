import { describe, expect, it } from "vitest";
import { estimateProbability, sigmoid } from "../assessment/probability";
import { INDICATOR_CODES, type FeatureVector } from "../assessment/types";
import { defaultRiskConfig } from "../config/defaults";
import { trainLogisticRegression } from "../model/logistic-regression";
import {
  activationGate,
  auc,
  brier,
  calibration,
  evaluateModel,
  recallAtBudget,
  type CutMetrics,
  type ModelMetrics,
} from "../model/model-evaluation";
import { buildTrainingRows, gradesForCut, snapshotAt, type TrainingRow } from "../model/training-dataset";
import { CAREER_PLANS, ISC_PLAN } from "../synthetic/career-plans";
import { generateCohort, toClosedEnrollments } from "../synthetic/cohort-generator";

const config = defaultRiskConfig(60);

describe("metrics", () => {
  const p = (score: number, failed: boolean) => ({ score, failed });
  it("AUC: perfect, inverted, ties and single class", () => {
    expect(auc([p(0.9, true), p(0.1, false)])).toBe(1);
    expect(auc([p(0.1, true), p(0.9, false)])).toBe(0);
    expect(auc([p(0.5, true), p(0.5, false)])).toBe(0.5);
    expect(auc([p(0.8, true), p(0.4, true), p(0.6, false), p(0.2, false)])).toBe(0.75);
    expect(auc([p(0.5, true)])).toBeNull();
  });
  it("Brier, recall at budget and calibration", () => {
    expect(brier([p(1, true), p(0.5, false)])).toBeCloseTo(0.125);
    expect(recallAtBudget([p(0.9, true), p(0.8, false), p(0.2, true), p(0.1, false)], 0.5)).toBe(0.5);
    expect(recallAtBudget([p(0.9, false)])).toBeNull();
    const bins = calibration([p(0.1, false), p(0.1, false), p(0.9, true), p(0.9, true)], 2);
    expect(bins.map((b) => b.observed)).toEqual([0, 1]);
  });
});

describe("logistic regression", () => {
  it("recovers the direction and calibration of a known model", async () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const rows: TrainingRow[] = Array.from({ length: 4000 }, () => {
      const REQ = random() * 100;
      const ATT = 1 + Math.floor(random() * 3);
      const f = Object.fromEntries(INDICATOR_CODES.map((c) => [c, 0])) as FeatureVector;
      return {
        features: { ...f, REQ, ATT, PRE: random() < 0.5 ? null : 70 },
        failed: random() < sigmoid(-1 + 0.04 * (REQ - 50) + 0.5 * (ATT - 2)),
      };
    });
    const m = await trainLogisticRegression(rows);
    expect(m.converged).toBe(true);
    expect(m.coefficients.REQ! / m.featureSpec.REQ!.std).toBeCloseTo(0.04, 1);
    expect(m.coefficients.ATT! / m.featureSpec.ATT!.std).toBeGreaterThan(0.35);
    expect(m.coefficients.GW).toBe(0); // constant feature
    const predicted = rows.reduce((s, r) => s + estimateProbability(r.features, { id: "x", ...m }).p!, 0) / rows.length;
    expect(predicted).toBeCloseTo(rows.filter((r) => r.failed).length / rows.length, 2);
  });
});

describe("activation gate", () => {
  const metrics = (model: number, rules: number, average: number, gap: number | null) =>
    ({ cuts: { 50: { auc: { model, rules, average } } as CutMetrics }, falseNegativeGap: gap }) as Pick<ModelMetrics, "cuts" | "falseNegativeGap">;
  it("accepts a better and fair model", () => {
    expect(activationGate(metrics(0.85, 0.8, 0.75, 0.1))).toEqual({ canActivate: true, reasons: [] });
    expect(activationGate(metrics(0.85, 0.8, 0.75, null)).canActivate).toBe(true);
  });
  it("rejects each unmet condition with its reason", () => {
    expect(activationGate(metrics(0.8, 0.8, 0.7, 0)).reasons).toHaveLength(1);
    expect(activationGate(metrics(0.79, 0.7, 0.75, 0)).reasons).toHaveLength(1);
    expect(activationGate(metrics(0.9, 0.8, 0.7, 0.11)).reasons[0]).toContain("entre carreras");
    expect(activationGate(metrics(0.7, 0.8, 0.75, 0.3)).reasons).toHaveLength(3);
  });
});

describe("synthetic cohort", () => {
  const cohort = generateCohort({ students: 200, closedPeriods: 4, seed: 3 });
  const enrollments = toClosedEnrollments(cohort);

  it("is deterministic", () => {
    expect(generateCohort({ students: 200, closedPeriods: 4, seed: 3 })).toEqual(cohort);
  });

  it("has complete plans with prerequisites in earlier semesters", () => {
    expect(new Set(ISC_PLAN.map((p) => p.semester))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]));
    for (const { plan } of CAREER_PLANS) {
      const semester = new Map(plan.map((p) => [p.code, p.semester]));
      expect(semester.size).toBe(plan.length);
      for (const s of plan) for (const q of s.prerequisites) expect(semester.get(q), `${s.code}←${q}`).toBeLessThan(s.semester);
    }
  });

  it("final grades follow the official rule and scores respect max_score", () => {
    const max = new Map(cohort.evaluations.map((e) => [e.id, e.maxScore]));
    expect(cohort.grades.every((g) => g.score >= 0 && g.score <= max.get(g.evaluationId)!)).toBe(true);
    for (const e of enrollments.slice(0, 200)) {
      const w = new Map(e.evaluations.map((x) => [x.id, x]));
      const total = e.evaluations.reduce((s, x) => s + x.weight, 0);
      const final = e.grades.reduce((s, g) => s + (g.score / w.get(g.evaluationId)!.maxScore) * 100 * w.get(g.evaluationId)!.weight, 0) / total;
      expect(final >= 60).toBe(e.passed);
    }
  });

  it("generates attendance only up to the end of each enrollment", () => {
    expect(cohort.attendance.length).toBeGreaterThan(0);
    const withAbsences = enrollments.filter((e) => (e.attendance ?? []).some((a) => a.status === "ABSENT"));
    expect(withAbsences.length).toBeGreaterThan(0);
  });

  it("replays only what was known at the cut", () => {
    const e = enrollments.find((x) => x.priorRecords.length > 0)!;
    const count = gradesForCut(e, 50);
    const s = snapshotAt(e, count, config);
    expect(s.partial.grades).toHaveLength(count);
    expect(s.partial.grades.every((g) => g.gradedAt <= s.partial.asOf)).toBe(true);
    expect(s.partial.attendance.every((a) => a.date <= s.partial.asOf)).toBe(true);
    const period = cohort.periods.find((p) => p.id === e.periodId)!;
    expect(e.priorRecords.every((r) => r.periodStart < period.start)).toBe(true);
  });

  it("harness: the trained model ranks better than the average rule on the holdout", async () => {
    const last = cohort.periods.at(-1)!.id;
    const rows = await buildTrainingRows(enrollments.filter((e) => e.periodId !== last), config);
    expect(rows.some((r) => r.features.MISS! > 0)).toBe(true);
    const model = { id: "t", ...(await trainLogisticRegression(rows, { maxIterations: 800 })) };
    const m = await evaluateModel(enrollments.filter((e) => e.periodId === last), config, model);
    expect(m.cuts[50].auc.model!).toBeGreaterThan(m.cuts[50].auc.average!);
    // RULES is now an index, not a probability: only its ranking is compared.
    expect(m.cuts[50].auc.model!).toBeGreaterThan(m.cuts[50].auc.rules! - 0.02);
    expect(m.careers.map((c) => c.career)).toEqual(["ISC", "LAE"]);
  });
});

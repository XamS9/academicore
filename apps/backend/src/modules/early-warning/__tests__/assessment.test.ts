import { describe, expect, it } from "vitest";
import { evaluateEnrollment } from "../assessment/evaluate";
import { computeHistoryIndicators } from "../assessment/history-indicators";
import { computePartialIndicators, slope } from "../assessment/partial-indicators";
import { decidedEstimate, estimateProbability } from "../assessment/probability";
import { projectGrade } from "../assessment/projection";
import { selectRule, signalsSeverityChange, type ControlConditions } from "../assessment/risk-control";
import {
  INDICATOR_CODES,
  type ActiveModel,
  type FeatureVector,
  type HistoryInput,
  type PartialInput,
} from "../assessment/types";
import { defaultRiskConfig } from "../config/defaults";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const config = defaultRiskConfig(60);

const partialInput = (over: Partial<PartialInput> = {}): PartialInput => ({
  evaluations: [
    { id: "a", weight: 20, maxScore: 50, dueDate: day("2026-02-01") },
    { id: "b", weight: 30, maxScore: 100, dueDate: day("2026-03-01") },
    { id: "c", weight: 50, maxScore: 100, dueDate: day("2026-05-01") },
  ],
  grades: [],
  submissions: new Map(),
  attendance: [],
  plannedWeight: 0,
  asOf: day("2026-01-15"),
  ...over,
});
const grade = (evaluationId: string, score: number, gradedAt = "2026-02-05") => ({
  evaluationId,
  score,
  gradedAt: day(gradedAt),
});
const historyInput = (over: Partial<HistoryInput> = {}): HistoryInput => ({
  subjectId: "S",
  priorRecords: [],
  prerequisiteIds: [],
  enrolledCredits: 15,
  droppedCount: 0,
  maxCreditsReference: 30,
  ...over,
});

describe("2.2 partial indicators", () => {
  it("normalizes by max_score and weighs by evaluation weight", () => {
    const r = computePartialIndicators(partialInput({ grades: [grade("a", 25), grade("b", 80)] }));
    expect(r.GW).toBeCloseTo(50);
    expect(r.AVG).toBeCloseTo((50 * 20 + 80 * 30) / 50);
    expect(r.remainingWeight).toBeCloseTo(50);
  });

  it("returns null AVG and TREND when nothing is graded", () => {
    expect(computePartialIndicators(partialInput())).toMatchObject({ GW: 0, AVG: null, TREND: null, MISS: 0 });
  });

  it("does not divide by zero in a group without evaluations", () => {
    expect(computePartialIndicators(partialInput({ evaluations: [] }))).toMatchObject({ GW: 0, AVG: null, remainingWeight: 0 });
  });

  it("uses the planned weight while the evaluation plan is incomplete", () => {
    const onlyQuiz = partialInput({
      evaluations: [{ id: "a", weight: 10, maxScore: 100, dueDate: null }],
      grades: [grade("a", 20)],
      plannedWeight: 100,
    });
    expect(computePartialIndicators(onlyQuiz)).toMatchObject({ GW: 10, remainingWeight: 90 });
  });

  it("orders TREND by due date and then by grading date, over the last 3 grades", () => {
    const evaluations = ["w", "x", "y", "z"].map((id, i) => ({
      id, weight: 25, maxScore: 100, dueDate: i < 3 ? day(`2026-02-0${i + 1}`) : null,
    }));
    const r = computePartialIndicators(partialInput({
      evaluations,
      // Entered out of order: z is undated and goes last.
      grades: [grade("z", 50), grade("y", 60), grade("x", 70), grade("w", 0)],
    }));
    expect(r.TREND).toBeCloseTo(-10);
    expect(slope([80])).toBeNull();
    expect(slope([50, 70])).toBeCloseTo(20);
  });

  it("counts as missed only overdue evaluations with no grade and no submission", () => {
    const asOf = day("2026-03-02");
    expect(computePartialIndicators(partialInput({ asOf })).MISS).toBe(2);
    expect(computePartialIndicators(partialInput({ asOf, submissions: new Map([["a", day("2026-01-30")]]) })).MISS).toBe(1);
    expect(computePartialIndicators(partialInput({ asOf, grades: [grade("a", 0), grade("b", 0)] })).MISS).toBe(0);
    expect(computePartialIndicators(partialInput({ asOf: day("2026-02-01") })).MISS).toBe(0);
  });
});

describe("2.3 history indicators", () => {
  const rec = (subjectId: string, finalGrade: number, period: string, credits = 4) => ({
    subjectId, finalGrade, credits, passed: finalGrade >= 60, periodStart: day(period),
  });

  it("is neutral for a new student", () => {
    expect(computeHistoryIndicators(historyInput())).toEqual({ ATT: 1, PRE: null, GPA: null, FAILS: 0, LOAD: 0.5, DROPS: 0 });
  });

  it("computes attempt, lowest passed prerequisite, weighted GPA and pending fails", () => {
    const r = computeHistoryIndicators(historyInput({
      priorRecords: [
        rec("S", 50, "2025-01-01", 6),
        rec("P1", 61, "2024-01-01", 2),
        rec("P2", 40, "2024-01-01"),
        rec("P2", 90, "2024-08-01"),
        rec("X", 30, "2025-01-01"),
      ],
      prerequisiteIds: ["P1", "P2"],
      droppedCount: 2,
    }));
    expect(r.ATT).toBe(2);
    expect(r.PRE).toBe(61);
    expect(r.GPA).toBeCloseTo((50 * 6 + 61 * 2 + 40 * 4 + 90 * 4 + 30 * 4) / 20);
    expect(r.FAILS).toBe(2); // S and X; P2 was passed later
    expect(r.DROPS).toBe(2);
  });
});

describe("2.4 projection", () => {
  const run = (grades: PartialInput["grades"], over: Partial<PartialInput> = {}, gpa?: number, passing = 60) =>
    projectGrade(
      computePartialIndicators(partialInput({ grades, ...over })),
      { ATT: 1, PRE: null, GPA: gpa ?? null, FAILS: 0, LOAD: 0.5, DROPS: 0 },
      passing,
    ).projection;

  it("computes REQ and mixes AVG and GPA by graded weight", () => {
    const p = run([grade("a", 25), grade("b", 50)], {}, 80);
    expect(p.REQ).toBeCloseTo((6000 - 50 * 50) / 50);
    expect(p.projectedGrade).toBeCloseTo(0.5 * 50 + 0.5 * 80);
    expect(p.outcome).toBeNull();
  });

  it("falls back to whichever of AVG and GPA exists", () => {
    expect(run([], {}, 70).projectedGrade).toBe(70);
    expect(run([grade("b", 55)]).projectedGrade).toBeCloseTo(55);
    expect(run([]).projectedGrade).toBeNull();
  });

  it("REQ exactly 100 is still reachable; above it is not", () => {
    const evaluations = [
      { id: "a", weight: 40, maxScore: 100, dueDate: null },
      { id: "b", weight: 60, maxScore: 100, dueDate: null },
    ];
    expect(run([grade("a", 0)], { evaluations })).toMatchObject({ REQ: 100, outcome: null });
    expect(run([grade("a", 0)], { evaluations }, undefined, 60.1).outcome).toBe("FAIL");
  });

  it("detects results that are already decided", () => {
    expect(run([grade("a", 50), grade("b", 100), grade("c", 90)])).toMatchObject({ REQ: null, outcome: "PASS" });
    expect(run([grade("a", 10), grade("b", 50), grade("c", 50)])).toMatchObject({ REQ: null, outcome: "FAIL" });
    expect(run([grade("b", 100), grade("c", 100)]).outcome).toBe("PASS");
  });
});

const features = (over: Partial<FeatureVector> = {}): FeatureVector => ({
  ...(Object.fromEntries(INDICATOR_CODES.map((c) => [c, null])) as FeatureVector),
  ...over,
});

describe("2.5 probability (MODEL only)", () => {
  const model: ActiveModel = {
    id: "m1",
    intercept: 0,
    coefficients: { REQ: 2, MISS: 1 },
    featureSpec: { REQ: { mean: 50, std: 10 }, MISS: { mean: 0, std: 0 } },
  };

  it("uses the active model and its version; constant indicators contribute 0", () => {
    const e = estimateProbability(features({ REQ: 60, MISS: 5 }), model);
    expect(e).toMatchObject({ method: "MODEL", modelId: "m1" });
    expect(e.contributions.REQ).toBeCloseTo(2);
    expect(e.contributions.MISS).toBe(0);
    expect(e.p).toBeCloseTo(1 / (1 + Math.exp(-2)));
  });

  it("an older model without the new indicators ignores them", () => {
    const e = estimateProbability(features({ REQ: 50, ABSENCE_COUNT: 9 }), model);
    expect(e.contributions.ABSENCE_COUNT).toBeUndefined();
    expect(e.p).toBeCloseTo(0.5);
  });

  it("a decided result skips the model (R3)", () => {
    expect(decidedEstimate("FAIL", model)).toMatchObject({ p: 1, method: "MODEL" });
    expect(decidedEstimate("PASS", model)).toMatchObject({ p: 0, method: "MODEL" });
  });

  it("under RULES there is no probability: the number is the index", () => {
    const r = evaluateEnrollment(partialInput({ grades: [grade("a", 20), grade("b", 40)] }), historyInput(), config, null);
    expect(r.estimate).toMatchObject({ method: "RULES", p: null });
    expect(r.score).toBe(r.riskIndex);
  });

  it("under MODEL the bands use p × 100 and the criteria still explain", () => {
    const strong: ActiveModel = { id: "m2", intercept: 3, coefficients: {}, featureSpec: {} };
    const r = evaluateEnrollment(partialInput({ grades: [grade("a", 20), grade("b", 40)] }), historyInput(), config, strong);
    expect(r.estimate.method).toBe("MODEL");
    expect(r.score).toBeCloseTo(100 / (1 + Math.exp(-3)));
    expect(r.bandSeverity.code).toBe("CRITICO");
    expect(r.triggered.some((t) => t.code === "AVG_LT_50")).toBe(true);
  });
});

describe("control specification R1–R7", () => {
  const ok: ControlConditions = { enabled: true, periodActive: true, outcome: null, sufficientEvidence: true, modelActive: false };
  it.each([
    ["R1", "CE1", { enabled: false, periodActive: false }],
    ["R1", "CE2", { enabled: false }],
    ["R2", "CE1", { periodActive: false, outcome: "FAIL" }],
    ["R3", "CE1", { outcome: "FAIL", modelActive: true }],
    ["R3", "CE2", { outcome: "PASS" }],
    ["R4", "CE1", { sufficientEvidence: false, modelActive: true }],
    ["R5", "CE1", {}],
    ["R6", "CE2", { modelActive: true }],
    ["R7", "CE3", { enabled: false }],
  ] as const)("%s on %s", (rule, event, over) => {
    expect(selectRule(event, { ...ok, ...over })).toBe(rule);
  });

  it("CS1 needs a relevant assessment and a different severity; none before counts as different", () => {
    expect(signalsSeverityChange(true, null, "BAJO")).toBe(true);
    expect(signalsSeverityChange(true, "BAJO", "ALTO")).toBe(true);
    expect(signalsSeverityChange(true, "ALTO", "ALTO")).toBe(false);
    expect(signalsSeverityChange(false, null, "ALTO")).toBe(false);
  });
});

describe("evaluateEnrollment", () => {
  it("R3 implies sufficient evidence when the parameters are valid", () => {
    // Worst case: zero in everything graded so far, for every split of the weight.
    for (let w = 1; w < 100; w++) {
      const r = evaluateEnrollment(
        partialInput({
          evaluations: [
            { id: "a", weight: w, maxScore: 100, dueDate: null },
            { id: "b", weight: 100 - w, maxScore: 100, dueDate: null },
          ],
          grades: [grade("a", 0)],
        }),
        historyInput(),
        { ...config, minGradedWeightPct: 100 - config.passingGrade },
        null,
      );
      if (r.projection.outcome === "FAIL") expect(r.sufficientEvidence).toBe(true);
    }
  });

  it("a first quiz does not open an alert while the plan is incomplete", () => {
    const r = evaluateEnrollment(
      partialInput({
        evaluations: [{ id: "a", weight: 10, maxScore: 100, dueDate: null }],
        grades: [grade("a", 10)],
        plannedWeight: 100,
      }),
      historyInput(), config, null,
    );
    expect(r.sufficientEvidence).toBe(false);
    expect(r.projection.outcome).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { decideLevel, classify } from "../assessment/classifier";
import { evaluateEnrollment } from "../assessment/evaluate";
import { computeHistoryIndicators } from "../assessment/history-indicators";
import { computePartialIndicators, slope } from "../assessment/partial-indicators";
import { decidedEstimate, estimateProbability, RULES_SPEC } from "../assessment/probability";
import { projectGrade } from "../assessment/projection";
import { selectRule, signalsLevelChange, type ControlConditions } from "../assessment/risk-control";
import {
  INDICATOR_CODES,
  type ActiveModel,
  type FeatureVector,
  type HistoryInput,
  type PartialInput,
  type Projection,
  type RiskConfig,
} from "../assessment/types";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const config: RiskConfig = {
  passingGrade: 60,
  minGradedWeightPct: 20,
  mediumThreshold: 0.35,
  highThreshold: 0.6,
  maxCreditsReference: 30,
};

const partialInput = (over: Partial<PartialInput> = {}): PartialInput => ({
  evaluations: [
    { id: "a", weight: 20, maxScore: 50, dueDate: day("2026-02-01") },
    { id: "b", weight: 30, maxScore: 100, dueDate: day("2026-03-01") },
    { id: "c", weight: 50, maxScore: 100, dueDate: day("2026-05-01") },
  ],
  grades: [],
  submittedEvaluationIds: new Set(),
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
    expect(computePartialIndicators(partialInput({ asOf, submittedEvaluationIds: new Set(["a"]) })).MISS).toBe(1);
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
const projection = (over: Partial<Projection> = {}): Projection => ({
  projectedGrade: 60, REQ: 50, GW: 50, AVG: 60, outcome: null, ...over,
});

describe("2.5 probability", () => {
  it("null indicators contribute 0, so p is the base rate", () => {
    const e = estimateProbability(features(), null);
    expect(e.p).toBeCloseTo(1 / (1 + Math.exp(-RULES_SPEC.intercept)));
    expect(e).toMatchObject({ method: "RULES", modelId: null });
    expect(Object.values(e.contributions).every((c) => c === 0 || Object.is(c, -0))).toBe(true);
  });

  it("uses the active model and its version", () => {
    const model: ActiveModel = {
      id: "m1", intercept: 0,
      coefficients: { ...RULES_SPEC.coefficients, REQ: 2 },
      featureSpec: { ...RULES_SPEC.featureSpec, REQ: { mean: 50, std: 10 }, MISS: { mean: 0, std: 0 } },
    };
    const e = estimateProbability(features({ REQ: 60, MISS: 5 }), model);
    expect(e).toMatchObject({ method: "MODEL", modelId: "m1" });
    expect(e.contributions.REQ).toBeCloseTo(2);
    expect(e.contributions.MISS).toBe(0); // constant in training
    expect(e.p).toBeCloseTo(1 / (1 + Math.exp(-2)));
  });

  it("RULES moves every indicator in the adverse direction", () => {
    const adverse = { AVG: 40, TREND: -20, MISS: 3, ATT: 3, PRE: 60, GPA: 60, FAILS: 4, LOAD: 1, DROPS: 2, REQ: 90 } as const;
    const base = estimateProbability(features(), null).p;
    for (const [code, value] of Object.entries(adverse)) {
      expect(estimateProbability(features({ [code]: value }), null).p, code).toBeGreaterThan(base);
    }
  });
});

describe("2.6 level table N1–N5", () => {
  it.each([
    ["N1", 0.01, { REQ: 101, outcome: "FAIL" as const }, "HIGH"],
    ["N2", 0.6, {}, "HIGH"],
    ["N3", 0.35, {}, "MEDIUM"],
    ["N3", 0.5999, { REQ: 90 }, "MEDIUM"],
    ["N4", 0.3499, { REQ: 85.01 }, "MEDIUM"],
    ["N5", 0.3499, { REQ: 85 }, "LOW"],
    ["N5", 0.1, { REQ: null }, "LOW"],
  ] as const)("%s with p=%s", (rule, p, proj, level) => {
    expect(decideLevel(p, projection(proj), config)).toEqual({ level, levelRule: rule });
  });

  it("uses the configured thresholds", () => {
    expect(decideLevel(0.5, projection(), { ...config, highThreshold: 0.5 }).level).toBe("HIGH");
  });
});

describe("2.6 explanation", () => {
  it("N1 states that the minimum is unreachable and shows REQ", () => {
    const proj = projection({ REQ: 130, GW: 60, outcome: "FAIL" });
    const r = classify(decidedEstimate("FAIL"), proj, features({ REQ: 130 }), config);
    expect(r.estimate.p).toBe(1);
    expect(r.factors.map((f) => f.text)).toEqual([
      "No alcanza la nota mínima con lo que falta",
      "Necesita 130 en el 40 % restante",
    ]);
  });

  it("N4 adds its mandatory factor and never exceeds 4", () => {
    const f = features({ REQ: 88, AVG: 50, ATT: 2, FAILS: 3, MISS: 2 });
    const estimate = { ...estimateProbability(f, null), p: 0.2 };
    const r = classify(estimate, projection({ REQ: 88 }), f, config);
    expect(r.levelRule).toBe("N4");
    expect(r.factors[0].text).toBe("Necesita más de 85 en lo que falta");
    expect(r.factors.length).toBeLessThanOrEqual(4);
    expect(r.factors.at(-1)!.code).toBe("REQ");
  });

  it("keeps the top 3 positive contributions, largest first, in Spanish", () => {
    const f = features({ AVG: 48.5, ATT: 2, GPA: 61, MISS: 1, REQ: 40 });
    const r = classify(estimateProbability(f, null), projection({ REQ: 40, GW: 35 }), f, config);
    expect(r.factors.map((x) => x.text)).toEqual([
      "Promedio actual de 48.5",
      "Promedio general de 61",
      "2.º intento en la materia",
      "Necesita 40 en el 65 % restante",
    ]);
  });

  it("never presents a non-adverse value as a reason, even with an odd coefficient", () => {
    const estimate = { p: 0.2, method: "MODEL" as const, modelId: "m", contributions: { DROPS: 2, MISS: 1, ATT: 1, TREND: 1 } };
    const r = classify(estimate, projection({ REQ: null, AVG: null }), features({ DROPS: 0, MISS: 0, ATT: 1, TREND: 5 }), config);
    expect(r.factors).toEqual([{ code: "NONE", contribution: 0, text: "Sin factores de riesgo relevantes" }]);
  });

  it("a model with flipped signs never lists favourable continuous values as reasons", () => {
    // Every coefficient has the opposite sign to RULES; GW (0 in RULES) gets a weight too.
    const flipped: ActiveModel = {
      id: "flipped",
      intercept: 0,
      coefficients: {
        ...Object.fromEntries(INDICATOR_CODES.map((c) => [c, -RULES_SPEC.coefficients[c]])),
        GW: -0.5,
        REQ: 0.9,
      } as ActiveModel["coefficients"],
      featureSpec: RULES_SPEC.featureSpec,
    };
    // Favourable values: light load, little graded so far, good averages.
    const good = features({ LOAD: 0.4, GW: 20, AVG: 90, GPA: 90, PRE: 90 });
    const e = estimateProbability(good, flipped);
    for (const code of ["LOAD", "GW", "AVG", "GPA", "PRE"] as const) {
      expect(e.contributions[code], code).toBeGreaterThan(0);
    }
    const r = classify(e, projection({ REQ: null, AVG: null }), good, config);
    expect(r.factors).toEqual([{ code: "NONE", contribution: 0, text: "Sin factores de riesgo relevantes" }]);

    // Adverse values are still explained when the model weighs them as risk.
    const bad = features({ LOAD: 0.95, AVG: 40 });
    const model: ActiveModel = { ...flipped, coefficients: { ...flipped.coefficients, LOAD: 0.5, AVG: -0.5 } };
    const r2 = classify(estimateProbability(bad, model), projection({ REQ: null, AVG: null }), bad, config);
    expect(r2.factors.map((f) => f.text)).toEqual([
      "Promedio actual de 40",
      "Carga del 95 % de los créditos de referencia",
    ]);
  });

  it("rounds the required grade up", () => {
    const r = classify(estimateProbability(features(), null), projection({ REQ: 66.15, GW: 35 }), features(), config);
    expect(r.factors.at(-1)!.text).toBe("Necesita 67 en el 65 % restante");
  });

  it("marks evidence as sufficient from the configured percentage on", () => {
    const at = (GW: number) => classify(estimateProbability(features(), null), projection({ GW }), features(), config).sufficientEvidence;
    expect(at(19.99)).toBe(false);
    expect(at(20)).toBe(true);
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

  it("CS1 needs sufficient evidence and a different level; no previous level counts as different", () => {
    expect(signalsLevelChange(true, null, "LOW")).toBe(true);
    expect(signalsLevelChange(true, "LOW", "HIGH")).toBe(true);
    expect(signalsLevelChange(true, "HIGH", "HIGH")).toBe(false);
    expect(signalsLevelChange(false, null, "HIGH")).toBe(false);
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

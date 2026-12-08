import { describe, expect, it } from "vitest";
import { classify } from "../assessment/classifier";
import {
  bandLevel,
  evaluateCriteria,
  fillTemplate,
  resolveCriteria,
  riskIndex,
} from "../assessment/criteria";
import { evaluateEnrollment } from "../assessment/evaluate";
import { computeEvidenceIndicators } from "../assessment/partial-indicators";
import { rulesEstimate } from "../assessment/probability";
import {
  INDICATOR_CODES,
  type AttendanceEntry,
  type CriterionConfig,
  type FeatureVector,
  type HistoryInput,
  type PartialInput,
  type Projection,
} from "../assessment/types";
import { DEFAULT_CRITERIA, DEFAULT_LEVELS, defaultRiskConfig } from "../config/defaults";
import { validateConfig, validateCriterion, validateLevels } from "../config/validation";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const config = defaultRiskConfig(60);
const levels = config.levels;

const features = (over: Partial<FeatureVector> = {}): FeatureVector => ({
  ...(Object.fromEntries(INDICATOR_CODES.map((c) => [c, null])) as FeatureVector),
  ...over,
});
const projection = (over: Partial<Projection> = {}): Projection => ({
  projectedGrade: 70, REQ: 50, GW: 50, AVG: 70, outcome: null, ...over,
});
const criterion = (over: Partial<CriterionConfig>): CriterionConfig => ({
  code: "C",
  name: "Criterio",
  indicator: "MISS",
  operator: "GTE",
  threshold: 1,
  points: 10,
  minSeverityCode: null,
  forcesAlert: false,
  windowDays: null,
  evaluationTypeFilter: [],
  countLateAsAbsence: false,
  factorText: "{value} (umbral {threshold})",
  careerId: null,
  isActive: true,
  isSystem: false,
  ...over,
});
const sessions = (statuses: string, from = "2026-03-01"): AttendanceEntry[] =>
  [...statuses].map((c, i) => ({
    date: new Date(day(from).getTime() + i * 86_400_000),
    status: ({ P: "PRESENT", A: "ABSENT", L: "LATE", E: "EXCUSED" } as const)[c as "P" | "A" | "L" | "E"],
  }));
const input = (over: Partial<PartialInput> = {}): PartialInput => ({
  evaluations: [],
  grades: [],
  submissions: new Map(),
  attendance: [],
  plannedWeight: 0,
  asOf: day("2026-04-01"),
  ...over,
});
const history: HistoryInput = {
  subjectId: "S", priorRecords: [], prerequisiteIds: [], enrolledCredits: 15, droppedCount: 0, maxCreditsReference: 30,
};
const run = (f: Partial<FeatureVector>, p: Partial<Projection> = {}, i: PartialInput | null = null, careerId: string | null = null) =>
  classify(rulesEstimate(), projection(p), features(f), config, careerId, i);

describe("criteria: scope resolution", () => {
  const all = [
    criterion({ code: "A", points: 10 }),
    criterion({ code: "B", points: 20 }),
    criterion({ code: "A", points: 40, careerId: "isc" }),
    criterion({ code: "B", isActive: false, careerId: "lae" }),
    criterion({ code: "ONLY_ISC", careerId: "isc" }),
  ];

  it("uses the career override where it exists, matched by code, and the global otherwise", () => {
    const isc = resolveCriteria(all, "isc");
    expect(isc.map((c) => [c.code, c.points]).sort()).toEqual([["A", 40], ["B", 20], ["ONLY_ISC", 10]]);
  });

  it("an inactive override switches the global criterion off for that career only", () => {
    expect(resolveCriteria(all, "lae").map((c) => c.code)).toEqual(["A"]);
    expect(resolveCriteria(all, null).map((c) => c.code).sort()).toEqual(["A", "B"]);
  });
});

describe("criteria: band rule, floors and cap", () => {
  it("counts only the criterion with most points per indicator; all of them stay listed", () => {
    const t = evaluateCriteria(DEFAULT_CRITERIA, features({ MISS: 3 }), null, null);
    const miss = t.filter((x) => x.indicator === "MISS");
    expect(miss.map((x) => [x.code, x.counted])).toEqual([["MISS_3", true], ["MISS_2", false], ["MISS_1", false]]);
    expect(riskIndex(t)).toBe(30);
  });

  it("applies the band rule across related indicators (attendance group)", () => {
    const t = evaluateCriteria(
      DEFAULT_CRITERIA,
      features({ ABSENCE_COUNT: 5, CONSECUTIVE_ABSENCES: 3, ABSENCE_PCT: 30 }),
      null,
      null,
    );
    const counted = t.filter((x) => x.group === "ATTENDANCE" && x.counted);
    expect(counted).toHaveLength(1);
    expect(counted[0].points).toBe(25);
    expect(riskIndex(t)).toBe(25);
    // Every floor and forces_alert still applies.
    expect(t.filter((x) => x.forcesAlert).map((x) => x.code).sort()).toEqual(["ABS_5", "ABS_RUN_3"]);
  });

  it("a floor raises the severity above the band", () => {
    const r = run({ ATT: 3 });
    expect(r.riskIndex).toBe(20);
    expect(r.bandSeverity.code).toBe("BAJO");
    expect(r.severity.code).toBe("ALTO");
    expect(r.severitySource).toBe("FLOOR");
  });

  it("caps the index at 100", () => {
    const r = run({ AVG: 40, REQ: 120, MISS: 3, ABSENCE_COUNT: 6, GPA: 50 }, { REQ: 120, outcome: "FAIL" });
    expect(r.triggered.filter((t) => t.counted).reduce((s, t) => s + t.points, 0)).toBeGreaterThan(100);
    expect(r.riskIndex).toBe(100);
    expect(r.severity.code).toBe("CRITICO");
  });

  it("skips a criterion while its indicator has no data, instead of treating it as 0", () => {
    const lt = criterion({ code: "ABS_LOW", indicator: "ABSENCE_PCT", operator: "LT", threshold: 50 });
    expect(evaluateCriteria([lt], features({ ABSENCE_PCT: null }), null, null)).toEqual([]);
    expect(evaluateCriteria([lt], features({ ABSENCE_PCT: 0 }), null, null)).toHaveLength(1);
  });

  it("a result already decided as PASS fires nothing", () => {
    expect(run({ ATT: 3, AVG: 90 }, { REQ: 0, outcome: "PASS" }).triggered).toEqual([]);
  });

  it("a decided FAIL with nothing left to grade fires the system criterion", () => {
    const r = run({ AVG: 55, REQ: null }, { REQ: null, AVG: 55, GW: 100, outcome: "FAIL" });
    const sys = r.triggered.find((t) => t.code === "REQ_UNREACHABLE")!;
    expect(sys.text).toBe("Todo está calificado y no alcanza la nota mínima");
    expect(r.severity.code).toBe("CRITICO");
  });
});

describe("severity at band edges", () => {
  it.each([
    [0, "BAJO"],
    [29.99, "BAJO"],
    [30, "MODERADO"],
    [49.99, "MODERADO"],
    [50, "ALTO"],
    [74.99, "ALTO"],
    [75, "CRITICO"],
    [100, "CRITICO"],
  ])("score %s → %s", (score, code) => {
    expect(bandLevel(levels, score).code).toBe(code);
  });
});

describe("minimum evidence and forces_alert", () => {
  it("without sufficient evidence a normal criterion opens nothing", () => {
    const r = run({ AVG: 30 }, { GW: 10, AVG: 30 });
    expect(r.sufficientEvidence).toBe(false);
    expect(r.forcedAlert).toBe(false);
  });

  it("a forcing criterion opens the alert below the minimum evidence and with a low index", () => {
    const r = run({ MISS: 3 }, { GW: 5, AVG: null, REQ: 70 });
    expect(r.sufficientEvidence).toBe(false);
    expect(r.forcedAlert).toBe(true);
    expect(r.riskIndex).toBe(30);
    expect(r.severity.code).toBe("ALTO");
    expect(r.severity.opensAlert).toBe(true);
    expect(r.severitySource).toBe("FORCED");
  });

  it("forces_alert without a floor still reaches the lowest level that opens alerts", () => {
    const cfg = { ...config, criteria: [criterion({ code: "X", forcesAlert: true, points: 1 })] };
    const r = classify(rulesEstimate(), projection({ GW: 50 }), features({ MISS: 1 }), cfg, null, null);
    expect(r.severity.code).toBe("ALTO");
  });
});

describe("evidence indicators", () => {
  it("EXCUSED never counts; LATE counts only when the criterion says so", () => {
    const i = input({ attendance: sessions("PAELLP") });
    expect(computeEvidenceIndicators(i).ABSENCE_COUNT).toBe(1);
    expect(computeEvidenceIndicators(i, { windowDays: null, evaluationTypeFilter: [], countLateAsAbsence: true }).ABSENCE_COUNT).toBe(3);
    expect(computeEvidenceIndicators(i).ABSENCE_PCT).toBeCloseTo(100 / 6);
  });

  it("the consecutive run ends at the latest session and resets with PRESENT or EXCUSED", () => {
    expect(computeEvidenceIndicators(input({ attendance: sessions("AAPAAA") })).CONSECUTIVE_ABSENCES).toBe(3);
    expect(computeEvidenceIndicators(input({ attendance: sessions("AAAAE") })).CONSECUTIVE_ABSENCES).toBe(0);
    expect(computeEvidenceIndicators(input({ attendance: sessions("AALA") })).CONSECUTIVE_ABSENCES).toBe(1);
    expect(
      computeEvidenceIndicators(input({ attendance: sessions("AALA") }), { windowDays: null, evaluationTypeFilter: [], countLateAsAbsence: true })
        .CONSECUTIVE_ABSENCES,
    ).toBe(4);
  });

  it("attendance indicators are null without sessions", () => {
    expect(computeEvidenceIndicators(input())).toMatchObject({ ABSENCE_COUNT: null, ABSENCE_PCT: null, CONSECUTIVE_ABSENCES: null });
  });

  it("window_days counts only the last N days", () => {
    // 10 absences from March 1st; asOf April 1st; last 14 days = March 19–April 1.
    const i = input({ attendance: sessions("AAAAAAAAAAPPPPPPPPPPAAA") });
    const c = criterion({ code: "W", indicator: "ABSENCE_COUNT", threshold: 3, windowDays: 14 });
    const all = evaluateCriteria([criterion({ ...c, windowDays: null, code: "ALL" })], features({ ABSENCE_COUNT: 13 }), i, null);
    const windowed = evaluateCriteria([c], features({ ABSENCE_COUNT: 13 }), i, null);
    expect(all[0].value).toBe(13);
    expect(windowed[0].value).toBe(3);
    expect(evaluateCriteria([{ ...c, threshold: 4 }], features({ ABSENCE_COUNT: 13 }), i, null)).toEqual([]);
  });

  it("MISS_PCT is relative to the evaluations past due; LATE_SUBMISSIONS uses the due date", () => {
    const i = input({
      evaluations: [
        { id: "a", typeId: "TASK", weight: 10, maxScore: 100, dueDate: day("2026-03-01") },
        { id: "b", typeId: "TASK", weight: 10, maxScore: 100, dueDate: day("2026-03-10") },
        { id: "c", typeId: "EXAM", weight: 10, maxScore: 100, dueDate: day("2026-03-20") },
        { id: "d", typeId: "TASK", weight: 10, maxScore: 100, dueDate: day("2026-05-01") },
      ],
      submissions: new Map([["a", day("2026-03-03")]]),
    });
    expect(computeEvidenceIndicators(i)).toMatchObject({ MISS: 2, LATE_SUBMISSIONS: 1 });
    expect(computeEvidenceIndicators(i).MISS_PCT).toBeCloseTo(200 / 3);
    const onlyTasks = { windowDays: null, evaluationTypeFilter: ["TASK"], countLateAsAbsence: false };
    expect(computeEvidenceIndicators(i, onlyTasks)).toMatchObject({ MISS: 1, MISS_PCT: 50 });
    expect(computeEvidenceIndicators(input()).MISS_PCT).toBeNull();
  });

  it("feeds the live features of evaluateEnrollment", () => {
    const r = evaluateEnrollment(input({ attendance: sessions("PAAAAA") }), history, config, null);
    expect(r.features).toMatchObject({ ABSENCE_COUNT: 5, CONSECUTIVE_ABSENCES: 5 });
    expect(r.triggered.find((t) => t.code === "ABS_5")!.counted).toBe(true);
    expect(r.forcedAlert).toBe(true);
  });
});

describe("explanation", () => {
  it("lists the counted criteria with most points, then the required grade rounded up", () => {
    const r = run({ AVG: 48.5, ATT: 2, GPA: 61 }, { REQ: 66.15, GW: 35 });
    expect(r.factors.map((f) => f.text)).toEqual([
      "Promedio actual de 48.5 (menos de 50)",
      // Tied at 10 points: ordered by code (ATT_2 before GPA_LT_70).
      "Cursa la materia por 2.ª vez",
      "Promedio general de 61",
      "Necesita 67 en el 65 % restante",
    ]);
  });

  it("says so when nothing fired", () => {
    expect(run({}, { REQ: null, AVG: null }).factors).toEqual([
      { code: "NONE", contribution: 0, text: "Sin factores de riesgo relevantes" },
    ]);
  });

  it("fills the placeholders of the template", () => {
    const c = criterion({ threshold: 3, windowDays: 14 });
    expect(fillTemplate("{value} faltas en {window} (umbral {threshold})", 4, c)).toBe("4 faltas en 14 días (umbral 3)");
    expect(fillTemplate("{value}", null, c)).toBe("—");
  });
});

describe("configuration validation", () => {
  const ok = { parameters: { enabled: true, minGradedWeightPct: 20, maxCreditsReference: 30 }, levels: DEFAULT_LEVELS, criteria: DEFAULT_CRITERIA };

  it("accepts the defaults", () => {
    expect(validateConfig(ok)).toEqual([]);
  });

  it("bands must start at 0, not overlap and grow in rank", () => {
    const shifted = DEFAULT_LEVELS.map((l) => (l.code === "BAJO" ? { ...l, minIndex: 5 } : l));
    expect(validateLevels(shifted)).toContain("La primera banda debe empezar en 0");
    const overlap = DEFAULT_LEVELS.map((l) => (l.code === "ALTO" ? { ...l, minIndex: 30 } : l));
    expect(validateLevels(overlap).join()).toMatch(/se solapan/);
    const rank = DEFAULT_LEVELS.map((l) => (l.code === "CRITICO" ? { ...l, rank: 2 } : l));
    expect(validateLevels(rank).join()).toMatch(/debe ser más grave/);
  });

  it("at least one level opens alerts, and the most severe one does", () => {
    const none = DEFAULT_LEVELS.map((l) => ({ ...l, opensAlert: false }));
    expect(validateLevels(none)).toContain("Al menos un nivel activo debe abrir alertas");
    const moderate = DEFAULT_LEVELS.map((l) => (l.code === "MODERADO" ? { ...l, opensAlert: true } : l));
    expect(validateLevels(moderate)).toEqual([]);
  });

  it("an inactive level leaves the others contiguous", () => {
    const off = DEFAULT_LEVELS.map((l) => (l.code === "MODERADO" ? { ...l, isActive: false } : l));
    expect(validateLevels(off)).toEqual([]);
  });

  it("checks the options a criterion may use", () => {
    expect(validateCriterion(criterion({ indicator: "AVG", windowDays: 7 }), DEFAULT_LEVELS).join()).toMatch(/ventana/);
    expect(validateCriterion(criterion({ indicator: "AVG", evaluationTypeFilter: ["x"] }), DEFAULT_LEVELS).join()).toMatch(/tipo de evaluación/);
    expect(validateCriterion(criterion({ indicator: "MISS", countLateAsAbsence: true }), DEFAULT_LEVELS).join()).toMatch(/tardanzas/);
    expect(validateCriterion(criterion({ points: 120 }), DEFAULT_LEVELS).join()).toMatch(/puntos/);
    expect(validateCriterion(criterion({ minSeverityCode: "NOPE" }), DEFAULT_LEVELS).join()).toMatch(/no existe/);
    expect(validateCriterion(criterion({ code: "bad code" }), DEFAULT_LEVELS).join()).toMatch(/código/);
  });

  it("the system criterion cannot be removed nor change indicator; codes are unique per scope", () => {
    const without = { ...ok, criteria: DEFAULT_CRITERIA.filter((c) => c.code !== "REQ_UNREACHABLE") };
    expect(validateConfig(without).join()).toMatch(/no se puede eliminar/);
    const changed = { ...ok, criteria: DEFAULT_CRITERIA.map((c) => (c.code === "REQ_UNREACHABLE" ? { ...c, indicator: "AVG" as const } : c)) };
    expect(validateConfig(changed).join()).toMatch(/indicador REQ/);
    const dup = { ...ok, criteria: [...DEFAULT_CRITERIA, DEFAULT_CRITERIA[0]] };
    expect(validateConfig(dup).join()).toMatch(/repetido/);
    const override = { ...ok, criteria: [...DEFAULT_CRITERIA, { ...DEFAULT_CRITERIA[0], careerId: "isc" }] };
    expect(validateConfig(override)).toEqual([]);
  });
});

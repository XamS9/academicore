import { describe, expect, it } from "vitest";
import { parseAttendanceCsv } from "../../attendance/attendance.service";
import { interventionRequirements } from "../interventions/interventions.service";
import { assertNote } from "../catalogs/catalogs.service";
import { calibrationSentence } from "../queries/explanation";
import { median } from "../queries/effectiveness.service";

describe("intervention required fields", () => {
  it("a referral, by type or by outcome, needs its target", () => {
    expect(interventionRequirements("REFERRAL", "NO_SHOW").referralTarget).toBe(true);
    expect(interventionRequirements("MEETING", "REFERRED").referralTarget).toBe(true);
    expect(interventionRequirements("MEETING", "NO_SHOW").referralTarget).toBe(false);
  });

  it("an agreed plan or a pending follow-up needs the next follow-up date", () => {
    expect(interventionRequirements("MEETING", "PLAN_AGREED").nextFollowUp).toBe(true);
    expect(interventionRequirements("TUTORING", "FOLLOW_UP_PENDING").nextFollowUp).toBe(true);
    expect(interventionRequirements("TUTORING", "NO_ACTION_NEEDED").nextFollowUp).toBe(false);
  });

  it("a follow-up points to the intervention it follows", () => {
    expect(interventionRequirements("FOLLOW_UP", "PLAN_AGREED").parent).toBe(true);
    expect(interventionRequirements("MEETING", "PLAN_AGREED").parent).toBe(false);
  });
});

describe("catalog items that require a note", () => {
  it("rejects a missing or short note only when the item requires it", () => {
    expect(() => assertNote({ requiresNote: true, label: "Otro" }, "corta")).toThrow(/requiere una nota/);
    expect(() => assertNote({ requiresNote: true, label: "Otro" }, null)).toThrow(/requiere una nota/);
    expect(() => assertNote({ requiresNote: true, label: "Otro" }, "Una explicación suficiente")).not.toThrow();
    expect(() => assertNote({ requiresNote: false, label: "Mejoró" }, null)).not.toThrow();
  });
});

describe("attendance CSV", () => {
  it("accepts a header, Spanish or English statuses, commas or semicolons", () => {
    const { rows, errors } = parseAttendanceCsv("codigo,fecha,estado\nE1,2026-03-01,Presente\nE2;2026-03-01;ausente\nE3,2026-03-01,LATE\n");
    expect(errors).toEqual([]);
    expect(rows.map((r) => r.status)).toEqual(["PRESENT", "ABSENT", "LATE"]);
  });

  it("reports every bad line", () => {
    const { errors } = parseAttendanceCsv("E1,2026-13-45,P\nE2,2026-03-01,quizás\nE3,2026-03-01\n,2026-03-01,P");
    expect(errors).toHaveLength(4);
    expect(errors[1]).toMatch(/Línea 2: estado desconocido/);
  });
});

describe("explanation and report helpers", () => {
  const bins = [
    { meanPredicted: 0.05, observed: 0.04, n: 100 },
    { meanPredicted: 0.4, observed: 0.38, n: 100 },
    { meanPredicted: 0.7, observed: 0.72, n: 100 },
  ];
  it("phrases the closest calibration bin out of 10", () => {
    expect(calibrationSentence(0.62, bins)!.text).toBe(
      "En la validación, de cada 10 estudiantes con un valor similar, 7 reprobaron.",
    );
    expect(calibrationSentence(0.5, [])).toBeNull();
  });

  it("median of an even and an odd list", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("coefficients in plain words", () => {
  it("phrases the change in odds per standard deviation, strongest first", async () => {
    const { explainCoefficients } = await import("../model/coefficient-text");
    const r = explainCoefficients(
      { intercept: -1, AVG: -0.7, MISS: 0.69, LOAD: 0.01 },
      { AVG: { mean: 70, std: 14.2 }, MISS: { mean: 0.5, std: 0.8 }, LOAD: { mean: 0.5, std: 0.2 } },
    );
    expect(r.map((x) => x.code)).toEqual(["AVG", "MISS", "LOAD"]);
    expect(r[0].text).toBe("Cuando «Promedio actual» sube 14, la posibilidad de reprobar se divide por 2.0.");
    expect(r[1].text).toBe("Cuando «Entregas sin realizar» sube 0.8, la posibilidad de reprobar se multiplica por 2.0.");
    expect(r[2].direction).toBe("NONE");
  });
});

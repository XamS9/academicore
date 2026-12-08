/**
 * SATA — compares variants of the default criteria and bands on the synthetic cohort.
 * Usage: npm run sata:tune [-- --seeds 3]
 * Evidence for IMPLEMENTATION_NOTES §10 (final default criteria and level bands).
 */
import { isAlertRelevant } from "../src/modules/early-warning/assessment/classifier";
import { evaluateEnrollment } from "../src/modules/early-warning/assessment/evaluate";
import type { CriterionConfig, RiskConfig } from "../src/modules/early-warning/assessment/types";
import { defaultRiskConfig } from "../src/modules/early-warning/config/defaults";
import { auc } from "../src/modules/early-warning/model/model-evaluation";
import { CUTS, gradesForCut, snapshotAt } from "../src/modules/early-warning/model/training-dataset";
import { generateCohort, toClosedEnrollments } from "../src/modules/early-warning/synthetic/cohort-generator";

const base = defaultRiskConfig(60);
const tweak = (patch: Record<string, Partial<CriterionConfig> | null>): RiskConfig => ({
  ...base,
  criteria: base.criteria
    .filter((c) => patch[c.code] !== null)
    .map((c) => ({ ...c, ...(patch[c.code] ?? {}) })),
});
const VARIANTS: Record<string, RiskConfig> = {
  "defaults": base,
  "no attendance": tweak({ ABS_3: null, ABS_5: null, ABS_RUN_3: null, ABS_PCT_15: null, ABS_PCT_25: null }),
  "ABS_3 → 4 abs.": tweak({ ABS_3: { threshold: 4 } }),
  "MISS_1 off": tweak({ MISS_1: null }),
  "no forces_alert": tweak({ MISS_3: { forcesAlert: false }, ABS_5: { forcesAlert: false }, ABS_RUN_3: { forcesAlert: false } }),
  "Alto from 40": { ...base, levels: base.levels.map((l) => (l.code === "ALTO" ? { ...l, minIndex: 40 } : l)) },
  "Alto from 60": { ...base, levels: base.levels.map((l) => (l.code === "ALTO" ? { ...l, minIndex: 60 } : l)) },
};

const seedsArg = process.argv.indexOf("--seeds");
const seeds = seedsArg > 0 ? Number(process.argv[seedsArg + 1]) : 3;
const pct = (n: number, d: number) => (d === 0 ? "  —  " : `${((100 * n) / d).toFixed(1).padStart(5)}`);

const cohorts = Array.from({ length: seeds }, (_, s) => toClosedEnrollments(generateCohort({ seed: 20261201 + s })).filter((e) => e.grades.length > 0));
console.log(`${seeds} seeds, ${cohorts.reduce((s, c) => s + c.length, 0)} graded enrollments; % of enrollments, recall and precision of opened alerts`);
console.log(`${"variant".padEnd(18)} cut | alerts recall  prec. |  AUC  | early alerts (<20 % graded)`);
for (const [name, config] of Object.entries(VARIANTS)) {
  for (const cut of [10, ...CUTS]) {
    let n = 0, fails = 0, alerts = 0, caught = 0, early = 0;
    const scores: { score: number; failed: boolean }[] = [];
    for (const all of cohorts) {
      for (const e of all) {
        const { partial, history } = snapshotAt(e, gradesForCut(e, cut), config, "beforeNext");
        const r = evaluateEnrollment(partial, history, config, null, null);
        n += 1;
        if (!e.passed) fails += 1;
        scores.push({ score: r.riskIndex, failed: !e.passed });
        if (isAlertRelevant(r) && r.severity.opensAlert) {
          alerts += 1;
          if (!e.passed) caught += 1;
          if (!r.sufficientEvidence) early += 1;
        }
      }
    }
    console.log(`${(cut === 10 ? name : "").padEnd(18)} ${String(cut).padStart(3)} | ${pct(alerts, n)}  ${pct(caught, fails)}  ${pct(caught, alerts)} | ${auc(scores)!.toFixed(3)} | ${pct(early, n)}`);
  }
}

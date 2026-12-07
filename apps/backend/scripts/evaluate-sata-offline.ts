/**
 * SATA — offline evaluation (increment 0). No database needed.
 * Usage: npm run sata:evaluate [-- --seeds 5]
 */
import { trainLogisticRegression } from "../src/modules/early-warning/model/logistic-regression";
import { activationGate, evaluateModel } from "../src/modules/early-warning/model/model-evaluation";
import { buildTrainingRows } from "../src/modules/early-warning/model/training-dataset";
import { generateCohort, toClosedEnrollments } from "../src/modules/early-warning/synthetic/cohort-generator";

const config = { passingGrade: 60, minGradedWeightPct: 20, mediumThreshold: 0.35, highThreshold: 0.6, maxCreditsReference: 30 };
const seedsArg = process.argv.indexOf("--seeds");
const seedCount = seedsArg > 0 ? Number(process.argv[seedsArg + 1]) : 1;
const f = (v: number | null) => (v === null ? "—" : v.toFixed(3));

async function main() {
  for (let s = 0; s < seedCount; s++) {
    const seed = 20261201 + s;
    const cohort = generateCohort({ seed });
    const all = toClosedEnrollments(cohort);
    const testPeriod = cohort.periods[cohort.periods.length - 1].id;
    const train = all.filter((e) => e.periodId !== testPeriod);
    const test = all.filter((e) => e.periodId === testPeriod);
    const rows = await buildTrainingRows(train, config);
    const started = Date.now();
    const spec = await trainLogisticRegression(rows);
    const trainingMs = Date.now() - started;
    const metrics = await evaluateModel(test, config, { id: "offline", ...spec });
    const gate = activationGate(metrics);

    console.log(`\n=== seed ${seed} ===`);
    console.log(`enrollments ${all.length} (train ${train.length}, test ${test.length}), fail rate ${(100 * all.filter((e) => !e.passed).length / all.length).toFixed(1)} %, drops ${cohort.enrollments.filter((e) => e.status === "DROPPED").length}`);
    console.log(`rows ${rows.length}, ${spec.iterations} iterations (converged: ${spec.converged}), ${trainingMs} ms`);
    for (const cut of [30, 50, 70] as const) {
      const m = metrics.cuts[cut];
      console.log(`cut ${cut}%: AUC model ${f(m.auc.model)} rules ${f(m.auc.rules)} avg ${f(m.auc.average)} | Brier ${f(m.brier.model)} vs ${f(m.brier.rules)} | recall@15 ${f(m.recallTop15.model)} vs ${f(m.recallTop15.rules)}`);
    }
    console.log("median GW at first HIGH:", metrics.medianFirstHighPct);
    console.log("careers:", metrics.careers.map((c) => `${c.career} FNR ${f(c.falseNegativeRate)} (${c.failures} fails)`).join(", "), "gap", f(metrics.falseNegativeGap));
    console.log("gate:", gate);
    if (s === 0) console.log("coefficients:", Object.fromEntries(Object.entries(spec.coefficients).map(([k, v]) => [k, Number(v.toFixed(3))])), "β0", spec.intercept.toFixed(3));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });

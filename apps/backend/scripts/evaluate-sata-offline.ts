/**
 * SATA — offline evaluation. No database needed.
 * Usage: npm run sata:evaluate [-- --seeds 5]
 *
 * For each seed: the trained model against the RULES index (activation gate), and the
 * evidence used to tune the default criteria: severity distribution, alert volume,
 * recall and precision at 30/50/70 % graded, and how often each criterion fires.
 */
import { isAlertRelevant } from "../src/modules/early-warning/assessment/classifier";
import { defaultRiskConfig } from "../src/modules/early-warning/config/defaults";
import { trainLogisticRegression } from "../src/modules/early-warning/model/logistic-regression";
import { activationGate, auc, evaluateModel } from "../src/modules/early-warning/model/model-evaluation";
import { buildTrainingRows, CUTS, gradesForCut, snapshotAt } from "../src/modules/early-warning/model/training-dataset";
import { evaluateEnrollment } from "../src/modules/early-warning/assessment/evaluate";
import { generateCohort, toClosedEnrollments } from "../src/modules/early-warning/synthetic/cohort-generator";

const config = defaultRiskConfig(60);
const seedsArg = process.argv.indexOf("--seeds");
const seedCount = seedsArg > 0 ? Number(process.argv[seedsArg + 1]) : 1;
const f = (v: number | null) => (v === null ? "—" : v.toFixed(3));
const pct = (n: number, d: number) => (d === 0 ? "—" : `${((100 * n) / d).toFixed(1)} %`);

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
    const absences = cohort.attendance.filter((a) => a.status === "ABSENT").length;

    console.log(`\n=== seed ${seed} ===`);
    console.log(`enrollments ${all.length} (train ${train.length}, test ${test.length}), fail rate ${pct(all.filter((e) => !e.passed).length, all.length)}, drops ${cohort.enrollments.filter((e) => e.status === "DROPPED").length}, absence rate ${pct(absences, cohort.attendance.length)}`);
    console.log(`rows ${rows.length}, ${spec.iterations} iterations (converged: ${spec.converged}), ${trainingMs} ms`);
    for (const cut of CUTS) {
      const m = metrics.cuts[cut];
      console.log(`cut ${cut}%: AUC model ${f(m.auc.model)} rules(index) ${f(m.auc.rules)} avg ${f(m.auc.average)} | Brier model ${f(m.brier.model)} | recall@15 ${f(m.recallTop15.model)} vs ${f(m.recallTop15.rules)}`);
    }
    console.log("median GW at first alert:", metrics.medianFirstHighPct);
    console.log("careers:", metrics.careers.map((c) => `${c.career} FNR ${f(c.falseNegativeRate)} (${c.failures} fails)`).join(", "), "gap", f(metrics.falseNegativeGap));
    console.log("gate:", gate);

    // ── Default criteria under RULES, on every closed enrollment with grades ──
    const graded = all.filter((e) => e.grades.length > 0);
    const failures = graded.filter((e) => !e.passed).length;
    for (const cut of CUTS) {
      const bySeverity = new Map<string, number>();
      let alerts = 0;
      let caught = 0;
      const scores: { score: number; failed: boolean }[] = [];
      const fired = new Map<string, { n: number; failed: number; counted: number }>();
      for (const e of graded) {
        // Just before the next grade, so overdue work is visible, as in a live period.
        const { partial, history } = snapshotAt(e, gradesForCut(e, cut), config, "beforeNext");
        const r = evaluateEnrollment(partial, history, config, null, null);
        bySeverity.set(r.severity.code, (bySeverity.get(r.severity.code) ?? 0) + 1);
        scores.push({ score: r.riskIndex, failed: !e.passed });
        const alert = isAlertRelevant(r) && r.severity.opensAlert;
        if (alert) {
          alerts += 1;
          if (!e.passed) caught += 1;
        }
        for (const t of r.triggered) {
          const x = fired.get(t.code) ?? { n: 0, failed: 0, counted: 0 };
          x.n += 1;
          if (!e.passed) x.failed += 1;
          if (t.counted) x.counted += 1;
          fired.set(t.code, x);
        }
      }
      const dist = config.levels.map((l) => `${l.code} ${pct(bySeverity.get(l.code) ?? 0, graded.length)}`).join(" · ");
      console.log(`RULES @${cut}%: AUC index ${f(auc(scores))} | ${dist} | alerts ${pct(alerts, graded.length)} | recall ${pct(caught, failures)} | precision ${pct(caught, alerts)}`);
      if (cut === 50 && s === 0) {
        for (const [code, x] of [...fired.entries()].sort((a, b) => b[1].n - a[1].n)) {
          console.log(`   ${code.padEnd(16)} fires ${pct(x.n, graded.length).padStart(8)}  counted ${pct(x.counted, x.n).padStart(8)}  of them failed ${pct(x.failed, x.n).padStart(8)}`);
        }
      }
    }
    if (s === 0) {
      console.log("coefficients:", Object.fromEntries(Object.entries(spec.coefficients).map(([k, v]) => [k, Number((v ?? 0).toFixed(3))])), "β0", spec.intercept.toFixed(3));
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });

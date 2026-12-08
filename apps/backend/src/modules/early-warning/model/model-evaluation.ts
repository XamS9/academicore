import { isAlertRelevant } from "../assessment/classifier";
import type { ActiveModel, RiskConfig } from "../assessment/types";
import { breathe } from "./breathe";
import { CUTS, gradesForCut, replay, type ClosedEnrollment, type Cut } from "./training-dataset";

export const MIN_AUC_GAIN = 0.05;
export const MAX_FNR_GAP = 0.1;
/** Below this many failures a career's false-negative rate is mostly noise. */
export const MIN_FAILURES_PER_CAREER = 20;
const ALERT_BUDGET = 0.15;

export interface Prediction {
  score: number;
  failed: boolean;
}

/** Area under the ROC curve from average ranks (ties count half). Null without both classes. */
export function auc(predictions: Prediction[]): number | null {
  const sorted = [...predictions].sort((a, b) => a.score - b.score);
  let positives = 0;
  let rankSum = 0;
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j < sorted.length && sorted[j].score === sorted[i].score) j++;
    const averageRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) {
      if (sorted[k].failed) {
        positives += 1;
        rankSum += averageRank;
      }
    }
    i = j;
  }
  const negatives = sorted.length - positives;
  if (positives === 0 || negatives === 0) return null;
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

export function brier(predictions: Prediction[]): number | null {
  if (predictions.length === 0) return null;
  return (
    predictions.reduce((sum, p) => sum + (p.score - (p.failed ? 1 : 0)) ** 2, 0) /
    predictions.length
  );
}

/** Share of all failures found among the `budget` fraction with the highest score. */
export function recallAtBudget(predictions: Prediction[], budget = ALERT_BUDGET): number | null {
  const failures = predictions.filter((p) => p.failed).length;
  if (failures === 0) return null;
  const top = [...predictions]
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.round(predictions.length * budget));
  return top.filter((p) => p.failed).length / failures;
}

export interface CalibrationBin {
  meanPredicted: number;
  observed: number;
  n: number;
}

export function calibration(predictions: Prediction[], bins = 10): CalibrationBin[] {
  const sorted = [...predictions].sort((a, b) => a.score - b.score);
  const result: CalibrationBin[] = [];
  for (let b = 0; b < bins; b++) {
    const slice = sorted.slice(
      Math.floor((b * sorted.length) / bins),
      Math.floor(((b + 1) * sorted.length) / bins),
    );
    if (slice.length === 0) continue;
    result.push({
      meanPredicted: slice.reduce((s, p) => s + p.score, 0) / slice.length,
      observed: slice.filter((p) => p.failed).length / slice.length,
      n: slice.length,
    });
  }
  return result;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

export interface CutMetrics {
  n: number;
  failures: number;
  auc: { model: number | null; rules: number | null; average: number | null };
  brier: { model: number | null; rules: number | null };
  recallTop15: { model: number | null; rules: number | null };
}

export interface CareerMetrics {
  career: string;
  n: number;
  failures: number;
  falseNegativeRate: number | null;
  /** False when the career has too few failures to be compared. */
  compared: boolean;
}

export interface ModelMetrics {
  cuts: Record<Cut, CutMetrics>;
  calibration: CalibrationBin[];
  careers: CareerMetrics[];
  falseNegativeGap: number | null;
  /** Median graded weight at the first alert-opening severity of failed enrollments; null if most are never flagged. */
  medianFirstHighPct: { model: number | null; rules: number | null };
}

function firstHighWeight(
  e: ClosedEnrollment,
  config: RiskConfig,
  model: ActiveModel | null,
): number {
  for (let count = 1; count <= e.grades.length; count++) {
    const r = replay(e, count, config, model);
    if (isAlertRelevant(r) && r.severity.opensAlert) return r.projection.GW;
  }
  return Infinity;
}

const finite = (v: number | null) => (v !== null && Number.isFinite(v) ? v : null);

/** Metrics CI1–CI5 on the holdout periods, replaying every enrollment at each cut. */
export async function evaluateModel(
  holdout: ClosedEnrollment[],
  config: RiskConfig,
  model: ActiveModel,
): Promise<ModelMetrics> {
  const enrollments = holdout.filter((e) => e.grades.length > 0);
  const cuts = {} as Record<Cut, CutMetrics>;
  let calibrationBins: CalibrationBin[] = [];
  const careers = new Map<string, { n: number; failures: number; missed: number }>();

  for (const cut of CUTS) {
    const byModel: Prediction[] = [];
    const byRules: Prediction[] = [];
    const byAverage: Prediction[] = [];
    for (const [i, e] of enrollments.entries()) {
      await breathe(i);
      const count = gradesForCut(e, cut);
      const failed = !e.passed;
      const m = replay(e, count, config, model);
      const r = replay(e, count, config, null);
      byModel.push({ score: m.estimate.p ?? m.riskIndex / 100, failed });
      // RULES is the criteria index, not a probability: index / 100 ranks the same way.
      byRules.push({ score: r.riskIndex / 100, failed });
      byAverage.push({
        score: (m.projection.AVG ?? 0) < config.passingGrade ? 1 : 0,
        failed,
      });
      if (cut === 50) {
        const c = careers.get(e.careerCode) ?? { n: 0, failures: 0, missed: 0 };
        c.n += 1;
        if (failed) {
          c.failures += 1;
          if (!(isAlertRelevant(m) && m.severity.opensAlert)) c.missed += 1;
        }
        careers.set(e.careerCode, c);
      }
    }
    cuts[cut] = {
      n: byModel.length,
      failures: byModel.filter((p) => p.failed).length,
      auc: { model: auc(byModel), rules: auc(byRules), average: auc(byAverage) },
      brier: { model: brier(byModel), rules: brier(byRules) },
      recallTop15: { model: recallAtBudget(byModel), rules: recallAtBudget(byRules) },
    };
    if (cut === 50) calibrationBins = calibration(byModel);
  }

  const careerMetrics: CareerMetrics[] = [...careers.entries()]
    .map(([career, c]) => ({
      career,
      n: c.n,
      failures: c.failures,
      falseNegativeRate: c.failures > 0 ? c.missed / c.failures : null,
      compared: c.failures >= MIN_FAILURES_PER_CAREER,
    }))
    .sort((a, b) => a.career.localeCompare(b.career));
  const rates = careerMetrics.filter((c) => c.compared).map((c) => c.falseNegativeRate!);

  const firstHigh = { model: [] as number[], rules: [] as number[] };
  for (const [i, e] of enrollments.filter((x) => !x.passed).entries()) {
    await breathe(i);
    firstHigh.model.push(firstHighWeight(e, config, model));
    firstHigh.rules.push(firstHighWeight(e, config, null));
  }

  return {
    cuts,
    calibration: calibrationBins,
    careers: careerMetrics,
    falseNegativeGap: rates.length >= 2 ? Math.max(...rates) - Math.min(...rates) : null,
    medianFirstHighPct: {
      model: finite(median(firstHigh.model)),
      rules: finite(median(firstHigh.rules)),
    },
  };
}

export interface GateResult {
  canActivate: boolean;
  reasons: string[];
}

/** Activation gate (CI1 and CI5). Reasons are shown next to the disabled button. */
export function activationGate(
  metrics: Pick<ModelMetrics, "cuts" | "falseNegativeGap">,
): GateResult {
  const reasons: string[] = [];
  const { model, rules, average } = metrics.cuts[50].auc;
  if (model === null || rules === null || average === null) {
    reasons.push("El período de prueba no tiene aprobados y reprobados suficientes para medir el AUC.");
  } else {
    if (model <= rules) {
      reasons.push(
        `El AUC del modelo (${model.toFixed(3)}) no supera al del método REGLAS (${rules.toFixed(3)}).`,
      );
    }
    if (model - average < MIN_AUC_GAIN) {
      reasons.push(
        `El AUC del modelo (${model.toFixed(3)}) no supera por ${MIN_AUC_GAIN} al de la regla del promedio (${average.toFixed(3)}).`,
      );
    }
  }
  if (metrics.falseNegativeGap !== null && metrics.falseNegativeGap > MAX_FNR_GAP) {
    reasons.push(
      `Los falsos negativos difieren ${(metrics.falseNegativeGap * 100).toFixed(1)} puntos entre carreras; el máximo es ${MAX_FNR_GAP * 100}.`,
    );
  }
  return { canActivate: reasons.length === 0, reasons };
}

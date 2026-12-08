import type { Prisma, RiskSeverityLevel } from "@prisma/client";
import { activeLevels, bandLevel } from "../assessment/criteria";
import { factorText } from "../assessment/factor-templates";
import type {
  ConfigSnapshot,
  FeatureVector,
  IndicatorCode,
  SeverityLevelConfig,
  TriggeredCriterion,
} from "../assessment/types";
import { INDICATOR_CODES } from "../assessment/types";
import { levelFromRow } from "../config/config.repository";
import { INDICATOR_LABELS } from "../config/indicators";

export const explanationInclude = {
  severity: true,
  configVersion: true,
  model: { select: { version: true, metrics: true } },
} satisfies Prisma.RiskAssessmentInclude;

type AssessmentRow = Prisma.RiskAssessmentGetPayload<{ include: typeof explanationInclude }>;

interface CalibrationBin {
  meanPredicted: number;
  observed: number;
  n: number;
}

/** «De cada 10 estudiantes con un valor similar, X reprobaron», from the holdout calibration. */
export function calibrationSentence(p: number, bins: CalibrationBin[] | undefined) {
  if (!bins || bins.length === 0) return null;
  const bin = bins.reduce((best, b) =>
    Math.abs(b.meanPredicted - p) < Math.abs(best.meanPredicted - p) ? b : best,
  );
  const outOfTen = Math.round(bin.observed * 10);
  return {
    meanPredicted: bin.meanPredicted,
    observed: bin.observed,
    n: bin.n,
    outOfTen,
    text: `En la validación, de cada 10 estudiantes con un valor similar, ${outOfTen} reprobaron.`,
  };
}

/** Number shown: the index under RULES, p × 100 under MODEL. */
export function scoreOf(a: { method: string; riskIndex: Prisma.Decimal; probability: Prisma.Decimal | null }) {
  return a.method === "MODEL" && a.probability !== null ? Number(a.probability) * 100 : Number(a.riskIndex);
}

/**
 * Everything «¿Cómo se calculó?» shows for one assessment, with the configuration
 * version it was computed with. Assessments written before the criteria existed have
 * no version; they are explained with the current levels and flagged as legacy.
 */
export function buildExplanation(a: AssessmentRow, currentLevels: RiskSeverityLevel[]) {
  const snapshot = (a.configVersion?.snapshot ?? null) as ConfigSnapshot | null;
  const levels: SeverityLevelConfig[] = activeLevels(snapshot ? snapshot.levels : currentLevels.map(levelFromRow));
  const features = a.features as unknown as FeatureVector;
  const triggered = (a.triggeredCriteria ?? []) as unknown as TriggeredCriterion[];
  const score = scoreOf(a);
  const band = levels.length > 0 ? bandLevel(levels, score) : null;
  const severity = levelFromRow(a.severity);
  const sum = triggered.filter((t) => t.counted).reduce((s, t) => s + t.points, 0);
  const floors = triggered.filter((t) => t.floorSeverity || t.forcesAlert);
  const raisedByFloor = band !== null && severity.rank > band.rank;
  // Floors are stored by code; show the level's name (from the version, else the current one).
  const levelName = (code: string | null) =>
    code === null ? null : (levels.find((l) => l.code === code) ?? currentLevels.find((l) => l.code === code))?.name ?? code;

  const contributions = (a.modelContributions ?? null) as Partial<Record<IndicatorCode, number>> | null;
  const metrics = a.model?.metrics as unknown as { calibration?: CalibrationBin[] } | undefined;
  const p = a.probability === null ? null : Number(a.probability);

  return {
    assessmentId: a.id,
    computedAt: a.computedAt,
    method: a.method,
    legacy: a.configVersionId === null,
    score: Number(score.toFixed(2)),
    riskIndex: Number(a.riskIndex),
    probability: a.method === "MODEL" ? p : null,
    sufficientEvidence: a.sufficientEvidence,
    forcedAlert: a.forcedAlert,
    minGradedWeightPct: snapshot?.parameters.minGradedWeightPct ?? null,
    gradedWeightPct: Number(a.gradedWeightPct),
    indicators: INDICATOR_CODES.map((code) => ({
      code,
      label: INDICATOR_LABELS[code].label,
      description: INDICATOR_LABELS[code].description,
      unit: INDICATOR_LABELS[code].unit,
      value: features[code] ?? null,
    })),
    criteria: triggered.map((t) => ({ ...t, floorSeverityName: levelName(t.floorSeverity) })),
    sum,
    cap: 100,
    band: band && {
      code: band.code,
      name: band.name,
      color: band.color,
      minIndex: band.minIndex,
      maxIndex: levels[levels.indexOf(band) + 1]?.minIndex ?? 100,
    },
    severity: { code: severity.code, name: severity.name, color: severity.color, opensAlert: severity.opensAlert },
    raisedByFloor,
    floors: floors.map((t) => ({
      code: t.code,
      name: t.name,
      floorSeverity: t.floorSeverity,
      floorSeverityName: levelName(t.floorSeverity),
      forcesAlert: t.forcesAlert,
    })),
    configVersion: a.configVersion && {
      id: a.configVersion.id,
      version: a.configVersion.version,
      createdAt: a.configVersion.createdAt,
    },
    model:
      a.method === "MODEL" && p !== null
        ? {
            version: a.model?.version ?? null,
            topContributions: Object.entries(contributions ?? {})
              .filter(([, c]) => (c ?? 0) > 0)
              .sort(([, x], [, y]) => (y ?? 0) - (x ?? 0))
              .slice(0, 5)
              .map(([code, c]) => ({
                code,
                label: INDICATOR_LABELS[code as IndicatorCode]?.label ?? code,
                contribution: c,
                text: factorText(code as IndicatorCode, features),
              })),
            calibration: calibrationSentence(p, metrics?.calibration),
          }
        : null,
  };
}

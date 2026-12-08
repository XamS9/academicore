import { SYSTEM_UNREACHABLE_CODE } from "../assessment/criteria";
import type { CriterionConfig, IndicatorCode, Operator, RiskConfig, SeverityLevelConfig } from "../assessment/types";

/** Same values as the migration `20261208100000_sata_configurable_criteria`. */
export const DEFAULT_LEVELS: SeverityLevelConfig[] = [
  { code: "BAJO", name: "Bajo", color: "#2e7d32", rank: 1, minIndex: 0, opensAlert: false, autoResolves: true, notifyTeacher: false, notifyCoordinators: false, responseDays: null, isActive: true },
  { code: "MODERADO", name: "Moderado", color: "#ed6c02", rank: 2, minIndex: 30, opensAlert: false, autoResolves: false, notifyTeacher: false, notifyCoordinators: false, responseDays: null, isActive: true },
  { code: "ALTO", name: "Alto", color: "#d32f2f", rank: 3, minIndex: 50, opensAlert: true, autoResolves: false, notifyTeacher: true, notifyCoordinators: true, responseDays: 5, isActive: true },
  { code: "CRITICO", name: "Crítico", color: "#7b1fa2", rank: 4, minIndex: 75, opensAlert: true, autoResolves: false, notifyTeacher: true, notifyCoordinators: true, responseDays: 2, isActive: true },
];

function criterion(
  code: string,
  name: string,
  indicator: IndicatorCode,
  operator: Operator,
  threshold: number,
  points: number,
  factorText: string,
  extra: Partial<CriterionConfig> = {},
): CriterionConfig {
  return {
    code,
    name,
    indicator,
    operator,
    threshold,
    points,
    minSeverityCode: null,
    forcesAlert: false,
    windowDays: null,
    evaluationTypeFilter: [],
    countLateAsAbsence: false,
    factorText,
    careerId: null,
    isActive: true,
    isSystem: false,
    ...extra,
  };
}

/**
 * Default criteria (change request §1.3). The values were checked against the
 * synthetic cohort (`npm run sata:evaluate`); see IMPLEMENTATION_NOTES §10.
 */
export const DEFAULT_CRITERIA: CriterionConfig[] = [
  criterion("AVG_LT_60", "Promedio por debajo de 60", "AVG", "LT", 60, 20, "Promedio actual de {value} (menos de {threshold})"),
  criterion("AVG_LT_50", "Promedio por debajo de 50", "AVG", "LT", 50, 30, "Promedio actual de {value} (menos de {threshold})"),
  criterion("REQ_GT_85", "Necesita más de 85 en lo que falta", "REQ", "GT", 85, 20, "Necesita {value} en lo que falta (más de {threshold})"),
  criterion(SYSTEM_UNREACHABLE_CODE, "No alcanza la nota mínima", "REQ", "GT", 100, 100, "No alcanza la nota mínima con lo que falta (necesitaría {value})", { minSeverityCode: "CRITICO", isSystem: true }),
  criterion("MISS_1", "1 entrega sin realizar", "MISS", "GTE", 1, 10, "{value} entregas sin realizar (umbral: {threshold})"),
  criterion("MISS_2", "2 entregas sin realizar", "MISS", "GTE", 2, 20, "{value} entregas sin realizar (umbral: {threshold})"),
  criterion("MISS_3", "3 o más entregas sin realizar", "MISS", "GTE", 3, 30, "{value} entregas sin realizar (umbral: {threshold})", { minSeverityCode: "ALTO", forcesAlert: true }),
  criterion("ABS_3", "3 faltas a clase", "ABSENCE_COUNT", "GTE", 3, 15, "{value} faltas a clase (umbral: {threshold})"),
  criterion("ABS_5", "5 o más faltas a clase", "ABSENCE_COUNT", "GTE", 5, 25, "{value} faltas a clase (umbral: {threshold})", { minSeverityCode: "ALTO", forcesAlert: true }),
  criterion("ABS_RUN_3", "3 faltas seguidas", "CONSECUTIVE_ABSENCES", "GTE", 3, 20, "{value} faltas seguidas (umbral: {threshold})", { minSeverityCode: "ALTO", forcesAlert: true }),
  criterion("ABS_PCT_15", "Faltó al 15 % de las sesiones", "ABSENCE_PCT", "GTE", 15, 15, "Faltó al {value} % de las sesiones (umbral: {threshold} %)"),
  criterion("ABS_PCT_25", "Faltó al 25 % de las sesiones", "ABSENCE_PCT", "GTE", 25, 25, "Faltó al {value} % de las sesiones (umbral: {threshold} %)", { minSeverityCode: "ALTO" }),
  criterion("TREND_DOWN", "Notas en descenso", "TREND", "LT", -10, 10, "Notas en descenso: {value} puntos por evaluación"),
  criterion("ATT_2", "Segundo intento en la materia", "ATT", "EQ", 2, 10, "Cursa la materia por {value}.ª vez"),
  criterion("ATT_3", "Tercer intento o más", "ATT", "GTE", 3, 20, "Cursa la materia por {value}.ª vez", { minSeverityCode: "ALTO" }),
  criterion("PRE_LT_70", "Prerrequisito aprobado con menos de 70", "PRE", "LT", 70, 10, "Nota de {value} en el prerrequisito"),
  criterion("GPA_LT_70", "Promedio general por debajo de 70", "GPA", "LT", 70, 10, "Promedio general de {value}"),
  criterion("GPA_LT_60", "Promedio general por debajo de 60", "GPA", "LT", 60, 15, "Promedio general de {value}"),
  criterion("FAILS_2", "2 o más materias reprobadas pendientes", "FAILS", "GTE", 2, 10, "{value} materias reprobadas pendientes"),
  criterion("LOAD_100", "Carga mayor a la de referencia", "LOAD", "GT", 1, 5, "Carga de {value} veces los créditos de referencia"),
  criterion("LOAD_120", "Carga mayor al 120 % de la referencia", "LOAD", "GT", 1.2, 10, "Carga de {value} veces los créditos de referencia"),
  criterion("DROPS_1", "Retiró materias en el período", "DROPS", "GTE", 1, 5, "{value} materias retiradas en el período"),
];

export const SYSTEM_CRITERION_CODES = DEFAULT_CRITERIA.filter((c) => c.isSystem).map((c) => c.code);

/** The default configuration as 2.2–2.6 consume it (offline harness, tests). */
export function defaultRiskConfig(passingGrade = 60, overrides: Partial<RiskConfig> = {}): RiskConfig {
  return {
    passingGrade,
    minGradedWeightPct: 20,
    maxCreditsReference: 30,
    levels: [...DEFAULT_LEVELS].sort((a, b) => a.minIndex - b.minIndex).map((l) => ({ ...l, id: l.code })),
    criteria: DEFAULT_CRITERIA.map((c) => ({ ...c, id: c.code })),
    configVersionId: null,
    ...overrides,
  };
}

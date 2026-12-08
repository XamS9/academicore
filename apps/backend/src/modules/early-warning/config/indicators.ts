import {
  ATTENDANCE_INDICATORS,
  groupOf,
  TYPE_FILTERED_INDICATORS,
  WINDOWED_INDICATORS,
} from "../assessment/criteria";
import { INDICATOR_CODES, type IndicatorCode } from "../assessment/types";

/** Spanish names and descriptions of the indicators, for P-06 and «¿Cómo se calculó?». */
export const INDICATOR_LABELS: Record<IndicatorCode, { label: string; description: string; unit: string }> = {
  GW: { label: "Peso calificado", description: "Porcentaje del peso del grupo ya calificado", unit: "%" },
  AVG: { label: "Promedio actual", description: "Promedio ponderado de lo calificado (0–100)", unit: "" },
  TREND: { label: "Tendencia", description: "Puntos que sube o baja por evaluación (últimas 3)", unit: "pts" },
  MISS: { label: "Entregas sin realizar", description: "Evaluaciones vencidas sin nota ni entrega", unit: "" },
  MISS_PCT: { label: "% de entregas sin realizar", description: "Entregas sin realizar / evaluaciones vencidas × 100", unit: "%" },
  LATE_SUBMISSIONS: { label: "Entregas tardías", description: "Entregas hechas después de la fecha límite", unit: "" },
  ABSENCE_COUNT: { label: "Faltas", description: "Sesiones con falta (las justificadas no cuentan)", unit: "" },
  ABSENCE_PCT: { label: "% de faltas", description: "Faltas / sesiones registradas × 100", unit: "%" },
  CONSECUTIVE_ABSENCES: { label: "Faltas seguidas", description: "Faltas consecutivas hasta la última sesión", unit: "" },
  ATT: { label: "Intento", description: "Número de vez que cursa la materia", unit: "" },
  PRE: { label: "Nota del prerrequisito", description: "Menor nota con la que aprobó un prerrequisito", unit: "" },
  GPA: { label: "Promedio general", description: "Promedio ponderado por créditos de períodos anteriores", unit: "" },
  FAILS: { label: "Reprobadas pendientes", description: "Materias reprobadas que aún no aprobó", unit: "" },
  LOAD: { label: "Carga", description: "Créditos inscritos / créditos de referencia", unit: "×" },
  DROPS: { label: "Retiros", description: "Materias retiradas en el período", unit: "" },
  REQ: { label: "Nota necesaria", description: "Promedio necesario en lo que falta para aprobar", unit: "" },
};

export const INDICATOR_CATALOG = INDICATOR_CODES.map((code) => ({
  code,
  ...INDICATOR_LABELS[code],
  group: groupOf(code),
  supportsWindow: WINDOWED_INDICATORS.includes(code),
  supportsTypeFilter: TYPE_FILTERED_INDICATORS.includes(code),
  supportsLateAsAbsence: ATTENDANCE_INDICATORS.includes(code),
}));

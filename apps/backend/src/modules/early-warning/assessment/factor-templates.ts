import { DOMAIN_REFERENCE } from "./probability";
import type { FeatureVector, IndicatorCode, Projection } from "./types";

const one = (n: number) => n.toFixed(1).replace(/\.0$/, "");

function ordinal(n: number): string {
  if (n === 1 || n === 3) return `${n}.er`;
  return `${n}.º`;
}

/** True when the value lies on the adverse side of the typical value, in the domain direction. */
export function isAdverse(code: IndicatorCode, v: number): boolean {
  const { direction, mean } = DOMAIN_REFERENCE[code];
  return direction !== 0 && Math.sign(v - mean) === direction;
}

/**
 * Spanish phrase for an indicator value, or null when it is not adverse. Used for the
 * contributions of a trained model, which are shown next to the criteria.
 */
export function factorText(code: IndicatorCode, features: FeatureVector): string | null {
  const v = features[code];
  if (v === null || !isAdverse(code, v)) return null;
  switch (code) {
    case "GW":
      return `Se ha calificado el ${one(v)} % del peso`;
    case "AVG":
      return `Promedio actual de ${one(v)}`;
    case "TREND":
      return `Notas en descenso: ${one(-v)} puntos menos por evaluación`;
    case "MISS":
      return v === 1 ? "1 entrega omitida" : `${v} entregas omitidas`;
    case "MISS_PCT":
      return `${one(v)} % de las evaluaciones vencidas sin entregar`;
    case "LATE_SUBMISSIONS":
      return v === 1 ? "1 entrega tardía" : `${v} entregas tardías`;
    case "ABSENCE_COUNT":
      return v === 1 ? "1 falta a clase" : `${v} faltas a clase`;
    case "ABSENCE_PCT":
      return `Faltó al ${one(v)} % de las sesiones`;
    case "CONSECUTIVE_ABSENCES":
      return `${v} faltas seguidas`;
    case "ATT":
      return `${ordinal(v)} intento en la materia`;
    case "PRE":
      return `Nota de ${one(v)} en el prerrequisito`;
    case "GPA":
      return `Promedio general de ${one(v)}`;
    case "FAILS":
      return v === 1 ? "1 materia reprobada pendiente" : `${v} materias reprobadas pendientes`;
    case "LOAD":
      return `Carga del ${Math.round(v * 100)} % de los créditos de referencia`;
    case "DROPS":
      return v === 1 ? "1 materia retirada en el período" : `${v} materias retiradas en el período`;
    case "REQ":
      return `Necesita ${Math.ceil(v - 1e-9)} en lo que falta`;
  }
}

export function requiredText(projection: Projection): string | null {
  const { REQ, GW, AVG, outcome } = projection;
  if (REQ === null) {
    return AVG === null ? null : `Promedio final de ${one(AVG)}; no quedan evaluaciones`;
  }
  if (outcome === "PASS") return "Ya alcanzó la nota mínima";
  // Rounded up: rounding down would promise a grade that is not enough.
  return `Necesita ${Math.ceil(REQ - 1e-9)} en el ${Math.round(100 - GW)} % restante`;
}

export const NO_FACTORS_TEXT = "Sin factores de riesgo relevantes";

import type { FeatureVector, IndicatorCode, Projection } from "./types";

const one = (n: number) => n.toFixed(1).replace(/\.0$/, "");

function ordinal(n: number): string {
  if (n === 1 || n === 3) return `${n}.er`;
  return `${n}.º`;
}

/**
 * Spanish phrase for an indicator, or null when its value is not adverse. A
 * trained coefficient can have an unexpected sign; «sin retiros» must never be
 * shown to a coordinator as a reason for risk.
 */
export function factorText(
  code: Exclude<IndicatorCode, "REQ">,
  features: FeatureVector,
): string | null {
  const v = features[code];
  if (v === null) return null;
  switch (code) {
    case "GW":
      return `Se ha calificado el ${one(v)} % del peso`;
    case "AVG":
      return `Promedio actual de ${one(v)}`;
    case "TREND":
      return v < 0 ? `Notas en descenso: ${one(-v)} puntos menos por evaluación` : null;
    case "MISS":
      if (v < 1) return null;
      return v === 1 ? "1 entrega omitida" : `${v} entregas omitidas`;
    case "ATT":
      return v > 1 ? `${ordinal(v)} intento en la materia` : null;
    case "PRE":
      return `Nota de ${one(v)} en el prerrequisito`;
    case "GPA":
      return `Promedio general de ${one(v)}`;
    case "FAILS":
      if (v < 1) return null;
      return v === 1
        ? "1 materia reprobada pendiente"
        : `${v} materias reprobadas pendientes`;
    case "LOAD":
      return `Carga del ${Math.round(v * 100)} % de los créditos de referencia`;
    case "DROPS":
      if (v < 1) return null;
      return v === 1 ? "1 materia retirada en el período" : `${v} materias retiradas en el período`;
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

export const UNREACHABLE_TEXT = "No alcanza la nota mínima con lo que falta";
export const FAILED_FINAL_TEXT = "Todo está calificado y no alcanza la nota mínima";
export const HIGH_REQUIRED_TEXT = "Necesita más de 85 en lo que falta";
export const NO_FACTORS_TEXT = "Sin factores de riesgo relevantes";

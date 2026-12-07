import { RULES_SPEC } from "./probability";
import type { FeatureVector, IndicatorCode, Projection } from "./types";

const one = (n: number) => n.toFixed(1).replace(/\.0$/, "");

function ordinal(n: number): string {
  if (n === 1 || n === 3) return `${n}.er`;
  return `${n}.º`;
}

/**
 * True when the value lies on the adverse side of the RULES mean, in the
 * direction of the RULES weight. Those weights encode the domain reasoning
 * («a heavy load is a risk»), so a trained coefficient with an unexpected sign
 * cannot turn a favourable value into a reason. An indicator with weight 0
 * (GW) is never a reason. Under RULES this is exactly «contribution > 0».
 */
function isAdverse(code: Exclude<IndicatorCode, "REQ">, v: number): boolean {
  const beta = RULES_SPEC.coefficients[code];
  const { mean } = RULES_SPEC.featureSpec[code];
  return beta !== 0 && Math.sign(v - mean) === Math.sign(beta);
}

/**
 * Spanish phrase for an indicator, or null when its value is not adverse. A
 * trained coefficient can have an unexpected sign; «sin retiros» or a light
 * load must never be shown to a coordinator as a reason for risk.
 */
export function factorText(
  code: Exclude<IndicatorCode, "REQ">,
  features: FeatureVector,
): string | null {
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
    case "ATT":
      return `${ordinal(v)} intento en la materia`;
    case "PRE":
      return `Nota de ${one(v)} en el prerrequisito`;
    case "GPA":
      return `Promedio general de ${one(v)}`;
    case "FAILS":
      return v === 1
        ? "1 materia reprobada pendiente"
        : `${v} materias reprobadas pendientes`;
    case "LOAD":
      return `Carga del ${Math.round(v * 100)} % de los créditos de referencia`;
    case "DROPS":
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

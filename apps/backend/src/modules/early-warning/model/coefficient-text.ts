import type { IndicatorCode } from "../assessment/types";
import { INDICATOR_LABELS } from "../config/indicators";

export interface ExplainedCoefficient {
  code: string;
  label: string;
  /** One standard deviation in training, in the indicator's unit. */
  step: number;
  /** exp(β): how the odds of failing change when the indicator grows by `step`. */
  oddsRatio: number;
  direction: "UP" | "DOWN" | "NONE";
  text: string;
}

const round = (v: number) => (Math.abs(v) >= 10 ? Math.round(v) : Number(v.toFixed(1)));

/**
 * P-07 — the coefficients in plain words. The model is trained on standardized
 * indicators, so β is the change in log-odds per standard deviation.
 */
export function explainCoefficients(
  coefficients: Record<string, number>,
  featureSpec: Record<string, { mean: number; std: number }> | null,
): ExplainedCoefficient[] {
  return Object.entries(coefficients)
    .filter(([code]) => code !== "intercept")
    .map(([code, beta]) => {
      const meta = INDICATOR_LABELS[code as IndicatorCode];
      const label = meta?.label ?? code;
      const unit = meta?.unit ? ` ${meta.unit}` : "";
      const step = round(featureSpec?.[code]?.std ?? 1);
      const oddsRatio = Math.exp(beta);
      const direction: ExplainedCoefficient["direction"] = Math.abs(beta) < 0.05 || step === 0 ? "NONE" : beta > 0 ? "UP" : "DOWN";
      const factor = direction === "UP" ? oddsRatio : 1 / oddsRatio;
      const text =
        direction === "NONE"
          ? `«${label}» casi no cambia la probabilidad.`
          : `Cuando «${label}» sube ${step}${unit}, la posibilidad de reprobar se ${direction === "UP" ? "multiplica" : "divide"} por ${factor.toFixed(1)}.`;
      return { code, label, step, oddsRatio: Number(oddsRatio.toFixed(3)), direction, text };
    })
    .sort((a, b) => Math.abs(Math.log(b.oddsRatio)) - Math.abs(Math.log(a.oddsRatio)));
}

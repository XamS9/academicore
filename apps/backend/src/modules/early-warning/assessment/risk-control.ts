import type { DecidedOutcome } from "./types";

export type RiskEvent = "CE1" | "CE2" | "CE3";
export type ControlRule = "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7";

export interface ControlConditions {
  /** C1 */ enabled: boolean;
  /** C2 */ periodActive: boolean;
  /** C3, generalized: the remaining weight can no longer change the result. */
  outcome: DecidedOutcome;
  /** C4 */ sufficientEvidence: boolean;
  /** C5 */ modelActive: boolean;
}

/**
 * Entry conditions, checked before any indicator is computed.
 * Returns the rule that stops the evaluation, or null to continue.
 */
export function gateRule(
  event: RiskEvent,
  c: Pick<ControlConditions, "enabled" | "periodActive">,
): "R1" | "R2" | "R7" | null {
  if (event === "CE3") return "R7";
  if (!c.enabled) return "R1";
  if (!c.periodActive) return "R2";
  return null;
}

/** Decision table R1–R7 of the control specification; first match wins. */
export function selectRule(event: RiskEvent, c: ControlConditions): ControlRule {
  const stop = gateRule(event, c);
  if (stop) return stop;
  if (c.outcome !== null) return "R3";
  if (!c.sufficientEvidence) return "R4";
  return c.modelActive ? "R6" : "R5";
}

/**
 * CS1 «la gravedad cambió». `previousSeverity` is the severity code of the last
 * assessment 3.0 could act on (sufficient evidence, or a criterion that forces the
 * alert); null (none yet) counts as different.
 */
export function signalsSeverityChange(
  alertRelevant: boolean,
  previousSeverity: string | null,
  severity: string,
): boolean {
  return alertRelevant && previousSeverity !== severity;
}

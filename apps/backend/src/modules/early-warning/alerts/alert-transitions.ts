import type { RiskAlertStatus } from "@prisma/client";

/** What 3.0 needs to know about a severity level. */
export interface SeverityFacts {
  rank: number;
  opensAlert: boolean;
  autoResolves: boolean;
}

export type AlertEvent =
  /**
   * A new assessment that 3.0 may act on. `changed` is CS1 (the severity differs from
   * the last relevant assessment); `alertRank` is the rank of the alert's current severity.
   */
  | { type: "ASSESSED"; severity: SeverityFacts; changed: boolean; alertRank: number | null }
  | { type: "ACKNOWLEDGE" }
  | { type: "INTERVENTION" }
  | { type: "RESOLVE" }
  | { type: "DISMISS"; hasInterventions: boolean }
  | { type: "PERIOD_RESULTS" };

export type TransitionId = "T1" | "T2" | "T3" | "T4" | "T5" | "T6" | "T7" | "T8" | "T9" | "T10";
export type SeverityTransition = "ESCALATE" | "DE_ESCALATE";

export type AlertDecision =
  /** Moves to `to`. T10 keeps the status and only records the outcome. */
  | { kind: "transition"; id: TransitionId; to: RiskAlertStatus }
  /** Same status, new severity. */
  | { kind: "severity"; id: SeverityTransition }
  /** Valid event that does not change the status. */
  | { kind: "stay" }
  /** Action not allowed in this status; `reason` is shown to the user. */
  | { kind: "rejected"; reason: string };

export const ACTIVE_STATUSES: RiskAlertStatus[] = ["OPEN", "ACKNOWLEDGED", "IN_INTERVENTION"];

const CLOSED_REASON: Partial<Record<RiskAlertStatus, string>> = {
  RESOLVED: "La alerta ya está resuelta",
  DISMISSED: "La alerta ya está descartada",
  EXPIRED: "El período terminó; la alerta es de solo lectura",
};

const stay: AlertDecision = { kind: "stay" };
const move = (id: TransitionId, to: RiskAlertStatus): AlertDecision => ({ kind: "transition", id, to });

/**
 * System transitions caused by an assessment.
 *
 * - No alert yet: open (T1) when the severity opens alerts.
 * - Active alert: auto-resolve (T5) when the severity has auto_resolves; otherwise
 *   escalate or de-escalate when the rank differs from the alert's.
 * - Resolved or dismissed: reopen (T8, T9) only when the severity changed (CS1) to one
 *   that opens alerts, so a coordinator's decision is not undone by the same risk.
 */
function decideAssessed(
  status: RiskAlertStatus | null,
  event: Extract<AlertEvent, { type: "ASSESSED" }>,
): AlertDecision {
  const { severity, changed, alertRank } = event;
  if (status === null) return severity.opensAlert ? move("T1", "OPEN") : stay;
  if (ACTIVE_STATUSES.includes(status)) {
    if (severity.autoResolves) return move("T5", "RESOLVED");
    if (alertRank !== null && severity.rank > alertRank) return { kind: "severity", id: "ESCALATE" };
    if (alertRank !== null && severity.rank < alertRank) return { kind: "severity", id: "DE_ESCALATE" };
    return stay;
  }
  if (changed && severity.opensAlert) {
    if (status === "RESOLVED") return move("T8", "OPEN");
    if (status === "DISMISSED") return move("T9", "OPEN");
  }
  return stay;
}

/** State machine DTE 9.2 (T1–T10) plus escalation. `status` is null when there is no alert. */
export function decideTransition(status: RiskAlertStatus | null, event: AlertEvent): AlertDecision {
  const active = status !== null && ACTIVE_STATUSES.includes(status);

  if (event.type === "ASSESSED") return decideAssessed(status, event);

  if (event.type === "PERIOD_RESULTS") {
    if (active) return move("T7", "EXPIRED");
    if (status === "RESOLVED" || status === "DISMISSED") return move("T10", status);
    return stay;
  }

  if (!active) {
    return {
      kind: "rejected",
      reason: (status && CLOSED_REASON[status]) ?? "La alerta no existe",
    };
  }

  switch (event.type) {
    case "ACKNOWLEDGE":
      return status === "OPEN"
        ? move("T2", "ACKNOWLEDGED")
        : { kind: "rejected", reason: "La alerta ya tiene responsable" };
    case "INTERVENTION":
      if (status === "OPEN") return move("T4", "IN_INTERVENTION");
      if (status === "ACKNOWLEDGED") return move("T3", "IN_INTERVENTION");
      return stay;
    case "RESOLVE":
      return move("T5", "RESOLVED");
    case "DISMISS":
      return event.hasInterventions
        ? { kind: "rejected", reason: "No se puede descartar: tiene intervenciones" }
        : move("T6", "DISMISSED");
  }
}

import type { RiskAlertStatus } from "@prisma/client";
import type { Level } from "../assessment/types";

export type AlertEvent =
  | { type: "LEVEL_CHANGED"; level: Level }
  | { type: "ACKNOWLEDGE" }
  | { type: "INTERVENTION" }
  | { type: "RESOLVE" }
  | { type: "DISMISS"; hasInterventions: boolean }
  | { type: "PERIOD_RESULTS" };

export type TransitionId = "T1" | "T2" | "T3" | "T4" | "T5" | "T6" | "T7" | "T8" | "T9" | "T10";

export type AlertDecision =
  /** Moves to `to`. T10 keeps the status and only records the outcome. */
  | { kind: "transition"; id: TransitionId; to: RiskAlertStatus }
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

/** State machine DTE 9.2 (T1–T10). `status` is null when the enrollment has no alert. */
export function decideTransition(status: RiskAlertStatus | null, event: AlertEvent): AlertDecision {
  const active = status !== null && ACTIVE_STATUSES.includes(status);

  if (event.type === "LEVEL_CHANGED") {
    if (event.level === "HIGH") {
      if (status === null) return move("T1", "OPEN");
      if (status === "RESOLVED") return move("T8", "OPEN");
      if (status === "DISMISSED") return move("T9", "OPEN");
      return stay;
    }
    return active && event.level === "LOW" ? move("T5", "RESOLVED") : stay;
  }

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

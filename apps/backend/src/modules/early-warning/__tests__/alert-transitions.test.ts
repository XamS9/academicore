import { describe, expect, it } from "vitest";
import type { RiskAlertStatus } from "@prisma/client";
import { decideTransition, type AlertEvent, type SeverityFacts } from "../alerts/alert-transitions";

// Default levels: Bajo (1, auto-resolves), Moderado (2), Alto (3, opens), Crítico (4, opens).
const BAJO: SeverityFacts = { rank: 1, opensAlert: false, autoResolves: true };
const MODERADO: SeverityFacts = { rank: 2, opensAlert: false, autoResolves: false };
const ALTO: SeverityFacts = { rank: 3, opensAlert: true, autoResolves: false };
const CRITICO: SeverityFacts = { rank: 4, opensAlert: true, autoResolves: false };
const NAMES = new Map([[BAJO, "Bajo"], [MODERADO, "Moderado"], [ALTO, "Alto"], [CRITICO, "Crítico"]]);

/** An assessment at `severity`; the alert (if any) is at Alto. */
const assessed = (severity: SeverityFacts, changed = true, alertRank: number | null = 3): AlertEvent =>
  ({ type: "ASSESSED", severity, changed, alertRank });
const ack: AlertEvent = { type: "ACKNOWLEDGE" };
const intervene: AlertEvent = { type: "INTERVENTION" };
const resolve: AlertEvent = { type: "RESOLVE" };
const dismiss: AlertEvent = { type: "DISMISS", hasInterventions: false };
const dismissIntervened: AlertEvent = { type: "DISMISS", hasInterventions: true };
const results: AlertEvent = { type: "PERIOD_RESULTS" };

const name = (e: AlertEvent) =>
  e.type === "ASSESSED"
    ? `ASSESSED:${NAMES.get(e.severity)}${e.changed ? "" : ":same"}`
    : e.type + ("hasInterventions" in e ? `:${e.hasInterventions}` : "");
const outcome = (status: RiskAlertStatus | null, e: AlertEvent) => {
  const d = decideTransition(status, e);
  return d.kind === "transition" ? `${d.id} ${d.to}` : d.kind === "severity" ? d.id : d.kind;
};

/** DTE 9.2 with severities: every status × every event. */
const table: [RiskAlertStatus | null, AlertEvent, string][] = [
  [null, assessed(ALTO), "T1 OPEN"], [null, assessed(CRITICO), "T1 OPEN"], [null, assessed(MODERADO), "stay"],
  [null, assessed(BAJO), "stay"], [null, results, "stay"],

  ["OPEN", assessed(ALTO), "stay"], ["OPEN", assessed(CRITICO), "ESCALATE"], ["OPEN", assessed(MODERADO), "DE_ESCALATE"],
  ["OPEN", assessed(BAJO), "T5 RESOLVED"],
  ["OPEN", ack, "T2 ACKNOWLEDGED"], ["OPEN", intervene, "T4 IN_INTERVENTION"], ["OPEN", resolve, "T5 RESOLVED"],
  ["OPEN", dismiss, "T6 DISMISSED"], ["OPEN", dismissIntervened, "rejected"], ["OPEN", results, "T7 EXPIRED"],

  ["ACKNOWLEDGED", assessed(CRITICO), "ESCALATE"], ["ACKNOWLEDGED", assessed(MODERADO), "DE_ESCALATE"],
  ["ACKNOWLEDGED", assessed(BAJO), "T5 RESOLVED"],
  ["ACKNOWLEDGED", ack, "rejected"], ["ACKNOWLEDGED", intervene, "T3 IN_INTERVENTION"], ["ACKNOWLEDGED", resolve, "T5 RESOLVED"],
  ["ACKNOWLEDGED", dismiss, "T6 DISMISSED"], ["ACKNOWLEDGED", dismissIntervened, "rejected"], ["ACKNOWLEDGED", results, "T7 EXPIRED"],

  ["IN_INTERVENTION", assessed(CRITICO), "ESCALATE"], ["IN_INTERVENTION", assessed(ALTO), "stay"],
  ["IN_INTERVENTION", assessed(BAJO), "T5 RESOLVED"],
  ["IN_INTERVENTION", ack, "rejected"], ["IN_INTERVENTION", intervene, "stay"], ["IN_INTERVENTION", resolve, "T5 RESOLVED"],
  ["IN_INTERVENTION", dismissIntervened, "rejected"], ["IN_INTERVENTION", results, "T7 EXPIRED"],

  ["RESOLVED", assessed(ALTO), "T8 OPEN"], ["RESOLVED", assessed(ALTO, false), "stay"], ["RESOLVED", assessed(MODERADO), "stay"],
  ["RESOLVED", assessed(BAJO), "stay"], ["RESOLVED", ack, "rejected"], ["RESOLVED", intervene, "rejected"],
  ["RESOLVED", resolve, "rejected"], ["RESOLVED", dismiss, "rejected"], ["RESOLVED", results, "T10 RESOLVED"],

  ["DISMISSED", assessed(CRITICO), "T9 OPEN"], ["DISMISSED", assessed(ALTO, false), "stay"], ["DISMISSED", assessed(MODERADO), "stay"],
  ["DISMISSED", assessed(BAJO), "stay"], ["DISMISSED", ack, "rejected"], ["DISMISSED", intervene, "rejected"],
  ["DISMISSED", resolve, "rejected"], ["DISMISSED", dismiss, "rejected"], ["DISMISSED", results, "T10 DISMISSED"],

  ["EXPIRED", assessed(ALTO), "stay"], ["EXPIRED", assessed(BAJO), "stay"], ["EXPIRED", ack, "rejected"],
  ["EXPIRED", intervene, "rejected"], ["EXPIRED", resolve, "rejected"], ["EXPIRED", dismiss, "rejected"], ["EXPIRED", results, "stay"],
];

describe("DTE 9.2 alert transitions with severity levels", () => {
  it.each(table.map(([s, e, r]) => [s ?? "none", name(e), r, s, e] as const))("%s + %s → %s", (_s, _e, expected, status, event) => {
    expect(outcome(status, event)).toBe(expected);
    const d = decideTransition(status, event);
    if (d.kind === "rejected") expect(d.reason.length).toBeGreaterThan(10);
  });

  it("covers T1 to T10, escalation and de-escalation", () => {
    const ids = new Set(table.map(([, , r]) => r.split(" ")[0]).filter((r) => /^T|ESCALATE/.test(r)));
    expect(ids.size).toBe(12);
  });

  it("a new alert opens even if the severity did not change (e.g. Moderado switched to open alerts)", () => {
    const moderateOpens = { ...MODERADO, opensAlert: true };
    expect(outcome(null, assessed(moderateOpens, false))).toBe("T1 OPEN");
  });

  it("an active alert at Crítico de-escalates to Alto, and escalates from Moderado", () => {
    expect(outcome("OPEN", assessed(ALTO, false, 4))).toBe("DE_ESCALATE");
    expect(outcome("OPEN", assessed(ALTO, false, 2))).toBe("ESCALATE");
  });

  it("auto-resolve depends on the level's flag, not on its name", () => {
    expect(outcome("OPEN", assessed({ ...MODERADO, autoResolves: true }))).toBe("T5 RESOLVED");
    expect(outcome("OPEN", assessed({ ...BAJO, autoResolves: false }))).toBe("DE_ESCALATE");
  });
});

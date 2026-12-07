import { describe, expect, it } from "vitest";
import type { RiskAlertStatus } from "@prisma/client";
import { decideTransition, type AlertEvent } from "../alerts/alert-transitions";

const high: AlertEvent = { type: "LEVEL_CHANGED", level: "HIGH" };
const medium: AlertEvent = { type: "LEVEL_CHANGED", level: "MEDIUM" };
const low: AlertEvent = { type: "LEVEL_CHANGED", level: "LOW" };
const ack: AlertEvent = { type: "ACKNOWLEDGE" };
const intervene: AlertEvent = { type: "INTERVENTION" };
const resolve: AlertEvent = { type: "RESOLVE" };
const dismiss: AlertEvent = { type: "DISMISS", hasInterventions: false };
const dismissIntervened: AlertEvent = { type: "DISMISS", hasInterventions: true };
const results: AlertEvent = { type: "PERIOD_RESULTS" };

const name = (e: AlertEvent) =>
  e.type + ("level" in e ? `:${e.level}` : "") + ("hasInterventions" in e ? `:${e.hasInterventions}` : "");

/** Full table of DTE 9.2: every status × every event. */
const table: [RiskAlertStatus | null, AlertEvent, string][] = [
  [null, high, "T1 OPEN"], [null, medium, "stay"], [null, low, "stay"], [null, results, "stay"],

  ["OPEN", high, "stay"], ["OPEN", medium, "stay"], ["OPEN", low, "T5 RESOLVED"],
  ["OPEN", ack, "T2 ACKNOWLEDGED"], ["OPEN", intervene, "T4 IN_INTERVENTION"], ["OPEN", resolve, "T5 RESOLVED"],
  ["OPEN", dismiss, "T6 DISMISSED"], ["OPEN", dismissIntervened, "rejected"], ["OPEN", results, "T7 EXPIRED"],

  ["ACKNOWLEDGED", high, "stay"], ["ACKNOWLEDGED", medium, "stay"], ["ACKNOWLEDGED", low, "T5 RESOLVED"],
  ["ACKNOWLEDGED", ack, "rejected"], ["ACKNOWLEDGED", intervene, "T3 IN_INTERVENTION"], ["ACKNOWLEDGED", resolve, "T5 RESOLVED"],
  ["ACKNOWLEDGED", dismiss, "T6 DISMISSED"], ["ACKNOWLEDGED", dismissIntervened, "rejected"], ["ACKNOWLEDGED", results, "T7 EXPIRED"],

  ["IN_INTERVENTION", high, "stay"], ["IN_INTERVENTION", medium, "stay"], ["IN_INTERVENTION", low, "T5 RESOLVED"],
  ["IN_INTERVENTION", ack, "rejected"], ["IN_INTERVENTION", intervene, "stay"], ["IN_INTERVENTION", resolve, "T5 RESOLVED"],
  ["IN_INTERVENTION", dismissIntervened, "rejected"], ["IN_INTERVENTION", results, "T7 EXPIRED"],

  ["RESOLVED", high, "T8 OPEN"], ["RESOLVED", medium, "stay"], ["RESOLVED", low, "stay"], ["RESOLVED", ack, "rejected"],
  ["RESOLVED", intervene, "rejected"], ["RESOLVED", resolve, "rejected"], ["RESOLVED", dismiss, "rejected"], ["RESOLVED", results, "T10 RESOLVED"],

  ["DISMISSED", high, "T9 OPEN"], ["DISMISSED", medium, "stay"], ["DISMISSED", low, "stay"], ["DISMISSED", ack, "rejected"],
  ["DISMISSED", intervene, "rejected"], ["DISMISSED", resolve, "rejected"], ["DISMISSED", dismiss, "rejected"], ["DISMISSED", results, "T10 DISMISSED"],

  ["EXPIRED", high, "stay"], ["EXPIRED", medium, "stay"], ["EXPIRED", low, "stay"], ["EXPIRED", ack, "rejected"],
  ["EXPIRED", intervene, "rejected"], ["EXPIRED", resolve, "rejected"], ["EXPIRED", dismiss, "rejected"], ["EXPIRED", results, "stay"],
];

describe("DTE 9.2 alert transitions", () => {
  it.each(table.map(([s, e, r]) => [s ?? "none", name(e), r, s, e] as const))("%s + %s → %s", (_s, _e, expected, status, event) => {
    const d = decideTransition(status, event);
    expect(d.kind === "transition" ? `${d.id} ${d.to}` : d.kind).toBe(expected);
    if (d.kind === "rejected") expect(d.reason.length).toBeGreaterThan(10);
  });

  it("covers T1 to T10", () => {
    const ids = new Set(table.map(([, , r]) => r.split(" ")[0]).filter((r) => r.startsWith("T")));
    expect(ids.size).toBe(10);
  });
});

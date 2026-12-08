import type { JwtPayload } from "../../../middleware/auth.middleware";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import type { EffectivenessQueryDto } from "../early-warning.dto";
import { readableCareerIds } from "./risk-scope";

const DAY_MS = 86_400_000;

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const rate = (num: number, den: number) => (den > 0 ? num / den : null);

/** 5.0 — how alerts were handled and which interventions worked. Read only. */
export class EffectivenessService {
  async report(query: EffectivenessQueryDto, user: JwtPayload) {
    const scope = await readableCareerIds(prisma, user);
    if (scope && query.careerId && !scope.includes(query.careerId)) {
      throw new HttpError(403, "No tiene asignada esa carrera");
    }
    const careerFilter = query.careerId ? { careerId: query.careerId } : scope ? { careerId: { in: scope } } : {};
    const alerts = await prisma.riskAlert.findMany({
      where: {
        ...(query.academicPeriodId ? { academicPeriodId: query.academicPeriodId } : {}),
        student: careerFilter,
      },
      select: {
        id: true,
        status: true,
        openedAt: true,
        responseDueAt: true,
        outcomePassed: true,
        severity: { select: { code: true, name: true, color: true, rank: true } },
        interventions: {
          select: {
            createdAt: true,
            typeItem: { select: { code: true, label: true } },
            outcome: { select: { code: true, label: true } },
          },
          orderBy: { createdAt: "asc" },
        },
        commitments: { select: { status: true } },
        events: {
          where: { transition: "T6" },
          select: { reasonItem: { select: { code: true, label: true } } },
        },
      },
    });

    const bySeverity = new Map<string, { code: string; name: string; color: string; rank: number; count: number }>();
    for (const a of alerts) {
      const s = bySeverity.get(a.severity.code) ?? { ...a.severity, count: 0 };
      s.count += 1;
      bySeverity.set(a.severity.code, s);
    }

    const firstDays: number[] = [];
    let withDeadline = 0;
    let inTime = 0;
    const now = Date.now();
    for (const a of alerts) {
      const first = a.interventions[0];
      if (first) firstDays.push((first.createdAt.getTime() - a.openedAt.getTime()) / DAY_MS);
      if (a.responseDueAt && (first || a.responseDueAt.getTime() < now)) {
        withDeadline += 1;
        if (first && first.createdAt <= a.responseDueAt) inTime += 1;
      }
    }

    const typeOutcome = new Map<string, { type: string; outcome: string; count: number }>();
    for (const a of alerts) {
      for (const i of a.interventions) {
        const outcome = i.outcome?.label ?? "Sin resultado registrado";
        const key = `${i.typeItem.label}|${outcome}`;
        const row = typeOutcome.get(key) ?? { type: i.typeItem.label, outcome, count: 0 };
        row.count += 1;
        typeOutcome.set(key, row);
      }
    }

    const commitments = alerts.flatMap((a) => a.commitments.map((c) => c.status));
    const closedCommitments = commitments.filter((s) => s === "MET" || s === "PARTIALLY_MET" || s === "NOT_MET");

    /** Pass rate of alerts with a final outcome, grouped by a label each alert may have several of. */
    const passRate = (labelsOf: (a: (typeof alerts)[number]) => string[]) => {
      const groups = new Map<string, { label: string; alerts: number; passed: number }>();
      for (const a of alerts) {
        if (a.outcomePassed === null) continue;
        for (const label of new Set(labelsOf(a))) {
          const g = groups.get(label) ?? { label, alerts: 0, passed: 0 };
          g.alerts += 1;
          if (a.outcomePassed) g.passed += 1;
          groups.set(label, g);
        }
      }
      return [...groups.values()]
        .map((g) => ({ ...g, rate: rate(g.passed, g.alerts) }))
        .sort((x, y) => y.alerts - x.alerts);
    };

    const dismissals = new Map<string, { reason: string; code: string | null; count: number }>();
    for (const a of alerts) {
      for (const e of a.events) {
        const reason = e.reasonItem?.label ?? "Sin motivo de catálogo (anterior)";
        const d = dismissals.get(reason) ?? { reason, code: e.reasonItem?.code ?? null, count: 0 };
        d.count += 1;
        dismissals.set(reason, d);
      }
    }
    const totalDismissals = [...dismissals.values()].reduce((s, d) => s + d.count, 0);
    const tuningSignals = [...dismissals.values()]
      .filter((d) => d.code === "FALSE_POSITIVE" || d.code === "GRADE_ERROR")
      .reduce((s, d) => s + d.count, 0);

    return {
      alerts: alerts.length,
      alertsBySeverity: [...bySeverity.values()].sort((a, b) => b.rank - a.rank),
      medianDaysToFirstIntervention: median(firstDays),
      alertsWithIntervention: firstDays.length,
      handledWithinResponse: { rate: rate(inTime, withDeadline), inTime, withDeadline },
      interventionsByTypeAndOutcome: [...typeOutcome.values()].sort((a, b) => b.count - a.count),
      commitments: {
        total: commitments.length,
        met: commitments.filter((s) => s === "MET").length,
        partiallyMet: commitments.filter((s) => s === "PARTIALLY_MET").length,
        notMet: commitments.filter((s) => s === "NOT_MET").length,
        pending: commitments.filter((s) => s === "PENDING").length,
        cancelled: commitments.filter((s) => s === "CANCELLED").length,
        fulfilmentRate: rate(commitments.filter((s) => s === "MET").length, closedCommitments.length),
      },
      passRateByInterventionType: passRate((a) => a.interventions.map((i) => i.typeItem.label)),
      passRateByOutcome: passRate((a) => a.interventions.map((i) => i.outcome?.label ?? "Sin resultado registrado")),
      passRateWithoutIntervention: passRate((a) => (a.interventions.length === 0 ? ["Sin intervención"] : []))[0] ?? null,
      dismissalsByReason: [...dismissals.values()].sort((a, b) => b.count - a.count),
      tuningSignalRate: rate(tuningSignals, totalDismissals),
    };
  }
}

export const effectivenessService = new EffectivenessService();

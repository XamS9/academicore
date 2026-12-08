import { Prisma } from "@prisma/client";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import { ACTIVE_STATUSES, decideTransition } from "../alerts/alert-transitions";
import { assessmentService } from "../assessment/assessment.service";
import { loadActiveModel, loadEnrollments, loadInputs, type RiskSettings } from "../assessment/assessment.repository";
import { isAlertRelevant } from "../assessment/classifier";
import { keyOf, selectPeriodEnrollments } from "../assessment/enrollment-selector";
import { evaluateEnrollment } from "../assessment/evaluate";
import type { ConfigSnapshot, CriterionConfig } from "../assessment/types";
import type { ConfigDraftDto, SaveConfigDto } from "../early-warning.dto";
import {
  createVersion,
  criterionData,
  currentVersion,
  lockConfig,
  snapshotFromTables,
  toRiskConfig,
} from "./config.repository";
import { DEFAULT_CRITERIA, DEFAULT_LEVELS, SYSTEM_CRITERION_CODES } from "./defaults";
import { INDICATOR_CATALOG } from "./indicators";
import { validateConfig } from "./validation";

const TX_OPTIONS = { maxWait: 15_000, timeout: 60_000 };
const SIMULATION_BATCH = 500;

function toSnapshot(dto: ConfigDraftDto): ConfigSnapshot {
  return {
    parameters: dto.parameters,
    levels: dto.levels.map((l) => ({ ...l })),
    // The system flag is decided by the server, never by the client.
    criteria: dto.criteria.map((c) => ({
      ...c,
      code: c.code.trim().toUpperCase(),
      isSystem: c.careerId === null && SYSTEM_CRITERION_CODES.includes(c.code.trim().toUpperCase()),
    })),
  };
}

function assertValid(snapshot: ConfigSnapshot): void {
  const errors = validateConfig(snapshot);
  if (errors.length > 0) throw new HttpError(400, errors.join(". "));
}

/** Short description of what changed, for the audit log. */
function summarize(before: ConfigSnapshot, after: ConfigSnapshot) {
  const key = (c: CriterionConfig) => `${c.careerId ?? "global"}:${c.code}`;
  const old = new Map(before.criteria.map((c) => [key(c), c]));
  const neu = new Map(after.criteria.map((c) => [key(c), c]));
  const strip = (c: CriterionConfig) => JSON.stringify({ ...c, id: undefined });
  return {
    criteriaAdded: [...neu.keys()].filter((k) => !old.has(k)),
    criteriaRemoved: [...old.keys()].filter((k) => !neu.has(k)),
    criteriaChanged: [...neu.keys()].filter((k) => old.has(k) && strip(old.get(k)!) !== strip(neu.get(k)!)),
    levelsChanged: JSON.stringify(before.levels) !== JSON.stringify(after.levels),
    parametersChanged: JSON.stringify(before.parameters) !== JSON.stringify(after.parameters),
  };
}

/** Process 8.0 — criteria, severity levels, parameters, versions and the dry run. */
export class RiskConfigService {
  async get() {
    const version = await currentVersion();
    const [snapshot, creator, evaluationTypes, careers, versions] = await Promise.all([
      snapshotFromTables(prisma),
      prisma.riskConfigVersion.findUnique({
        where: { id: version.id },
        select: { creator: { select: { firstName: true, lastName: true } } },
      }),
      prisma.evaluationType.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.career.findMany({
        where: { deletedAt: null },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
      }),
      prisma.riskConfigVersion.findMany({
        select: { id: true, version: true, createdAt: true, creator: { select: { firstName: true, lastName: true } } },
        orderBy: { version: "desc" },
        take: 20,
      }),
    ]);
    const name = (u: { firstName: string; lastName: string } | null | undefined) =>
      u ? `${u.firstName} ${u.lastName}` : "Sistema";
    return {
      config: snapshot,
      version: {
        id: version.id,
        version: version.version,
        createdAt: version.createdAt,
        createdBy: name(creator?.creator),
      },
      versions: versions.map((v) => ({ id: v.id, version: v.version, createdAt: v.createdAt, createdBy: name(v.creator) })),
      defaults: { levels: DEFAULT_LEVELS, criteria: DEFAULT_CRITERIA },
      systemCriteria: SYSTEM_CRITERION_CODES,
      indicators: INDICATOR_CATALOG,
      evaluationTypes,
      careers,
    };
  }

  async getVersion(id: string) {
    const v = await prisma.riskConfigVersion.findUnique({
      where: { id },
      include: { creator: { select: { firstName: true, lastName: true } } },
    });
    if (!v) throw new HttpError(404, "Versión de configuración no encontrada");
    return {
      id: v.id,
      version: v.version,
      createdAt: v.createdAt,
      createdBy: v.creator ? `${v.creator.firstName} ${v.creator.lastName}` : "Sistema",
      snapshot: v.snapshot,
    };
  }

  /**
   * Saves the whole configuration and creates a new version, in one transaction.
   * Levels are never deleted (assessments and alerts point to them): they are
   * deactivated. Criteria not sent are deleted, except the system ones.
   */
  async save(dto: SaveConfigDto, userId: string) {
    const snapshot = toSnapshot(dto);
    assertValid(snapshot);

    const version = await prisma.$transaction(async (tx) => {
      await lockConfig(tx);
      const before = await snapshotFromTables(tx);
      const settings = await tx.systemSettings.findFirstOrThrow();
      const passing = Number(settings.passingGrade);
      // Keeps the rule that an unreachable grade always has sufficient evidence (R3, DEV-28).
      if (snapshot.parameters.enabled && snapshot.parameters.minGradedWeightPct > 100 - passing) {
        throw new HttpError(400, `Con nota mínima ${passing} la evidencia no puede superar ${100 - passing} %`);
      }
      const careerIds = [...new Set(snapshot.criteria.map((c) => c.careerId).filter((c): c is string => !!c))];
      if ((await tx.career.count({ where: { id: { in: careerIds } } })) !== careerIds.length) {
        throw new HttpError(404, "Carrera no encontrada");
      }

      // A row without id (e.g. «Restaurar valores por defecto») matches by code.
      const existingLevels = await tx.riskSeverityLevel.findMany();
      const levelTarget = (l: { id?: string; code: string }) =>
        existingLevels.find((e) => e.id === l.id) ?? existingLevels.find((e) => e.code === l.code);
      const targetedLevels = new Set(snapshot.levels.map((l) => levelTarget(l)?.id));
      for (const l of existingLevels) {
        if (!targetedLevels.has(l.id)) {
          throw new HttpError(400, `El nivel ${l.name} no se puede eliminar; desactívelo`);
        }
      }
      for (const l of snapshot.levels) {
        const data = {
          code: l.code,
          name: l.name,
          color: l.color,
          rank: l.rank,
          minIndex: new Prisma.Decimal(l.minIndex),
          opensAlert: l.opensAlert,
          autoResolves: l.autoResolves,
          notifyTeacher: l.notifyTeacher,
          notifyCoordinators: l.notifyCoordinators,
          responseDays: l.responseDays,
          isActive: l.isActive,
        };
        const target = levelTarget(l);
        if (target) {
          await tx.riskSeverityLevel.update({ where: { id: target.id }, data });
        } else {
          await tx.riskSeverityLevel.create({ data });
        }
      }
      const levelId = new Map((await tx.riskSeverityLevel.findMany()).map((l) => [l.code, l.id]));

      const existing = await tx.riskCriterion.findMany({ select: { id: true, code: true, careerId: true } });
      // Same rule for criteria: without id, a row matches by scope and code.
      for (const c of snapshot.criteria) {
        if (c.id && existing.some((e) => e.id === c.id)) continue;
        c.id = existing.find((e) => e.code === c.code && e.careerId === (c.careerId ?? null))?.id;
      }
      const kept = new Set(snapshot.criteria.map((c) => c.id).filter(Boolean));
      await tx.riskCriterion.deleteMany({
        where: { id: { in: existing.filter((e) => !kept.has(e.id)).map((e) => e.id) }, isSystem: false },
      });
      const known = new Set(existing.map((e) => e.id));
      for (const c of snapshot.criteria) {
        const data = criterionData(c, levelId);
        if (c.id && known.has(c.id)) {
          await tx.riskCriterion.update({ where: { id: c.id }, data });
        } else {
          await tx.riskCriterion.create({ data: { ...data, createdBy: userId } });
        }
      }

      await tx.systemSettings.update({
        where: { id: settings.id },
        data: {
          riskEnabled: snapshot.parameters.enabled,
          riskMinGradedWeightPct: new Prisma.Decimal(snapshot.parameters.minGradedWeightPct),
          riskMaxCreditsReference: snapshot.parameters.maxCreditsReference,
          updatedBy: userId,
        },
      });
      const created = await createVersion(tx, userId);
      await tx.auditLog.create({
        data: {
          entityType: "risk_config",
          entityId: created.id,
          action: "UPDATED",
          performedBy: userId,
          newValues: { version: created.version, ...summarize(before, created.snapshot) },
        },
      });
      return created;
    }, TX_OPTIONS);

    let job = null;
    if (dto.reassessPeriodId) {
      job = await assessmentService.reassessPeriod(dto.reassessPeriodId);
    }
    return { version: { id: version.id, version: version.version, createdAt: version.createdAt }, job };
  }

  /**
   * Dry run: evaluates the period with the given configuration (or the one in force)
   * and reports where the enrollments would land and which alerts would change. It
   * only reads: nothing is stored, no alert moves, nobody is notified.
   */
  async simulate(academicPeriodId: string, careerId: string | undefined, draft: ConfigDraftDto | undefined) {
    const started = Date.now();
    const period = await prisma.academicPeriod.findUnique({ where: { id: academicPeriodId } });
    if (!period) throw new HttpError(404, "Período académico no encontrado");
    if (period.status === "CLOSED") throw new HttpError(400, "El período está cerrado; elija uno abierto o en calificación");

    const version = await currentVersion();
    const snapshot = draft ? toSnapshot(draft) : version.snapshot;
    if (draft) assertValid(snapshot);
    const s = await prisma.systemSettings.findFirstOrThrow({
      select: { passingGrade: true, maxEvaluationWeight: true },
    });
    const settings: RiskSettings = {
      ...toRiskConfig(snapshot, Number(s.passingGrade), null),
      enabled: true,
      maxEvaluationWeight: Number(s.maxEvaluationWeight),
      configVersion: version.version,
    };
    const model = await loadActiveModel(prisma);
    const levels = settings.levels;
    const currentLevels = await prisma.riskSeverityLevel.findMany();
    const rankById = new Map(currentLevels.map((l) => [l.id, l]));

    const keys = await selectPeriodEnrollments(prisma, academicPeriodId, careerId);
    const counts = new Map(levels.map((l) => [l.code, 0]));
    const current = new Map<string, number>();
    const summary = { wouldOpen: 0, wouldReopen: 0, wouldResolve: 0, wouldEscalate: 0, wouldDeEscalate: 0, withoutEvidence: 0 };

    for (let i = 0; i < keys.length; i += SIMULATION_BATCH) {
      const batch = keys.slice(i, i + SIMULATION_BATCH);
      const loaded = await loadEnrollments(prisma as unknown as Prisma.TransactionClient, batch);
      const inputs = await loadInputs(prisma, loaded, settings, new Date());
      const [alerts, latest] = await Promise.all([
        prisma.riskAlert.findMany({
          where: { studentId: { in: batch.map((k) => k.studentId) }, groupId: { in: batch.map((k) => k.groupId) } },
          orderBy: { openedAt: "asc" },
        }),
        prisma.riskAssessment.findMany({
          where: {
            isLatest: true,
            studentId: { in: batch.map((k) => k.studentId) },
            groupId: { in: batch.map((k) => k.groupId) },
          },
          select: { studentId: true, groupId: true, severity: { select: { code: true } } },
        }),
      ]);
      const alertOf = new Map(alerts.map((a) => [`${a.studentId}:${a.groupId}`, a]));
      const latestOf = new Map(latest.map((a) => [`${a.studentId}:${a.groupId}`, a.severity.code]));

      for (const { enrollment, careerId: career } of loaded) {
        const key = keyOf(enrollment);
        const { partial, history } = inputs.get(key)!;
        const r = evaluateEnrollment(partial, history, settings, model, career);
        counts.set(r.severity.code, (counts.get(r.severity.code) ?? 0) + 1);
        const was = latestOf.get(key);
        if (was) current.set(was, (current.get(was) ?? 0) + 1);
        if (!isAlertRelevant(r)) {
          summary.withoutEvidence += 1;
          continue;
        }
        const alert = alertOf.get(key) ?? null;
        const decision = decideTransition(alert?.status ?? null, {
          type: "ASSESSED",
          severity: r.severity,
          changed: was !== r.severity.code,
          alertRank: alert ? (rankById.get(alert.severityId)?.rank ?? null) : null,
        });
        if (decision.kind === "transition") {
          if (decision.id === "T1") summary.wouldOpen += 1;
          if (decision.id === "T8" || decision.id === "T9") summary.wouldReopen += 1;
          if (decision.id === "T5") summary.wouldResolve += 1;
        } else if (decision.kind === "severity") {
          if (decision.id === "ESCALATE") summary.wouldEscalate += 1;
          else summary.wouldDeEscalate += 1;
        }
      }
    }

    const activeAlerts = await prisma.riskAlert.count({
      where: {
        academicPeriodId,
        status: { in: ACTIVE_STATUSES },
        ...(careerId ? { student: { careerId } } : {}),
      },
    });
    return {
      enrollments: keys.length,
      activeAlerts,
      bySeverity: levels.map((l) => ({
        code: l.code,
        name: l.name,
        color: l.color,
        opensAlert: l.opensAlert,
        count: counts.get(l.code) ?? 0,
        currentCount: current.get(l.code) ?? 0,
      })),
      ...summary,
      durationMs: Date.now() - started,
    };
  }
}

export const riskConfigService = new RiskConfigService();

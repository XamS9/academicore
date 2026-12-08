import { Prisma, type RiskCriterion, type RiskSeverityLevel } from "@prisma/client";
import { prisma } from "../../../shared/prisma.client";
import { activeLevels } from "../assessment/criteria";
import type { Db } from "../assessment/enrollment-selector";
import type {
  ConfigSnapshot,
  CriterionConfig,
  IndicatorCode,
  RiskConfig,
  SeverityLevelConfig,
} from "../assessment/types";
import { DEFAULT_CRITERIA } from "./defaults";

type Tx = Prisma.TransactionClient;

export interface StoredVersion {
  id: string;
  version: number;
  createdAt: Date;
  snapshot: ConfigSnapshot;
}

export function levelFromRow(l: RiskSeverityLevel): SeverityLevelConfig {
  return {
    id: l.id,
    code: l.code,
    name: l.name,
    color: l.color,
    rank: l.rank,
    minIndex: Number(l.minIndex),
    opensAlert: l.opensAlert,
    autoResolves: l.autoResolves,
    notifyTeacher: l.notifyTeacher,
    notifyCoordinators: l.notifyCoordinators,
    responseDays: l.responseDays,
    isActive: l.isActive,
  };
}

export function criterionFromRow(c: RiskCriterion, levelCode: Map<string, string>): CriterionConfig {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    indicator: c.indicator as IndicatorCode,
    operator: c.operator,
    threshold: Number(c.threshold),
    points: c.points,
    minSeverityCode: c.minSeverityId ? (levelCode.get(c.minSeverityId) ?? null) : null,
    forcesAlert: c.forcesAlert,
    windowDays: c.windowDays,
    evaluationTypeFilter: c.evaluationTypeFilter ?? [],
    countLateAsAbsence: c.countLateAsAbsence,
    factorText: c.factorText,
    careerId: c.careerId,
    isActive: c.isActive,
    isSystem: c.isSystem,
  };
}

/** The configuration as the tables hold it now. */
export async function snapshotFromTables(db: Db): Promise<ConfigSnapshot> {
  const [settings, levels, criteria] = await Promise.all([
    db.systemSettings.findFirstOrThrow({
      select: { riskEnabled: true, riskMinGradedWeightPct: true, riskMaxCreditsReference: true },
    }),
    db.riskSeverityLevel.findMany({ orderBy: { rank: "asc" } }),
    db.riskCriterion.findMany({ orderBy: [{ careerId: { sort: "asc", nulls: "first" } }, { code: "asc" }] }),
  ]);
  const levelCode = new Map(levels.map((l) => [l.id, l.code]));
  return {
    parameters: {
      enabled: settings.riskEnabled,
      minGradedWeightPct: Number(settings.riskMinGradedWeightPct),
      maxCreditsReference: settings.riskMaxCreditsReference,
    },
    levels: levels.map(levelFromRow),
    criteria: criteria.map((c) => criterionFromRow(c, levelCode)),
  };
}

/** Inserts the given criteria; `minSeverityCode` is resolved against the levels table. */
export async function insertCriteria(tx: Tx, criteria: CriterionConfig[], createdBy: string | null) {
  const levels = await tx.riskSeverityLevel.findMany({ select: { id: true, code: true } });
  const levelId = new Map(levels.map((l) => [l.code, l.id]));
  await tx.riskCriterion.createMany({
    data: criteria.map((c) => ({
      ...(c.id ? { id: c.id } : {}),
      ...criterionData(c, levelId),
      createdBy,
    })),
  });
}

export function criterionData(c: CriterionConfig, levelId: Map<string, string>) {
  return {
    code: c.code,
    name: c.name.trim(),
    indicator: c.indicator,
    operator: c.operator,
    threshold: new Prisma.Decimal(c.threshold),
    points: c.points,
    minSeverityId: c.minSeverityCode ? (levelId.get(c.minSeverityCode) ?? null) : null,
    forcesAlert: c.forcesAlert,
    windowDays: c.windowDays,
    evaluationTypeFilter: c.evaluationTypeFilter,
    countLateAsAbsence: c.countLateAsAbsence,
    factorText: c.factorText.trim(),
    careerId: c.careerId,
    isActive: c.isActive,
    isSystem: c.isSystem,
  };
}

export async function createVersion(tx: Tx, createdBy: string | null): Promise<StoredVersion> {
  const snapshot = await snapshotFromTables(tx);
  const last = await tx.riskConfigVersion.aggregate({ _max: { version: true } });
  const row = await tx.riskConfigVersion.create({
    data: {
      version: (last._max.version ?? 0) + 1,
      createdBy,
      snapshot: snapshot as unknown as Prisma.InputJsonValue,
    },
  });
  return { id: row.id, version: row.version, createdAt: row.createdAt, snapshot };
}

/** Serializes every writer of the configuration. */
export async function lockConfig(tx: Tx): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('sata:config', 0))`;
}

/**
 * The configuration in force. On first use after the upgrade there is no version
 * yet: the default criteria are installed (the levels and catalogs come from the
 * migration) and version 1 is created from the tables.
 */
export async function currentVersion(db: Db = prisma): Promise<StoredVersion> {
  const latest = await db.riskConfigVersion.findFirst({ orderBy: { version: "desc" } });
  if (latest) {
    return {
      id: latest.id,
      version: latest.version,
      createdAt: latest.createdAt,
      snapshot: latest.snapshot as unknown as ConfigSnapshot,
    };
  }
  return prisma.$transaction(async (tx) => {
    await lockConfig(tx);
    const again = await tx.riskConfigVersion.findFirst({ orderBy: { version: "desc" } });
    if (again) {
      return { id: again.id, version: again.version, createdAt: again.createdAt, snapshot: again.snapshot as unknown as ConfigSnapshot };
    }
    if ((await tx.riskCriterion.count()) === 0) await insertCriteria(tx, DEFAULT_CRITERIA, null);
    return createVersion(tx, null);
  });
}

export function toRiskConfig(
  snapshot: ConfigSnapshot,
  passingGrade: number,
  configVersionId: string | null,
): RiskConfig {
  return {
    passingGrade,
    minGradedWeightPct: snapshot.parameters.minGradedWeightPct,
    maxCreditsReference: snapshot.parameters.maxCreditsReference,
    levels: activeLevels(snapshot.levels),
    criteria: snapshot.criteria,
    configVersionId,
  };
}

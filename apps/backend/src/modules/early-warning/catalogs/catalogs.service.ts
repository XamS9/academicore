import type { Prisma, RiskCatalog, RiskCatalogItem } from "@prisma/client";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import type { Db } from "../assessment/enrollment-selector";
import type { CreateCatalogItemDto, UpdateCatalogItemDto } from "../early-warning.dto";

export const MIN_NOTE_LENGTH = 10;

export const CATALOG_LABELS: Record<RiskCatalog, string> = {
  INTERVENTION_TYPE: "Tipos de intervención",
  INTERVENTION_CHANNEL: "Canales",
  INTERVENTION_OUTCOME: "Resultados de la intervención",
  REFERRAL_TARGET: "Destinos de referimiento",
  CAUSE_CATEGORY: "Causas",
  COMMITMENT_TYPE: "Tipos de compromiso",
  RESOLVE_REASON: "Motivos de resolución",
  DISMISS_REASON: "Motivos de descarte",
};

/**
 * Active item of the expected catalog. When the item has requires_note, the note is
 * mandatory (at least 10 characters).
 */
export async function requireCatalogItem(
  db: Db,
  catalog: RiskCatalog,
  id: string,
  note?: string | null,
): Promise<RiskCatalogItem> {
  const item = await db.riskCatalogItem.findUnique({ where: { id } });
  if (!item || item.catalog !== catalog) {
    throw new HttpError(400, `El valor elegido no pertenece al catálogo «${CATALOG_LABELS[catalog]}»`);
  }
  if (!item.isActive) throw new HttpError(400, `«${item.label}» está desactivado`);
  assertNote(item, note);
  return item;
}

export function assertNote(item: Pick<RiskCatalogItem, "requiresNote" | "label">, note?: string | null): void {
  if (item.requiresNote && (note?.trim().length ?? 0) < MIN_NOTE_LENGTH) {
    throw new HttpError(400, `«${item.label}» requiere una nota de al menos ${MIN_NOTE_LENGTH} caracteres`);
  }
}

/** Number of rows that point to the item, in any table. */
async function usage(db: Db, id: string): Promise<number> {
  const counts = await Promise.all([
    db.riskIntervention.count({
      where: { OR: [{ typeId: id }, { channelId: id }, { outcomeId: id }, { referralTargetId: id }] },
    }),
    db.riskInterventionCause.count({ where: { itemId: id } }),
    db.riskCommitment.count({ where: { typeId: id } }),
    db.riskAlertEvent.count({ where: { reasonItemId: id } }),
    db.riskAlert.count({ where: { closeReasonItemId: id } }),
  ]);
  return counts.reduce((a, b) => a + b, 0);
}

/** Catalogs of process 4.0 and 3.0; only ADMIN edits them (fifth tab of P-06). */
export class CatalogsService {
  async list(includeInactive: boolean) {
    const items = await prisma.riskCatalogItem.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ catalog: "asc" }, { sortOrder: "asc" }, { label: "asc" }],
    });
    const inUse = includeInactive
      ? new Map(await Promise.all(items.map(async (i) => [i.id, (await usage(prisma, i.id)) > 0] as const)))
      : new Map<string, boolean>();
    return {
      catalogs: (Object.keys(CATALOG_LABELS) as RiskCatalog[]).map((catalog) => ({
        catalog,
        label: CATALOG_LABELS[catalog],
        items: items
          .filter((i) => i.catalog === catalog)
          .map((i) => ({ ...i, inUse: inUse.get(i.id) ?? null })),
      })),
    };
  }

  private async audit(tx: Prisma.TransactionClient, id: string, action: "CREATED" | "UPDATED" | "DELETED", userId: string, oldValues: unknown, newValues: unknown) {
    await tx.auditLog.create({
      data: {
        entityType: "risk_catalog_item",
        entityId: id,
        action,
        performedBy: userId,
        oldValues: (oldValues ?? undefined) as Prisma.InputJsonValue | undefined,
        newValues: (newValues ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async create(dto: CreateCatalogItemDto, userId: string) {
    return prisma.$transaction(async (tx) => {
      const exists = await tx.riskCatalogItem.findUnique({
        where: { catalog_code: { catalog: dto.catalog, code: dto.code } },
      });
      if (exists) throw new HttpError(409, `Ya existe el código ${dto.code} en ese catálogo`);
      const item = await tx.riskCatalogItem.create({ data: { ...dto, isSystem: false } });
      await this.audit(tx, item.id, "CREATED", userId, null, item);
      return item;
    });
  }

  /** The code is stable (reports use it), so only label, order and flags change. */
  async update(id: string, dto: UpdateCatalogItemDto, userId: string) {
    return prisma.$transaction(async (tx) => {
      const item = await tx.riskCatalogItem.findUnique({ where: { id } });
      if (!item) throw new HttpError(404, "Valor de catálogo no encontrado");
      const updated = await tx.riskCatalogItem.update({ where: { id }, data: dto });
      await this.audit(tx, id, "UPDATED", userId, item, updated);
      return updated;
    });
  }

  /** System values and values already used can only be deactivated. */
  async remove(id: string, userId: string) {
    await prisma.$transaction(async (tx) => {
      const item = await tx.riskCatalogItem.findUnique({ where: { id } });
      if (!item) throw new HttpError(404, "Valor de catálogo no encontrado");
      if (item.isSystem) {
        throw new HttpError(409, "Los valores del sistema no se eliminan; puede desactivarlos");
      }
      if ((await usage(tx, id)) > 0) {
        throw new HttpError(409, "El valor ya se usó; puede desactivarlo, pero no eliminarlo");
      }
      await tx.riskCatalogItem.delete({ where: { id } });
      await this.audit(tx, id, "DELETED", userId, item, null);
    });
  }
}

export const catalogsService = new CatalogsService();

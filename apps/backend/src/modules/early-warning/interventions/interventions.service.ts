import type { RiskCatalogItem } from "@prisma/client";
import type { JwtPayload } from "../../../middleware/auth.middleware";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import { alertsService } from "../alerts/alerts.service";
import type { Db } from "../assessment/enrollment-selector";
import { assertNote, CATALOG_LABELS, MIN_NOTE_LENGTH } from "../catalogs/catalogs.service";
import type { CreateInterventionDto, UpdateCommitmentDto } from "../early-warning.dto";
import { assertActsOnCareer } from "../queries/risk-scope";

const OUTCOMES_NEEDING_FOLLOW_UP = ["FOLLOW_UP_PENDING", "PLAN_AGREED"];

/**
 * Required fields of an intervention, from its type and outcome. Pure, so the same
 * rules are unit-tested and can be mirrored by the dialog.
 */
export function interventionRequirements(typeCode: string, outcomeCode: string) {
  return {
    referralTarget: typeCode === "REFERRAL" || outcomeCode === "REFERRED",
    nextFollowUp: OUTCOMES_NEEDING_FOLLOW_UP.includes(outcomeCode),
    parent: typeCode === "FOLLOW_UP",
  };
}

async function loadItems(db: Db, ids: string[]): Promise<Map<string, RiskCatalogItem>> {
  const items = await db.riskCatalogItem.findMany({ where: { id: { in: [...new Set(ids)] } } });
  return new Map(items.map((i) => [i.id, i]));
}

/** Process 4.0 — stores the intervention, its causes and commitments, and moves the alert (T3, T4). */
export class InterventionsService {
  async create(alertId: string, dto: CreateInterventionDto, user: JwtPayload): Promise<void> {
    await alertsService.act(
      alertId,
      user,
      async () => ({ type: "INTERVENTION" }),
      async (tx, alert) => {
        const items = await loadItems(tx, [
          dto.typeId,
          dto.outcomeId,
          ...(dto.channelId ? [dto.channelId] : []),
          ...(dto.referralTargetId ? [dto.referralTargetId] : []),
          ...dto.causeIds,
          ...dto.commitments.map((c) => c.typeId),
        ]);
        const pick = (id: string, catalog: RiskCatalogItem["catalog"]) => {
          const item = items.get(id);
          if (!item || item.catalog !== catalog) {
            throw new HttpError(400, `El valor elegido no pertenece al catálogo «${CATALOG_LABELS[catalog]}»`);
          }
          if (!item.isActive) throw new HttpError(400, `«${item.label}» está desactivado`);
          return item;
        };
        const type = pick(dto.typeId, "INTERVENTION_TYPE");
        const outcome = pick(dto.outcomeId, "INTERVENTION_OUTCOME");
        const chosen = [type, outcome];
        if (dto.channelId) chosen.push(pick(dto.channelId, "INTERVENTION_CHANNEL"));
        for (const id of dto.causeIds) chosen.push(pick(id, "CAUSE_CATEGORY"));

        const needs = interventionRequirements(type.code, outcome.code);
        if (needs.referralTarget && !dto.referralTargetId) {
          throw new HttpError(400, "Indique a dónde se refirió al estudiante");
        }
        if (dto.referralTargetId) chosen.push(pick(dto.referralTargetId, "REFERRAL_TARGET"));
        if (needs.nextFollowUp && !dto.nextFollowUpOn) {
          throw new HttpError(400, `Con el resultado «${outcome.label}» debe indicar la fecha del próximo seguimiento`);
        }
        if (dto.nextFollowUpOn && dto.nextFollowUpOn < dto.performedOn) {
          throw new HttpError(400, "El próximo seguimiento no puede ser anterior a la intervención");
        }
        for (const item of chosen) assertNote(item, dto.notes);

        if (dto.parentInterventionId) {
          const parent = await tx.riskIntervention.findUnique({ where: { id: dto.parentInterventionId } });
          if (!parent || parent.alertId !== alertId) {
            throw new HttpError(400, "La intervención de origen no pertenece a esta alerta");
          }
        } else if (needs.parent && (await tx.riskIntervention.count({ where: { alertId } })) > 0) {
          throw new HttpError(400, "Un seguimiento debe indicar a qué intervención da seguimiento");
        }

        const performedBy = dto.performedBy ?? user.sub;
        if (performedBy !== user.sub) {
          const performer = await tx.user.findFirst({ where: { id: performedBy, deletedAt: null, isActive: true } });
          if (!performer) throw new HttpError(400, "La persona que realizó la intervención no existe o está inactiva");
        }

        for (const c of dto.commitments) {
          const commitmentType = pick(c.typeId, "COMMITMENT_TYPE");
          if (commitmentType.requiresNote && (c.description?.trim().length ?? 0) < MIN_NOTE_LENGTH) {
            throw new HttpError(400, `El compromiso «${commitmentType.label}» requiere una descripción`);
          }
          if (c.dueOn < dto.performedOn) {
            throw new HttpError(400, "La fecha de un compromiso no puede ser anterior a la intervención");
          }
        }

        const intervention = await tx.riskIntervention.create({
          data: {
            alertId,
            performedBy,
            recordedBy: user.sub,
            typeId: type.id,
            channelId: dto.channelId ?? null,
            outcomeId: outcome.id,
            referralTargetId: dto.referralTargetId ?? null,
            participants: [...new Set(dto.participants)],
            durationMinutes: dto.durationMinutes ?? null,
            nextFollowUpOn: dto.nextFollowUpOn ? new Date(dto.nextFollowUpOn) : null,
            parentInterventionId: dto.parentInterventionId ?? null,
            performedOn: new Date(dto.performedOn),
            notes: dto.notes?.trim() || null,
            causes: { create: [...new Set(dto.causeIds)].map((itemId) => ({ itemId })) },
          },
        });
        if (dto.commitments.length > 0) {
          await tx.riskCommitment.createMany({
            data: dto.commitments.map((c) => ({
              alertId,
              interventionId: intervention.id,
              typeId: c.typeId,
              description: c.description?.trim() || null,
              responsible: c.responsible,
              dueOn: new Date(c.dueOn),
            })),
          });
        }
        // T4: whoever records an intervention on an unassigned alert becomes responsible for it.
        const assignedTo = alert.assignedTo ?? user.sub;
        return {
          data: { assignedTo },
          reasonCode: "INTERVENTION_RECORDED",
          extra: { interventionId: intervention.id, assignedTo },
        };
      },
    );
  }

  /** A commitment's status changes leave an insert-only trace in risk_commitment_updates. */
  async updateCommitment(commitmentId: string, dto: UpdateCommitmentDto, user: JwtPayload): Promise<string> {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM risk_commitments WHERE id = ${commitmentId}::uuid FOR UPDATE`;
      const commitment = await tx.riskCommitment.findUnique({
        where: { id: commitmentId },
        include: { alert: { select: { status: true, student: { select: { careerId: true } } } } },
      });
      if (!commitment) throw new HttpError(404, "Compromiso no encontrado");
      await assertActsOnCareer(tx, user, commitment.alert.student.careerId);
      if (commitment.alert.status === "EXPIRED") {
        throw new HttpError(409, "El período terminó; la alerta es de solo lectura");
      }
      if (commitment.status === dto.status) throw new HttpError(409, "El compromiso ya tiene ese estado");
      if (dto.status === "PENDING") throw new HttpError(400, "Un compromiso no puede volver a pendiente");
      const now = new Date();
      const note = dto.note?.trim() || null;
      await tx.riskCommitment.update({
        where: { id: commitmentId },
        data: { status: dto.status, statusNote: note, statusUpdatedBy: user.sub, statusUpdatedAt: now },
      });
      await tx.riskCommitmentUpdate.create({
        data: {
          commitmentId,
          fromStatus: commitment.status,
          toStatus: dto.status,
          note,
          performedBy: user.sub,
          createdAt: now,
        },
      });
      return commitment.alertId;
    });
  }
}

export const interventionsService = new InterventionsService();

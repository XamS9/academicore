import type { JwtPayload } from "../../../middleware/auth.middleware";
import { alertsService } from "../alerts/alerts.service";
import type { CreateInterventionDto } from "../early-warning.dto";

/** Process 4.0 — stores the intervention and moves the alert (T3, T4) atomically. */
export class InterventionsService {
  async create(alertId: string, dto: CreateInterventionDto, user: JwtPayload): Promise<void> {
    await alertsService.act(
      alertId,
      user,
      async () => ({ type: "INTERVENTION" }),
      async (tx, alert) => {
        const intervention = await tx.riskIntervention.create({
          data: {
            alertId,
            performedBy: user.sub,
            type: dto.type,
            performedOn: new Date(dto.performedOn),
            notes: dto.notes,
          },
        });
        // T4: whoever intervenes on an unassigned alert becomes responsible for it.
        const assignedTo = alert.assignedTo ?? user.sub;
        return { data: { assignedTo }, extra: { interventionId: intervention.id, assignedTo } };
      },
    );
  }
}

export const interventionsService = new InterventionsService();

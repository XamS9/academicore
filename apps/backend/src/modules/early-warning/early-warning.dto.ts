import { z } from "zod";

const longText = (max: number, message: string) => z.string().trim().min(10, message).max(max);

export const ReassessDto = z.object({
  academicPeriodId: z.string().uuid(),
  careerId: z.string().uuid().optional(),
});
export type ReassessDto = z.infer<typeof ReassessDto>;

export const AlertsQueryDto = z.object({
  careerId: z.string().uuid().optional(),
  academicPeriodId: z.string().uuid().optional(),
  level: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
  /** ACTIVE = OPEN, ACKNOWLEDGED or IN_INTERVENTION. */
  status: z
    .enum(["ACTIVE", "ALL", "OPEN", "ACKNOWLEDGED", "IN_INTERVENTION", "RESOLVED", "DISMISSED", "EXPIRED"])
    .default("ACTIVE"),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type AlertsQueryDto = z.infer<typeof AlertsQueryDto>;

export const AcknowledgeAlertDto = z.object({ assignedTo: z.string().uuid().optional() });

export const ResolveAlertDto = z.object({
  note: longText(500, "La nota debe tener al menos 10 caracteres"),
});

export const DismissAlertDto = z.object({
  reason: longText(500, "El motivo debe tener al menos 10 caracteres"),
});

/** Today in the most advanced time zone, so a local date is never taken as future. */
const latestLocalDate = () => new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);

export const CreateInterventionDto = z.object({
  type: z.enum(["MEETING", "TUTORING", "MESSAGE", "LOAD_ADJUSTMENT", "REFERRAL", "OTHER"]),
  performedOn: z
    .string()
    .date("Fecha inválida")
    .refine((d) => d <= latestLocalDate(), "La fecha no puede ser futura"),
  notes: longText(1000, "Las notas deben tener al menos 10 caracteres"),
});
export type CreateInterventionDto = z.infer<typeof CreateInterventionDto>;

export const TrainModelDto = z.object({
  trainingPeriodIds: z.array(z.string().uuid()).min(1),
  testPeriodId: z.string().uuid(),
});
export type TrainModelDto = z.infer<typeof TrainModelDto>;

export const AssignCareersDto = z.object({ careerIds: z.array(z.string().uuid()).max(200) });

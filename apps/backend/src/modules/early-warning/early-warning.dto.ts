import { z } from "zod";
import { INDICATOR_CODES } from "./assessment/types";

export const ReassessDto = z.object({
  academicPeriodId: z.string().uuid(),
  careerId: z.string().uuid().optional(),
});
export type ReassessDto = z.infer<typeof ReassessDto>;

const flag = z
  .enum(["true", "false"])
  .optional()
  .transform((v) => v === "true");

export const AlertsQueryDto = z.object({
  careerId: z.string().uuid().optional(),
  academicPeriodId: z.string().uuid().optional(),
  /** Severity level code. */
  severity: z.string().trim().max(30).optional(),
  /** ACTIVE = OPEN, ACKNOWLEDGED or IN_INTERVENTION. */
  status: z
    .enum(["ACTIVE", "ALL", "OPEN", "ACKNOWLEDGED", "IN_INTERVENTION", "RESOLVED", "DISMISSED", "EXPIRED"])
    .default("ACTIVE"),
  search: z.string().trim().max(100).optional(),
  responseOverdue: flag,
  followUpOverdue: flag,
  commitmentOverdue: flag,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type AlertsQueryDto = z.infer<typeof AlertsQueryDto>;

export const AcknowledgeAlertDto = z.object({ assignedTo: z.string().uuid().optional() });

/** The note becomes mandatory when the chosen reason has requires_note (checked by the service). */
export const CloseAlertDto = z.object({
  reasonItemId: z.string().uuid({ message: "Elija un motivo" }),
  note: z.string().trim().max(500).optional().nullable(),
});
export type CloseAlertDto = z.infer<typeof CloseAlertDto>;

/** Today in the most advanced time zone, so a local date is never taken as future. */
const latestLocalDate = () => new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);
const date = z.string().date("Fecha inválida");

export const CommitmentInputDto = z.object({
  typeId: z.string().uuid(),
  description: z.string().trim().max(300).optional().nullable(),
  responsible: z.enum(["STUDENT", "TEACHER", "ORIENTATION", "COORDINATOR"]),
  dueOn: date,
});

export const CreateInterventionDto = z.object({
  typeId: z.string().uuid({ message: "Elija el tipo" }),
  channelId: z.string().uuid().optional().nullable(),
  outcomeId: z.string().uuid({ message: "Elija el resultado" }),
  causeIds: z.array(z.string().uuid()).max(10).default([]),
  referralTargetId: z.string().uuid().optional().nullable(),
  participants: z.array(z.enum(["STUDENT", "TEACHER", "ORIENTATION", "FAMILY"])).max(4).default([]),
  performedBy: z.string().uuid().optional(),
  durationMinutes: z.number().int().min(1).max(600).optional().nullable(),
  nextFollowUpOn: date.optional().nullable(),
  parentInterventionId: z.string().uuid().optional().nullable(),
  performedOn: date.refine((d) => d <= latestLocalDate(), "La fecha no puede ser futura"),
  notes: z.string().trim().max(1000).optional().nullable(),
  commitments: z.array(CommitmentInputDto).max(10).default([]),
});
export type CreateInterventionDto = z.infer<typeof CreateInterventionDto>;

export const UpdateCommitmentDto = z.object({
  status: z.enum(["PENDING", "MET", "PARTIALLY_MET", "NOT_MET", "CANCELLED"]),
  note: z.string().trim().max(500).optional().nullable(),
});
export type UpdateCommitmentDto = z.infer<typeof UpdateCommitmentDto>;

export const TrainModelDto = z.object({
  trainingPeriodIds: z.array(z.string().uuid()).min(1),
  testPeriodId: z.string().uuid(),
});
export type TrainModelDto = z.infer<typeof TrainModelDto>;

export const AssignCareersDto = z.object({ careerIds: z.array(z.string().uuid()).max(200) });

// ── 8.0 configuration ────────────────────────────────────────────────────────

export const CATALOGS = [
  "INTERVENTION_TYPE",
  "INTERVENTION_CHANNEL",
  "INTERVENTION_OUTCOME",
  "REFERRAL_TARGET",
  "CAUSE_CATEGORY",
  "COMMITMENT_TYPE",
  "RESOLVE_REASON",
  "DISMISS_REASON",
] as const;

export const CreateCatalogItemDto = z.object({
  catalog: z.enum(CATALOGS),
  code: z.string().trim().regex(/^[A-Z0-9_]{2,40}$/, "Solo mayúsculas, números y _"),
  label: z.string().trim().min(2).max(120),
  sortOrder: z.number().int().min(0).max(9999).default(0),
  isActive: z.boolean().default(true),
  requiresNote: z.boolean().default(false),
});
export type CreateCatalogItemDto = z.infer<typeof CreateCatalogItemDto>;

export const UpdateCatalogItemDto = z.object({
  label: z.string().trim().min(2).max(120).optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
  requiresNote: z.boolean().optional(),
});
export type UpdateCatalogItemDto = z.infer<typeof UpdateCatalogItemDto>;

const LevelDto = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().regex(/^[A-Z0-9_]{2,30}$/, "Solo mayúsculas, números y _"),
  name: z.string().trim().min(2).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color hexadecimal, p. ej. #d32f2f"),
  rank: z.number().int().min(1).max(99),
  minIndex: z.number().min(0).max(100),
  opensAlert: z.boolean(),
  autoResolves: z.boolean(),
  notifyTeacher: z.boolean(),
  notifyCoordinators: z.boolean(),
  responseDays: z.number().int().min(1).max(365).nullable(),
  isActive: z.boolean(),
});

const CriterionDto = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().max(150),
  indicator: z.enum(INDICATOR_CODES),
  operator: z.enum(["GT", "GTE", "LT", "LTE", "EQ"]),
  threshold: z.number().min(-9999).max(9999),
  points: z.number().int().min(0).max(100),
  minSeverityCode: z.string().nullable(),
  forcesAlert: z.boolean(),
  windowDays: z.number().int().min(1).max(365).nullable(),
  evaluationTypeFilter: z.array(z.string().uuid()).max(20),
  countLateAsAbsence: z.boolean(),
  factorText: z.string().max(200),
  careerId: z.string().uuid().nullable(),
  isActive: z.boolean(),
  isSystem: z.boolean().default(false),
});

export const ConfigDraftDto = z.object({
  parameters: z.object({
    enabled: z.boolean(),
    minGradedWeightPct: z.number().min(0).max(100),
    maxCreditsReference: z.number().int().min(1).max(99),
  }),
  levels: z.array(LevelDto).min(1).max(10),
  criteria: z.array(CriterionDto).max(500),
});
export type ConfigDraftDto = z.infer<typeof ConfigDraftDto>;

export const SaveConfigDto = ConfigDraftDto.extend({
  /** «Guardar y reevaluar»: also triggers CE2 for this period. */
  reassessPeriodId: z.string().uuid().optional(),
});
export type SaveConfigDto = z.infer<typeof SaveConfigDto>;

export const SimulateDto = z.object({
  academicPeriodId: z.string().uuid(),
  careerId: z.string().uuid().optional(),
  /** Omit to simulate the configuration in force. */
  config: ConfigDraftDto.optional(),
});
export type SimulateDto = z.infer<typeof SimulateDto>;

export const EffectivenessQueryDto = z.object({
  academicPeriodId: z.string().uuid().optional(),
  careerId: z.string().uuid().optional(),
});
export type EffectivenessQueryDto = z.infer<typeof EffectivenessQueryDto>;

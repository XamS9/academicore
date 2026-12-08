import { z } from "zod";

export const ATTENDANCE_STATUSES = ["PRESENT", "ABSENT", "LATE", "EXCUSED"] as const;

export const SaveSessionDto = z.object({
  sessionDate: z.string().date("Fecha inválida"),
  records: z
    .array(z.object({ studentId: z.string().uuid(), status: z.enum(ATTENDANCE_STATUSES) }))
    .min(1, "Registre al menos un estudiante")
    .max(500),
});
export type SaveSessionDto = z.infer<typeof SaveSessionDto>;

/** CSV text: student code, date (YYYY-MM-DD) and status, one row per student and session. */
export const ImportAttendanceDto = z.object({
  csv: z.string().min(1, "El archivo está vacío").max(2_000_000),
});
export type ImportAttendanceDto = z.infer<typeof ImportAttendanceDto>;

import { z } from "zod";

export const UpsertGradeDto = z.object({
  evaluationId: z.string().uuid(),
  studentId: z.string().uuid(),
  // grades.score is decimal(5,2); the limit by max_score is checked by the service.
  score: z.number().min(0).max(999.99),
});
export type UpsertGradeDto = z.infer<typeof UpsertGradeDto>;

export const BulkUpsertGradesDto = z.object({
  grades: z.array(UpsertGradeDto),
});
export type BulkUpsertGradesDto = z.infer<typeof BulkUpsertGradesDto>;

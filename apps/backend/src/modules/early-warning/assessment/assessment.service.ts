import { randomUUID } from "node:crypto";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import { alertsService, type AlertChanges } from "../alerts/alerts.service";
import {
  loadActiveModel,
  loadEnrollments,
  loadInputs,
  loadPreviousLevels,
  loadRiskSettings,
  lockEnrollments,
  saveAssessments,
} from "./assessment.repository";
import {
  countPeriodEnrollments,
  keyOf,
  selectPeriodEnrollments,
  uniqueSorted,
  type EnrollmentKey,
} from "./enrollment-selector";
import { evaluateEnrollment } from "./evaluate";
import { gateRule, signalsLevelChange, type RiskEvent } from "./risk-control";

const BATCH_SIZE = 100;
const TX_OPTIONS = { maxWait: 15_000, timeout: 60_000 };

export interface AssessmentSummary extends AlertChanges {
  evaluated: number;
  levelChanges: number;
  failed: number;
}

const emptySummary = (): AssessmentSummary => ({
  evaluated: 0,
  levelChanges: 0,
  failed: 0,
  alertsOpened: 0,
  alertsResolved: 0,
});

function add(total: AssessmentSummary, part: AssessmentSummary) {
  for (const key of Object.keys(total) as (keyof AssessmentSummary)[]) total[key] += part[key];
}

export interface ReassessmentJob {
  id: string;
  academicPeriodId: string;
  careerId: string | null;
  status: "RUNNING" | "DONE" | "FAILED";
  total: number;
  processed: number;
  summary: AssessmentSummary;
  startedAt: Date;
  durationMs: number | null;
}

/** Process 2.0 — orchestrates 2.1 to 2.7. */
export class AssessmentService {
  private pending = new Map<string, EnrollmentKey>();
  private draining: Promise<void> | null = null;
  /** Only the last job is kept, and only in this process. */
  private job: ReassessmentJob | null = null;

  /**
   * CE1 «calificación registrada». Called after the grade is committed. Returns at
   * once and never throws: saving a grade must not wait for SATA or fail with it.
   */
  gradeRegistered(keys: EnrollmentKey[]): void {
    for (const k of keys) this.pending.set(keyOf(k), k);
    this.draining ??= new Promise<void>((resolve) => {
      setImmediate(() => {
        this.processPending()
          .catch((err) => console.error("[SATA] CE1 processing failed:", err))
          .finally(() => {
            this.draining = null;
            resolve();
          });
      });
    });
  }

  /** Resolves when no CE1 is pending. Used by tests and scripts. */
  async drain(): Promise<void> {
    while (this.draining) await this.draining;
  }

  private async processPending(): Promise<void> {
    while (this.pending.size > 0) {
      const keys = [...this.pending.values()];
      this.pending.clear();
      await this.assessAll("CE1", keys);
    }
  }

  async assessEnrollment(studentId: string, groupId: string): Promise<AssessmentSummary> {
    return this.assessBatch("CE1", [{ studentId, groupId }]);
  }

  private async assessAll(
    event: RiskEvent,
    keys: EnrollmentKey[],
    onProgress?: (processed: number, summary: AssessmentSummary) => void,
  ): Promise<AssessmentSummary> {
    const total = emptySummary();
    const sorted = uniqueSorted(keys);
    for (let i = 0; i < sorted.length; i += BATCH_SIZE) {
      const batch = sorted.slice(i, i + BATCH_SIZE);
      try {
        add(total, await this.assessBatch(event, batch));
      } catch (err) {
        // One bad enrollment must not hide the risk of the other 99.
        console.error("[SATA] Batch failed, retrying one by one:", err);
        for (const key of batch) {
          try {
            add(total, await this.assessBatch(event, [key]));
          } catch (single) {
            total.failed += 1;
            console.error(`[SATA] Assessment failed for ${keyOf(key)}:`, single);
          }
        }
      }
      onProgress?.(Math.min(i + BATCH_SIZE, sorted.length), total);
    }
    return total;
  }

  /**
   * One transaction: the assessments, the alert transitions they cause, their audit
   * rows and notifications are stored together or not at all. Otherwise a failure
   * between them would lose the alert, because the level would not change again.
   */
  private async assessBatch(event: RiskEvent, keys: EnrollmentKey[]): Promise<AssessmentSummary> {
    const settings = await loadRiskSettings(prisma);
    if (!settings || gateRule(event, { enabled: settings.enabled, periodActive: true })) {
      return emptySummary();
    }

    return prisma.$transaction(async (tx) => {
      await lockEnrollments(tx, keys);
      const active = (await loadEnrollments(tx, keys)).filter(
        (l) =>
          gateRule(event, { enabled: settings.enabled, periodActive: l.periodStatus !== "CLOSED" }) === null,
      );
      if (active.length === 0) return emptySummary();

      const now = new Date();
      const model = await loadActiveModel(tx);
      const inputs = await loadInputs(tx, active, settings, now);
      const previous = await loadPreviousLevels(tx, active.map((l) => l.enrollment));
      const results = active.map(({ enrollment, careerId }) => {
        const { partial, history } = inputs.get(keyOf(enrollment))!;
        return { enrollment, careerId, result: evaluateEnrollment(partial, history, settings, model) };
      });

      const ids = await saveAssessments(tx, results, now);
      const outputs = results.map(({ enrollment, careerId, result }) => {
        const key = keyOf(enrollment);
        return {
          assessmentId: ids.get(key)!,
          ...enrollment,
          careerId,
          level: result.level,
          probability: result.estimate.p,
          sufficientEvidence: result.sufficientEvidence,
          levelChanged: signalsLevelChange(
            result.sufficientEvidence,
            previous.get(key) ?? null,
            result.level,
          ),
        };
      });
      const changes = await alertsService.receiveAssessments(tx, outputs);

      return {
        evaluated: outputs.length,
        levelChanges: outputs.filter((o) => o.levelChanged).length,
        failed: 0,
        ...changes,
      };
    }, TX_OPTIONS);
  }

  private async requireAssessablePeriod(academicPeriodId: string) {
    const period = await prisma.academicPeriod.findUnique({ where: { id: academicPeriodId } });
    if (!period) throw new HttpError(404, "Período académico no encontrado");
    if (period.status === "CLOSED") {
      throw new HttpError(400, "El período está cerrado; sus inscripciones ya no se evalúan");
    }
    const settings = await loadRiskSettings(prisma);
    if (!settings?.enabled) throw new HttpError(400, "La alerta temprana está desactivada");
  }

  async previewReassessment(academicPeriodId: string, careerId?: string) {
    await this.requireAssessablePeriod(academicPeriodId);
    return { enrollments: await countPeriodEnrollments(prisma, academicPeriodId, careerId) };
  }

  /** CE2 «reevaluación solicitada». Runs in the background; poll `getJob` for progress. */
  async reassessPeriod(academicPeriodId: string, careerId?: string): Promise<ReassessmentJob> {
    await this.requireAssessablePeriod(academicPeriodId);
    const keys = await selectPeriodEnrollments(prisma, academicPeriodId, careerId);
    if (this.job?.status === "RUNNING") {
      throw new HttpError(409, "Ya hay una reevaluación en curso");
    }
    const started = Date.now();
    const job: ReassessmentJob = {
      id: randomUUID(),
      academicPeriodId,
      careerId: careerId ?? null,
      status: "RUNNING",
      total: keys.length,
      processed: 0,
      summary: emptySummary(),
      startedAt: new Date(started),
      durationMs: null,
    };
    this.job = job;
    void this.assessAll("CE2", keys, (processed, summary) => {
      job.processed = processed;
      job.summary = { ...summary };
    })
      .then(() => {
        job.status = "DONE";
      })
      .catch((err) => {
        console.error("[SATA] Reassessment failed:", err);
        job.status = "FAILED";
      })
      .finally(() => {
        job.durationMs = Date.now() - started;
      });
    return job;
  }

  getJob(id: string): ReassessmentJob {
    if (this.job?.id !== id) throw new HttpError(404, "Reevaluación no encontrada");
    return this.job;
  }
}

export const assessmentService = new AssessmentService();

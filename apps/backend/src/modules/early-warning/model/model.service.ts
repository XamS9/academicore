import type { Prisma, RiskModel } from "@prisma/client";
import { HttpError } from "../../../shared/http-error";
import { prisma } from "../../../shared/prisma.client";
import { loadRiskSettings } from "../assessment/assessment.repository";
import type { TrainModelDto } from "../early-warning.dto";
import { trainLogisticRegression } from "./logistic-regression";
import { explainCoefficients } from "./coefficient-text";
import { activationGate, evaluateModel, type ModelMetrics } from "./model-evaluation";
import { loadClosedEnrollments } from "./model.repository";
import { buildTrainingRows } from "./training-dataset";

/** Contents of risk_models.metrics. */
export interface StoredMetrics extends ModelMetrics {
  testPeriodId: string;
  trainingEnrollments: number;
  testEnrollments: number;
  trainingRows: number;
  iterations: number;
  converged: boolean;
  /** RT6 */ durationMs: number;
}

const MIN_ROWS_PER_CLASS = 30;

function toDto(m: RiskModel & { trainer: { firstName: string; lastName: string } }) {
  const metrics = m.metrics as unknown as StoredMetrics;
  return {
    id: m.id,
    version: m.version,
    trainedAt: m.trainedAt,
    trainedBy: `${m.trainer.firstName} ${m.trainer.lastName}`,
    trainingPeriods: m.trainingPeriods,
    coefficients: m.coefficients,
    explainedCoefficients: explainCoefficients(
      m.coefficients as Record<string, number>,
      m.featureSpec as Record<string, { mean: number; std: number }> | null,
    ),
    metrics,
    isActive: m.isActive,
    activatedAt: m.activatedAt,
    gate: activationGate(metrics),
  };
}

const withTrainer = { trainer: { select: { firstName: true, lastName: true } } };

/** Process 7.0 — train, list, activate and deactivate model versions. */
export class ModelService {
  private training = false;

  async list() {
    const [models, closedPeriods] = await Promise.all([
      prisma.riskModel.findMany({ include: withTrainer, orderBy: { version: "desc" } }),
      prisma.academicPeriod.findMany({
        where: { status: "CLOSED", academicRecords: { some: {} } },
        select: {
          id: true,
          name: true,
          startDate: true,
          _count: { select: { academicRecords: true } },
        },
        orderBy: { startDate: "asc" },
      }),
    ]);
    return {
      models: models.map(toDto),
      closedPeriods: closedPeriods.map(({ _count, ...p }) => ({ ...p, records: _count.academicRecords })),
    };
  }

  async train(dto: TrainModelDto, userId: string) {
    if (this.training) throw new HttpError(409, "Ya hay un entrenamiento en curso");
    this.training = true;
    try {
      return await this.trainVersion(dto, userId);
    } finally {
      this.training = false;
    }
  }

  private async trainVersion(dto: TrainModelDto, userId: string) {
    const started = Date.now();
    const trainingIds = [...new Set(dto.trainingPeriodIds)];
    const periods = await prisma.academicPeriod.findMany({
      where: { id: { in: [...trainingIds, dto.testPeriodId] } },
    });
    const test = periods.find((p) => p.id === dto.testPeriodId);
    if (trainingIds.includes(dto.testPeriodId)) {
      throw new HttpError(400, "El período de prueba no puede usarse también para entrenar");
    }
    if (!test || periods.length !== trainingIds.length + 1) {
      throw new HttpError(404, "Período académico no encontrado");
    }
    if (periods.some((p) => p.status !== "CLOSED")) {
      throw new HttpError(400, "Solo se puede entrenar con períodos cerrados");
    }
    if (periods.some((p) => p.id !== test.id && p.startDate >= test.startDate)) {
      throw new HttpError(400, "El período de prueba debe ser posterior a los de entrenamiento");
    }
    const config = await loadRiskSettings(prisma);
    if (!config) throw new HttpError(500, "System settings not configured");

    const enrollments = await loadClosedEnrollments(prisma, periods.map((p) => p.id));
    const training = enrollments.filter((e) => e.periodId !== test.id);
    const holdout = enrollments.filter((e) => e.periodId === test.id);
    const rows = await buildTrainingRows(training, config);
    const failures = rows.filter((r) => r.failed).length;
    if (Math.min(failures, rows.length - failures) < MIN_ROWS_PER_CLASS) {
      throw new HttpError(
        400,
        "Los períodos elegidos no tienen aprobados y reprobados suficientes para entrenar",
      );
    }

    const { iterations, converged, ...spec } = await trainLogisticRegression(rows);
    const metrics: StoredMetrics = {
      ...(await evaluateModel(holdout, config, { id: "candidate", ...spec })),
      testPeriodId: test.id,
      trainingEnrollments: training.length,
      testEnrollments: holdout.length,
      trainingRows: rows.length,
      iterations,
      converged,
      durationMs: Date.now() - started,
    };
    const last = await prisma.riskModel.aggregate({ _max: { version: true } });
    const model = await prisma.riskModel.create({
      data: {
        version: (last._max.version ?? 0) + 1,
        trainedBy: userId,
        trainingPeriods: trainingIds,
        featureSpec: spec.featureSpec as unknown as Prisma.InputJsonValue,
        coefficients: { intercept: spec.intercept, ...spec.coefficients },
        metrics: metrics as unknown as Prisma.InputJsonValue,
      },
      include: withTrainer,
    });
    return toDto(model);
  }

  async setActive(id: string, active: boolean, userId: string) {
    const model = await prisma.riskModel.findUnique({ where: { id }, include: withTrainer });
    if (!model) throw new HttpError(404, "Modelo no encontrado");
    if (model.isActive === active) return toDto(model);
    if (active) {
      const gate = toDto(model).gate;
      if (!gate.canActivate) throw new HttpError(409, gate.reasons.join(" "));
    }
    return prisma.$transaction(async (tx) => {
      const previous = await tx.riskModel.findFirst({ where: { isActive: true } });
      await tx.riskModel.updateMany({ where: { isActive: true }, data: { isActive: false } });
      const updated = await tx.riskModel.update({
        where: { id },
        data: active ? { isActive: true, activatedAt: new Date() } : { isActive: false },
        include: withTrainer,
      });
      await tx.auditLog.create({
        data: {
          entityType: "risk_model",
          entityId: id,
          action: "STATUS_CHANGE",
          performedBy: userId,
          oldValues: { activeVersion: previous?.version ?? null },
          newValues: { activeVersion: active ? model.version : null },
        },
      });
      return toDto(updated);
    });
  }
}

export const modelService = new ModelService();

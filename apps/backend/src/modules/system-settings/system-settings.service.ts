import { Prisma, SystemSettings } from "@prisma/client";
import { prisma } from "../../shared/prisma.client";
import { HttpError } from "../../shared/http-error";
import { UpdateSystemSettingsDto } from "./system-settings.dto";

const RISK_FIELDS = [
  "riskEnabled",
  "riskMinGradedWeightPct",
  "riskMediumThreshold",
  "riskHighThreshold",
  "riskMaxCreditsReference",
] as const;

export class SystemSettingsService {
  /** Validates the risk parameters as they would end up, not only the ones sent. */
  private assertRiskParameters(
    settings: SystemSettings,
    dto: UpdateSystemSettingsDto,
  ): void {
    // With SATA off, its parameters must not block a change of the passing grade.
    const relevant =
      RISK_FIELDS.some((f) => dto[f] !== undefined) ||
      (dto.passingGrade !== undefined && settings.riskEnabled);
    if (!relevant) return;
    const passingGrade = dto.passingGrade ?? Number(settings.passingGrade);
    const evidence = dto.riskMinGradedWeightPct ?? Number(settings.riskMinGradedWeightPct);
    const medium = dto.riskMediumThreshold ?? Number(settings.riskMediumThreshold);
    const high = dto.riskHighThreshold ?? Number(settings.riskHighThreshold);
    if (medium >= high) {
      throw new HttpError(400, "El umbral de riesgo MEDIO debe ser menor que el de ALTO");
    }
    // Keeps the rule that an unreachable grade always has sufficient evidence (R3).
    if (evidence > 100 - passingGrade) {
      throw new HttpError(
        400,
        `Con nota mínima ${passingGrade} la evidencia no puede superar ${100 - passingGrade} %`,
      );
    }
  }

  async get() {
    const settings = await prisma.systemSettings.findFirst();
    if (!settings) throw new HttpError(500, "System settings not configured");
    return settings;
  }

  /** Students never see SATA data, including its parameters. */
  async getForStudent() {
    const settings: Record<string, unknown> = { ...(await this.get()) };
    for (const field of RISK_FIELDS) delete settings[field];
    return settings;
  }

  async update(dto: UpdateSystemSettingsDto, userId: string) {
    const settings = await prisma.systemSettings.findFirst();
    if (!settings) throw new HttpError(500, "System settings not configured");

    this.assertRiskParameters(settings, dto);

    const oldValues: Record<string, unknown> = {};
    const newValues: Record<string, unknown> = {};

    for (const field of RISK_FIELDS) {
      const next = dto[field];
      const current = settings[field];
      const comparable = typeof current === "boolean" ? current : Number(current);
      if (next !== undefined && next !== comparable) {
        oldValues[field] = comparable;
        newValues[field] = next;
      }
    }

    if (
      dto.passingGrade !== undefined &&
      Number(settings.passingGrade) !== dto.passingGrade
    ) {
      oldValues.passingGrade = Number(settings.passingGrade);
      newValues.passingGrade = dto.passingGrade;
    }
    if (
      dto.maxSubjectsPerEnrollment !== undefined &&
      settings.maxSubjectsPerEnrollment !== dto.maxSubjectsPerEnrollment
    ) {
      oldValues.maxSubjectsPerEnrollment = settings.maxSubjectsPerEnrollment;
      newValues.maxSubjectsPerEnrollment = dto.maxSubjectsPerEnrollment;
    }
    if (
      dto.maxEvaluationWeight !== undefined &&
      Number(settings.maxEvaluationWeight) !== dto.maxEvaluationWeight
    ) {
      oldValues.maxEvaluationWeight = Number(settings.maxEvaluationWeight);
      newValues.maxEvaluationWeight = dto.maxEvaluationWeight;
    }
    if (
      dto.atRiskThreshold !== undefined &&
      settings.atRiskThreshold !== dto.atRiskThreshold
    ) {
      oldValues.atRiskThreshold = settings.atRiskThreshold;
      newValues.atRiskThreshold = dto.atRiskThreshold;
    }
    if (
      dto.creditCost !== undefined &&
      Number(settings.creditCost) !== dto.creditCost
    ) {
      oldValues.creditCost = Number(settings.creditCost);
      newValues.creditCost = dto.creditCost;
    }
    if (
      dto.inscriptionFee !== undefined &&
      Number(settings.inscriptionFee) !== dto.inscriptionFee
    ) {
      oldValues.inscriptionFee = Number(settings.inscriptionFee);
      newValues.inscriptionFee = dto.inscriptionFee;
    }
    if (
      dto.cyclesPerYear !== undefined &&
      settings.cyclesPerYear !== dto.cyclesPerYear
    ) {
      oldValues.cyclesPerYear = settings.cyclesPerYear;
      newValues.cyclesPerYear = dto.cyclesPerYear;
    }
    if (
      dto.minStudentsToOpenGroup !== undefined &&
      settings.minStudentsToOpenGroup !== dto.minStudentsToOpenGroup
    ) {
      oldValues.minStudentsToOpenGroup = settings.minStudentsToOpenGroup;
      newValues.minStudentsToOpenGroup = dto.minStudentsToOpenGroup;
    }
    if (
      dto.maxCreditsPerSubject !== undefined &&
      settings.maxCreditsPerSubject !== dto.maxCreditsPerSubject
    ) {
      const subjectsOver = await prisma.subject.count({
        where: {
          deletedAt: null,
          credits: { gt: dto.maxCreditsPerSubject },
        },
      });
      if (subjectsOver > 0) {
        throw new HttpError(
          400,
          `No se puede fijar este máximo: hay ${subjectsOver} materia(s) con más créditos. Reduzca los créditos de esas materias antes.`,
        );
      }
      oldValues.maxCreditsPerSubject = settings.maxCreditsPerSubject;
      newValues.maxCreditsPerSubject = dto.maxCreditsPerSubject;
    }

    const updated = await prisma.systemSettings.update({
      where: { id: settings.id },
      data: {
        ...(dto.passingGrade !== undefined && {
          passingGrade: dto.passingGrade,
        }),
        ...(dto.maxSubjectsPerEnrollment !== undefined && {
          maxSubjectsPerEnrollment: dto.maxSubjectsPerEnrollment,
        }),
        ...(dto.maxEvaluationWeight !== undefined && {
          maxEvaluationWeight: dto.maxEvaluationWeight,
        }),
        ...(dto.atRiskThreshold !== undefined && {
          atRiskThreshold: dto.atRiskThreshold,
        }),
        ...(dto.creditCost !== undefined && {
          creditCost: dto.creditCost,
        }),
        ...(dto.inscriptionFee !== undefined && {
          inscriptionFee: dto.inscriptionFee,
        }),
        ...(dto.cyclesPerYear !== undefined && {
          cyclesPerYear: dto.cyclesPerYear,
        }),
        ...(dto.minStudentsToOpenGroup !== undefined && {
          minStudentsToOpenGroup: dto.minStudentsToOpenGroup,
        }),
        ...(dto.maxCreditsPerSubject !== undefined && {
          maxCreditsPerSubject: dto.maxCreditsPerSubject,
        }),
        ...Object.fromEntries(
          RISK_FIELDS.filter((f) => dto[f] !== undefined).map((f) => [f, dto[f]]),
        ),
        ...(dto.signatureImage1 !== undefined && {
          signatureImage1: dto.signatureImage1,
        }),
        ...(dto.signatureName1 !== undefined && {
          signatureName1: dto.signatureName1,
        }),
        ...(dto.signatureTitle1 !== undefined && {
          signatureTitle1: dto.signatureTitle1,
        }),
        ...(dto.signatureImage2 !== undefined && {
          signatureImage2: dto.signatureImage2,
        }),
        ...(dto.signatureName2 !== undefined && {
          signatureName2: dto.signatureName2,
        }),
        ...(dto.signatureTitle2 !== undefined && {
          signatureTitle2: dto.signatureTitle2,
        }),
        updatedBy: userId,
      },
    });

    if (Object.keys(newValues).length > 0) {
      await prisma.auditLog.create({
        data: {
          entityType: "system_settings",
          entityId: settings.id,
          action: "UPDATED",
          performedBy: userId,
          oldValues: oldValues as Prisma.InputJsonValue,
          newValues: newValues as Prisma.InputJsonValue,
        },
      });
    }

    return updated;
  }
}

export const systemSettingsService = new SystemSettingsService();

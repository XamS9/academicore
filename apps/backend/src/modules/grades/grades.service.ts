import { prisma } from "../../shared/prisma.client";
import { HttpError } from "../../shared/http-error";
import { earlyWarningService } from "../early-warning/early-warning.service";
import { notificationsService } from "../notifications/notifications.service";
import { certificationsService } from "../certifications/certifications.service";
import { UpsertGradeDto } from "./grades.dto";

export class GradesService {
  async findByEvaluation(evaluationId: string) {
    return prisma.grade.findMany({
      where: { evaluationId },
      include: {
        student: {
          include: { user: true },
        },
      },
    });
  }

  async findByStudentAndGroup(studentId: string, groupId: string) {
    return prisma.grade.findMany({
      where: { studentId, evaluation: { groupId } },
      include: { evaluation: true },
    });
  }

  /** Rejects scores above the evaluation's maximum. Returns the group of each evaluation. */
  private async validateScores(grades: UpsertGradeDto[]): Promise<Map<string, string>> {
    const evaluations = await prisma.evaluation.findMany({
      where: { id: { in: [...new Set(grades.map((g) => g.evaluationId))] } },
      select: { id: true, name: true, maxScore: true, groupId: true },
    });
    const byId = new Map(evaluations.map((e) => [e.id, e]));
    for (const g of grades) {
      const evaluation = byId.get(g.evaluationId);
      if (!evaluation) throw new HttpError(404, "Evaluación no encontrada");
      if (g.score > Number(evaluation.maxScore)) {
        throw new HttpError(
          400,
          `La calificación ${g.score} supera la puntuación máxima de ${evaluation.name} (${Number(evaluation.maxScore)})`,
        );
      }
    }
    return new Map(evaluations.map((e) => [e.id, e.groupId]));
  }

  /**
   * «Guardar Todo» sends every grade of the group again. An unchanged one keeps its
   * gradedAt: SATA needs to know when each grade was really published.
   */
  private async unchangedGrades(grades: UpsertGradeDto[]): Promise<Set<string>> {
    const existing = await prisma.grade.findMany({
      where: {
        evaluationId: { in: [...new Set(grades.map((g) => g.evaluationId))] },
        studentId: { in: [...new Set(grades.map((g) => g.studentId))] },
      },
      select: { evaluationId: true, studentId: true, score: true },
    });
    const scores = new Map(
      existing.map((g) => [`${g.evaluationId}:${g.studentId}`, Number(g.score)]),
    );
    return new Set(
      grades
        .map((g) => ({ key: `${g.evaluationId}:${g.studentId}`, score: g.score }))
        .filter((g) => scores.get(g.key) === g.score)
        .map((g) => g.key),
    );
  }

  /** CE1 «calificación registrada», once the grades are committed. */
  private notifyRisk(grades: UpsertGradeDto[], groupOf: Map<string, string>): void {
    earlyWarningService.gradeRegistered(
      grades.map((g) => ({ studentId: g.studentId, groupId: groupOf.get(g.evaluationId)! })),
    );
  }

  async upsert(dto: UpsertGradeDto, gradedBy: string) {
    const groupOf = await this.validateScores([dto]);
    const unchanged = await this.unchangedGrades([dto]);
    const grade = await prisma.grade.upsert({
      where: {
        evaluationId_studentId: {
          evaluationId: dto.evaluationId,
          studentId: dto.studentId,
        },
      },
      create: { ...dto, gradedBy, gradedAt: new Date() },
      update: {
        score: dto.score,
        gradedBy,
        ...(unchanged.size === 0 && { gradedAt: new Date() }),
        updatedAt: new Date(),
      },
    });
    this.notifyRisk([dto], groupOf);
    return grade;
  }

  async bulkUpsert(grades: UpsertGradeDto[], gradedBy: string) {
    const groupOf = await this.validateScores(grades);
    const unchanged = await this.unchangedGrades(grades);
    const results = await prisma.$transaction(
      grades.map((dto) =>
        prisma.grade.upsert({
          where: {
            evaluationId_studentId: {
              evaluationId: dto.evaluationId,
              studentId: dto.studentId,
            },
          },
          create: { ...dto, gradedBy, gradedAt: new Date() },
          update: {
            score: dto.score,
            gradedBy,
            ...(!unchanged.has(`${dto.evaluationId}:${dto.studentId}`) && {
              gradedAt: new Date(),
            }),
            updatedAt: new Date(),
          },
        }),
      ),
    );
    this.notifyRisk(grades, groupOf);

    // Notify students
    const studentIds = [...new Set(grades.map((g) => g.studentId))];
    const students = await prisma.student.findMany({
      where: { id: { in: studentIds } },
      select: { id: true, userId: true },
    });
    const evaluation = grades[0]
      ? await prisma.evaluation.findUnique({
          where: { id: grades[0].evaluationId },
          include: { group: { include: { subject: true } } },
        })
      : null;
    if (evaluation) {
      await notificationsService.createBulk(
        students.map((s) => s.userId),
        {
          title: "Calificación publicada",
          message: `Se ha publicado tu calificación de ${evaluation.name} en ${evaluation.group.subject.name}`,
          type: "GRADE_POSTED",
          relatedEntity: "evaluation",
          relatedEntityId: evaluation.id,
        },
      );
    }

    await this.checkAndAutoIssueCertifications(studentIds, gradedBy);

    return results;
  }

  private async checkAndAutoIssueCertifications(
    studentIds: string[],
    issuedBy: string,
  ) {
    for (const studentId of studentIds) {
      try {
        const student = await prisma.student.findUnique({
          where: { id: studentId },
          select: { id: true, careerId: true, userId: true },
        });
        if (!student) continue;

        const mandatorySubjects = await prisma.careerSubject.findMany({
          where: { careerId: student.careerId, isMandatory: true },
          select: { subjectId: true },
        });
        if (mandatorySubjects.length === 0) continue;

        const passedRecords = await prisma.academicRecord.findMany({
          where: { studentId, passed: true },
          include: { group: { select: { subjectId: true } } },
        });
        const passedSubjectIds = new Set(
          passedRecords.map((r) => r.group.subjectId),
        );

        const allPassed = mandatorySubjects.every((ms) =>
          passedSubjectIds.has(ms.subjectId),
        );
        if (!allPassed) continue;

        const existing = await prisma.certification.findFirst({
          where: {
            studentId,
            careerId: student.careerId,
            certificationType: "COMPLETION",
            status: "ACTIVE",
          },
        });
        if (existing) continue;

        await certificationsService.issue(
          {
            studentId,
            careerId: student.careerId,
            certificationType: "COMPLETION",
          },
          issuedBy,
        );
      } catch {
        // Non-fatal: don't block grade saving if auto-cert fails
      }
    }
  }
}

export const gradesService = new GradesService();

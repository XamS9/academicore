import { HttpError } from "../../shared/http-error";
import { prisma } from "../../shared/prisma.client";
import { alertsService } from "./alerts/alerts.service";
import { assessmentService } from "./assessment/assessment.service";
import type { EnrollmentKey } from "./assessment/enrollment-selector";

const coordinatorSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  isActive: true,
  coordinatorCareers: {
    select: { career: { select: { id: true, code: true, name: true } } },
    orderBy: { career: { code: "asc" as const } },
  },
};
const isCoordinator = { deletedAt: null, userRoles: { some: { role: { name: "COORDINATOR" } } } };

/** Entry points for the other modules, and the coordinator assignment of 8.0. */
export class EarlyWarningService {
  /** CE1 — call it after the grades are committed. Does not wait and does not throw. */
  gradeRegistered(keys: EnrollmentKey[]): void {
    assessmentService.gradeRegistered(keys);
  }

  /** Attendance saved, imported or deleted: re-evaluates like CE1. Does not wait and does not throw. */
  attendanceRecorded(keys: EnrollmentKey[]): void {
    assessmentService.attendanceRecorded(keys);
  }

  /**
   * CE3 and final results, after the period is committed as CLOSED. Evaluation stops by
   * itself (R2 and R7); this expires the alerts. A failure here must not report the close
   * as failed: it returns null and the administrator can repeat it from the API.
   */
  async periodClosed(academicPeriodId: string, performedBy: string): Promise<number | null> {
    try {
      return await alertsService.receivePeriodResults(academicPeriodId, performedBy);
    } catch (err) {
      console.error("[SATA] Could not expire the alerts of the closed period:", err);
      return null;
    }
  }

  async listCoordinators() {
    const [users, uncovered] = await Promise.all([
      prisma.user.findMany({
        where: isCoordinator,
        select: coordinatorSelect,
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      }),
      prisma.career.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          coordinators: { none: { user: { ...isCoordinator, isActive: true } } },
        },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
      }),
    ]);
    return {
      coordinators: users.map(({ coordinatorCareers, ...u }) => ({
        ...u,
        careers: coordinatorCareers.map((c) => c.career),
      })),
      careersWithoutCoordinator: uncovered,
    };
  }

  /** Replaces the careers of a coordinator. */
  async assignCareers(userId: string, careerIds: string[], performedBy: string) {
    const wanted = [...new Set(careerIds)];
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirst({ where: { id: userId, ...isCoordinator } });
      if (!user) throw new HttpError(400, "El usuario no tiene el rol de coordinador");
      const found = await tx.career.count({ where: { id: { in: wanted }, deletedAt: null } });
      if (found !== wanted.length) throw new HttpError(404, "Carrera no encontrada");

      const current = await tx.coordinatorCareer.findMany({ where: { userId } });
      const before = current.map((c) => c.careerId);
      await tx.coordinatorCareer.deleteMany({ where: { userId, careerId: { notIn: wanted } } });
      await tx.coordinatorCareer.createMany({
        data: wanted.filter((id) => !before.includes(id)).map((careerId) => ({ userId, careerId })),
      });
      await tx.auditLog.create({
        data: {
          entityType: "coordinator_careers",
          entityId: userId,
          action: "UPDATED",
          performedBy,
          oldValues: { careerIds: before },
          newValues: { careerIds: wanted },
        },
      });
    });
    return this.listCoordinators();
  }
}

export const earlyWarningService = new EarlyWarningService();

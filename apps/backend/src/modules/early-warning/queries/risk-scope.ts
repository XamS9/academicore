import type { JwtPayload } from "../../../middleware/auth.middleware";
import { HttpError } from "../../../shared/http-error";
import type { Db } from "../assessment/enrollment-selector";

const hasRole = (user: JwtPayload, role: string) =>
  user.roles.includes(role) || user.userType === role;

export const isAdmin = (user: JwtPayload) => hasRole(user, "ADMIN");

/** Careers whose alerts the user may read; null means all of them (administrator). */
export async function readableCareerIds(db: Db, user: JwtPayload): Promise<string[] | null> {
  if (isAdmin(user)) return null;
  if (!hasRole(user, "COORDINATOR")) throw new HttpError(403, "No autorizado");
  const rows = await db.coordinatorCareer.findMany({
    where: { userId: user.sub },
    select: { careerId: true },
  });
  return rows.map((r) => r.careerId);
}

/** Reads the role from the database: an assignment must not outlive it. */
export async function coordinatesCareer(db: Db, userId: string, careerId: string): Promise<boolean> {
  const row = await db.coordinatorCareer.findFirst({
    where: {
      userId,
      careerId,
      user: {
        isActive: true,
        deletedAt: null,
        userRoles: { some: { role: { name: "COORDINATOR" } } },
      },
    },
    select: { userId: true },
  });
  return row !== null;
}

/** Only a coordinator of the career acts on an alert; the administrator just reads. */
export async function assertActsOnCareer(db: Db, user: JwtPayload, careerId: string): Promise<void> {
  if (!(await coordinatesCareer(db, user.sub, careerId))) {
    throw new HttpError(403, "Solo el coordinador de la carrera puede actuar sobre la alerta");
  }
}

/** Teachers see the risk of their own groups only. */
export async function assertReadsGroup(db: Db, user: JwtPayload, groupId: string): Promise<void> {
  const group = await db.group.findUnique({
    where: { id: groupId },
    select: { teacher: { select: { userId: true } } },
  });
  if (!group) throw new HttpError(404, "Grupo no encontrado");
  if (!isAdmin(user) && group.teacher.userId !== user.sub) {
    throw new HttpError(403, "Solo puede consultar el riesgo de sus grupos");
  }
}

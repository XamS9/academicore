import type { AttendanceStatus } from "@prisma/client";
import type { JwtPayload } from "../../middleware/auth.middleware";
import { HttpError } from "../../shared/http-error";
import { prisma } from "../../shared/prisma.client";
import { computeEvidenceIndicators } from "../early-warning/assessment/partial-indicators";
import { earlyWarningService } from "../early-warning/early-warning.service";
import type { ImportAttendanceDto, SaveSessionDto } from "./attendance.dto";

/** Accepted spellings of each status in an imported file. */
const STATUS_ALIASES: Record<string, AttendanceStatus> = {
  PRESENT: "PRESENT",
  PRESENTE: "PRESENT",
  P: "PRESENT",
  ABSENT: "ABSENT",
  AUSENTE: "ABSENT",
  FALTA: "ABSENT",
  A: "ABSENT",
  F: "ABSENT",
  LATE: "LATE",
  TARDE: "LATE",
  TARDANZA: "LATE",
  T: "LATE",
  EXCUSED: "EXCUSED",
  JUSTIFICADO: "EXCUSED",
  JUSTIFICADA: "EXCUSED",
  J: "EXCUSED",
};

const isAdmin = (u: JwtPayload) => u.roles.includes("ADMIN") || u.userType === "ADMIN";
/** Today in the most advanced time zone, so a local date is never taken as future. */
const latestLocalDate = () => new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);

export interface ParsedRow {
  line: number;
  studentCode: string;
  date: string;
  status: AttendanceStatus;
}

/**
 * Parses «código,fecha,estado» rows (comma or semicolon). A first row that does not
 * start with a date in the second column is taken as a header. Returns every error,
 * so the teacher can fix the whole file at once.
 */
export function parseAttendanceCsv(csv: string): { rows: ParsedRow[]; errors: string[] } {
  const rows: ParsedRow[] = [];
  const errors: string[] = [];
  const lines = csv.replace(/^﻿/, "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = i + 1;
    if (!raw.trim()) return;
    const cells = raw.split(/[;,]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    if (i === 0 && !/^\d{4}-\d{2}-\d{2}$/.test(cells[1] ?? "")) return; // header
    if (cells.length < 3) {
      errors.push(`Línea ${line}: se esperaban 3 columnas (código, fecha, estado)`);
      return;
    }
    const [studentCode, date, rawStatus] = cells;
    const status = STATUS_ALIASES[rawStatus.toUpperCase()];
    if (!studentCode) errors.push(`Línea ${line}: falta el código del estudiante`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
      errors.push(`Línea ${line}: fecha inválida «${date}» (use AAAA-MM-DD)`);
    } else if (date > latestLocalDate()) {
      errors.push(`Línea ${line}: la fecha ${date} es futura`);
    }
    if (!status) errors.push(`Línea ${line}: estado desconocido «${rawStatus}»`);
    if (studentCode && status && /^\d{4}-\d{2}-\d{2}$/.test(date)) rows.push({ line, studentCode, date, status });
  });
  return { rows, errors };
}

/** Attendance per group session. Saving it re-evaluates the risk of the students (like CE1). */
export class AttendanceService {
  /** Only the group's teacher or an administrator; writing also needs a period that is not closed. */
  private async requireGroup(groupId: string, user: JwtPayload, write: boolean) {
    const group = await prisma.group.findUnique({
      where: { id: groupId },
      select: {
        id: true,
        teacher: { select: { userId: true } },
        academicPeriod: { select: { status: true, startDate: true, endDate: true } },
      },
    });
    if (!group) throw new HttpError(404, "Grupo no encontrado");
    if (!isAdmin(user) && group.teacher.userId !== user.sub) {
      throw new HttpError(403, "Solo el docente del grupo puede registrar su asistencia");
    }
    if (write && group.academicPeriod.status === "CLOSED") {
      throw new HttpError(400, "El período está cerrado; la asistencia es de solo lectura");
    }
    return group;
  }

  private async roster(groupId: string) {
    const rows = await prisma.enrollmentSubject.findMany({
      where: { groupId, status: "ENROLLED" },
      select: {
        enrollment: {
          select: {
            student: {
              select: { id: true, studentCode: true, user: { select: { firstName: true, lastName: true } } },
            },
          },
        },
      },
    });
    return rows
      .map((r) => r.enrollment.student)
      .sort((a, b) => a.user.lastName.localeCompare(b.user.lastName) || a.studentCode.localeCompare(b.studentCode));
  }

  async getGroup(groupId: string, user: JwtPayload) {
    const group = await this.requireGroup(groupId, user, false);
    const [students, sessions] = await Promise.all([
      this.roster(groupId),
      prisma.attendanceSession.findMany({
        where: { groupId },
        include: { records: { select: { studentId: true, status: true } } },
        orderBy: { sessionDate: "asc" },
      }),
    ]);
    const now = new Date();
    return {
      readOnly: group.academicPeriod.status === "CLOSED",
      period: group.academicPeriod,
      students: students.map((s) => {
        const attendance = sessions.flatMap((ses) => {
          const r = ses.records.find((x) => x.studentId === s.id);
          return r ? [{ date: ses.sessionDate, status: r.status }] : [];
        });
        const ind = computeEvidenceIndicators({
          evaluations: [],
          grades: [],
          submissions: new Map(),
          attendance,
          plannedWeight: 0,
          asOf: now,
        });
        return {
          id: s.id,
          studentCode: s.studentCode,
          name: `${s.user.firstName} ${s.user.lastName}`,
          absences: ind.ABSENCE_COUNT ?? 0,
          absencePct: ind.ABSENCE_PCT,
          consecutiveAbsences: ind.CONSECUTIVE_ABSENCES ?? 0,
          late: attendance.filter((a) => a.status === "LATE").length,
          excused: attendance.filter((a) => a.status === "EXCUSED").length,
        };
      }),
      sessions: sessions.map((s) => ({
        id: s.id,
        sessionDate: s.sessionDate.toISOString().slice(0, 10),
        records: s.records,
      })),
    };
  }

  /** Creates the session of that date or replaces the given students' records in it. */
  async saveSession(groupId: string, dto: SaveSessionDto, user: JwtPayload) {
    await this.requireGroup(groupId, user, true);
    if (dto.sessionDate > latestLocalDate()) throw new HttpError(400, "La fecha de la sesión no puede ser futura");
    const enrolled = new Set((await this.roster(groupId)).map((s) => s.id));
    const outside = dto.records.filter((r) => !enrolled.has(r.studentId));
    if (outside.length > 0) throw new HttpError(400, "Hay estudiantes que no están inscritos en el grupo");
    const records = [...new Map(dto.records.map((r) => [r.studentId, r])).values()];

    const session = await prisma.$transaction(async (tx) => {
      const s = await tx.attendanceSession.upsert({
        where: { groupId_sessionDate: { groupId, sessionDate: new Date(dto.sessionDate) } },
        create: { groupId, sessionDate: new Date(dto.sessionDate), createdBy: user.sub },
        update: { updatedAt: new Date() },
      });
      await tx.attendanceRecord.deleteMany({
        where: { sessionId: s.id, studentId: { in: records.map((r) => r.studentId) } },
      });
      await tx.attendanceRecord.createMany({
        data: records.map((r) => ({ sessionId: s.id, studentId: r.studentId, status: r.status })),
      });
      return s;
    });
    earlyWarningService.attendanceRecorded(records.map((r) => ({ studentId: r.studentId, groupId })));
    return { id: session.id, sessionDate: dto.sessionDate, records: records.length };
  }

  async deleteSession(sessionId: string, user: JwtPayload) {
    const session = await prisma.attendanceSession.findUnique({
      where: { id: sessionId },
      include: { records: { select: { studentId: true } } },
    });
    if (!session) throw new HttpError(404, "Sesión no encontrada");
    await this.requireGroup(session.groupId, user, true);
    await prisma.attendanceSession.delete({ where: { id: sessionId } });
    earlyWarningService.attendanceRecorded(
      session.records.map((r) => ({ studentId: r.studentId, groupId: session.groupId })),
    );
    return { deleted: true };
  }

  /** All or nothing: any error rejects the whole file with the list of errors. */
  async importCsv(groupId: string, dto: ImportAttendanceDto, user: JwtPayload) {
    await this.requireGroup(groupId, user, true);
    const { rows, errors } = parseAttendanceCsv(dto.csv);
    const roster = await this.roster(groupId);
    const byCode = new Map(roster.map((s) => [s.studentCode.toUpperCase(), s.id]));
    for (const r of rows) {
      if (!byCode.has(r.studentCode.toUpperCase())) {
        errors.push(`Línea ${r.line}: el estudiante ${r.studentCode} no está inscrito en el grupo`);
      }
    }
    if (rows.length === 0 && errors.length === 0) errors.push("El archivo no tiene filas de asistencia");
    if (errors.length > 0) throw new HttpError(400, errors.slice(0, 20).join(". "));

    const byDate = new Map<string, Map<string, AttendanceStatus>>();
    for (const r of rows) {
      const day = byDate.get(r.date) ?? new Map<string, AttendanceStatus>();
      day.set(byCode.get(r.studentCode.toUpperCase())!, r.status);
      byDate.set(r.date, day);
    }
    await prisma.$transaction(async (tx) => {
      for (const [date, records] of byDate) {
        const s = await tx.attendanceSession.upsert({
          where: { groupId_sessionDate: { groupId, sessionDate: new Date(date) } },
          create: { groupId, sessionDate: new Date(date), createdBy: user.sub },
          update: { updatedAt: new Date() },
        });
        await tx.attendanceRecord.deleteMany({ where: { sessionId: s.id, studentId: { in: [...records.keys()] } } });
        await tx.attendanceRecord.createMany({
          data: [...records].map(([studentId, status]) => ({ sessionId: s.id, studentId, status })),
        });
      }
    });
    const students = [...new Set(rows.map((r) => byCode.get(r.studentCode.toUpperCase())!))];
    earlyWarningService.attendanceRecorded(students.map((studentId) => ({ studentId, groupId })));
    return { sessions: byDate.size, records: rows.length };
  }
}

export const attendanceService = new AttendanceService();

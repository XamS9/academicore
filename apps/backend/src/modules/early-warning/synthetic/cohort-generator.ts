import type { AttendanceStatus, PriorRecord } from "../assessment/types";
import type { ClosedEnrollment } from "../model/training-dataset";
import { CAREER_PLANS, type PlanSubject } from "./career-plans";

/**
 * Synthetic cohort. A student's results come from latent ability, effort, subject
 * difficulty, preparation, load, random shocks and disengagement. None of it reads
 * the RULES weights or the indicators, so the cohort does not favour any method.
 *
 * It proves that the pipeline works, NOT that a model predicts real students.
 */

export interface CohortOptions {
  seed?: number;
  students?: number;
  closedPeriods?: number;
  /** Adds an OPEN period with this fraction of its evaluations already due (0–1). */
  openProgress?: number | null;
  /** Reference date; the OPEN period is placed around it. */
  now?: Date;
}

export interface SynStudent { id: string; careerCode: string; code: string; firstName: string; lastName: string; entry: Date }
export interface SynPeriod { id: string; name: string; start: Date; end: Date; status: "OPEN" | "CLOSED" }
export interface SynGroup { id: string; subjectCode: string; periodId: string; code: string; size: number }
export interface SynEvaluation { id: string; groupId: string; name: string; kind: "EXAM" | "PRACTICE" | "PROJECT"; weight: number; maxScore: number; dueDate: Date }
export interface SynEnrollment { studentId: string; periodId: string; groupId: string; subjectCode: string; status: "ENROLLED" | "DROPPED" | "COMPLETED" | "FAILED"; droppedAt: Date | null }
export interface SynGrade { studentId: string; evaluationId: string; score: number; gradedAt: Date }
export interface SynSubmission { studentId: string; evaluationId: string; submittedAt: Date }
/** One session of a group with one student's status. */
export interface SynAttendance { studentId: string; groupId: string; date: Date; status: AttendanceStatus }
export interface SynRecord { studentId: string; groupId: string; periodId: string; subjectCode: string; finalGrade: number; passed: boolean; attempt: number }

export interface Cohort {
  students: SynStudent[];
  periods: SynPeriod[];
  groups: SynGroup[];
  evaluations: SynEvaluation[];
  enrollments: SynEnrollment[];
  grades: SynGrade[];
  submissions: SynSubmission[];
  records: SynRecord[];
  attendance: SynAttendance[];
}

const DAY = 86_400_000;
const PASSING = 60;
const GROUP_SIZE = 30;
const TERM_DAYS = 112;
const TERM_SPACING_DAYS = 182;
/** Two sessions a week (Monday and Thursday of each week of the term). */
const SESSION_OFFSETS = Array.from({ length: Math.floor(TERM_DAYS / 7) }, (_, w) => [w * 7, w * 7 + 3]).flat();

const FIRST_NAMES = ["Ana", "Luis", "María", "José", "Carmen", "Pedro", "Laura", "Juan", "Rosa", "Miguel", "Elena", "Rafael", "Julia", "Carlos", "Sofía", "Diego"];
const LAST_NAMES = ["Martínez", "Rodríguez", "Pérez", "García", "Santos", "Reyes", "Cruz", "Díaz", "Núñez", "Polanco", "Vargas", "Castillo", "Mejía", "Rosario", "Peña", "Batista"];

const EVALUATION_TEMPLATES: Omit<SynEvaluation, "id" | "groupId" | "dueDate">[][] = [
  [
    { name: "Práctica 1", kind: "PRACTICE", weight: 15, maxScore: 100 },
    { name: "Primer parcial", kind: "EXAM", weight: 20, maxScore: 100 },
    { name: "Práctica 2", kind: "PRACTICE", weight: 15, maxScore: 100 },
    { name: "Segundo parcial", kind: "EXAM", weight: 20, maxScore: 100 },
    { name: "Examen final", kind: "EXAM", weight: 30, maxScore: 100 },
  ],
  [
    { name: "Tarea 1", kind: "PRACTICE", weight: 10, maxScore: 20 },
    { name: "Tarea 2", kind: "PRACTICE", weight: 10, maxScore: 20 },
    { name: "Parcial", kind: "EXAM", weight: 30, maxScore: 50 },
    { name: "Tarea 3", kind: "PRACTICE", weight: 10, maxScore: 20 },
    { name: "Proyecto", kind: "PROJECT", weight: 40, maxScore: 100 },
  ],
  [
    { name: "Práctica", kind: "PRACTICE", weight: 20, maxScore: 100 },
    { name: "Examen parcial", kind: "EXAM", weight: 30, maxScore: 100 },
    { name: "Proyecto", kind: "PROJECT", weight: 20, maxScore: 100 },
    { name: "Examen final", kind: "EXAM", weight: 30, maxScore: 100 },
  ],
];

function createRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    // mulberry32
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    normal: () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()),
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
    uuid: () => {
      const hex = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16));
      hex[12] = "4";
      hex[16] = (8 + Math.floor(next() * 4)).toString(16);
      const s = hex.join("");
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    },
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const utcDay = (t: number) => new Date(Math.floor(t / DAY) * DAY);

export function generateCohort(options: CohortOptions = {}): Cohort {
  const { seed = 20261201, students: studentCount = 600, closedPeriods = 6, openProgress = null } = options;
  const now = options.now ?? new Date("2026-12-01T12:00:00Z");
  const rnd = createRandom(seed);
  // Attendance uses its own stream, so adding it did not change the grades of a seed.
  const rndAttendance = createRandom(seed ^ 0x5a7a);
  const cohort: Cohort = {
    students: [], periods: [], groups: [], evaluations: [],
    enrollments: [], grades: [], submissions: [], records: [], attendance: [],
  };

  const totalPeriods = closedPeriods + (openProgress === null ? 0 : 1);
  const openStart = utcDay(now.getTime()).getTime() - Math.round((openProgress ?? 1) * TERM_DAYS) * DAY;
  for (let i = 0; i < totalPeriods; i++) {
    const open = i >= closedPeriods;
    const start = openStart - (closedPeriods - i) * TERM_SPACING_DAYS * DAY;
    cohort.periods.push({
      id: rnd.uuid(),
      name: open ? "SIN Actual" : `SIN ${String(i + 1).padStart(2, "0")}`,
      start: new Date(start),
      end: new Date(start + (TERM_DAYS + 14) * DAY),
      status: open ? "OPEN" : "CLOSED",
    });
  }

  // ── Students with their latent traits ──
  const latent = new Map<string, { ability: number; effort: number; pace: number; entryPeriod: number; plan: PlanSubject[] }>();
  for (let i = 0; i < studentCount; i++) {
    const id = rnd.uuid();
    const career = rnd.next() < CAREER_PLANS[0].share ? CAREER_PLANS[0] : CAREER_PLANS[1];
    // Two fifths start in the first period; the rest enter evenly later.
    const entryPeriod = rnd.next() < 0.4 ? 0 : rnd.int(totalPeriods);
    cohort.students.push({
      id,
      careerCode: career.code,
      code: `SIN-${String(i + 1).padStart(5, "0")}`,
      firstName: rnd.pick(FIRST_NAMES),
      lastName: `${rnd.pick(LAST_NAMES)} ${rnd.pick(LAST_NAMES)}`,
      entry: cohort.periods[entryPeriod].start,
    });
    latent.set(id, {
      ability: rnd.normal(),
      effort: rnd.normal(),
      pace: 3 + rnd.int(4),
      entryPeriod,
      plan: career.plan,
    });
  }

  const passedBy = new Map<string, Map<string, number>>();
  const attemptsBy = new Map<string, number>();
  const withdrawn = new Set<string>();

  cohort.periods.forEach((period, periodIndex) => {
    // ── Who takes what ──
    const requests = new Map<string, string[]>();
    const loads = new Map<string, PlanSubject[]>();
    for (const s of cohort.students) {
      const l = latent.get(s.id)!;
      if (l.entryPeriod > periodIndex || withdrawn.has(s.id)) continue;
      const passed = passedBy.get(s.id) ?? new Map<string, number>();
      const subjects = l.plan
        .filter((p) => !passed.has(p.code) && p.prerequisites.every((q) => passed.has(q)))
        .sort((a, b) => a.semester - b.semester)
        .slice(0, l.pace);
      loads.set(s.id, subjects);
      for (const p of subjects) requests.set(p.code, [...(requests.get(p.code) ?? []), s.id]);
    }

    // ── Groups and evaluations ──
    const groupOf = new Map<string, SynGroup>();
    const evaluationsOf = new Map<string, SynEvaluation[]>();
    for (const [subjectCode, studentIds] of requests) {
      for (let g = 0; g * GROUP_SIZE < studentIds.length; g++) {
        const members = studentIds.slice(g * GROUP_SIZE, (g + 1) * GROUP_SIZE);
        const group: SynGroup = {
          id: rnd.uuid(), subjectCode, periodId: period.id,
          code: `S${String(g + 1).padStart(2, "0")}`, size: members.length,
        };
        cohort.groups.push(group);
        const template = rnd.pick(EVALUATION_TEMPLATES);
        const evaluations = template.map((t, i) => ({
          ...t,
          id: rnd.uuid(),
          groupId: group.id,
          dueDate: utcDay(period.start.getTime() + ((i + 1) / template.length) * TERM_DAYS * DAY - rnd.int(6) * DAY),
        }));
        cohort.evaluations.push(...evaluations);
        evaluationsOf.set(group.id, evaluations);
        members.forEach((id) => groupOf.set(`${id}:${subjectCode}`, group));
      }
    }

    // ── Results ──
    for (const [studentId, subjects] of loads) {
      const l = latent.get(studentId)!;
      const passed = passedBy.get(studentId) ?? new Map<string, number>();
      const passedNow = new Map<string, number>();
      const periodShock = rnd.normal() * 3.5;
      const credits = subjects.reduce((sum, p) => sum + p.credits, 0);
      let periodFails = 0;

      for (const subject of subjects) {
        const group = groupOf.get(`${studentId}:${subject.code}`)!;
        const evaluations = evaluationsOf.get(group.id)!;
        const attemptKey = `${studentId}:${subject.code}`;
        const attempt = (attemptsBy.get(attemptKey) ?? 0) + 1;
        const base = subject.prerequisites.map((q) => passed.get(q)!);
        const preparation = base.length ? Math.min(...base) - 75 : 0;
        const level =
          77 + 7 * l.ability + 4 * l.effort + periodShock + rnd.normal() * 5 -
          6 * subject.difficulty + 0.25 * preparation - 0.5 * Math.max(0, credits - 18);

        let engaged = true;
        let disengagedAt: Date | null = null;
        let droppedAt: Date | null = null;
        let points = 0;
        let weight = 0;
        const total = evaluations.reduce((sum, e) => sum + e.weight, 0);
        const own: { grades: SynGrade[]; submissions: SynSubmission[] } = { grades: [], submissions: [] };
        let allGraded = true;

        evaluations.forEach((e, i) => {
          if (droppedAt) return;
          const average = weight > 0 ? points / weight : level;
          const quitRisk = 0.015 + (average < 55 ? 0.09 : 0) + (l.effort < -1 ? 0.04 : 0);
          if (i > 0 && engaged && rnd.next() < quitRisk) {
            engaged = false;
            disengagedAt = evaluations[i - 1].dueDate;
          }
          if (i > 0 && i < 3 && average < 45 && rnd.next() < 0.12) {
            droppedAt = new Date(evaluations[i - 1].dueDate.getTime() + 12 * DAY);
            if (droppedAt > now) droppedAt = null;
            else return;
          }
          const delivered = rnd.next() < (engaged ? 0.97 : 0.35);
          const normalized = delivered
            ? clamp(level + (engaged ? 0 : -18) + (e.kind === "EXAM" ? -4 : 3) + rnd.normal() * 10, 0, 100)
            : 0;
          const submittedAt = new Date(e.dueDate.getTime() - rnd.int(4) * DAY + 18 * 3_600_000);
          if (delivered && e.kind !== "EXAM" && submittedAt <= now) {
            own.submissions.push({ studentId, evaluationId: e.id, submittedAt });
          }
          const gradedAt = new Date(e.dueDate.getTime() + (2 + (parseInt(e.id.slice(0, 2), 16) % 9)) * DAY);
          if (gradedAt > now) {
            allGraded = false;
            return;
          }
          const score = round2((normalized * e.maxScore) / 100);
          own.grades.push({ studentId, evaluationId: e.id, score, gradedAt });
          points += (score / e.maxScore) * 100 * e.weight;
          weight += e.weight;
        });

        cohort.grades.push(...own.grades);
        cohort.submissions.push(...own.submissions);

        // Absences follow effort and disengagement, never the indicators.
        // Assigned inside the forEach above; TypeScript cannot see it.
        const dropped = droppedAt as Date | null;
        const disengaged = disengagedAt as Date | null;
        const baseAbsence = clamp(0.04 + 0.04 * Math.max(0, -l.effort) + (credits > 20 ? 0.02 : 0), 0, 0.3);
        for (const offset of SESSION_OFFSETS) {
          const date = utcDay(period.start.getTime() + offset * DAY);
          if (date > now || (dropped && date > dropped)) break;
          const pAbsent = disengaged && date > disengaged ? 0.35 : baseAbsence;
          const u = rndAttendance.next();
          const status: AttendanceStatus =
            u < pAbsent ? "ABSENT" : u < pAbsent + 0.05 ? "LATE" : u < pAbsent + 0.07 ? "EXCUSED" : "PRESENT";
          cohort.attendance.push({ studentId, groupId: group.id, date, status });
        }

        let status: SynEnrollment["status"] = droppedAt ? "DROPPED" : "ENROLLED";
        if (period.status === "CLOSED" && !droppedAt) {
          if (!allGraded) throw new Error("A closed period must be fully graded");
          const finalGrade = round2(points / total);
          const ok = points / total >= PASSING;
          status = ok ? "COMPLETED" : "FAILED";
          attemptsBy.set(attemptKey, attempt);
          if (ok) passedNow.set(subject.code, finalGrade);
          else periodFails += 1;
          cohort.records.push({
            studentId, groupId: group.id, periodId: period.id, subjectCode: subject.code,
            finalGrade, passed: ok, attempt,
          });
        }
        cohort.enrollments.push({ studentId, periodId: period.id, groupId: group.id, subjectCode: subject.code, status, droppedAt });
      }
      // Prerequisites count only from the next period on.
      passedBy.set(studentId, new Map([...passed, ...passedNow]));
      if (rnd.next() < 0.02 + 0.05 * periodFails) withdrawn.add(studentId);
    }
  });

  return cohort;
}

const CREDITS = new Map(CAREER_PLANS.flatMap((c) => c.plan.map((p) => [p.code, p] as const)));

/** Same shape the database loader produces, for offline evaluation without a database. */
export function toClosedEnrollments(cohort: Cohort): ClosedEnrollment[] {
  const periods = new Map(cohort.periods.map((p) => [p.id, p]));
  const careers = new Map(cohort.students.map((s) => [s.id, s.careerCode]));
  const groupBy = <T>(items: T[], key: (item: T) => string) => {
    const map = new Map<string, T[]>();
    for (const item of items) {
      const k = key(item);
      const list = map.get(k);
      if (list) list.push(item);
      else map.set(k, [item]);
    }
    return map;
  };
  const evaluations = groupBy(cohort.evaluations, (e) => e.groupId);
  const groupOfEvaluation = new Map(cohort.evaluations.map((e) => [e.id, e.groupId]));
  const grades = groupBy(cohort.grades, (g) => `${g.studentId}:${groupOfEvaluation.get(g.evaluationId)}`);
  const submissions = groupBy(cohort.submissions, (s) => `${s.studentId}:${groupOfEvaluation.get(s.evaluationId)}`);
  const records = groupBy(cohort.records, (r) => r.studentId);
  const loads = groupBy(cohort.enrollments, (e) => `${e.studentId}:${e.periodId}`);
  const attendance = groupBy(cohort.attendance, (a) => `${a.studentId}:${a.groupId}`);

  return cohort.records.map((r) => {
    const start = periods.get(r.periodId)!.start;
    const key = `${r.studentId}:${r.groupId}`;
    const prior: PriorRecord[] = records
      .get(r.studentId)!
      .filter((o) => periods.get(o.periodId)!.start < start)
      .map((o) => ({
        subjectId: o.subjectCode,
        credits: CREDITS.get(o.subjectCode)!.credits,
        finalGrade: o.finalGrade,
        passed: o.passed,
        periodStart: periods.get(o.periodId)!.start,
      }));
    return {
      studentId: r.studentId,
      careerCode: careers.get(r.studentId)!,
      periodId: r.periodId,
      subjectId: r.subjectCode,
      passed: r.passed,
      evaluations: evaluations.get(r.groupId)!,
      grades: grades.get(key) ?? [],
      submissions: submissions.get(key) ?? [],
      attendance: (attendance.get(key) ?? []).map((a) => ({ date: a.date, status: a.status })),
      priorRecords: prior,
      prerequisiteIds: CREDITS.get(r.subjectCode)!.prerequisites,
      load: loads.get(`${r.studentId}:${r.periodId}`)!.map((e) => ({
        credits: CREDITS.get(e.subjectCode)!.credits,
        droppedAt: e.droppedAt,
      })),
    };
  });
}

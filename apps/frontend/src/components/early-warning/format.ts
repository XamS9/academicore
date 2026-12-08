import type { AlertStatus, CommitmentStatus, Method, Participant, Responsible } from "../../services/early-warning.service";

/** One decimal, as every grade in SATA. */
export const formatGrade = (v: number | null) => (v === null ? "—" : v.toFixed(1));
/** Whole percentage. 0 % and 100 % are kept for results that are already decided. */
export function formatProbability(p: number): string {
  if (p <= 0 || p >= 1) return `${p * 100} %`;
  return `${Math.min(99, Math.max(1, Math.round(p * 100)))} %`;
}
export const formatPercent = (v: number) => `${Math.round(v)} %`;

const pad = (n: number) => String(n).padStart(2, "0");

/** dd/mm/aaaa. A plain date (yyyy-mm-dd) is not shifted by the time zone. */
export function formatDate(value: string): string {
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (plain) return `${plain[3]}/${plain[2]}/${plain[1]}`;
  const d = new Date(value);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function formatDateTime(value: string): string {
  const d = new Date(value);
  return `${formatDate(value)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Required average on what is left. Above 100 it cannot be reached, so no number is shown. */
export function formatRequired(required: number | null): string {
  if (required === null) return "—";
  if (required > 100) return "No alcanza";
  if (required <= 0) return "Ya aprobó";
  return formatGrade(required);
}

export const STATUS_LABELS: Record<AlertStatus, string> = {
  OPEN: "Abierta",
  ACKNOWLEDGED: "Reconocida",
  IN_INTERVENTION: "En intervención",
  RESOLVED: "Resuelta",
  DISMISSED: "Descartada",
  EXPIRED: "Vencida",
};

export const COMMITMENT_STATUS_LABELS: Record<CommitmentStatus, string> = {
  PENDING: "Pendiente",
  MET: "Cumplido",
  PARTIALLY_MET: "Cumplido en parte",
  NOT_MET: "No cumplido",
  CANCELLED: "Cancelado",
};

export const PARTICIPANT_LABELS: Record<Participant, string> = {
  STUDENT: "Estudiante",
  TEACHER: "Docente",
  ORIENTATION: "Orientación",
  FAMILY: "Familia",
};

export const RESPONSIBLE_LABELS: Record<Responsible, string> = {
  STUDENT: "Estudiante",
  TEACHER: "Docente",
  ORIENTATION: "Orientación",
  COORDINATOR: "Coordinación",
};

/**
 * The number SATA shows (FB-3): under the rules it is an index (sum of points, at
 * most 100), never a probability; under an active model it is the probability.
 */
export function formatScore(method: Method, score: number): string {
  return method === "MODEL" ? formatProbability(score / 100) : `${Math.round(score)}/100`;
}
export const scoreLabel = (method: Method) => (method === "MODEL" ? "Probabilidad de reprobar" : "Índice de riesgo");

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

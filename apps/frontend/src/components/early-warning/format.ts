import type { AlertStatus, InterventionType } from "../../services/early-warning.service";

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

export const INTERVENTION_LABELS: Record<InterventionType, string> = {
  MEETING: "Reunión",
  TUTORING: "Tutoría",
  MESSAGE: "Mensaje",
  LOAD_ADJUSTMENT: "Ajuste de carga",
  REFERRAL: "Referimiento",
  OTHER: "Otro",
};

import {
  ATTENDANCE_INDICATORS,
  TYPE_FILTERED_INDICATORS,
  WINDOWED_INDICATORS,
} from "../assessment/criteria";
import type { ConfigSnapshot, CriterionConfig, SeverityLevelConfig } from "../assessment/types";
import { DEFAULT_CRITERIA, SYSTEM_CRITERION_CODES } from "./defaults";

/**
 * Severity levels: the active bands start at 0 and cannot overlap (each band ends
 * where the next starts, so they are contiguous up to 100 by construction), the
 * rank grows with the band, and at least one level opens alerts.
 */
export function validateLevels(levels: SeverityLevelConfig[]): string[] {
  const errors: string[] = [];
  const codes = new Set<string>();
  for (const l of levels) {
    if (codes.has(l.code)) errors.push(`El código de nivel ${l.code} está repetido`);
    codes.add(l.code);
    if (l.responseDays !== null && l.responseDays <= 0) {
      errors.push(`${l.name}: el tiempo de respuesta debe ser mayor que 0 días`);
    }
    if (l.opensAlert && l.autoResolves) {
      errors.push(`${l.name}: un nivel que abre alertas no puede resolverlas automáticamente`);
    }
  }
  const active = levels.filter((l) => l.isActive).sort((a, b) => a.minIndex - b.minIndex);
  if (active.length === 0) return [...errors, "Debe haber al menos un nivel activo"];
  if (active[0].minIndex !== 0) errors.push("La primera banda debe empezar en 0");
  for (let i = 1; i < active.length; i++) {
    const [prev, cur] = [active[i - 1], active[i]];
    if (cur.minIndex === prev.minIndex) {
      errors.push(`Las bandas de ${prev.name} y ${cur.name} se solapan: empiezan en el mismo valor`);
    }
    if (cur.rank <= prev.rank) {
      errors.push(`${cur.name} empieza en un índice mayor que ${prev.name}, así que debe ser más grave`);
    }
  }
  if (active.some((l) => l.minIndex < 0 || l.minIndex > 100)) {
    errors.push("Los límites de las bandas deben estar entre 0 y 100");
  }
  if (!active.some((l) => l.opensAlert)) errors.push("Al menos un nivel activo debe abrir alertas");
  const top = active[active.length - 1];
  if (!top.opensAlert) errors.push(`El nivel más grave (${top.name}) debe abrir alertas`);
  return errors;
}

export function validateCriterion(c: CriterionConfig, levels: SeverityLevelConfig[]): string[] {
  const errors: string[] = [];
  const label = c.name || c.code;
  if (!/^[A-Z0-9_]{2,40}$/.test(c.code)) {
    errors.push(`${label}: el código solo admite mayúsculas, números y _ (2 a 40)`);
  }
  if (!Number.isFinite(c.threshold)) errors.push(`${label}: el umbral no es un número`);
  if (!Number.isInteger(c.points) || c.points < 0 || c.points > 100) {
    errors.push(`${label}: los puntos deben ser un entero entre 0 y 100`);
  }
  if (c.windowDays !== null && !WINDOWED_INDICATORS.includes(c.indicator)) {
    errors.push(`${label}: la ventana de días solo aplica a faltas y entregas`);
  }
  if (c.windowDays !== null && (!Number.isInteger(c.windowDays) || c.windowDays <= 0)) {
    errors.push(`${label}: la ventana debe ser un número entero de días mayor que 0`);
  }
  if (c.evaluationTypeFilter.length > 0 && !TYPE_FILTERED_INDICATORS.includes(c.indicator)) {
    errors.push(`${label}: el filtro por tipo de evaluación solo aplica a entregas`);
  }
  if (c.countLateAsAbsence && !ATTENDANCE_INDICATORS.includes(c.indicator)) {
    errors.push(`${label}: «contar tardanzas como falta» solo aplica a criterios de asistencia`);
  }
  if (c.minSeverityCode && !levels.some((l) => l.code === c.minSeverityCode && l.isActive)) {
    errors.push(`${label}: el nivel mínimo ${c.minSeverityCode} no existe o está inactivo`);
  }
  if (!c.factorText.trim()) errors.push(`${label}: falta el texto de la explicación`);
  if (!c.name.trim()) errors.push(`${c.code}: falta el nombre`);
  return errors;
}

/** Whole configuration as it would be saved. */
export function validateConfig(config: ConfigSnapshot): string[] {
  const errors = validateLevels(config.levels);
  const { parameters: p } = config;
  if (p.minGradedWeightPct < 0 || p.minGradedWeightPct > 100) {
    errors.push("La evidencia mínima debe estar entre 0 y 100 %");
  }
  if (!Number.isInteger(p.maxCreditsReference) || p.maxCreditsReference < 1) {
    errors.push("Los créditos de referencia deben ser un entero mayor que 0");
  }

  const scopes = new Set<string>();
  for (const c of config.criteria) {
    const key = `${c.careerId ?? "global"}:${c.code}`;
    if (scopes.has(key)) errors.push(`El código ${c.code} está repetido en el mismo ámbito`);
    scopes.add(key);
    errors.push(...validateCriterion(c, config.levels));
  }

  for (const code of SYSTEM_CRITERION_CODES) {
    const original = DEFAULT_CRITERIA.find((d) => d.code === code)!;
    const global = config.criteria.find((c) => c.code === code && c.careerId === null);
    if (!global) {
      errors.push(`El criterio del sistema ${code} no se puede eliminar; puede desactivarse`);
    } else if (global.indicator !== original.indicator) {
      errors.push(`El criterio del sistema ${code} debe seguir usando el indicador ${original.indicator}`);
    }
  }
  return errors;
}

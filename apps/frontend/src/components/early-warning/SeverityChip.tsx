import Chip from "@mui/material/Chip";
import type { Severity } from "../../services/early-warning.service";

/** Light background from the level's colour, so the label always reads (text plus colour). */
function tint(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * 0.85);
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

/**
 * The severity level (FB-2), with the name and colour the administrator configured.
 * `severity` is null when there is not enough evidence and nothing forced an alert.
 */
export default function SeverityChip({ severity, size = "small" }: { severity: Pick<Severity, "name" | "color"> | null; size?: "small" | "medium" }) {
  if (!severity) {
    return <Chip size={size} label="Sin evidencia" sx={{ bgcolor: "#e2e8f0", color: "#334155", fontWeight: 700 }} />;
  }
  return (
    <Chip
      size={size}
      label={severity.name.toUpperCase()}
      sx={{ bgcolor: tint(severity.color), color: severity.color, fontWeight: 700, border: `1px solid ${severity.color}` }}
    />
  );
}

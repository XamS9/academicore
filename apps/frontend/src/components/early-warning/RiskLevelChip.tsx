import Chip from "@mui/material/Chip";
import type { RiskLevel } from "../../services/early-warning.service";

const STYLES = {
  HIGH: { label: "ALTO", bg: "#fee2e2", color: "#991b1b" },
  MEDIUM: { label: "MEDIO", bg: "#fef3c7", color: "#92400e" },
  LOW: { label: "BAJO", bg: "#d1fae5", color: "#065f46" },
  NONE: { label: "Sin evidencia", bg: "#e2e8f0", color: "#334155" },
} as const;

/** Always text plus colour. `level` is null when there is not enough evidence. */
export default function RiskLevelChip({ level }: { level: RiskLevel | null }) {
  const { label, bg, color } = STYLES[level ?? "NONE"];
  return <Chip size="small" label={label} sx={{ bgcolor: bg, color, fontWeight: 700 }} />;
}

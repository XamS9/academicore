import Chip from "@mui/material/Chip";

/** «Vencido» badge: always text plus colour. */
export default function OverdueChip({ label = "Vencido" }: { label?: string }) {
  return <Chip size="small" color="error" variant="outlined" label={label} sx={{ fontWeight: 700, ml: 0.5, height: 20 }} />;
}

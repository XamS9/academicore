import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import RiskConfiguration from "../admin/risk-config/RiskConfiguration";
import { useAuth } from "../../store/auth.context";

/** P-06 outside «Configuración»: editable for the administrator, read-only for coordinators. */
export default function RiskConfigPage() {
  const { currentUser } = useAuth();
  return (
    <Box>
      <Typography variant="h5" sx={{ mb: 2 }}>Configuración de la alerta temprana</Typography>
      <Paper sx={{ p: 3 }}>
        <RiskConfiguration readOnly={currentUser?.role !== "ADMIN"} />
      </Paper>
    </Box>
  );
}

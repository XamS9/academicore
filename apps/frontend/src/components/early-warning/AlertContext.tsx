import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import type { RiskAlert } from "../../services/early-warning.service";
import SeverityChip from "./SeverityChip";

/** Student, subject, group, period and severity: repeated in P-03, P-04 and P-05. */
export default function AlertContext({ alert }: { alert: RiskAlert }) {
  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography fontWeight={700}>{alert.student.name}</Typography>
        <Typography variant="body2" color="text.secondary">
          {alert.student.code}
        </Typography>
        <SeverityChip severity={alert.severity} />
      </Box>
      <Typography variant="body2" color="text.secondary">
        {alert.group && `${alert.group.subject.code} ${alert.group.subject.name} · Grupo ${alert.group.code} · `}
        {alert.academicPeriod.name} · {alert.student.career.code}
      </Typography>
    </Box>
  );
}

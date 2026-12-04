import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import type { RiskAlert } from "../../services/early-warning.service";
import RiskLevelChip from "./RiskLevelChip";

/** Student, subject, group, period and level: repeated in P-03, P-04 and P-05. */
export default function AlertContext({ alert }: { alert: RiskAlert }) {
  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography fontWeight={700}>{alert.student.name}</Typography>
        <Typography variant="body2" color="text.secondary">
          {alert.student.code}
        </Typography>
        <RiskLevelChip level={alert.level} />
      </Box>
      <Typography variant="body2" color="text.secondary">
        {alert.group && `${alert.group.subject.code} ${alert.group.subject.name} · Grupo ${alert.group.code} · `}
        {alert.academicPeriod.name} · {alert.student.career.code}
      </Typography>
    </Box>
  );
}

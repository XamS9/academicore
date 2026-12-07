import { useCallback, useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import HelpTip from "../../../components/early-warning/HelpTip";
import RiskLevelChip from "../../../components/early-warning/RiskLevelChip";
import {
  formatGrade,
  formatPercent,
  formatProbability,
  formatRequired,
} from "../../../components/early-warning/format";
import { getApiErrorMessage } from "../../../services/api";
import {
  earlyWarningService,
  type GroupRisk,
  type GroupRiskStudent,
} from "../../../services/early-warning.service";

type Filter = "ALL" | "HIGH" | "MEDIUM" | "LOW" | "NONE";

const COLUMNS = [
  { label: "Estudiante" },
  { label: "Riesgo de reprobar", help: "Nivel según la probabilidad de reprobar esta materia con lo calificado hasta ahora." },
  { label: "Probabilidad", help: "Probabilidad estimada de reprobar la materia." },
  { label: "Calificado", help: "Parte del peso total de la materia que ya tiene nota." },
  { label: "Promedio", help: "Promedio de lo calificado, llevado a la escala de 0 a 100." },
  { label: "Nota requerida", help: "Promedio que necesita en lo que falta para alcanzar la nota mínima." },
  { label: "Nota proyectada", help: "Nota final esperada: combina el promedio actual con el promedio general." },
  { label: "Factores" },
];

const filterOf = (s: GroupRiskStudent): Filter =>
  s.assessment?.sufficientEvidence ? s.assessment.level : "NONE";

/** P-01 — Panel «Riesgo» del grupo. The teacher only consults. */
export default function GroupRiskPanel({ groupId }: { groupId: string }) {
  const [risk, setRisk] = useState<GroupRisk | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("ALL");

  const load = useCallback(() => {
    setError(null);
    earlyWarningService
      .getGroupRisk(groupId)
      .then(setRisk)
      .catch((err) => setError(getApiErrorMessage(err, "No se pudo cargar el riesgo del grupo.")));
  }, [groupId]);
  useEffect(load, [load]);

  if (error) {
    return (
      <Alert severity="error" action={<Button color="inherit" onClick={load}>Reintentar</Button>}>
        {error}
      </Alert>
    );
  }
  if (!risk) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
        <CircularProgress aria-label="Cargando riesgo del grupo" />
      </Box>
    );
  }

  const students = risk.students.filter((s) => filter === "ALL" || filterOf(s) === filter);

  return (
    <Box>
      {!risk.riskEnabled && (
        <Alert severity="info" sx={{ mb: 2 }}>
          La alerta temprana está desactivada. Se muestran las últimas evaluaciones guardadas.
        </Alert>
      )}
      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, mb: 2, flexWrap: "wrap" }}>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 640 }}>
          Estimación del riesgo de reprobar esta materia. Se actualiza con cada calificación guardada y no cambia la
          inscripción ni el estado del estudiante.
        </Typography>
        <TextField
          select
          size="small"
          label="Nivel"
          value={filter}
          onChange={(e) => setFilter(e.target.value as Filter)}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="ALL">Todos</MenuItem>
          <MenuItem value="HIGH">ALTO</MenuItem>
          <MenuItem value="MEDIUM">MEDIO</MenuItem>
          <MenuItem value="LOW">BAJO</MenuItem>
          <MenuItem value="NONE">Sin evidencia</MenuItem>
        </TextField>
      </Box>

      {/* Width 0 + minWidth 100%: a wide table scrolls here instead of widening the page. */}
      <TableContainer component={Paper} variant="outlined" sx={{ width: 0, minWidth: "100%" }}>
        <Table size="small" aria-label="Riesgo de reprobar por estudiante">
          <TableHead>
            <TableRow>
              {COLUMNS.map((c) => (
                <TableCell key={c.label} sx={{ fontWeight: 700 }}>
                  {c.label}
                  {c.help && <HelpTip text={c.help} />}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {students.map(({ assessment: a, ...s }) => (
              <TableRow key={s.studentId} hover>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>{s.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{s.studentCode}</Typography>
                </TableCell>
                <TableCell>
                  <RiskLevelChip level={a?.sufficientEvidence ? a.level : null} />
                </TableCell>
                <TableCell>{a?.sufficientEvidence ? formatProbability(a.probability) : "—"}</TableCell>
                <TableCell>{a ? formatPercent(a.gradedWeightPct) : "—"}</TableCell>
                <TableCell>{formatGrade(a?.currentAvg ?? null)}</TableCell>
                <TableCell>{formatRequired(a?.requiredAvgRemaining ?? null)}</TableCell>
                <TableCell>{formatGrade(a?.projectedGrade ?? null)}</TableCell>
                <TableCell sx={{ minWidth: 260 }}>
                  {a?.sufficientEvidence ? (
                    <Box component="ul" sx={{ m: 0, pl: 2, listStyle: "disc" }}>
                      {a.factors.map((f) => (
                        <Typography key={f.code} component="li" variant="body2">{f.text}</Typography>
                      ))}
                    </Box>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      {a
                        ? `Se ha calificado el ${formatPercent(a.gradedWeightPct)} del peso; el riesgo se estima desde el ${formatPercent(risk.minGradedWeightPct)}.`
                        : "Todavía no tiene calificaciones evaluadas."}
                    </Typography>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {students.length === 0 && (
              <TableRow>
                <TableCell colSpan={COLUMNS.length} align="center" sx={{ py: 5 }}>
                  <Typography variant="body2" color="text.secondary">
                    {risk.students.length === 0
                      ? "No hay estudiantes inscritos en este grupo."
                      : "Ningún estudiante tiene este nivel."}
                  </Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

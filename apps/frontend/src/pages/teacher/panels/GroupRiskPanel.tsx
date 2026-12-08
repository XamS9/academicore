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
import Link from "@mui/material/Link";
import { ExplanationDrawer } from "../../../components/early-warning/ExplanationPanel";
import HelpTip from "../../../components/early-warning/HelpTip";
import SeverityChip from "../../../components/early-warning/SeverityChip";
import {
  formatGrade,
  formatPercent,
  formatRequired,
  formatScore,
} from "../../../components/early-warning/format";
import { getApiErrorMessage } from "../../../services/api";
import {
  earlyWarningService,
  type GroupRisk,
  type GroupRiskStudent,
} from "../../../services/early-warning.service";

/** "ALL", "NONE" (no evidence) or a severity code. */
type Filter = string;

const COLUMNS = [
  { label: "Estudiante" },
  { label: "Gravedad", help: "Nivel de gravedad según los criterios que se cumplen con lo calificado y registrado hasta ahora." },
  { label: "Índice / probabilidad", help: "Índice de riesgo: suma de los puntos de los criterios, máximo 100. Si hay un modelo activo, probabilidad de reprobar." },
  { label: "Calificado", help: "Parte del peso total de la materia que ya tiene nota." },
  { label: "Promedio", help: "Promedio de lo calificado, llevado a la escala de 0 a 100." },
  { label: "Nota requerida", help: "Promedio que necesita en lo que falta para alcanzar la nota mínima." },
  { label: "Nota proyectada", help: "Nota final esperada: combina el promedio actual con el promedio general." },
  { label: "Factores" },
];

const relevant = (a: GroupRiskStudent["assessment"]) => !!a && (a.sufficientEvidence || a.forcedAlert);
const filterOf = (s: GroupRiskStudent): Filter => (relevant(s.assessment) ? s.assessment!.severity.code : "NONE");

/** P-01 — Panel «Riesgo» del grupo. The teacher only consults. */
export default function GroupRiskPanel({ groupId }: { groupId: string }) {
  const [risk, setRisk] = useState<GroupRisk | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [explained, setExplained] = useState<{ id: string; name: string } | null>(null);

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
  // Levels present in the group, most severe first, for the filter.
  const levels = [...new Map(risk.students.flatMap((s) => (s.assessment ? [[s.assessment.severity.code, s.assessment.severity] as const] : []))).values()]
    .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));

  return (
    <Box>
      {!risk.riskEnabled && (
        <Alert severity="info" sx={{ mb: 2 }}>
          La alerta temprana está desactivada. Se muestran las últimas evaluaciones guardadas.
        </Alert>
      )}
      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, mb: 2, flexWrap: "wrap" }}>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 640 }}>
          Riesgo de reprobar esta materia según los criterios configurados (notas, entregas y asistencia). Se actualiza con
          cada calificación o asistencia guardada y no cambia la inscripción ni el estado del estudiante.
        </Typography>
        <TextField
          select
          size="small"
          label="Gravedad"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="ALL">Todas</MenuItem>
          {levels.map((l) => <MenuItem key={l.code} value={l.code}>{l.name}</MenuItem>)}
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
                  <SeverityChip severity={relevant(a) ? a!.severity : null} />
                </TableCell>
                <TableCell>
                  {a ? (
                    <Link component="button" variant="body2" onClick={() => setExplained({ id: a.id, name: s.name })} aria-label={`¿Cómo se calculó? ${s.name}`}>
                      {formatScore(a.method, a.score)}
                    </Link>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>{a ? formatPercent(a.gradedWeightPct) : "—"}</TableCell>
                <TableCell>{formatGrade(a?.currentAvg ?? null)}</TableCell>
                <TableCell>{formatRequired(a?.requiredAvgRemaining ?? null)}</TableCell>
                <TableCell>{formatGrade(a?.projectedGrade ?? null)}</TableCell>
                <TableCell sx={{ minWidth: 260 }}>
                  {relevant(a) ? (
                    <Box component="ul" sx={{ m: 0, pl: 2, listStyle: "disc" }}>
                      {a!.factors.map((f) => (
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
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
        Haga clic en el índice para ver cómo se calculó.
      </Typography>
      <ExplanationDrawer assessmentId={explained?.id ?? null} title={explained?.name} onClose={() => setExplained(null)} />
    </Box>
  );
}

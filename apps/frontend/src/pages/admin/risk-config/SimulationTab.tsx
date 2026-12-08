import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { academicPeriodsService } from "../../../services/academic-periods.service";
import { getApiErrorMessage } from "../../../services/api";
import { earlyWarningService, type SimulationResult } from "../../../services/early-warning.service";
import type { TabProps } from "./RiskConfiguration";

// Reference categorical slots 1 and 2 (validated: CVD ΔE ≥ 8). The table below is the
// relief for their contrast against the surface.
const CURRENT = "#257de0";
const DRAFT = "#f47230";
const INK = "#475569";
const GRID = "#e2e8f0";

interface Props extends TabProps {
  dirty: boolean;
  saving: boolean;
  onSaveAndReassess: (periodId: string) => void;
}

/**
 * P-06 «Simulación»: evaluates the draft against an open period without writing
 * anything, and compares it with the assessments in force. «Guardar y reevaluar»
 * saves the draft and reevaluates that period (CE2).
 */
export default function SimulationTab({ draft, meta, readOnly, dirty, saving, onSaveAndReassess }: Props) {
  const [periods, setPeriods] = useState<{ id: string; name: string; status: string }[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [careerId, setCareerId] = useState("");
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    academicPeriodsService
      .getAll()
      .then((all: typeof periods) => {
        const open = all.filter((p) => p.status !== "CLOSED");
        setPeriods(open);
        if (open.length === 1) setPeriodId(open[0].id);
      })
      .catch(() => setError("No se pudieron cargar los períodos."));
  }, []);
  // A new draft makes the previous result stale.
  useEffect(() => setResult(null), [draft]);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      setResult(await earlyWarningService.simulate(periodId, draft, careerId || undefined));
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo simular la configuración."));
    } finally {
      setRunning(false);
    }
  };

  const chartData = result?.bySeverity.map((s) => ({ name: s.name, Actual: s.currentCount, Borrador: s.count })) ?? [];

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: 820 }}>
        Calcula cómo quedarían las inscripciones del período con el borrador, sin guardar nada ni avisar a nadie. Compare
        cuántas alertas se abrirían o resolverían antes de aplicar el cambio.
      </Typography>
      <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap", alignItems: "center", mb: 2 }}>
        <TextField select size="small" label="Período" value={periodId} onChange={(e) => setPeriodId(e.target.value)} sx={{ minWidth: 180 }}>
          {periods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} label="Carrera" value={careerId} onChange={(e) => setCareerId(e.target.value)} sx={{ minWidth: 220 }}>
          <MenuItem value="">Todas</MenuItem>
          {meta.careers.map((c) => <MenuItem key={c.id} value={c.id}>{c.code} — {c.name}</MenuItem>)}
        </TextField>
        <Button variant="outlined" onClick={run} disabled={!periodId || running || readOnly}>
          Simular
        </Button>
        {!readOnly && (
          <Button variant="contained" onClick={() => onSaveAndReassess(periodId)} disabled={!periodId || !dirty || saving}>
            Guardar y reevaluar
          </Button>
        )}
      </Box>
      {readOnly && <Alert severity="info" sx={{ mb: 2 }}>Solo el administrador puede simular y aplicar cambios.</Alert>}
      {running && <LinearProgress aria-label="Simulando" sx={{ mb: 2 }} />}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {result && (
        <>
          <Box sx={{ display: "flex", gap: 3, flexWrap: "wrap", mb: 2 }}>
            {[
              ["Inscripciones", result.enrollments],
              ["Alertas activas hoy", result.activeAlerts],
              ["Se abrirían", result.wouldOpen],
              ["Se reabrirían", result.wouldReopen],
              ["Se escalarían", result.wouldEscalate],
              ["Bajarían de nivel", result.wouldDeEscalate],
              ["Se resolverían", result.wouldResolve],
              ["Sin evidencia suficiente", result.withoutEvidence],
            ].map(([label, value]) => (
              <Box key={label as string}>
                <Typography variant="caption" color="text.secondary">{label}</Typography>
                <Typography variant="h6">{value}</Typography>
              </Box>
            ))}
          </Box>

          <Box role="img" aria-label={`Inscripciones por gravedad, actual frente al borrador: ${result.bySeverity.map((s) => `${s.name} ${s.currentCount} → ${s.count}`).join(", ")}`} sx={{ maxWidth: 720 }}>
            <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>Inscripciones por gravedad</Typography>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={chartData} margin={{ top: 8, right: 16, bottom: 4, left: -12 }} barGap={2} barCategoryGap="28%">
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="name" tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} />
                <YAxis allowDecimals={false} tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: "rgba(148,163,184,0.12)" }} />
                <Legend wrapperStyle={{ fontSize: 12, color: INK }} />
                <Bar dataKey="Actual" fill={CURRENT} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
                <Bar dataKey="Borrador" fill={DRAFT} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </Box>
          <Table size="small" sx={{ maxWidth: 560, mt: 1 }} aria-label="Inscripciones por gravedad">
            <TableHead>
              <TableRow>
                <TableCell>Gravedad</TableCell>
                <TableCell align="right">Actual</TableCell>
                <TableCell align="right">Con el borrador</TableCell>
                <TableCell>Abre alertas</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {result.bySeverity.map((s) => (
                <TableRow key={s.code}>
                  <TableCell>{s.name}</TableCell>
                  <TableCell align="right">{s.currentCount}</TableCell>
                  <TableCell align="right">{s.count}</TableCell>
                  <TableCell>{s.opensAlert ? "Sí" : "No"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            Calculado en {(result.durationMs / 1000).toFixed(1)} s. «Actual» son las evaluaciones vigentes, que pueden ser de
            una configuración anterior.
          </Typography>
        </>
      )}
    </Box>
  );
}

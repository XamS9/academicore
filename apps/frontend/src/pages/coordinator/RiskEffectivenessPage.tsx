import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { academicPeriodsService } from "../../services/academic-periods.service";
import { getApiErrorMessage } from "../../services/api";
import { earlyWarningService, type CareerRef, type EffectivenessReport } from "../../services/early-warning.service";

const INK = "#475569";
const GRID = "#e2e8f0";
// One series: the reference sequential/categorical slot 1.
const SERIES = "#257de0";
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)} %`);

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, minWidth: 170, flex: "1 1 170px" }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={700}>{value}</Typography>
      {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
    </Paper>
  );
}

/** One horizontal bar per row, labelled at the end; the table beside it carries the same data. */
function RateChart({ title, rows }: { title: string; rows: { label: string; alerts: number; passed: number; rate: number | null }[] }) {
  const data = rows.map((r) => ({ label: r.label, rate: r.rate === null ? 0 : Math.round(r.rate * 100), alerts: r.alerts }));
  return (
    <Box sx={{ flex: "1 1 380px", minWidth: 0 }}>
      <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>{title}</Typography>
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">Sin datos todavía.</Typography>
      ) : (
        <>
          <Box role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${d.rate} % de ${d.alerts}`).join(", ")}`}>
            <ResponsiveContainer width="100%" height={Math.max(120, 36 * data.length + 30)}>
              <BarChart data={data} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 8 }}>
                <CartesianGrid stroke={GRID} horizontal={false} />
                <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit=" %" tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="label" width={170} tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} />
                <Tooltip formatter={(v, _n, item) => [`${v} % (${(item?.payload as { alerts: number }).alerts} alertas)`, "Aprobaron"]} cursor={{ fill: "rgba(148,163,184,0.12)" }} />
                <Bar dataKey="rate" fill={SERIES} radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false}>
                  <LabelList dataKey="rate" position="right" formatter={(v: unknown) => `${v} %`} style={{ fill: INK, fontSize: 12 }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Box>
          <Table size="small" aria-label={title}>
            <TableHead>
              <TableRow>
                <TableCell />
                <TableCell align="right">Alertas</TableCell>
                <TableCell align="right">Aprobaron</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.label}>
                  <TableCell>{r.label}</TableCell>
                  <TableCell align="right">{r.alerts}</TableCell>
                  <TableCell align="right">{r.passed} ({pct(r.rate)})</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </Box>
  );
}

/**
 * Efectividad del seguimiento (§5): how fast alerts are attended, which interventions
 * are recorded, how commitments end, and how students with alerts end the period.
 * Pass rates are descriptive, not causal: students are not assigned at random.
 */
export default function RiskEffectivenessPage() {
  const navigate = useNavigate();
  const [periods, setPeriods] = useState<{ id: string; name: string }[]>([]);
  const [careers, setCareers] = useState<CareerRef[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [careerId, setCareerId] = useState("");
  const [report, setReport] = useState<EffectivenessReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    academicPeriodsService.getAll().then(setPeriods).catch(() => {});
    earlyWarningService.listAlerts({ pageSize: 1 }).then((l) => setCareers(l.careers)).catch(() => {});
  }, []);
  useEffect(() => {
    let current = true;
    setReport(null);
    setError(null);
    earlyWarningService
      .getEffectiveness({ academicPeriodId: periodId || undefined, careerId: careerId || undefined })
      .then((r) => current && setReport(r))
      .catch((err) => current && setError(getApiErrorMessage(err, "No se pudo cargar el reporte.")));
    return () => {
      current = false;
    };
  }, [periodId, careerId]);

  const severityData = report?.alertsBySeverity.map((s) => ({ name: s.name, count: s.count, color: s.color })) ?? [];

  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.5 }}>
        <IconButton size="small" onClick={() => navigate("/alertas-riesgo")} aria-label="Volver a las alertas">
          <ArrowBackIcon />
        </IconButton>
        <Typography variant="h5">Efectividad del seguimiento</Typography>
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: 820 }}>
        Cómo se atienden las alertas y cómo terminan los estudiantes. Las tasas de aprobación describen lo ocurrido; no prueban
        que una intervención funcione mejor que otra.
      </Typography>
      <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap", mb: 3 }}>
        <TextField select size="small" SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} label="Período" value={periodId} onChange={(e) => setPeriodId(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">Todos</MenuItem>
          {periods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} label="Carrera" value={careerId} onChange={(e) => setCareerId(e.target.value)} sx={{ minWidth: 220 }}>
          <MenuItem value="">Todas</MenuItem>
          {careers.map((c) => <MenuItem key={c.id} value={c.id}>{c.code} — {c.name}</MenuItem>)}
        </TextField>
      </Box>
      {error && <Alert severity="error">{error}</Alert>}
      {!report && !error && <CircularProgress aria-label="Cargando reporte" />}
      {report && (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
            <Stat label="Alertas" value={String(report.alerts)} />
            <Stat
              label="Días hasta la primera intervención"
              value={report.medianDaysToFirstIntervention === null ? "—" : report.medianDaysToFirstIntervention.toFixed(1)}
              hint={`Mediana · ${report.alertsWithIntervention} alertas con intervención`}
            />
            <Stat
              label="Atendidas a tiempo"
              value={pct(report.handledWithinResponse.rate)}
              hint={`${report.handledWithinResponse.inTime} de ${report.handledWithinResponse.withDeadline} con plazo`}
            />
            <Stat
              label="Compromisos cumplidos"
              value={pct(report.commitments.fulfilmentRate)}
              hint={`${report.commitments.met} de ${report.commitments.total - report.commitments.pending - report.commitments.cancelled} cerrados`}
            />
            <Stat
              label="Descartes por falso positivo o nota mal digitada"
              value={pct(report.tuningSignalRate)}
              hint="Señal para revisar los criterios"
            />
          </Box>

          <Paper sx={{ p: 2.5 }}>
            <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>Alertas por gravedad</Typography>
            {severityData.length === 0 ? (
              <Typography variant="body2" color="text.secondary">Sin alertas.</Typography>
            ) : (
              <Box role="img" aria-label={`Alertas por gravedad: ${severityData.map((s) => `${s.name} ${s.count}`).join(", ")}`} sx={{ maxWidth: 560 }}>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={severityData} margin={{ top: 20, right: 16, bottom: 4, left: -12 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} />
                    <YAxis allowDecimals={false} tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: "rgba(148,163,184,0.12)" }} formatter={(v) => [v, "Alertas"]} />
                    {/* Each bar is a level, named on the axis; its colour is the one configured for it. */}
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={48} isAnimationActive={false}>
                      {severityData.map((s) => <Cell key={s.name} fill={s.color} />)}
                      <LabelList dataKey="count" position="top" style={{ fill: INK, fontSize: 12 }} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </Box>
            )}
          </Paper>

          <Paper sx={{ p: 2.5 }}>
            <Box sx={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              <RateChart title="Aprobaron, por tipo de intervención" rows={report.passRateByInterventionType} />
              <RateChart title="Aprobaron, por resultado de la intervención" rows={report.passRateByOutcome} />
            </Box>
            {report.passRateWithoutIntervention && (
              <Typography variant="body2" sx={{ mt: 2 }}>
                Sin intervención: aprobaron {report.passRateWithoutIntervention.passed} de {report.passRateWithoutIntervention.alerts} (
                {pct(report.passRateWithoutIntervention.rate)}).
              </Typography>
            )}
          </Paper>

          <Box sx={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
            <Paper sx={{ p: 2.5, flex: "1 1 380px" }}>
              <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>Intervenciones por tipo y resultado</Typography>
              <Table size="small" aria-label="Intervenciones por tipo y resultado">
                <TableHead>
                  <TableRow><TableCell>Tipo</TableCell><TableCell>Resultado</TableCell><TableCell align="right">Cantidad</TableCell></TableRow>
                </TableHead>
                <TableBody>
                  {report.interventionsByTypeAndOutcome.map((r) => (
                    <TableRow key={`${r.type}-${r.outcome}`}><TableCell>{r.type}</TableCell><TableCell>{r.outcome}</TableCell><TableCell align="right">{r.count}</TableCell></TableRow>
                  ))}
                  {report.interventionsByTypeAndOutcome.length === 0 && <TableRow><TableCell colSpan={3}>Sin intervenciones.</TableCell></TableRow>}
                </TableBody>
              </Table>
            </Paper>
            <Paper sx={{ p: 2.5, flex: "1 1 300px" }}>
              <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>Descartes por motivo</Typography>
              <Table size="small" aria-label="Descartes por motivo">
                <TableBody>
                  {report.dismissalsByReason.map((d) => (
                    <TableRow key={d.reason}><TableCell>{d.reason}</TableCell><TableCell align="right">{d.count}</TableCell></TableRow>
                  ))}
                  {report.dismissalsByReason.length === 0 && <TableRow><TableCell>Sin descartes.</TableCell></TableRow>}
                </TableBody>
              </Table>
              <Typography variant="body2" fontWeight={600} sx={{ mt: 2, mb: 1 }}>Compromisos</Typography>
              <Typography variant="body2">
                {report.commitments.total} en total · {report.commitments.met} cumplidos · {report.commitments.partiallyMet} en parte ·{" "}
                {report.commitments.notMet} no cumplidos · {report.commitments.pending} pendientes · {report.commitments.cancelled} cancelados
              </Typography>
            </Paper>
          </Box>
        </Box>
      )}
    </Box>
  );
}

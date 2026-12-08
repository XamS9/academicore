import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatDateTime } from "../../components/early-warning/format";
import HelpTip from "../../components/early-warning/HelpTip";
import { useToast } from "../../hooks/useToast";
import { getApiErrorMessage } from "../../services/api";
import { earlyWarningService, type ModelList, type RiskModel } from "../../services/early-warning.service";
import { RISK_TAB_PARAM } from "./SystemSettingsPage";

const metric = (v: number | null) => (v === null ? "—" : v.toFixed(3));
const percent = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1)} %`);

function MetricsTable({ label, head, rows }: { label: string; head: ReactNode[]; rows: string[][] }) {
  return (
    <Box sx={{ overflowX: "auto" }}>
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            {head.map((h, i) => (
              <TableCell key={i} align={i ? "right" : "left"} sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>{h}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((cells) => (
            <TableRow key={cells[0]}>
              {cells.map((c, i) => <TableCell key={i} align={i ? "right" : "left"}>{c}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}

function Calibration({ bins }: { bins: RiskModel["metrics"]["calibration"] }) {
  const data = bins.map((b) => ({
    predicted: Math.round(b.meanPredicted * 100),
    observed: Math.round(b.observed * 100),
    n: b.n,
  }));
  const axis = { type: "number" as const, domain: [0, 100], ticks: [0, 25, 50, 75, 100], tick: { fill: "#475569", fontSize: 12 }, tickLine: false };
  return (
    <Box role="img" aria-label={`Calibración por deciles: ${data.map((d) => `estimado ${d.predicted} %, observado ${d.observed} %`).join("; ")}`}>
      <ResponsiveContainer width="100%" height={250}>
        <ScatterChart margin={{ top: 8, right: 16, bottom: 20, left: 0 }}>
          <CartesianGrid stroke="#e2e8f0" />
          <XAxis {...axis} dataKey="predicted" name="Estimado" unit=" %" label={{ value: "Probabilidad estimada", position: "insideBottom", offset: -12, fill: "#475569", fontSize: 12 }} />
          <YAxis {...axis} dataKey="observed" name="Reprobaron" unit=" %" width={52} />
          <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]} stroke="#94a3b8" strokeDasharray="4 4" />
          <Tooltip cursor={{ strokeDasharray: "3 3" }} />
          <Scatter data={data} fill="#4f46e5" isAnimationActive={false} />
        </ScatterChart>
      </ResponsiveContainer>
    </Box>
  );
}

function ModelDetail({ model, periodName }: { model: RiskModel; periodName: (id: string) => string }) {
  const m = model.metrics;
  const cuts = ["30", "50", "70"] as const;
  return (
    <Paper sx={{ p: 2.5, borderRadius: 2 }}>
      <Typography variant="subtitle1">Versión {model.version}: métricas en el período de prueba</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Entrenada con {model.trainingPeriods.map(periodName).join(", ")} ({m.trainingEnrollments} inscripciones). Probada en{" "}
        {periodName(m.testPeriodId)} ({m.testEnrollments} inscripciones). Duración: {(m.durationMs / 1000).toFixed(1)} s.
      </Typography>
      <Box sx={{ display: "grid", gap: 4, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 3fr) minmax(0, 2fr)" } }}>
        <Box sx={{ display: "grid", gap: 3, alignContent: "start" }}>
          <MetricsTable
            label="AUC por corte"
            head={[
              <span key="h">AUC <HelpTip text="Capacidad de ordenar primero a quienes reprueban: 0.5 es azar y 1 es perfecto. Se mide con el 30, 50 y 70 % del peso calificado." /></span>,
              "Modelo", "Índice (criterios)", "Promedio < mínima",
            ]}
            rows={cuts.map((c) => [`${c} % calificado`, metric(m.cuts[c].auc.model), metric(m.cuts[c].auc.rules), metric(m.cuts[c].auc.average)])}
          />
          <MetricsTable
            label="Detección y calibración con el 50 % calificado"
            head={["Con el 50 % calificado", "Modelo", "Índice (criterios)"]}
            rows={[
              ["Reprobados detectados en el 15 % de mayor riesgo", percent(m.cuts["50"].recallTop15.model), percent(m.cuts["50"].recallTop15.rules)],
              ["Error de la probabilidad (Brier; menor es mejor)", metric(m.cuts["50"].brier.model), "— (no es una probabilidad)"],
              ["Peso calificado en la primera alerta (mediana)", percent(m.medianFirstHighPct.model === null ? null : m.medianFirstHighPct.model / 100), percent(m.medianFirstHighPct.rules === null ? null : m.medianFirstHighPct.rules / 100)],
            ]}
          />
          <MetricsTable
            label="Falsos negativos por carrera"
            head={[
              <span key="h">Carrera <HelpTip text="Falsos negativos: estudiantes que reprobaron sin que el modelo les abriera alerta con el 50 % calificado. Entre carreras no pueden diferir más de 10 puntos." /></span>,
              "Reprobados", "Falsos negativos",
            ]}
            rows={m.careers.map((c) => [c.compared ? c.career : `${c.career} (pocos casos, no se compara)`, String(c.failures), percent(c.falseNegativeRate)])}
          />
        </Box>
        <Box>
          <Typography variant="body2" fontWeight={600}>
            Calibración: % que reprobó según la probabilidad estimada
            <HelpTip text="Cada punto es un décimo de las inscripciones. Sobre la diagonal, la probabilidad coincide con lo que ocurrió." />
          </Typography>
          <Calibration bins={m.calibration} />
          <MetricsTable
            label="Tabla de calibración"
            head={["Estimada", "Reprobaron", "Inscripciones"]}
            rows={m.calibration.map((b) => [
              `${Math.round(b.meanPredicted * 100)} %`,
              `${Math.round(b.observed * 100)} %`,
              String(b.n),
            ])}
          />
        </Box>
      </Box>
      {model.explainedCoefficients?.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="subtitle1" sx={{ mb: 0.5 }}>Qué pesa en el modelo</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Los coeficientes en palabras, del más influyente al menos. «Sube X» es una desviación típica del indicador en los
            datos de entrenamiento.
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {model.explainedCoefficients.filter((c) => c.direction !== "NONE").map((c) => (
              <Typography key={c.code} component="li" variant="body2" sx={{ mb: 0.5 }}>{c.text}</Typography>
            ))}
          </Box>
          {model.explainedCoefficients.some((c) => c.direction === "NONE") && (
            <Typography variant="caption" color="text.secondary">
              Casi sin efecto: {model.explainedCoefficients.filter((c) => c.direction === "NONE").map((c) => c.label).join(", ")}.
            </Typography>
          )}
        </Box>
      )}
    </Paper>
  );
}

/** P-07 — Modelo predictivo. */
export default function RiskModelPage() {
  const navigate = useNavigate();
  const { toast, showToast, clearToast } = useToast();
  const [list, setList] = useState<ModelList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [training, setTraining] = useState<string[]>([]);
  const [test, setTest] = useState("");
  const [busy, setBusy] = useState(false);
  const [shownId, setShownId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<RiskModel | null>(null);

  const load = useCallback(
    () =>
      earlyWarningService
        .listModels()
        .then((r) => {
          setList(r);
          setError(null);
        })
        .catch((err) => setError(getApiErrorMessage(err, "No se pudieron cargar los modelos."))),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  // Suggested split: the last closed period tests what the previous ones taught.
  const periods = list?.closedPeriods;
  useEffect(() => {
    if (!periods || periods.length < 2) return;
    setTest((t) => t || periods[periods.length - 1].id);
    setTraining((t) => (t.length ? t : periods.slice(0, -1).map((p) => p.id)));
  }, [periods]);

  const periodName = (id: string) => periods?.find((p) => p.id === id)?.name ?? "período eliminado";

  const train = async () => {
    setBusy(true);
    try {
      const model = await earlyWarningService.trainModel(training, test);
      await load();
      setShownId(model.id);
      showToast(`Versión ${model.version} entrenada. Revise sus métricas antes de activarla.`);
    } catch (err) {
      showToast(getApiErrorMessage(err, "No se pudo entrenar el modelo."), "error");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async () => {
    if (!confirming) return;
    setBusy(true);
    try {
      const m = await earlyWarningService.setModelActive(confirming.id, !confirming.isActive);
      await load();
      showToast(m.isActive ? `Versión ${m.version} activa.` : "Modelo desactivado. Se usa el índice de los criterios.");
    } catch (err) {
      showToast(getApiErrorMessage(err, "No se pudo cambiar el modelo."), "error");
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!list || !periods) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 8 }}>
        <CircularProgress aria-label="Cargando modelos" />
      </Box>
    );
  }

  const active = list.models.find((m) => m.isActive);
  const shown = list.models.find((m) => m.id === shownId) ?? active ?? list.models[0];
  const testStart = periods.find((p) => p.id === test)?.startDate ?? "";
  const eligible = periods.filter((p) => p.startDate < testStart);

  return (
    <Box>
      <Typography variant="h5" sx={{ mb: 0.5 }}>Modelo predictivo</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {active
          ? `El riesgo se estima con la versión ${active.version} del modelo.`
          : "Sin modelo activo: el riesgo es el índice de los criterios configurados."}
      </Typography>
      <Alert severity="warning" sx={{ mb: 3 }}>
        Funcionalidad experimental, no implementada por completo y fuera del alcance del análisis y
        diseño de SATA. Puede omitirse en la revisión: sin un modelo activo, el riesgo es el índice de los
        criterios configurados.
      </Alert>

      <Paper sx={{ p: 2.5, borderRadius: 2, mb: 2 }}>
        <Typography variant="subtitle1" sx={{ mb: 1 }}>Entrenar una versión nueva</Typography>
        {periods.length < 2 ? (
          <Alert severity="info">Se necesitan al menos 2 períodos cerrados para entrenar.</Alert>
        ) : (
          <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap", alignItems: "flex-start" }}>
            <TextField
              select
              size="small"
              label="Período de prueba"
              value={test}
              onChange={(e) => {
                const start = periods.find((p) => p.id === e.target.value)!.startDate;
                setTest(e.target.value);
                setTraining(periods.filter((p) => p.startDate < start).map((p) => p.id));
              }}
              helperText="Debe ser posterior a los de entrenamiento"
              sx={{ minWidth: 220 }}
              disabled={busy}
            >
              {periods.slice(1).map((p) => <MenuItem key={p.id} value={p.id}>{p.name} ({p.records} registros)</MenuItem>)}
            </TextField>
            <TextField
              select
              size="small"
              label="Períodos de entrenamiento"
              value={training}
              onChange={(e) => setTraining(e.target.value as unknown as string[])}
              SelectProps={{ multiple: true }}
              sx={{ minWidth: 260, maxWidth: 480 }}
              disabled={busy}
            >
              {eligible.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </TextField>
            <Button variant="contained" onClick={train} disabled={busy || !test || training.length === 0} startIcon={busy && !confirming ? <CircularProgress size={16} color="inherit" /> : undefined}>
              {busy && !confirming ? "Entrenando…" : "Entrenar modelo"}
            </Button>
          </Box>
        )}
      </Paper>

      {list.models.length > 0 && (
        <Paper sx={{ borderRadius: 2, mb: 2, overflowX: "auto" }}>
          <Table size="small" aria-label="Versiones del modelo">
            <TableHead>
              <TableRow>
                {["Versión", "Entrenada", "Por", "AUC (50 %)", "Estado", "Acciones"].map((h) => (
                  <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {list.models.map((m) => (
                <TableRow key={m.id} selected={m.id === shown?.id}>
                  <TableCell>v{m.version}</TableCell>
                  <TableCell>{formatDateTime(m.trainedAt)}</TableCell>
                  <TableCell>{m.trainedBy}</TableCell>
                  <TableCell>{metric(m.metrics.cuts["50"].auc.model)}</TableCell>
                  <TableCell>
                    {m.isActive ? (
                      <Chip size="small" color="success" label="Activa" />
                    ) : (
                      <Chip size="small" label={m.gate.canActivate ? "Se puede activar" : "No cumple"} />
                    )}
                  </TableCell>
                  <TableCell>
                    <Button size="small" onClick={() => setShownId(m.id)}>Ver métricas</Button>
                    <Button size="small" disabled={busy || (!m.isActive && !m.gate.canActivate)} onClick={() => setConfirming(m)}>
                      {m.isActive ? "Desactivar modelo" : "Activar modelo"}
                    </Button>
                    {!m.isActive && m.gate.reasons.map((r) => (
                      <Typography key={r} variant="caption" display="block" color="text.secondary">{r}</Typography>
                    ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      {shown && <ModelDetail model={shown} periodName={periodName} />}

      <Dialog open={confirming !== null} onClose={busy ? undefined : () => setConfirming(null)} aria-labelledby="activate-title">
        <DialogTitle id="activate-title">
          {confirming?.isActive ? "¿Desactivar el modelo?" : `¿Activar la versión ${confirming?.version}?`}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirming?.isActive
              ? "Las próximas evaluaciones usarán el índice de los criterios."
              : "Las próximas evaluaciones usarán esta versión."}{" "}
            Las evaluaciones guardadas no cambian hasta que se registre otra nota o se reevalúe el período en Configuración.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(null)} disabled={busy}>Cancelar</Button>
          <Button variant="contained" onClick={toggle} disabled={busy}>
            {confirming?.isActive ? "Desactivar modelo" : "Activar modelo"}
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={!!toast} autoHideDuration={5000} onClose={clearToast}>
        <Alert
          severity={toast?.severity}
          onClose={clearToast}
          action={toast?.severity === "success" ? <Button color="inherit" size="small" onClick={() => navigate(`/configuracion?tab=${RISK_TAB_PARAM}`)}>Reevaluar</Button> : undefined}
        >
          {toast?.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}

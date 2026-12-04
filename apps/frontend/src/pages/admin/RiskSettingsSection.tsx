import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import FormControlLabel from "@mui/material/FormControlLabel";
import Switch from "@mui/material/Switch";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import NumericTextField from "../../components/ui/NumericTextField";
import { academicPeriodsService } from "../../services/academic-periods.service";
import { getApiErrorMessage } from "../../services/api";
import { careersService } from "../../services/careers.service";
import { earlyWarningService, type ReassessmentJob } from "../../services/early-warning.service";

export interface RiskParameters {
  riskEnabled: boolean;
  riskMinGradedWeightPct: number;
  riskMediumThreshold: number;
  riskHighThreshold: number;
  riskMaxCreditsReference: number;
}

export const DEFAULT_RISK: RiskParameters = {
  riskEnabled: false,
  riskMinGradedWeightPct: 20,
  riskMediumThreshold: 0.35,
  riskHighThreshold: 0.6,
  riskMaxCreditsReference: 30,
};

/** Same rules as the API, shown next to the field before saving. */
export function riskErrors(risk: RiskParameters, passingGrade: number) {
  const inRange = (v: number) => v > 0 && v < 1;
  const limit = 100 - passingGrade;
  return {
    medium: !inRange(risk.riskMediumThreshold)
      ? "Debe estar entre 0 y 1"
      : risk.riskMediumThreshold >= risk.riskHighThreshold
        ? "Debe ser menor que el umbral de ALTO"
        : null,
    high: inRange(risk.riskHighThreshold) ? null : "Debe estar entre 0 y 1",
    evidence:
      risk.riskMinGradedWeightPct > limit
        ? `Con nota mínima ${passingGrade} la evidencia no puede superar ${limit} %`
        : null,
  };
}

interface Props {
  value: RiskParameters;
  passingGrade: number;
  onChange: (value: RiskParameters) => void;
}

/** P-06 — Parámetros de riesgo. They are saved with the button of the page. */
export default function RiskSettingsSection({ value, passingGrade, onChange }: Props) {
  const errors = riskErrors(value, passingGrade);
  return (
    <>
      <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
        Alerta temprana
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Estima el riesgo de reprobar cada materia cuando se guarda una calificación. No cambia la inscripción ni el estado
        académico del estudiante.
      </Typography>
      <FormControlLabel
        control={<Switch checked={value.riskEnabled} onChange={(e) => onChange({ ...value, riskEnabled: e.target.checked })} />}
        label="Alerta temprana activada"
      />
      <NumericTextField
        label="Evidencia mínima (% del peso calificado)"
        value={value.riskMinGradedWeightPct}
        onValueChange={(riskMinGradedWeightPct) => onChange({ ...value, riskMinGradedWeightPct })}
        min={0}
        max={100}
        error={errors.evidence !== null}
        helperText={errors.evidence ?? "Por debajo de este porcentaje el riesgo se calcula, pero no abre alertas."}
        fullWidth
        margin="normal"
      />
      <NumericTextField
        label="Umbral de riesgo MEDIO"
        value={value.riskMediumThreshold}
        onValueChange={(riskMediumThreshold) => onChange({ ...value, riskMediumThreshold })}
        min={0}
        max={1}
        error={errors.medium !== null}
        helperText={errors.medium ?? "Probabilidad de reprobar desde la que el nivel es MEDIO (0.35 = 35 %)."}
        fullWidth
        margin="normal"
      />
      <NumericTextField
        label="Umbral de riesgo ALTO"
        value={value.riskHighThreshold}
        onValueChange={(riskHighThreshold) => onChange({ ...value, riskHighThreshold })}
        min={0}
        max={1}
        error={errors.high !== null}
        helperText={errors.high ?? "Probabilidad desde la que se abre una alerta. Súbalo si hay más alertas de las que se pueden atender."}
        fullWidth
        margin="normal"
      />
      <NumericTextField
        label="Créditos de referencia"
        value={value.riskMaxCreditsReference}
        onValueChange={(riskMaxCreditsReference) => onChange({ ...value, riskMaxCreditsReference })}
        min={1}
        max={99}
        integer
        helperText="Créditos que equivalen a una carga del 100 %."
        fullWidth
        margin="normal"
      />
    </>
  );
}

const POLL_MS = 500;

/** P-06 — Reevaluar período (CE2). */
export function ReassessmentSection() {
  const [periods, setPeriods] = useState<{ id: string; name: string; status: string }[]>([]);
  const [careers, setCareers] = useState<{ id: string; code: string; name: string }[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [careerId, setCareerId] = useState("");
  const [count, setCount] = useState<number | null>(null);
  const [job, setJob] = useState<ReassessmentJob | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    academicPeriodsService
      .getAll()
      .then((all: typeof periods) => setPeriods(all.filter((p) => p.status !== "CLOSED")))
      .catch(() => setError("No se pudieron cargar los períodos."));
    careersService.getAll().then(setCareers).catch(() => {});
  }, []);

  useEffect(() => {
    if (job?.status !== "RUNNING") return;
    const timer = setTimeout(() => {
      earlyWarningService
        .getReassessment(job.id)
        .then(setJob)
        .catch((err) => {
          setError(getApiErrorMessage(err, "Se perdió el seguimiento de la reevaluación."));
          setJob(null);
        });
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [job]);

  const fail = (err: unknown) => setError(getApiErrorMessage(err, "No se pudo reevaluar el período."));
  const ask = () => {
    setError(null);
    setJob(null);
    earlyWarningService
      .previewReassessment(periodId, careerId || undefined)
      .then((r) => setCount(r.enrollments))
      .catch(fail);
  };
  const start = () => {
    setCount(null);
    earlyWarningService.reassess(periodId, careerId || undefined).then(setJob).catch(fail);
  };
  const running = job?.status === "RUNNING";

  return (
    <>
      <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
        Reevaluar período
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Vuelve a estimar el riesgo de las materias inscritas con los parámetros guardados y el modelo activo. Úselo después
        de cambiarlos. Puede abrir o resolver alertas.
      </Typography>
      <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap", alignItems: "center" }}>
        <TextField select size="small" label="Período" value={periodId} onChange={(e) => setPeriodId(e.target.value)} sx={{ minWidth: 180 }} disabled={running}>
          {periods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Carrera" value={careerId} onChange={(e) => setCareerId(e.target.value)} sx={{ minWidth: 220 }} disabled={running}>
          <MenuItem value="">Todas</MenuItem>
          {careers.map((c) => <MenuItem key={c.id} value={c.id}>{c.code} — {c.name}</MenuItem>)}
        </TextField>
        <Button variant="outlined" onClick={ask} disabled={!periodId || running}>
          Reevaluar período
        </Button>
      </Box>

      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      {running && (
        <Box sx={{ mt: 2 }}>
          <LinearProgress variant="determinate" value={job.total ? (100 * job.processed) / job.total : 100} aria-label="Progreso de la reevaluación" />
          <Typography variant="body2" sx={{ mt: 0.5 }}>{job.processed} de {job.total} inscripciones</Typography>
        </Box>
      )}
      {job && !running && (
        <Alert severity={job.status === "FAILED" || job.summary.failed > 0 ? "warning" : "success"} sx={{ mt: 2 }}>
          {job.summary.evaluated} inscripciones evaluadas en {((job.durationMs ?? 0) / 1000).toFixed(1)} s ·{" "}
          {job.summary.levelChanges} cambios de nivel · {job.summary.alertsOpened} alertas abiertas ·{" "}
          {job.summary.alertsResolved} resueltas
          {job.summary.failed > 0 && ` · ${job.summary.failed} no se pudieron evaluar`}
          {job.status === "FAILED" && " · La reevaluación se interrumpió; vuelva a ejecutarla"}
        </Alert>
      )}

      <Dialog open={count !== null} onClose={() => setCount(null)} aria-labelledby="reassess-title">
        <DialogTitle id="reassess-title">¿Reevaluar el período?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Se evaluarán {count} inscripciones. Las que pasen a riesgo ALTO abrirán una alerta y avisarán al docente y a los
            coordinadores.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCount(null)}>Cancelar</Button>
          <Button variant="contained" onClick={start} disabled={count === 0}>Reevaluar período</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

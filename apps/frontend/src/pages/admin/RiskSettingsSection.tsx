import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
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
import { academicPeriodsService } from "../../services/academic-periods.service";
import { getApiErrorMessage } from "../../services/api";
import { careersService } from "../../services/careers.service";
import { earlyWarningService, type ReassessmentJob } from "../../services/early-warning.service";

const POLL_MS = 500;

/** P-06 «General» — Reevaluar período (CE2). */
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
        Vuelve a evaluar las materias inscritas con la configuración guardada y el modelo activo. Puede abrir, escalar o
        resolver alertas.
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
          {job.summary.severityChanges} cambios de gravedad · {job.summary.alertsOpened} alertas abiertas ·{" "}
          {job.summary.alertsEscalated} escaladas · {job.summary.alertsResolved} resueltas
          {job.summary.failed > 0 && ` · ${job.summary.failed} no se pudieron evaluar`}
          {job.status === "FAILED" && " · La reevaluación se interrumpió; vuelva a ejecutarla"}
        </Alert>
      )}

      <Dialog open={count !== null} onClose={() => setCount(null)} aria-labelledby="reassess-title">
        <DialogTitle id="reassess-title">¿Reevaluar el período?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Se evaluarán {count} inscripciones. Las que lleguen a un nivel que abre alertas abrirán una y avisarán según la
            configuración del nivel.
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

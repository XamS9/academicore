import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AlertContext from "../../components/early-warning/AlertContext";
import AlertStatusDialog, { type StatusAction } from "../../components/early-warning/AlertStatusDialog";
import { ExplanationContent } from "../../components/early-warning/ExplanationPanel";
import InterventionDialog from "../../components/early-warning/InterventionDialog";
import OverdueChip from "../../components/early-warning/OverdueChip";
import SeverityChip from "../../components/early-warning/SeverityChip";
import TrajectoryChart from "../../components/early-warning/TrajectoryChart";
import {
  COMMITMENT_STATUS_LABELS,
  formatDate,
  formatDateTime,
  formatGrade,
  formatPercent,
  formatRequired,
  formatScore,
  PARTICIPANT_LABELS,
  RESPONSIBLE_LABELS,
  scoreLabel,
  STATUS_LABELS,
} from "../../components/early-warning/format";
import { useToast } from "../../hooks/useToast";
import { getApiErrorMessage } from "../../services/api";
import {
  earlyWarningService,
  type AlertAction,
  type Commitment,
  type CommitmentStatus,
  type RiskAlertDetail,
} from "../../services/early-warning.service";
import { systemSettingsService } from "../../services/system-settings.service";

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Paper sx={{ p: 2.5, borderRadius: 2 }}>
      {title && <Typography variant="subtitle1" sx={{ mb: 1.5 }}>{title}</Typography>}
      {children}
    </Paper>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h6">{value}</Typography>
    </Box>
  );
}

/** Disabled buttons keep their reason reachable by mouse and keyboard. */
function ActionButton({ action, label, onClick, primary }: { action: AlertAction; label: string; onClick: () => void; primary?: boolean }) {
  const button = (
    <Button variant={primary ? "contained" : "outlined"} size="small" disabled={!action.allowed} onClick={onClick}>
      {label}
    </Button>
  );
  if (action.allowed) return button;
  return (
    <Tooltip title={action.reason ?? ""} arrow>
      <span tabIndex={0} aria-label={`${label}: ${action.reason}`}>{button}</span>
    </Tooltip>
  );
}

const NEXT_STATUSES: CommitmentStatus[] = ["MET", "PARTIALLY_MET", "NOT_MET", "CANCELLED"];

/** Records the outcome of a commitment; every change is kept in its history. */
function CommitmentDialog({ commitment, onClose, onSaved }: { commitment: Commitment | null; onClose: () => void; onSaved: (a: RiskAlertDetail) => void }) {
  const [status, setStatus] = useState<CommitmentStatus>("MET");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setStatus("MET");
    setNote("");
    setError(null);
  }, [commitment]);
  const save = async () => {
    if (!commitment) return;
    setSaving(true);
    try {
      onSaved(await earlyWarningService.updateCommitment(commitment.id, status, note.trim() || null));
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo actualizar el compromiso."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={commitment !== null} onClose={saving ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="commitment-title">
      <DialogTitle id="commitment-title">Actualizar compromiso</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 1 }}>
          {commitment?.type.label}
          {commitment?.description && ` — ${commitment.description}`} · vence el {commitment && formatDate(commitment.dueOn)}
        </Typography>
        <TextField select fullWidth margin="normal" label="Estado" value={status} onChange={(e) => setStatus(e.target.value as CommitmentStatus)}>
          {NEXT_STATUSES.map((s) => (
            <MenuItem key={s} value={s}>{COMMITMENT_STATUS_LABELS[s]}</MenuItem>
          ))}
        </TextField>
        <TextField fullWidth multiline minRows={2} margin="normal" label="Nota (opcional)" value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 500 }} />
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button variant="contained" onClick={save} disabled={saving}>{saving ? "Guardando…" : "Guardar"}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** P-03 — Detalle explicado de la alerta. */
export default function RiskAlertDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { toast, showToast, clearToast } = useToast();
  const [alert, setAlert] = useState<RiskAlertDetail | null>(null);
  const [parameters, setParameters] = useState<{ passingGrade: number; bands: { minIndex: number; name: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intervening, setIntervening] = useState(false);
  const [statusAction, setStatusAction] = useState<StatusAction | null>(null);
  const [commitment, setCommitment] = useState<Commitment | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [detail, settings, config] = await Promise.all([
        earlyWarningService.getAlert(id),
        systemSettingsService.get(),
        earlyWarningService.getConfig().catch(() => null),
      ]);
      setAlert(detail);
      setParameters({
        passingGrade: Number(settings.passingGrade),
        bands: (config?.config.levels ?? []).filter((l) => l.isActive && l.opensAlert && l.minIndex > 0),
      });
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo cargar la alerta."));
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  const acknowledge = async () => {
    try {
      setAlert(await earlyWarningService.acknowledge(id));
      showToast("La alerta quedó a su cargo.");
    } catch (err) {
      showToast(getApiErrorMessage(err, "No se pudo asignar la alerta."), "error");
      load();
    }
  };

  const back = (
    <IconButton onClick={() => navigate("/alertas-riesgo")} size="small" aria-label="Volver a las alertas">
      <ArrowBackIcon />
    </IconButton>
  );

  if (error) {
    return (
      <Box>
        {back}
        <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>
      </Box>
    );
  }
  if (!alert || !parameters) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 8 }}>
        <CircularProgress aria-label="Cargando alerta" />
      </Box>
    );
  }

  const { assessment: a } = alert;
  const pending = alert.commitments.filter((c) => c.status === "PENDING");

  return (
    <Box>
      <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", flexWrap: "wrap", mb: 3 }}>
        {back}
        <Box sx={{ flex: "1 1 320px" }}>
          <Box sx={{ display: "flex", gap: 1, alignItems: "center", mb: 0.5 }}>
            <Typography variant="h5">Riesgo de reprobar</Typography>
            <Chip size="small" variant="outlined" label={STATUS_LABELS[alert.status]} />
          </Box>
          <AlertContext alert={alert} />
          <Typography variant="body2" color="text.secondary">
            Responsable: {alert.assignee?.name ?? "sin asignar"} · Abierta el {formatDate(alert.openedAt)}
            {alert.escalatedAt && ` · Escalada el ${formatDate(alert.escalatedAt)}`}
            {alert.responseDueAt && ` · Responder antes del ${formatDateTime(alert.responseDueAt)}`}
            {alert.responseOverdue && <OverdueChip label="Respuesta vencida" />}
          </Typography>
        </Box>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          <ActionButton action={alert.actions.acknowledge} label="Asignarme" onClick={acknowledge} />
          <ActionButton action={alert.actions.intervene} label="Registrar intervención" onClick={() => setIntervening(true)} primary />
          <ActionButton action={alert.actions.resolve} label="Resolver alerta" onClick={() => setStatusAction("resolve")} />
          <ActionButton action={alert.actions.dismiss} label="Descartar alerta" onClick={() => setStatusAction("dismiss")} />
        </Box>
      </Box>

      {alert.outcomePassed !== null && (
        <Alert severity={alert.outcomePassed ? "success" : "warning"} sx={{ mb: 2 }}>
          Resultado final: <strong>{alert.outcomePassed ? "Aprobó" : "Reprobó"}</strong>
        </Alert>
      )}
      {(alert.closeReason || alert.resolutionNote) && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {alert.status === "DISMISSED" ? "Motivo del descarte" : "Motivo de la resolución"}:{" "}
          {[alert.closeReason?.label, alert.resolutionNote].filter(Boolean).join(" — ")}
        </Alert>
      )}

      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 3fr) minmax(0, 2fr)" } }}>
        <Section>
          <Box sx={{ display: "flex", gap: 4, flexWrap: "wrap", mb: 2, alignItems: "flex-end" }}>
            <Box>
              <Typography variant="caption" color="text.secondary">Gravedad</Typography>
              <Box sx={{ mt: 0.5 }}><SeverityChip severity={alert.severity} size="medium" /></Box>
            </Box>
            <Figure label={scoreLabel(alert.method)} value={formatScore(alert.method, alert.score)} />
            <Figure label="Nota requerida" value={formatRequired(a.requiredAvgRemaining)} />
            <Figure label="Nota proyectada" value={formatGrade(a.projectedGrade)} />
            <Figure label="Calificado" value={formatPercent(a.gradedWeightPct)} />
          </Box>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>Por qué</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {a.factors.map((f) => (
              <Typography key={f.code} component="li" variant="body2" sx={{ mb: 0.5 }}>{f.text}</Typography>
            ))}
          </Box>
          <Typography variant="caption" color="text.secondary">
            Método: {a.method === "MODEL" ? `modelo predictivo v${a.modelVersion}` : "criterios configurados"} · Evaluado el{" "}
            {formatDateTime(a.computedAt)}
          </Typography>
        </Section>

        <Section title="¿Cómo se calculó?">
          <ExplanationContent explanation={alert.explanation} />
        </Section>

        <Box sx={{ gridColumn: "1 / -1" }}>
          <Section>
            <TrajectoryChart points={alert.trajectory} {...parameters} />
          </Section>
        </Box>

        <Section title="Intervenciones">
          {alert.interventions.length === 0 ? (
            <Typography variant="body2" color="text.secondary">Todavía no hay intervenciones registradas.</Typography>
          ) : (
            alert.interventions.map((i, index) => (
              <Box key={i.id} sx={{ mb: 2 }}>
                <Typography variant="body2" fontWeight={600}>
                  {i.type.label} · {formatDate(i.performedOn)}
                  {i.channel && ` · ${i.channel.label}`}
                  {i.durationMinutes && ` · ${i.durationMinutes} min`}
                </Typography>
                {i.outcome && (
                  <Typography variant="body2">
                    Resultado: {i.outcome.label}
                    {i.referralTarget && ` (${i.referralTarget.label})`}
                  </Typography>
                )}
                {i.causes.length > 0 && (
                  <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap", my: 0.5 }}>
                    {i.causes.map((c) => <Chip key={c.code} size="small" label={c.label} />)}
                  </Box>
                )}
                {i.participants.length > 0 && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    Participantes: {i.participants.map((p) => PARTICIPANT_LABELS[p]).join(", ")}
                  </Typography>
                )}
                {i.notes && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{i.notes}</Typography>}
                {i.nextFollowUpOn && (
                  <Typography variant="caption" display="block">
                    Próximo seguimiento: {formatDate(i.nextFollowUpOn)}
                    {index === 0 && alert.followUpOverdue && <OverdueChip />}
                  </Typography>
                )}
                <Typography variant="caption" color="text.secondary">
                  {i.performedBy}
                  {i.recordedBy && i.recordedBy !== i.performedBy && ` · registrada por ${i.recordedBy}`}
                </Typography>
              </Box>
            ))
          )}
        </Section>

        <Section title={`Compromisos${pending.length ? ` (${pending.length} pendientes)` : ""}`}>
          {alert.commitments.length === 0 ? (
            <Typography variant="body2" color="text.secondary">Sin compromisos. Se agregan al registrar una intervención.</Typography>
          ) : (
            alert.commitments.map((c) => (
              <Box key={c.id} sx={{ mb: 1.5, display: "flex", justifyContent: "space-between", gap: 1 }}>
                <Box>
                  <Typography variant="body2" fontWeight={600}>
                    {c.type.label}
                    {c.overdue && <OverdueChip />}
                  </Typography>
                  {c.description && <Typography variant="body2">{c.description}</Typography>}
                  <Typography variant="caption" color="text.secondary">
                    {RESPONSIBLE_LABELS[c.responsible]} · vence el {formatDate(c.dueOn)} · {COMMITMENT_STATUS_LABELS[c.status]}
                    {c.statusNote && ` — ${c.statusNote}`}
                  </Typography>
                </Box>
                {c.status === "PENDING" && alert.actions.updateCommitments.allowed && (
                  <Button size="small" onClick={() => setCommitment(c)}>Actualizar</Button>
                )}
              </Box>
            ))
          )}
        </Section>

        <Box sx={{ gridColumn: "1 / -1" }}>
          <Section title="Línea de tiempo">
            {alert.timeline.map((t, i) => (
              <Box key={`${t.at}-${i}`} sx={{ display: "flex", gap: 1.5, mb: 1, alignItems: "baseline" }}>
                <Typography variant="caption" color="text.secondary" sx={{ minWidth: 120 }}>{formatDateTime(t.at)}</Typography>
                <Box>
                  <Typography variant="body2" fontWeight={600}>{t.title}</Typography>
                  {t.detail && <Typography variant="body2">{t.detail}</Typography>}
                  {t.by && <Typography variant="caption" color="text.secondary">{t.by}</Typography>}
                </Box>
              </Box>
            ))}
          </Section>
        </Box>
      </Box>

      <InterventionDialog
        alert={alert}
        previous={alert.interventions}
        open={intervening}
        onClose={() => setIntervening(false)}
        onSaved={(updated) => {
          setAlert(updated);
          setIntervening(false);
          showToast("Intervención registrada. La alerta está en intervención.");
        }}
      />
      <CommitmentDialog
        commitment={commitment}
        onClose={() => setCommitment(null)}
        onSaved={(updated) => {
          setAlert(updated);
          setCommitment(null);
          showToast("Compromiso actualizado.");
        }}
      />
      <AlertStatusDialog
        alert={alert}
        action={statusAction}
        pendingCommitments={alert.actions.pendingCommitments}
        onClose={() => setStatusAction(null)}
        onSaved={(updated) => {
          setAlert(updated);
          setStatusAction(null);
          showToast(updated.status === "RESOLVED" ? "Alerta resuelta." : "Alerta descartada.");
        }}
      />
      <Snackbar open={!!toast} autoHideDuration={4000} onClose={clearToast}>
        <Alert severity={toast?.severity} onClose={clearToast}>{toast?.message}</Alert>
      </Snackbar>
    </Box>
  );
}

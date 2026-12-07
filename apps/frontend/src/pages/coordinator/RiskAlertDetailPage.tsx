import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AlertContext from "../../components/early-warning/AlertContext";
import AlertStatusDialog, { type StatusAction } from "../../components/early-warning/AlertStatusDialog";
import HelpTip from "../../components/early-warning/HelpTip";
import InterventionDialog from "../../components/early-warning/InterventionDialog";
import TrajectoryChart from "../../components/early-warning/TrajectoryChart";
import {
  formatDate,
  formatDateTime,
  formatGrade,
  formatPercent,
  formatProbability,
  formatRequired,
  INTERVENTION_LABELS,
  STATUS_LABELS,
} from "../../components/early-warning/format";
import { useToast } from "../../hooks/useToast";
import { getApiErrorMessage } from "../../services/api";
import {
  earlyWarningService,
  type AlertAction,
  type RiskAlertDetail,
} from "../../services/early-warning.service";
import { systemSettingsService } from "../../services/system-settings.service";

const grade = (v: number) => v.toFixed(1);
const INDICATORS: { code: string; label: string; help: string; format: (v: number) => string }[] = [
  { code: "GW", label: "Peso calificado", help: "Parte del peso total de la materia que ya tiene nota.", format: formatPercent },
  { code: "AVG", label: "Promedio actual", help: "Promedio de lo calificado, en escala de 0 a 100.", format: grade },
  { code: "REQ", label: "Nota requerida", help: "Promedio que necesita en lo que falta para aprobar.", format: (v) => formatRequired(v) },
  { code: "TREND", label: "Tendencia", help: "Cambio por evaluación en sus últimas tres notas.", format: (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)} por evaluación` },
  { code: "MISS", label: "Entregas omitidas", help: "Evaluaciones vencidas sin nota ni entrega.", format: String },
  { code: "ATT", label: "Intento", help: "Veces que ha cursado la materia, contando esta.", format: (v) => `${v}.º` },
  { code: "PRE", label: "Nota en prerrequisitos", help: "La menor nota aprobatoria entre los prerrequisitos.", format: grade },
  { code: "GPA", label: "Promedio general", help: "Promedio por créditos de todos los períodos anteriores.", format: grade },
  { code: "FAILS", label: "Materias pendientes", help: "Materias reprobadas que aún no ha aprobado.", format: String },
  { code: "LOAD", label: "Carga", help: "Créditos inscritos respecto a los créditos de referencia.", format: (v) => formatPercent(v * 100) },
  { code: "DROPS", label: "Retiros", help: "Materias retiradas en este período.", format: String },
];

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

interface Parameters {
  passingGrade: number;
  mediumThreshold: number;
  highThreshold: number;
}

/** P-03 — Detalle explicado de la alerta. */
export default function RiskAlertDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { toast, showToast, clearToast } = useToast();
  const [alert, setAlert] = useState<RiskAlertDetail | null>(null);
  const [parameters, setParameters] = useState<Parameters | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intervening, setIntervening] = useState(false);
  const [statusAction, setStatusAction] = useState<StatusAction | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [detail, settings] = await Promise.all([earlyWarningService.getAlert(id), systemSettingsService.get()]);
      setAlert(detail);
      setParameters({
        passingGrade: Number(settings.passingGrade),
        mediumThreshold: Number(settings.riskMediumThreshold),
        highThreshold: Number(settings.riskHighThreshold),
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
  const largest = Math.max(...a.factors.map((f) => f.contribution), 0.0001);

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
      {alert.resolutionNote && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {alert.status === "DISMISSED" ? "Motivo del descarte" : "Nota de resolución"}: {alert.resolutionNote}
        </Alert>
      )}

      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 3fr) minmax(0, 2fr)" } }}>
        <Section>
          <Box sx={{ display: "flex", gap: 4, flexWrap: "wrap", mb: 2 }}>
            <Figure label="Probabilidad de reprobar" value={formatProbability(a.probability)} />
            <Figure label="Nota requerida" value={formatRequired(a.requiredAvgRemaining)} />
            <Figure label="Nota proyectada" value={formatGrade(a.projectedGrade)} />
            <Figure label="Calificado" value={formatPercent(a.gradedWeightPct)} />
          </Box>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>Por qué</Typography>
          {a.factors.map((f) => (
            <Box key={f.code} sx={{ mb: 1.25 }}>
              <Typography variant="body2">{f.text}</Typography>
              <Box
                role="img"
                aria-label={`Peso del factor: ${Math.round((Math.max(0, f.contribution) / largest) * 100)} % del mayor`}
                sx={{ height: 6, borderRadius: 1, bgcolor: "grey.100", mt: 0.5 }}
              >
                <Box sx={{ height: 1, borderRadius: 1, bgcolor: "primary.main", width: `${(Math.max(0, f.contribution) / largest) * 100}%` }} />
              </Box>
            </Box>
          ))}
          <Typography variant="caption" color="text.secondary">
            Las barras comparan el peso de cada factor. Método:{" "}
            {a.method === "MODEL" ? `modelo predictivo v${a.modelVersion}` : "reglas"} · Evaluado el {formatDateTime(a.computedAt)}
          </Typography>
        </Section>

        <Section title="Indicadores">
          <Box component="dl" sx={{ m: 0, display: "grid", gridTemplateColumns: "1fr auto", rowGap: 0.5, columnGap: 2, alignItems: "center" }}>
            {INDICATORS.map((i) => {
              const value = a.features[i.code] ?? null;
              return [
                <Typography key={`${i.code}-label`} component="dt" variant="body2" color="text.secondary">
                  {i.label}
                  <HelpTip text={i.help} />
                </Typography>,
                <Typography key={i.code} component="dd" variant="body2" fontWeight={600} sx={{ m: 0, textAlign: "right" }}>
                  {value === null ? "—" : i.format(value)}
                </Typography>,
              ];
            })}
          </Box>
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
            alert.interventions.map((i) => (
              <Box key={i.id} sx={{ mb: 1.5 }}>
                <Typography variant="body2" fontWeight={600}>
                  {INTERVENTION_LABELS[i.type]} · {formatDate(i.performedOn)}
                </Typography>
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{i.notes}</Typography>
                <Typography variant="caption" color="text.secondary">{i.performedBy}</Typography>
              </Box>
            ))
          )}
        </Section>

        <Section title="Cambios de estado">
          {alert.history.map((h) => (
            <Typography key={`${h.at}-${h.transition}`} variant="body2" sx={{ mb: 0.75 }}>
              <strong>{STATUS_LABELS[h.status]}</strong> · {formatDateTime(h.at)} · {h.performedBy ?? "Sistema"}
            </Typography>
          ))}
        </Section>
      </Box>

      <InterventionDialog
        alert={alert}
        open={intervening}
        onClose={() => setIntervening(false)}
        onSaved={(updated) => {
          setAlert(updated);
          setIntervening(false);
          showToast("Intervención registrada. La alerta está en intervención.");
        }}
      />
      <AlertStatusDialog
        alert={alert}
        action={statusAction}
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

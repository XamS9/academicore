import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import { getApiErrorMessage } from "../../services/api";
import {
  earlyWarningService,
  type RiskAlert,
  type RiskAlertDetail,
} from "../../services/early-warning.service";
import AlertContext from "./AlertContext";
import { MIN_NOTE, useCatalogs } from "./useCatalogs";

export type StatusAction = "resolve" | "dismiss";

const TEXTS = {
  resolve: { title: "Resolver alerta", reason: "Motivo de la resolución", catalog: "RESOLVE_REASON" as const },
  dismiss: { title: "Descartar alerta", reason: "Motivo del descarte", catalog: "DISMISS_REASON" as const },
};

interface Props {
  alert: RiskAlert;
  /** null = closed */
  action: StatusAction | null;
  /** Pending commitments: «Compromisos cumplidos» is not offered while there are any. */
  pendingCommitments?: number;
  onClose: () => void;
  onSaved: (alert: RiskAlertDetail) => void;
}

/** P-05 — Descartar o resolver alerta, con un motivo del catálogo. */
export default function AlertStatusDialog({ alert, action, pendingCommitments = 0, onClose, onSaved }: Props) {
  // Keeps the texts while the closing animation runs.
  const [shown, setShown] = useState<StatusAction>("resolve");
  const [reasonId, setReasonId] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { items } = useCatalogs();

  useEffect(() => {
    if (!action) return;
    setShown(action);
    setReasonId("");
    setNote("");
    setError(null);
  }, [action]);

  const { title, reason, catalog } = TEXTS[shown];
  const reasons = items(catalog);
  const selected = reasons.find((r) => r.id === reasonId);
  const needsNote = selected?.requiresNote ?? false;
  const short = needsNote && note.trim().length < MIN_NOTE;
  const blocked = selected?.code === "COMMITMENTS_MET" && pendingCommitments > 0;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      onSaved(await earlyWarningService[shown](alert.id, reasonId, note.trim() || null));
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo cambiar la alerta. Intente de nuevo."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={action !== null} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="status-title">
      <DialogTitle id="status-title">{title}</DialogTitle>
      <DialogContent>
        <AlertContext alert={alert} />
        <Alert severity="info" sx={{ mt: 2 }}>
          La alerta se reabrirá si la gravedad cambia a un nivel que abre alertas en este período.
          {shown === "dismiss" && " Solo se descartan alertas sin intervenciones."}
        </Alert>
        <TextField
          select
          required
          fullWidth
          margin="normal"
          label={reason}
          value={reasonId}
          onChange={(e) => setReasonId(e.target.value)}
        >
          {reasons.map((r) => (
            <MenuItem key={r.id} value={r.id} disabled={r.code === "COMMITMENTS_MET" && pendingCommitments > 0}>
              {r.label}
              {r.code === "COMMITMENTS_MET" && pendingCommitments > 0 && ` (hay ${pendingCommitments} compromisos pendientes)`}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          required={needsNote}
          fullWidth
          multiline
          minRows={3}
          margin="normal"
          label={needsNote ? "Nota (obligatoria)" : "Nota (opcional)"}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          error={note.length > 0 && short}
          helperText={needsNote ? `El motivo «${selected?.label}» requiere una nota de al menos ${MIN_NOTE} caracteres.` : "Detalle que ayude a quien lea el historial."}
          inputProps={{ maxLength: 500 }}
        />
        {blocked && <Alert severity="warning">Actualice primero los compromisos pendientes.</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancelar
        </Button>
        <Button
          variant="contained"
          color={shown === "dismiss" ? "error" : "primary"}
          onClick={save}
          disabled={saving || !reasonId || short || blocked}
        >
          {saving ? "Guardando…" : title}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

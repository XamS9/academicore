import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import { getApiErrorMessage } from "../../services/api";
import {
  earlyWarningService,
  type RiskAlert,
  type RiskAlertDetail,
} from "../../services/early-warning.service";
import AlertContext from "./AlertContext";

const MIN_TEXT = 10;

export type StatusAction = "resolve" | "dismiss";

const TEXTS = {
  resolve: { title: "Resolver alerta", field: "Nota de resolución", help: "Qué cambió para cerrar la alerta." },
  dismiss: { title: "Descartar alerta", field: "Motivo del descarte", help: "Por qué la alerta no corresponde." },
};

interface Props {
  alert: RiskAlert;
  /** null = closed */
  action: StatusAction | null;
  onClose: () => void;
  onSaved: (alert: RiskAlertDetail) => void;
}

/** P-05 — Descartar o resolver alerta. */
export default function AlertStatusDialog({ alert, action, onClose, onSaved }: Props) {
  // Keeps the texts while the closing animation runs.
  const [shown, setShown] = useState<StatusAction>("resolve");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!action) return;
    setShown(action);
    setText("");
    setError(null);
  }, [action]);

  const { title, field, help } = TEXTS[shown];
  const short = text.trim().length < MIN_TEXT;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      onSaved(await earlyWarningService[shown](alert.id, text.trim()));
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
          La alerta se reabrirá si el riesgo vuelve a ALTO en este período.
          {shown === "dismiss" && " Solo se descartan alertas sin intervenciones."}
        </Alert>
        <TextField
          required
          fullWidth
          multiline
          minRows={3}
          margin="normal"
          label={field}
          value={text}
          onChange={(e) => setText(e.target.value)}
          error={text.length > 0 && short}
          helperText={`${help} Mínimo ${MIN_TEXT} caracteres.`}
          inputProps={{ maxLength: 500 }}
        />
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
          disabled={saving || short}
        >
          {saving ? "Guardando…" : title}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

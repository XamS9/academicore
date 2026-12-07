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
  type InterventionType,
  type RiskAlert,
  type RiskAlertDetail,
} from "../../services/early-warning.service";
import AlertContext from "./AlertContext";
import { INTERVENTION_LABELS } from "./format";

const MIN_NOTES = 10;

function today(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

interface Props {
  alert: RiskAlert;
  open: boolean;
  onClose: () => void;
  onSaved: (alert: RiskAlertDetail) => void;
}

/** P-04 — Registrar intervención. */
export default function InterventionDialog({ alert, open, onClose, onSaved }: Props) {
  const [type, setType] = useState<InterventionType | "">("");
  const [performedOn, setPerformedOn] = useState(today);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setType("");
    setPerformedOn(today());
    setNotes("");
    setError(null);
  }, [open]);

  const future = performedOn > today();
  const short = notes.trim().length < MIN_NOTES;

  const save = async () => {
    if (!type) return;
    setSaving(true);
    setError(null);
    try {
      onSaved(
        await earlyWarningService.createIntervention(alert.id, { type, performedOn, notes: notes.trim() }),
      );
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo registrar la intervención. Intente de nuevo."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="intervention-title">
      <DialogTitle id="intervention-title">Registrar intervención</DialogTitle>
      <DialogContent>
        <AlertContext alert={alert} />
        <TextField
          select
          required
          fullWidth
          margin="normal"
          label="Tipo de intervención"
          value={type}
          onChange={(e) => setType(e.target.value as InterventionType)}
        >
          {Object.entries(INTERVENTION_LABELS).map(([value, label]) => (
            <MenuItem key={value} value={value}>
              {label}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          required
          fullWidth
          margin="normal"
          type="date"
          label="Fecha"
          value={performedOn}
          onChange={(e) => setPerformedOn(e.target.value)}
          error={future}
          helperText={future ? "La fecha no puede ser futura" : " "}
          InputLabelProps={{ shrink: true }}
          inputProps={{ max: today() }}
        />
        <TextField
          required
          fullWidth
          multiline
          minRows={3}
          label="Notas"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          error={notes.length > 0 && short}
          helperText={`Qué se hizo y qué se acordó. Mínimo ${MIN_NOTES} caracteres.`}
          inputProps={{ maxLength: 1000 }}
        />
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancelar
        </Button>
        <Button
          variant="contained"
          onClick={save}
          disabled={saving || !type || !performedOn || future || short}
        >
          {saving ? "Guardando…" : "Registrar intervención"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

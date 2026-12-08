import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import FormLabel from "@mui/material/FormLabel";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import AddIcon from "@mui/icons-material/Add";
import { getApiErrorMessage } from "../../services/api";
import {
  earlyWarningService,
  type Intervention,
  type Participant,
  type Responsible,
  type RiskAlert,
  type RiskAlertDetail,
} from "../../services/early-warning.service";
import AlertContext from "./AlertContext";
import { formatDate, PARTICIPANT_LABELS, RESPONSIBLE_LABELS, todayIso } from "./format";
import { MIN_NOTE, useCatalogs } from "./useCatalogs";

interface CommitmentDraft {
  typeId: string;
  description: string;
  responsible: Responsible;
  dueOn: string;
}

interface Props {
  alert: RiskAlert;
  /** Earlier interventions of the alert, for «Seguimiento de». */
  previous: Intervention[];
  open: boolean;
  onClose: () => void;
  onSaved: (alert: RiskAlertDetail) => void;
}

/** Same rules as the API (interventionRequirements). */
const needsReferral = (type?: string, outcome?: string) => type === "REFERRAL" || outcome === "REFERRED";
const needsFollowUp = (outcome?: string) => outcome === "PLAN_AGREED" || outcome === "FOLLOW_UP_PENDING";

/** P-04 — Registrar intervención (estructurada, §5). */
export default function InterventionDialog({ alert, previous, open, onClose, onSaved }: Props) {
  const { items } = useCatalogs();
  const [typeId, setTypeId] = useState("");
  const [channelId, setChannelId] = useState("");
  const [outcomeId, setOutcomeId] = useState("");
  const [causeIds, setCauseIds] = useState<string[]>([]);
  const [referralTargetId, setReferralTargetId] = useState("");
  const [participants, setParticipants] = useState<Participant[]>(["STUDENT"]);
  const [duration, setDuration] = useState("");
  const [performedOn, setPerformedOn] = useState(todayIso);
  const [nextFollowUpOn, setNextFollowUpOn] = useState("");
  const [parentId, setParentId] = useState("");
  const [notes, setNotes] = useState("");
  const [commitments, setCommitments] = useState<CommitmentDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTypeId("");
    setChannelId("");
    setOutcomeId("");
    setCauseIds([]);
    setReferralTargetId("");
    setParticipants(["STUDENT"]);
    setDuration("");
    setPerformedOn(todayIso());
    setNextFollowUpOn("");
    setParentId(previous[0]?.id ?? "");
    setNotes("");
    setCommitments([]);
    setError(null);
  }, [open, previous]);

  const types = items("INTERVENTION_TYPE");
  const outcomes = items("INTERVENTION_OUTCOME");
  const channels = items("INTERVENTION_CHANNEL");
  const causes = items("CAUSE_CATEGORY");
  const targets = items("REFERRAL_TARGET");
  const commitmentTypes = items("COMMITMENT_TYPE");
  const type = types.find((t) => t.id === typeId);
  const outcome = outcomes.find((o) => o.id === outcomeId);
  const chosen = [type, outcome, channels.find((c) => c.id === channelId), targets.find((t) => t.id === referralTargetId), ...causes.filter((c) => causeIds.includes(c.id))];
  const noteRequiredBy = chosen.find((i) => i?.requiresNote);

  const future = performedOn > todayIso();
  const referral = needsReferral(type?.code, outcome?.code);
  const followUp = needsFollowUp(outcome?.code);
  const isFollowUp = type?.code === "FOLLOW_UP" && previous.length > 0;
  const problems = [
    !typeId && "Elija el tipo",
    !outcomeId && "Elija el resultado",
    future && "La fecha no puede ser futura",
    referral && !referralTargetId && "Indique a dónde se refirió",
    followUp && !nextFollowUpOn && "Indique el próximo seguimiento",
    followUp && nextFollowUpOn && nextFollowUpOn < performedOn && "El seguimiento no puede ser anterior a la intervención",
    isFollowUp && !parentId && "Indique a qué intervención da seguimiento",
    noteRequiredBy && notes.trim().length < MIN_NOTE && `«${noteRequiredBy.label}» requiere notas de al menos ${MIN_NOTE} caracteres`,
    commitments.some((c) => !c.typeId || !c.dueOn) && "Complete los compromisos",
    commitments.some((c) => c.dueOn && c.dueOn < performedOn) && "Un compromiso no puede vencer antes de la intervención",
    commitments.some((c) => commitmentTypes.find((t) => t.id === c.typeId)?.requiresNote && c.description.trim().length < MIN_NOTE) &&
      "Un compromiso «Otro» requiere descripción",
  ].filter(Boolean) as string[];

  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  const setCommitment = (i: number, patch: Partial<CommitmentDraft>) =>
    setCommitments((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      onSaved(
        await earlyWarningService.createIntervention(alert.id, {
          typeId,
          outcomeId,
          channelId: channelId || null,
          causeIds,
          referralTargetId: referral ? referralTargetId : null,
          participants,
          durationMinutes: duration ? Number(duration) : null,
          nextFollowUpOn: nextFollowUpOn || null,
          parentInterventionId: isFollowUp ? parentId : null,
          performedOn,
          notes: notes.trim() || null,
          commitments: commitments.map((c) => ({ ...c, description: c.description.trim() || null })),
        }),
      );
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo registrar la intervención. Intente de nuevo."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="md" aria-labelledby="intervention-title">
      <DialogTitle id="intervention-title">Registrar intervención</DialogTitle>
      <DialogContent>
        <AlertContext alert={alert} />
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, columnGap: 2 }}>
          <TextField select required margin="normal" label="Tipo" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            {types.map((t) => <MenuItem key={t.id} value={t.id}>{t.label}</MenuItem>)}
          </TextField>
          <TextField select margin="normal" label="Canal" value={channelId} onChange={(e) => setChannelId(e.target.value)}>
            <MenuItem value="">Sin indicar</MenuItem>
            {channels.map((t) => <MenuItem key={t.id} value={t.id}>{t.label}</MenuItem>)}
          </TextField>
          <TextField
            required
            margin="normal"
            type="date"
            label="Fecha"
            value={performedOn}
            onChange={(e) => setPerformedOn(e.target.value)}
            error={future}
            helperText={future ? "La fecha no puede ser futura" : " "}
            InputLabelProps={{ shrink: true }}
            inputProps={{ max: todayIso() }}
          />
          <TextField
            margin="normal"
            type="number"
            label="Duración (minutos)"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            inputProps={{ min: 1, max: 600 }}
            helperText=" "
          />
          <TextField select required margin="normal" label="Resultado" value={outcomeId} onChange={(e) => setOutcomeId(e.target.value)}>
            {outcomes.map((t) => <MenuItem key={t.id} value={t.id}>{t.label}</MenuItem>)}
          </TextField>
          <TextField
            required={followUp}
            margin="normal"
            type="date"
            label="Próximo seguimiento"
            value={nextFollowUpOn}
            onChange={(e) => setNextFollowUpOn(e.target.value)}
            InputLabelProps={{ shrink: true }}
            helperText={followUp ? "Obligatorio con este resultado" : "Opcional"}
          />
          {referral && (
            <TextField select required margin="normal" label="Referido a" value={referralTargetId} onChange={(e) => setReferralTargetId(e.target.value)}>
              {targets.map((t) => <MenuItem key={t.id} value={t.id}>{t.label}</MenuItem>)}
            </TextField>
          )}
          {isFollowUp && (
            <TextField select required margin="normal" label="Seguimiento de" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              {previous.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {formatDate(p.performedOn)} · {p.type.label}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Box>

        <FormLabel component="legend" sx={{ mt: 1 }}>Causas identificadas</FormLabel>
        <FormGroup row>
          {causes.map((c) => (
            <FormControlLabel
              key={c.id}
              control={<Checkbox size="small" checked={causeIds.includes(c.id)} onChange={() => setCauseIds((l) => toggle(l, c.id))} />}
              label={c.label}
            />
          ))}
        </FormGroup>
        <FormLabel component="legend" sx={{ mt: 1 }}>Participantes</FormLabel>
        <FormGroup row>
          {(Object.keys(PARTICIPANT_LABELS) as Participant[]).map((p) => (
            <FormControlLabel
              key={p}
              control={<Checkbox size="small" checked={participants.includes(p)} onChange={() => setParticipants((l) => toggle(l, p))} />}
              label={PARTICIPANT_LABELS[p]}
            />
          ))}
        </FormGroup>

        <TextField
          required={!!noteRequiredBy}
          fullWidth
          multiline
          minRows={3}
          margin="normal"
          label={noteRequiredBy ? "Notas (obligatorias)" : "Notas"}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          helperText={noteRequiredBy ? `«${noteRequiredBy.label}» requiere al menos ${MIN_NOTE} caracteres.` : "Qué se hizo y qué se acordó."}
          inputProps={{ maxLength: 1000 }}
        />

        <Divider sx={{ my: 2 }} />
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Typography fontWeight={600}>Compromisos</Typography>
          <Button
            size="small"
            startIcon={<AddIcon />}
            disabled={commitments.length >= 10}
            onClick={() => setCommitments((cs) => [...cs, { typeId: "", description: "", responsible: "STUDENT", dueOn: "" }])}
          >
            Agregar compromiso
          </Button>
        </Box>
        {commitments.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            Sin compromisos. Agregue los acuerdos con fecha para darles seguimiento.
          </Typography>
        )}
        {commitments.map((c, i) => (
          <Box key={i} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "2fr 1.3fr 1.2fr 2fr auto" }, gap: 1, alignItems: "center", mt: 1 }}>
            <TextField select size="small" label="Compromiso" value={c.typeId} onChange={(e) => setCommitment(i, { typeId: e.target.value })}>
              {commitmentTypes.map((t) => <MenuItem key={t.id} value={t.id}>{t.label}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Responsable" value={c.responsible} onChange={(e) => setCommitment(i, { responsible: e.target.value as Responsible })}>
              {(Object.keys(RESPONSIBLE_LABELS) as Responsible[]).map((r) => <MenuItem key={r} value={r}>{RESPONSIBLE_LABELS[r]}</MenuItem>)}
            </TextField>
            <TextField size="small" type="date" label="Vence" value={c.dueOn} onChange={(e) => setCommitment(i, { dueOn: e.target.value })} InputLabelProps={{ shrink: true }} />
            <TextField size="small" label="Descripción" value={c.description} onChange={(e) => setCommitment(i, { description: e.target.value })} inputProps={{ maxLength: 300 }} />
            <IconButton aria-label="Quitar compromiso" onClick={() => setCommitments((cs) => cs.filter((_, j) => j !== i))}>
              <DeleteOutlineIcon />
            </IconButton>
          </Box>
        ))}

        {problems.length > 0 && (typeId || outcomeId) && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {problems.join(". ")}.
          </Alert>
        )}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancelar
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || problems.length > 0}>
          {saving ? "Guardando…" : "Registrar intervención"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

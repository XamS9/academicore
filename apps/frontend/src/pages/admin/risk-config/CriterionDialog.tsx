import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import type {
  CriterionConfig,
  IndicatorInfo,
  Operator,
  RiskConfigResponse,
  SeverityLevelConfig,
} from "../../../services/early-warning.service";

export const OPERATOR_LABELS: Record<Operator, string> = {
  GT: "mayor que",
  GTE: "mayor o igual que",
  LT: "menor que",
  LTE: "menor o igual que",
  EQ: "igual a",
};

/** «Faltas ≥ 3 en los últimos 14 días (solo Tareas)». */
export function conditionText(c: CriterionConfig, info: IndicatorInfo | undefined, types: { id: string; name: string }[]) {
  const unit = info?.unit === "%" ? " %" : "";
  const parts = [`${info?.label ?? c.indicator} ${OPERATOR_LABELS[c.operator]} ${c.threshold}${unit}`];
  if (c.windowDays) parts.push(`en los últimos ${c.windowDays} días`);
  if (c.evaluationTypeFilter.length > 0) {
    parts.push(`(solo ${c.evaluationTypeFilter.map((id) => types.find((t) => t.id === id)?.name ?? "?").join(", ")})`);
  }
  if (c.countLateAsAbsence) parts.push("· tardanza cuenta como falta");
  return parts.join(" ");
}

interface Props {
  open: boolean;
  criterion: CriterionConfig;
  isNew: boolean;
  meta: RiskConfigResponse;
  levels: SeverityLevelConfig[];
  /** Codes already used in the same scope. */
  taken: string[];
  onClose: () => void;
  onSave: (c: CriterionConfig) => void;
}

/** Same checks as the API (validateCriterion), shown before saving. */
function problems(c: CriterionConfig, info: IndicatorInfo | undefined, taken: string[]): string[] {
  return [
    !/^[A-Z0-9_]{2,40}$/.test(c.code) && "El código solo admite mayúsculas, números y _ (2 a 40)",
    taken.includes(c.code) && "Ese código ya existe en este ámbito",
    !c.name.trim() && "Falta el nombre",
    !Number.isFinite(c.threshold) && "El umbral no es un número",
    (!Number.isInteger(c.points) || c.points < 0 || c.points > 100) && "Los puntos deben ser un entero entre 0 y 100",
    c.windowDays !== null && (!Number.isInteger(c.windowDays) || c.windowDays < 1) && "La ventana debe ser un número entero de días",
    c.windowDays !== null && !info?.supportsWindow && "La ventana de días solo aplica a faltas y entregas",
    !c.factorText.trim() && "Falta el texto de la explicación",
  ].filter(Boolean) as string[];
}

export default function CriterionDialog({ open, criterion, isNew, meta, levels, taken, onClose, onSave }: Props) {
  const [c, setC] = useState(criterion);
  useEffect(() => {
    if (open) setC(criterion);
  }, [open, criterion]);
  const info = meta.indicators.find((i) => i.code === c.indicator);
  const set = (patch: Partial<CriterionConfig>) => setC((x) => ({ ...x, ...patch }));
  const errors = problems(c, info, taken);
  const overriding = c.careerId !== null && meta.config.criteria.some((g) => g.careerId === null && g.code === c.code);
  const career = meta.careers.find((x) => x.id === c.careerId);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" aria-labelledby="criterion-title">
      <DialogTitle id="criterion-title">
        {isNew ? (overriding ? "Personalizar criterio" : "Agregar criterio") : "Editar criterio"}
        {career && ` · ${career.code}`}
      </DialogTitle>
      <DialogContent>
        {c.isSystem && (
          <Alert severity="info" sx={{ mb: 1 }}>
            Criterio del sistema: siempre usa el indicador «Nota requerida». Puede cambiar los puntos, el nivel mínimo o
            desactivarlo.
          </Alert>
        )}
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 2fr" }, columnGap: 2 }}>
          <TextField
            margin="normal"
            label="Código"
            value={c.code}
            disabled={c.isSystem || overriding || !isNew}
            onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "") })}
            helperText={overriding ? "El mismo código que el criterio global" : "Mayúsculas, números y _"}
          />
          <TextField margin="normal" label="Nombre" value={c.name} onChange={(e) => set({ name: e.target.value })} inputProps={{ maxLength: 150 }} />
        </Box>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "2fr 1.4fr 1fr 1fr" }, columnGap: 2 }}>
          <TextField
            select
            margin="normal"
            label="Indicador"
            value={c.indicator}
            disabled={c.isSystem || overriding}
            onChange={(e) => {
              const next = meta.indicators.find((i) => i.code === e.target.value);
              set({
                indicator: e.target.value,
                windowDays: next?.supportsWindow ? c.windowDays : null,
                evaluationTypeFilter: next?.supportsTypeFilter ? c.evaluationTypeFilter : [],
                countLateAsAbsence: next?.supportsLateAsAbsence ? c.countLateAsAbsence : false,
              });
            }}
            helperText={info?.description}
          >
            {meta.indicators.map((i) => <MenuItem key={i.code} value={i.code}>{i.label}</MenuItem>)}
          </TextField>
          <TextField select margin="normal" label="Condición" value={c.operator} disabled={c.isSystem} onChange={(e) => set({ operator: e.target.value as Operator })}>
            {(Object.keys(OPERATOR_LABELS) as Operator[]).map((o) => <MenuItem key={o} value={o}>{OPERATOR_LABELS[o]}</MenuItem>)}
          </TextField>
          <TextField margin="normal" type="number" label={`Umbral${info?.unit ? ` (${info.unit})` : ""}`} value={c.threshold} disabled={c.isSystem} onChange={(e) => set({ threshold: Number(e.target.value) })} />
          <TextField margin="normal" type="number" label="Puntos" value={c.points} onChange={(e) => set({ points: Math.round(Number(e.target.value)) })} inputProps={{ min: 0, max: 100 }} />
        </Box>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, columnGap: 2 }}>
          <TextField
            select
            margin="normal"
            label="Nivel mínimo de gravedad"
            value={c.minSeverityCode ?? ""}
            onChange={(e) => set({ minSeverityCode: e.target.value || null })}
            helperText="Si se cumple, la gravedad será al menos este nivel aunque el índice sea menor."
          >
            <MenuItem value="">Ninguno</MenuItem>
            {levels.filter((l) => l.isActive).map((l) => <MenuItem key={l.code} value={l.code}>{l.name}</MenuItem>)}
          </TextField>
          {info?.supportsWindow && (
            <TextField
              margin="normal"
              type="number"
              label="Ventana (días)"
              value={c.windowDays ?? ""}
              onChange={(e) => set({ windowDays: e.target.value === "" ? null : Math.round(Number(e.target.value)) })}
              helperText="Vacío = todo el período. Cuenta solo lo ocurrido en los últimos N días."
            />
          )}
          {info?.supportsTypeFilter && (
            <TextField
              select
              margin="normal"
              label="Tipos de evaluación"
              value={c.evaluationTypeFilter}
              SelectProps={{
                multiple: true,
                renderValue: (v) => ((v as string[]).length === 0 ? "Todos" : (v as string[]).map((id) => meta.evaluationTypes.find((t) => t.id === id)?.name).join(", ")),
              }}
              onChange={(e) => set({ evaluationTypeFilter: e.target.value as unknown as string[] })}
              helperText="Vacío = todos los tipos."
            >
              {meta.evaluationTypes.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  <Checkbox size="small" checked={c.evaluationTypeFilter.includes(t.id)} />
                  <ListItemText primary={t.name} />
                </MenuItem>
              ))}
            </TextField>
          )}
        </Box>
        <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
          <FormControlLabel
            control={<Checkbox checked={c.forcesAlert} onChange={(e) => set({ forcesAlert: e.target.checked })} />}
            label="Abre alerta aunque aún no haya evidencia mínima"
          />
          {info?.supportsLateAsAbsence && (
            <FormControlLabel
              control={<Checkbox checked={c.countLateAsAbsence} onChange={(e) => set({ countLateAsAbsence: e.target.checked })} />}
              label="Contar tardanzas como falta"
            />
          )}
          <FormControlLabel control={<Checkbox checked={c.isActive} onChange={(e) => set({ isActive: e.target.checked })} />} label="Activo" />
        </Box>
        <TextField
          fullWidth
          margin="normal"
          label="Texto de la explicación"
          value={c.factorText}
          onChange={(e) => set({ factorText: e.target.value })}
          inputProps={{ maxLength: 200 }}
          helperText="Lo que lee el docente y el coordinador. Puede usar {value}, {threshold} y {window}."
        />
        <Typography variant="caption" color="text.secondary">
          Vista previa: {c.factorText.split("{value}").join("X").split("{threshold}").join(String(c.threshold)).split("{window}").join(c.windowDays ? `${c.windowDays} días` : "el período")}
        </Typography>
        {errors.length > 0 && <Alert severity="warning" sx={{ mt: 2 }}>{errors.join(". ")}.</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="contained" disabled={errors.length > 0} onClick={() => onSave({ ...c, name: c.name.trim(), factorText: c.factorText.trim() })}>
          Aplicar al borrador
        </Button>
      </DialogActions>
    </Dialog>
  );
}

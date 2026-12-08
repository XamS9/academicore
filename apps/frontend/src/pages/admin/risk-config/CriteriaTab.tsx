import { useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Switch from "@mui/material/Switch";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import type { CriterionConfig } from "../../../services/early-warning.service";
import CriterionDialog, { conditionText } from "./CriterionDialog";
import type { TabProps } from "./RiskConfiguration";

type Row = { criterion: CriterionConfig; index: number; inherited: boolean };

/**
 * P-06 «Criterios». Global criteria apply to every career; a career can override one
 * (same code) or add its own. Under the band rule only the criterion with most
 * points of each indicator counts toward the index.
 */
export default function CriteriaTab({ draft, setDraft, meta, readOnly }: TabProps) {
  const [scope, setScope] = useState<string>("");
  const [editing, setEditing] = useState<{ criterion: CriterionConfig; index: number | null } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const criteria = draft.criteria;
  const careerId = scope || null;
  const career = meta.careers.find((c) => c.id === scope);
  const indicator = (code: string) => meta.indicators.find((i) => i.code === code);

  const rows: Row[] = (() => {
    const own = criteria.map((criterion, index) => ({ criterion, index })).filter((r) => r.criterion.careerId === careerId);
    if (!careerId) return own.map((r) => ({ ...r, inherited: false }));
    const overridden = new Set(own.map((r) => r.criterion.code));
    const inherited = criteria
      .map((criterion, index) => ({ criterion, index }))
      .filter((r) => r.criterion.careerId === null && !overridden.has(r.criterion.code))
      .map((r) => ({ ...r, inherited: true }));
    return [...own.map((r) => ({ ...r, inherited: false })), ...inherited];
  })().sort(
    (a, b) =>
      a.criterion.indicator.localeCompare(b.criterion.indicator) ||
      b.criterion.points - a.criterion.points ||
      a.criterion.code.localeCompare(b.criterion.code),
  );

  const replace = (index: number, c: CriterionConfig) => setDraft({ ...draft, criteria: criteria.map((x, i) => (i === index ? c : x)) });
  const remove = (index: number) => setDraft({ ...draft, criteria: criteria.filter((_, i) => i !== index) });
  const add = (c: CriterionConfig) => setDraft({ ...draft, criteria: [...criteria, c] });
  const override = (c: CriterionConfig) => {
    const { id: _id, ...copy } = c;
    setEditing({ criterion: { ...copy, careerId, isSystem: false }, index: null });
  };

  const restore = () => {
    if (careerId) {
      setDraft({ ...draft, criteria: criteria.filter((c) => c.careerId !== careerId) });
    } else {
      // Defaults replace the global criteria; rows with the same code keep their id.
      const byCode = new Map(criteria.filter((c) => c.careerId === null).map((c) => [c.code, c.id]));
      const defaults = meta.defaults.criteria.map((d) => ({ ...d, id: byCode.get(d.code) }));
      setDraft({ ...draft, criteria: [...defaults, ...criteria.filter((c) => c.careerId !== null)] });
    }
    setConfirmRestore(false);
  };

  const levelName = (code: string | null) => draft.levels.find((l) => l.code === code)?.name ?? code;
  const blank: CriterionConfig = {
    code: "",
    name: "",
    indicator: "AVG",
    operator: "LT",
    threshold: 60,
    points: 10,
    minSeverityCode: null,
    forcesAlert: false,
    windowDays: null,
    evaluationTypeFilter: [],
    countLateAsAbsence: false,
    factorText: "{value} (umbral {threshold})",
    careerId,
    isActive: true,
    isSystem: false,
  };

  return (
    <Box>
      <Box sx={{ display: "flex", gap: 2, alignItems: "center", flexWrap: "wrap", mb: 2 }}>
        <TextField select size="small" SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} label="Ámbito" value={scope} onChange={(e) => setScope(e.target.value)} sx={{ minWidth: 280 }}>
          <MenuItem value="">Global (todas las carreras)</MenuItem>
          {meta.careers.map((c) => <MenuItem key={c.id} value={c.id}>{c.code} — {c.name}</MenuItem>)}
        </TextField>
        {!readOnly && (
          <>
            <Button startIcon={<AddIcon />} variant="outlined" size="small" onClick={() => setEditing({ criterion: blank, index: null })}>
              Agregar criterio
            </Button>
            <Button size="small" onClick={() => setConfirmRestore(true)}>Restaurar valores por defecto</Button>
          </>
        )}
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: 820 }}>
        El índice de riesgo es la suma de los puntos de los criterios que se cumplen, con un máximo de 100. De los criterios
        de un mismo indicador (y de los de asistencia entre sí, y de entregas entre sí) solo suma el de más puntos; los demás
        se muestran en la explicación. Un nivel mínimo sube la gravedad aunque el índice sea bajo.
        {careerId && " Los criterios marcados «Global» se heredan; personalícelos para cambiar su efecto solo en esta carrera."}
      </Typography>

      <TableContainer component={Paper} variant="outlined" sx={{ width: 0, minWidth: "100%" }}>
        <Table size="small" aria-label="Criterios de riesgo">
          <TableHead>
            <TableRow>
              {["Activo", "Criterio", "Condición", "Puntos", "Nivel mínimo", "Abre alerta", ""].map((h) => (
                <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map(({ criterion: c, index, inherited }) => (
              <TableRow key={`${index}-${c.code}`} sx={{ opacity: c.isActive ? 1 : 0.55 }}>
                <TableCell>
                  <Switch
                    size="small"
                    checked={c.isActive}
                    disabled={readOnly || inherited}
                    onChange={(e) => replace(index, { ...c, isActive: e.target.checked })}
                    inputProps={{ "aria-label": `Activar ${c.name}` }}
                  />
                </TableCell>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>{c.name}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {c.code}
                    {c.isSystem && " · del sistema"}
                  </Typography>
                  {careerId && (
                    <Chip size="small" sx={{ ml: 1 }} label={inherited ? "Global" : c.careerId ? "Personalizado" : "Global"} variant={inherited ? "outlined" : "filled"} />
                  )}
                </TableCell>
                <TableCell>{conditionText(c, indicator(c.indicator), meta.evaluationTypes)}</TableCell>
                <TableCell>{c.points}</TableCell>
                <TableCell>{c.minSeverityCode ? levelName(c.minSeverityCode) : "—"}</TableCell>
                <TableCell>{c.forcesAlert ? "Sí, aun sin evidencia" : "—"}</TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  {!readOnly &&
                    (inherited ? (
                      <Button size="small" onClick={() => override(c)}>Personalizar</Button>
                    ) : (
                      <>
                        <IconButton size="small" aria-label={`Editar ${c.name}`} onClick={() => setEditing({ criterion: c, index })}>
                          <EditOutlinedIcon fontSize="small" />
                        </IconButton>
                        <Tooltip title={c.isSystem ? "El criterio del sistema no se puede eliminar; puede desactivarse" : c.careerId ? "Quitar personalización" : "Eliminar"}>
                          <span>
                            <IconButton size="small" aria-label={`Eliminar ${c.name}`} disabled={c.isSystem} onClick={() => remove(index)}>
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      </>
                    ))}
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} align="center" sx={{ py: 4 }}>Sin criterios en este ámbito.</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {!readOnly && <Alert severity="info" sx={{ mt: 2 }}>Los cambios se aplican al pulsar «Guardar cambios». Pruébelos antes en «Simulación».</Alert>}

      <CriterionDialog
        open={editing !== null}
        criterion={editing?.criterion ?? blank}
        isNew={editing?.index === null}
        meta={meta}
        levels={draft.levels}
        taken={criteria.filter((c, i) => c.careerId === (editing?.criterion.careerId ?? null) && i !== editing?.index).map((c) => c.code)}
        onClose={() => setEditing(null)}
        onSave={(c) => {
          if (editing?.index === null || editing?.index === undefined) add(c);
          else replace(editing.index, c);
          setEditing(null);
        }}
      />

      <Dialog open={confirmRestore} onClose={() => setConfirmRestore(false)} aria-labelledby="restore-title">
        <DialogTitle id="restore-title">¿Restaurar valores por defecto?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {careerId
              ? `Se quitarán todas las personalizaciones de ${career?.name}; volverá a usar los criterios globales.`
              : "Los criterios globales volverán a los valores por defecto. Las personalizaciones por carrera se conservan."}{" "}
            El cambio queda en el borrador hasta que pulse «Guardar cambios».
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmRestore(false)}>Cancelar</Button>
          <Button variant="contained" onClick={restore}>Restaurar</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

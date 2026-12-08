import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import SeverityChip from "../../../components/early-warning/SeverityChip";
import type { SeverityLevelConfig } from "../../../services/early-warning.service";
import type { TabProps } from "./RiskConfiguration";

/** Same checks as the API (validateLevels). */
export function levelProblems(levels: SeverityLevelConfig[]): string[] {
  const errors: string[] = [];
  const active = levels.filter((l) => l.isActive).sort((a, b) => a.minIndex - b.minIndex);
  if (active.length === 0) return ["Debe haber al menos un nivel activo"];
  if (active[0].minIndex !== 0) errors.push("La primera banda debe empezar en 0");
  for (let i = 1; i < active.length; i++) {
    if (active[i].minIndex === active[i - 1].minIndex) errors.push(`${active[i - 1].name} y ${active[i].name} empiezan en el mismo valor`);
    if (active[i].rank <= active[i - 1].rank) errors.push(`${active[i].name} empieza más arriba que ${active[i - 1].name}, así que debe ser más grave`);
  }
  if (!active.some((l) => l.opensAlert)) errors.push("Al menos un nivel activo debe abrir alertas");
  if (!active[active.length - 1].opensAlert) errors.push(`El nivel más grave (${active[active.length - 1].name}) debe abrir alertas`);
  for (const l of levels) {
    if (l.opensAlert && l.autoResolves) errors.push(`${l.name}: un nivel que abre alertas no puede resolverlas automáticamente`);
  }
  return errors;
}

/**
 * P-06 «Niveles de gravedad». Each level is a band of the index (or of the probability
 * × 100 under a model). Levels are never deleted, only deactivated, because past
 * assessments point to them.
 */
export default function LevelsTab({ draft, setDraft, meta, readOnly }: TabProps) {
  const levels = [...draft.levels].sort((a, b) => a.minIndex - b.minIndex);
  const active = levels.filter((l) => l.isActive);
  const set = (code: string, patch: Partial<SeverityLevelConfig>) =>
    setDraft({ ...draft, levels: draft.levels.map((l) => (l.code === code ? { ...l, ...patch } : l)) });
  const errors = levelProblems(draft.levels);

  const restore = () => {
    const byCode = new Map(draft.levels.map((l) => [l.code, l.id]));
    // Levels outside the defaults are deactivated, not removed.
    const extra = draft.levels.filter((l) => !meta.defaults.levels.some((d) => d.code === l.code)).map((l) => ({ ...l, isActive: false }));
    setDraft({ ...draft, levels: [...meta.defaults.levels.map((d) => ({ ...d, id: byCode.get(d.code) })), ...extra] });
  };
  const add = () => {
    const maxRank = Math.max(...draft.levels.map((l) => l.rank));
    let n = draft.levels.length + 1;
    while (draft.levels.some((l) => l.code === `NIVEL_${n}`)) n++;
    setDraft({
      ...draft,
      levels: [
        ...draft.levels,
        {
          code: `NIVEL_${n}`, name: `Nivel ${n}`, color: "#455a64", rank: maxRank + 1, minIndex: 95, opensAlert: true,
          autoResolves: false, notifyTeacher: true, notifyCoordinators: true, responseDays: 1, isActive: false,
        },
      ],
    });
  };

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: 820 }}>
        Cada nivel empieza en un valor del índice (0–100) y llega hasta el inicio del siguiente. Los niveles que abren alertas
        avisan a quien indique y fijan un plazo de respuesta; al subir de nivel la alerta se escala y al bajar se
        desescala. Un nivel que resuelve automáticamente cierra la alerta cuando el estudiante vuelve a él.
      </Typography>

      {/* Band preview */}
      <Box sx={{ display: "flex", height: 28, borderRadius: 1, overflow: "hidden", mb: 2, maxWidth: 820 }} role="img" aria-label="Bandas de gravedad">
        {active.map((l, i) => {
          const end = active[i + 1]?.minIndex ?? 100;
          return (
            <Box key={l.code} sx={{ width: `${Math.max(0, end - l.minIndex)}%`, bgcolor: l.color, color: "#fff", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center", whiteSpace: "nowrap", overflow: "hidden" }}>
              {l.name} {l.minIndex}–{end}
            </Box>
          );
        })}
      </Box>

      <TableContainer component={Paper} variant="outlined" sx={{ width: 0, minWidth: "100%" }}>
        <Table size="small" aria-label="Niveles de gravedad">
          <TableHead>
            <TableRow>
              {["Nivel", "Nombre", "Color", "Rango", "Desde", "Abre alerta", "Resuelve sola", "Avisa al docente", "Avisa a coordinación", "Responder en (días)", "Activo"].map((h) => (
                <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {levels.map((l) => (
              <TableRow key={l.code} sx={{ opacity: l.isActive ? 1 : 0.55 }}>
                <TableCell><SeverityChip severity={l} /></TableCell>
                <TableCell>
                  <TextField size="small" value={l.name} disabled={readOnly} onChange={(e) => set(l.code, { name: e.target.value })} inputProps={{ maxLength: 60, "aria-label": `Nombre de ${l.code}` }} sx={{ width: 130 }} />
                </TableCell>
                <TableCell>
                  <input type="color" value={l.color} disabled={readOnly} onChange={(e) => set(l.code, { color: e.target.value })} aria-label={`Color de ${l.name}`} />
                </TableCell>
                <TableCell>
                  <TextField size="small" type="number" value={l.rank} disabled={readOnly} onChange={(e) => set(l.code, { rank: Math.round(Number(e.target.value)) })} inputProps={{ min: 1, max: 99, "aria-label": `Rango de ${l.name}` }} sx={{ width: 70 }} />
                </TableCell>
                <TableCell>
                  <TextField size="small" type="number" value={l.minIndex} disabled={readOnly} onChange={(e) => set(l.code, { minIndex: Number(e.target.value) })} inputProps={{ min: 0, max: 100, "aria-label": `Inicio de ${l.name}` }} sx={{ width: 80 }} />
                </TableCell>
                {(["opensAlert", "autoResolves", "notifyTeacher", "notifyCoordinators"] as const).map((k) => (
                  <TableCell key={k} align="center">
                    <Checkbox
                      size="small"
                      checked={l[k]}
                      disabled={readOnly || ((k === "notifyTeacher" || k === "notifyCoordinators") && !l.opensAlert)}
                      onChange={(e) =>
                        set(l.code, {
                          [k]: e.target.checked,
                          ...(k === "opensAlert" && e.target.checked ? { autoResolves: false, responseDays: l.responseDays ?? 5 } : {}),
                          ...(k === "opensAlert" && !e.target.checked ? { notifyTeacher: false, notifyCoordinators: false, responseDays: null } : {}),
                          ...(k === "autoResolves" && e.target.checked ? { opensAlert: false } : {}),
                        })
                      }
                      inputProps={{ "aria-label": `${k} ${l.name}` }}
                    />
                  </TableCell>
                ))}
                <TableCell>
                  <TextField
                    size="small"
                    type="number"
                    value={l.responseDays ?? ""}
                    disabled={readOnly || !l.opensAlert}
                    onChange={(e) => set(l.code, { responseDays: e.target.value === "" ? null : Math.max(1, Math.round(Number(e.target.value))) })}
                    inputProps={{ min: 1, max: 365, "aria-label": `Días para responder ${l.name}` }}
                    sx={{ width: 80 }}
                  />
                </TableCell>
                <TableCell>
                  <Checkbox size="small" checked={l.isActive} disabled={readOnly} onChange={(e) => set(l.code, { isActive: e.target.checked })} inputProps={{ "aria-label": `Activar ${l.name}` }} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {errors.length > 0 && <Alert severity="warning" sx={{ mt: 2 }}>{errors.join(". ")}.</Alert>}
      {!readOnly && (
        <Box sx={{ display: "flex", gap: 1, mt: 2 }}>
          <Button size="small" startIcon={<AddIcon />} onClick={add}>Agregar nivel</Button>
          <Button size="small" onClick={restore}>Restaurar valores por defecto</Button>
        </Box>
      )}
    </Box>
  );
}

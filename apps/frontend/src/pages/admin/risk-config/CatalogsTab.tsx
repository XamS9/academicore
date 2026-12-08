import { useCallback, useEffect, useState } from "react";
import Accordion from "@mui/material/Accordion";
import AccordionDetails from "@mui/material/AccordionDetails";
import AccordionSummary from "@mui/material/AccordionSummary";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import Switch from "@mui/material/Switch";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { invalidateCatalogs } from "../../../components/early-warning/useCatalogs";
import { getApiErrorMessage } from "../../../services/api";
import {
  earlyWarningService,
  type CatalogItem,
  type CatalogName,
  type Catalogs,
} from "../../../services/early-warning.service";

/**
 * P-06 «Catálogos»: the lists the coordinator picks from (intervention types,
 * outcomes, causes, reasons…). Changes apply at once (they are not part of the
 * configuration draft) and are audited. System items and items in use cannot be
 * deleted; deactivate them instead.
 */
export default function CatalogsTab({ readOnly }: { readOnly: boolean }) {
  const [data, setData] = useState<Catalogs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<Record<string, { label: string; code: string; requiresNote: boolean }>>({});

  const load = useCallback(() => {
    earlyWarningService
      .listCatalogs(true)
      .then(setData)
      .catch((err) => setError(getApiErrorMessage(err, "No se pudieron cargar los catálogos.")));
  }, []);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      invalidateCatalogs();
      load();
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo guardar el cambio."));
    }
  };
  const update = (item: CatalogItem, patch: Partial<CatalogItem>) => act(() => earlyWarningService.updateCatalogItem(item.id, patch));
  const create = (catalog: CatalogName) => {
    const form = adding[catalog];
    if (!form) return;
    void act(async () => {
      await earlyWarningService.createCatalogItem({ catalog, code: form.code, label: form.label.trim(), requiresNote: form.requiresNote });
      setAdding((a) => ({ ...a, [catalog]: { label: "", code: "", requiresNote: false } }));
    });
  };
  const codeFrom = (label: string) =>
    label.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);

  if (!data) return error ? <Alert severity="error">{error}</Alert> : <CircularProgress aria-label="Cargando catálogos" />;

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: 820 }}>
        Opciones que el coordinador elige al registrar intervenciones y al cerrar alertas. Los cambios se guardan al momento.
        Los valores del sistema y los que ya se usaron no se pueden eliminar: desactívelos. «Requiere nota» obliga a escribir
        una explicación al elegirlo.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {data.catalogs.map((cat) => {
        const form = adding[cat.catalog] ?? { label: "", code: "", requiresNote: false };
        return (
          <Accordion key={cat.catalog} disableGutters variant="outlined">
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Typography fontWeight={600}>{cat.label}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                ({cat.items.filter((i) => i.isActive).length} activos)
              </Typography>
            </AccordionSummary>
            <AccordionDetails>
              <Table size="small" aria-label={cat.label}>
                <TableHead>
                  <TableRow>
                    <TableCell>Etiqueta</TableCell>
                    <TableCell>Código</TableCell>
                    <TableCell>Requiere nota</TableCell>
                    <TableCell>Activo</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {cat.items.map((i) => (
                    <TableRow key={i.id} sx={{ opacity: i.isActive ? 1 : 0.55 }}>
                      <TableCell>
                        <TextField
                          size="small"
                          defaultValue={i.label}
                          disabled={readOnly}
                          onBlur={(e) => e.target.value.trim() !== i.label && e.target.value.trim().length >= 2 && update(i, { label: e.target.value.trim() })}
                          inputProps={{ maxLength: 120, "aria-label": `Etiqueta de ${i.code}` }}
                          sx={{ minWidth: 240 }}
                        />
                      </TableCell>
                      <TableCell>
                        <Typography variant="caption">{i.code}{i.isSystem && " · sistema"}</Typography>
                      </TableCell>
                      <TableCell>
                        <Checkbox size="small" checked={i.requiresNote} disabled={readOnly} onChange={(e) => update(i, { requiresNote: e.target.checked })} inputProps={{ "aria-label": `Requiere nota ${i.label}` }} />
                      </TableCell>
                      <TableCell>
                        <Switch size="small" checked={i.isActive} disabled={readOnly} onChange={(e) => update(i, { isActive: e.target.checked })} inputProps={{ "aria-label": `Activar ${i.label}` }} />
                      </TableCell>
                      <TableCell>
                        {!readOnly && (
                          <Tooltip title={i.isSystem ? "Valor del sistema: desactívelo" : i.inUse ? "Ya se usó: desactívelo" : "Eliminar"}>
                            <span>
                              <IconButton size="small" aria-label={`Eliminar ${i.label}`} disabled={i.isSystem || i.inUse === true} onClick={() => act(() => earlyWarningService.deleteCatalogItem(i.id))}>
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!readOnly && (
                <Box sx={{ display: "flex", gap: 1, alignItems: "center", mt: 1.5, flexWrap: "wrap" }}>
                  <TextField
                    size="small"
                    label="Nueva opción"
                    value={form.label}
                    onChange={(e) => setAdding((a) => ({ ...a, [cat.catalog]: { ...form, label: e.target.value, code: codeFrom(e.target.value) } }))}
                    inputProps={{ maxLength: 120 }}
                    sx={{ minWidth: 240 }}
                  />
                  <TextField
                    size="small"
                    label="Código"
                    value={form.code}
                    onChange={(e) => setAdding((a) => ({ ...a, [cat.catalog]: { ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "") } }))}
                    inputProps={{ maxLength: 40 }}
                  />
                  <Box component="label" sx={{ display: "flex", alignItems: "center" }}>
                    <Checkbox size="small" checked={form.requiresNote} onChange={(e) => setAdding((a) => ({ ...a, [cat.catalog]: { ...form, requiresNote: e.target.checked } }))} />
                    <Typography variant="body2">Requiere nota</Typography>
                  </Box>
                  <Button size="small" variant="outlined" disabled={form.label.trim().length < 2 || form.code.length < 2} onClick={() => create(cat.catalog)}>
                    Agregar
                  </Button>
                </Box>
              )}
            </AccordionDetails>
          </Accordion>
        );
      })}
    </Box>
  );
}

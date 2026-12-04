import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Snackbar from "@mui/material/Snackbar";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { DataTable, type Column } from "../../components/ui/DataTable";
import { useToast } from "../../hooks/useToast";
import { getApiErrorMessage } from "../../services/api";
import { careersService } from "../../services/careers.service";
import {
  earlyWarningService,
  type CareerRef,
  type Coordinator,
  type CoordinatorList,
} from "../../services/early-warning.service";

/** P-08 — Coordinadores por carrera. */
export default function CoordinatorCareersPage() {
  const navigate = useNavigate();
  const { toast, showToast, clearToast } = useToast();
  const [list, setList] = useState<CoordinatorList | null>(null);
  const [careers, setCareers] = useState<CareerRef[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Coordinator | null>(null);
  const [selected, setSelected] = useState<CareerRef[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    earlyWarningService
      .listCoordinators()
      .then(setList)
      .catch((err) => setError(getApiErrorMessage(err, "No se pudieron cargar los coordinadores.")));
    careersService.getAll().then(setCareers).catch(() => {});
  }, []);

  const edit = (c: Coordinator) => {
    setEditing(c);
    setSelected(c.careers);
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      setList(await earlyWarningService.assignCareers(editing.id, selected.map((c) => c.id)));
      setEditing(null);
      showToast("Carreras asignadas.");
    } catch (err) {
      showToast(getApiErrorMessage(err, "No se pudieron asignar las carreras."), "error");
    } finally {
      setSaving(false);
    }
  };

  const columns: Column<Coordinator>[] = [
    { key: "name", label: "Coordinador", render: (c) => `${c.firstName} ${c.lastName}${c.isActive ? "" : " (inactivo)"}` },
    { key: "email", label: "Correo" },
    {
      key: "careers",
      label: "Carreras",
      render: (c) =>
        c.careers.length === 0 ? (
          <Typography variant="body2" color="text.secondary">Ninguna</Typography>
        ) : (
          <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
            {c.careers.map((x) => <Chip key={x.id} size="small" label={x.code} title={x.name} />)}
          </Box>
        ),
    },
    {
      key: "actions",
      label: "Acciones",
      render: (c) => <Button size="small" onClick={() => edit(c)}>Asignar carreras</Button>,
    },
  ];

  return (
    <Box>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, flexWrap: "wrap", mb: 3 }}>
        <Box>
          <Typography variant="h5" sx={{ mb: 0.5 }}>Coordinadores por carrera</Typography>
          <Typography variant="body2" color="text.secondary">
            Cada coordinador ve y atiende solo las alertas de los estudiantes de sus carreras.
          </Typography>
        </Box>
        <Button variant="outlined" onClick={() => navigate("/usuarios")}>Crear usuario coordinador</Button>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}
      {list && list.careersWithoutCoordinator.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {list.careersWithoutCoordinator.map((c) => (
            <div key={c.id}>La carrera {c.code} no tiene coordinador; sus alertas solo las verá el administrador.</div>
          ))}
        </Alert>
      )}
      {!error && (
        <DataTable columns={columns} rows={list?.coordinators ?? []} loading={list === null} getRowKey={(c) => c.id} />
      )}

      <Dialog open={editing !== null} onClose={saving ? undefined : () => setEditing(null)} fullWidth maxWidth="sm" aria-labelledby="careers-title">
        <DialogTitle id="careers-title">
          Carreras de {editing?.firstName} {editing?.lastName}
        </DialogTitle>
        <DialogContent>
          <Autocomplete
            multiple
            options={careers}
            value={selected}
            onChange={(_, value) => setSelected(value)}
            getOptionLabel={(c) => `${c.code} — ${c.name}`}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(params) => <TextField {...params} label="Carreras" margin="normal" />}
            noOptionsText="Sin carreras"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditing(null)} disabled={saving}>Cancelar</Button>
          <Button variant="contained" onClick={save} disabled={saving}>{saving ? "Guardando…" : "Asignar carreras"}</Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={!!toast} autoHideDuration={4000} onClose={clearToast}>
        <Alert severity={toast?.severity} onClose={clearToast}>{toast?.message}</Alert>
      </Snackbar>
    </Box>
  );
}

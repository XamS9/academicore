import { useCallback, useEffect, useMemo, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import { formatDate, todayIso } from "../../../components/early-warning/format";
import { getApiErrorMessage } from "../../../services/api";
import { attendanceService, type AttendanceStatus, type GroupAttendance } from "../../../services/attendance.service";

const STATUS: { value: AttendanceStatus; short: string; label: string }[] = [
  { value: "PRESENT", short: "P", label: "Presente" },
  { value: "ABSENT", short: "F", label: "Falta" },
  { value: "LATE", short: "T", label: "Tardanza" },
  { value: "EXCUSED", short: "J", label: "Justificada" },
];

/**
 * «Asistencia» of the teacher's group (FB-1). One session per date: the teacher marks
 * everyone (all present by default) or imports a CSV. Saving reevaluates the risk of
 * the students it changes.
 */
export default function GroupAttendancePanel({ groupId }: { groupId: string }) {
  const [data, setData] = useState<GroupAttendance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [date, setDate] = useState(todayIso);
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setError(null);
    attendanceService
      .getGroup(groupId)
      .then(setData)
      .catch((err) => setError(getApiErrorMessage(err, "No se pudo cargar la asistencia.")));
  }, [groupId]);
  useEffect(load, [load]);

  const session = useMemo(() => data?.sessions.find((s) => s.sessionDate === date) ?? null, [data, date]);
  useEffect(() => {
    if (!data) return;
    const recorded = new Map(session?.records.map((r) => [r.studentId, r.status]) ?? []);
    setMarks(Object.fromEntries(data.students.map((s) => [s.id, recorded.get(s.id) ?? "PRESENT"])));
  }, [data, session]);

  const save = async () => {
    if (!data) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await attendanceService.saveSession(groupId, date, data.students.map((s) => ({ studentId: s.id, status: marks[s.id] })));
      setMessage(`Asistencia del ${formatDate(date)} guardada. El riesgo de los estudiantes se está recalculando.`);
      load();
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo guardar la asistencia."));
    } finally {
      setSaving(false);
    }
  };

  const importFile = async (file: File) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const r = await attendanceService.importCsv(groupId, await file.text());
      setMessage(`Importadas ${r.records} marcas en ${r.sessions} sesiones.`);
      load();
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo importar el archivo."));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!session) return;
    setSaving(true);
    try {
      await attendanceService.deleteSession(session.id);
      setMessage(`Sesión del ${formatDate(date)} eliminada.`);
      load();
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo eliminar la sesión."));
    } finally {
      setSaving(false);
    }
  };

  if (!data) {
    return error ? (
      <Alert severity="error" action={<Button color="inherit" onClick={load}>Reintentar</Button>}>{error}</Alert>
    ) : (
      <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
        <CircularProgress aria-label="Cargando asistencia" />
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: 720 }}>
        Registre la asistencia por sesión. Las faltas justificadas no cuentan como falta. La asistencia alimenta la alerta
        temprana: varias faltas seguidas pueden abrir una alerta aunque todavía haya pocas notas.
      </Typography>
      {data.readOnly && <Alert severity="info" sx={{ mb: 2 }}>El período está cerrado; la asistencia es de solo lectura.</Alert>}
      {message && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Box sx={{ display: "flex", gap: 2, alignItems: "center", flexWrap: "wrap", mb: 2 }}>
        <TextField
          size="small"
          type="date"
          label="Fecha de la sesión"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          InputLabelProps={{ shrink: true }}
          inputProps={{ max: todayIso() }}
        />
        <TextField select size="small" label="Sesiones registradas" value={session ? date : ""} onChange={(e) => setDate(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="" disabled>{data.sessions.length} sesiones</MenuItem>
          {[...data.sessions].reverse().map((s) => (
            <MenuItem key={s.id} value={s.sessionDate}>{formatDate(s.sessionDate)}</MenuItem>
          ))}
        </TextField>
        {!data.readOnly && (
          <>
            <Button variant="outlined" size="small" onClick={() => setMarks((m) => Object.fromEntries(Object.keys(m).map((k) => [k, "PRESENT"])))}>
              Todos presentes
            </Button>
            <Button variant="outlined" size="small" component="label" startIcon={<UploadFileIcon />} disabled={saving}>
              Importar CSV
              <input
                hidden
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void importFile(f);
                }}
              />
            </Button>
          </>
        )}
      </Box>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
        CSV: una fila por estudiante y sesión con matrícula, fecha (AAAA-MM-DD) y estado (presente, falta, tardanza o
        justificada). Si una fila tiene un error no se importa nada.
      </Typography>

      <TableContainer component={Paper} variant="outlined" sx={{ width: 0, minWidth: "100%" }}>
        <Table size="small" aria-label={`Asistencia del ${formatDate(date)}`}>
          <TableHead>
            <TableRow>
              {["Estudiante", `Sesión del ${formatDate(date)}`, "Faltas", "% faltas", "Seguidas", "Tardanzas", "Justificadas"].map((h) => (
                <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {data.students.map((s) => (
              <TableRow key={s.id} hover>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>{s.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{s.studentCode}</Typography>
                </TableCell>
                <TableCell>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={marks[s.id] ?? "PRESENT"}
                    disabled={data.readOnly}
                    onChange={(_, v: AttendanceStatus | null) => v && setMarks((m) => ({ ...m, [s.id]: v }))}
                    aria-label={`Asistencia de ${s.name}`}
                  >
                    {STATUS.map((st) => (
                      <ToggleButton key={st.value} value={st.value} aria-label={st.label} title={st.label} sx={{ px: 1.25 }}>
                        {st.short}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                </TableCell>
                <TableCell>{s.absences}</TableCell>
                <TableCell>{s.absencePct === null ? "—" : `${Math.round(s.absencePct)} %`}</TableCell>
                <TableCell>{s.consecutiveAbsences}</TableCell>
                <TableCell>{s.late}</TableCell>
                <TableCell>{s.excused}</TableCell>
              </TableRow>
            ))}
            {data.students.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} align="center" sx={{ py: 5 }}>No hay estudiantes inscritos en este grupo.</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>

      {!data.readOnly && data.students.length > 0 && (
        <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end", mt: 2 }}>
          {session && <Button color="error" onClick={remove} disabled={saving}>Eliminar sesión</Button>}
          <Button variant="contained" onClick={save} disabled={saving || date > todayIso()}>
            {saving ? "Guardando…" : session ? "Actualizar asistencia" : "Guardar asistencia"}
          </Button>
        </Box>
      )}
    </Box>
  );
}

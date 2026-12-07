import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import MenuItem from "@mui/material/MenuItem";
import TablePagination from "@mui/material/TablePagination";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import RiskLevelChip from "../../components/early-warning/RiskLevelChip";
import {
  formatProbability,
  formatRequired,
  STATUS_LABELS,
} from "../../components/early-warning/format";
import { DataTable, type Column } from "../../components/ui/DataTable";
import { academicPeriodsService } from "../../services/academic-periods.service";
import { getApiErrorMessage } from "../../services/api";
import {
  earlyWarningService,
  type AlertList,
  type RiskAlert,
} from "../../services/early-warning.service";
import { useAuth } from "../../store/auth.context";

interface Filters {
  careerId: string;
  academicPeriodId: string;
  level: string;
  status: string;
  search: string;
}

const DEFAULT_FILTERS: Filters = { careerId: "", academicPeriodId: "", level: "", status: "ACTIVE", search: "" };
const DAY = 86_400_000;

function readFilters(key: string): Filters {
  try {
    return { ...DEFAULT_FILTERS, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return DEFAULT_FILTERS;
  }
}

const daysOpen = (a: RiskAlert) =>
  Math.max(0, Math.floor((new Date(a.resolvedAt ?? Date.now()).getTime() - new Date(a.openedAt).getTime()) / DAY));

/** P-02 — Bandeja de alertas. */
export default function RiskAlertsPage() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const storageKey = `sata_filters_${currentUser?.id}`;
  const [filters, setFilters] = useState<Filters>(() => readFilters(storageKey));
  const [search, setSearch] = useState(filters.search);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [list, setList] = useState<AlertList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [periods, setPeriods] = useState<{ id: string; name: string }[]>([]);

  const change = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(0);
  };

  useEffect(() => {
    academicPeriodsService.getAll().then(setPeriods).catch(() => {});
  }, []);

  useEffect(() => {
    if (search === filters.search) return;
    const timer = setTimeout(() => change({ search }), 350);
    return () => clearTimeout(timer);
  }, [search, filters.search]);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(filters));
    let current = true;
    setLoading(true);
    setError(null);
    const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== ""));
    earlyWarningService
      .listAlerts({ ...params, page: page + 1, pageSize })
      .then((r) => current && setList(r))
      .catch((err) => {
        if (!current) return;
        // A remembered career can stop being assigned to this coordinator.
        if (err?.response?.status === 403 && filters.careerId) change({ careerId: "" });
        else setError(getApiErrorMessage(err, "No se pudieron cargar las alertas. Intente de nuevo."));
      })
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [filters, page, pageSize, storageKey]);

  const columns: Column<RiskAlert>[] = [
    {
      key: "student",
      label: "Estudiante",
      render: (a) => (
        <>
          <Link
            component="button"
            variant="body2"
            fontWeight={600}
            textAlign="left"
            onClick={(e) => {
              e.stopPropagation();
              navigate(`/alertas-riesgo/${a.id}`);
            }}
          >
            {a.student.name}
          </Link>
          <Typography variant="caption" color="text.secondary" display="block">
            {a.student.code} · {a.student.career.code}
          </Typography>
        </>
      ),
    },
    {
      key: "subject",
      label: "Materia y grupo",
      render: (a) =>
        a.group && (
          <>
            <Typography variant="body2">{a.group.subject.name}</Typography>
            <Typography variant="caption" color="text.secondary">
              {a.group.subject.code} · Grupo {a.group.code} · {a.academicPeriod.name}
            </Typography>
          </>
        ),
    },
    { key: "level", label: "Nivel", render: (a) => <RiskLevelChip level={a.level} /> },
    { key: "probability", label: "Probabilidad", render: (a) => formatProbability(a.probability) },
    { key: "required", label: "Nota requerida", render: (a) => formatRequired(a.requiredAvgRemaining) },
    { key: "status", label: "Estado", render: (a) => STATUS_LABELS[a.status] },
    { key: "assignee", label: "Responsable", render: (a) => a.assignee?.name ?? "Sin asignar" },
    { key: "days", label: "Días abierta", render: (a) => daysOpen(a) },
  ];

  const noCareers = list !== null && list.careers.length === 0 && currentUser?.role === "COORDINATOR";

  return (
    <Box>
      <Typography variant="h5" sx={{ mb: 0.5 }}>
        Alertas de riesgo académico
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Materias que un estudiante va camino de reprobar, primero las de mayor riesgo.
        {currentUser?.role === "ADMIN" && " Como administrador puede consultarlas; las atiende el coordinador de la carrera."}
      </Typography>

      {noCareers ? (
        <Alert severity="warning">No tiene carreras asignadas. Pídalo al administrador.</Alert>
      ) : (
        <>
          <Box sx={{ display: "flex", gap: 2, mb: 2, flexWrap: "wrap" }}>
            <TextField size="small" label="Buscar por matrícula o nombre" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 250 }} inputProps={{ maxLength: 100 }} />
            <TextField select size="small" label="Carrera" value={list?.careers.some((c) => c.id === filters.careerId) ? filters.careerId : ""} onChange={(e) => change({ careerId: e.target.value })} sx={{ minWidth: 150 }}>
              <MenuItem value="">Todas</MenuItem>
              {list?.careers.map((c) => <MenuItem key={c.id} value={c.id}>{c.code} — {c.name}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Período" value={periods.some((p) => p.id === filters.academicPeriodId) ? filters.academicPeriodId : ""} onChange={(e) => change({ academicPeriodId: e.target.value })} sx={{ minWidth: 140 }}>
              <MenuItem value="">Todos</MenuItem>
              {periods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Nivel" value={filters.level} onChange={(e) => change({ level: e.target.value })} sx={{ minWidth: 120 }}>
              <MenuItem value="">Todos</MenuItem>
              <MenuItem value="HIGH">ALTO</MenuItem>
              <MenuItem value="MEDIUM">MEDIO</MenuItem>
              <MenuItem value="LOW">BAJO</MenuItem>
            </TextField>
            <TextField select size="small" label="Estado" value={filters.status} onChange={(e) => change({ status: e.target.value })} sx={{ minWidth: 160 }}>
              <MenuItem value="ACTIVE">Activas</MenuItem>
              <MenuItem value="ALL">Todas</MenuItem>
              {Object.entries(STATUS_LABELS).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
            </TextField>
          </Box>

          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          {!loading && !error && list?.total === 0 ? (
            <Alert severity="info">No hay alertas con estos filtros.</Alert>
          ) : (
            <>
              <DataTable
                columns={columns}
                rows={list?.items ?? []}
                loading={loading && list === null}
                getRowKey={(a) => a.id}
                onRowClick={(a) => navigate(`/alertas-riesgo/${a.id}`)}
              />
              <TablePagination
                component="div"
                count={list?.total ?? 0}
                page={page}
                onPageChange={(_, p) => setPage(p)}
                rowsPerPage={pageSize}
                onRowsPerPageChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(0);
                }}
                rowsPerPageOptions={[25, 50, 100]}
                labelRowsPerPage="Alertas por página"
                labelDisplayedRows={({ from, to, count }) => `${from}–${to} de ${count}`}
              />
            </>
          )}
        </>
      )}
    </Box>
  );
}

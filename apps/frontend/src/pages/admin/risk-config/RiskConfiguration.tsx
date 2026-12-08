import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import Typography from "@mui/material/Typography";
import { getApiErrorMessage } from "../../../services/api";
import {
  earlyWarningService,
  type ConfigDraft,
  type RiskConfigResponse,
} from "../../../services/early-warning.service";
import CatalogsTab from "./CatalogsTab";
import CriteriaTab from "./CriteriaTab";
import GeneralTab from "./GeneralTab";
import LevelsTab from "./LevelsTab";
import SimulationTab from "./SimulationTab";

const TABS = ["General", "Criterios", "Niveles de gravedad", "Simulación", "Catálogos"];

/** Strips server ids from nothing: ids are kept so the server updates rows in place. */
const clone = (c: ConfigDraft): ConfigDraft => JSON.parse(JSON.stringify(c));

export interface TabProps {
  draft: ConfigDraft;
  setDraft: (d: ConfigDraft) => void;
  meta: RiskConfigResponse;
  readOnly: boolean;
}

/**
 * P-06 — Configuración de la alerta temprana. Only the administrator edits; the
 * coordinator sees the same screens read-only. Every change of the draft is saved
 * as one new configuration version (audited) with «Guardar cambios».
 */
export default function RiskConfiguration({ readOnly }: { readOnly: boolean }) {
  const [meta, setMeta] = useState<RiskConfigResponse | null>(null);
  const [draft, setDraft] = useState<ConfigDraft | null>(null);
  const [tab, setTab] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await earlyWarningService.getConfig();
      setMeta(r);
      setDraft(clone(r.config));
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo cargar la configuración."));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (!meta || !draft) {
    return error ? (
      <Alert severity="error">{error}</Alert>
    ) : (
      <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
        <CircularProgress aria-label="Cargando configuración" />
      </Box>
    );
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(meta.config);

  /** Saves the draft; with a period, also reevaluates it (CE2). */
  const save = async (reassessPeriodId?: string) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const r = await earlyWarningService.saveConfig(draft, reassessPeriodId);
      setMessage(
        `Configuración v${r.version.version} guardada.` +
          (r.job ? ` Reevaluando ${r.job.total} inscripciones del período en segundo plano.` : ""),
      );
      await load();
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo guardar la configuración."));
    } finally {
      setSaving(false);
    }
  };

  const props: TabProps = { draft, setDraft, meta, readOnly };

  return (
    <Box>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 2, flexWrap: "wrap", mb: 1 }}>
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Alerta temprana</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 720 }}>
            Qué cuenta como riesgo, cuánto pesa cada señal y qué hace cada nivel de gravedad. Configuración vigente: v
            {meta.version.version} · {new Date(meta.version.createdAt).toLocaleString("es-MX")} · {meta.version.createdBy}.{" "}
            <RouterLink to="/alertas-riesgo/ayuda">Cómo se calcula</RouterLink>
          </Typography>
        </Box>
        {readOnly ? (
          <Chip label="Solo lectura" />
        ) : (
          <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
            {dirty && <Typography variant="caption" color="warning.main">Cambios sin guardar</Typography>}
            <Button disabled={!dirty || saving} onClick={() => setDraft(clone(meta.config))}>Descartar</Button>
            <Button variant="contained" disabled={!dirty || saving} onClick={() => save()}>
              {saving ? "Guardando…" : "Guardar cambios"}
            </Button>
          </Box>
        )}
      </Box>
      {error && (
        <Alert severity="error" sx={{ my: 1, whiteSpace: "pre-line" }} onClose={() => setError(null)}>
          {error.split(". ").join(".\n")}
        </Alert>
      )}
      {message && <Alert severity="success" sx={{ my: 1 }} onClose={() => setMessage(null)}>{message}</Alert>}

      <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 2 }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile aria-label="Secciones de la configuración">
          {TABS.map((t) => <Tab key={t} label={t} />)}
        </Tabs>
      </Box>
      {tab === 0 && <GeneralTab {...props} />}
      {tab === 1 && <CriteriaTab {...props} />}
      {tab === 2 && <LevelsTab {...props} />}
      {tab === 3 && <SimulationTab {...props} dirty={dirty} saving={saving} onSaveAndReassess={(periodId) => save(periodId)} />}
      {tab === 4 && <CatalogsTab readOnly={readOnly} />}
    </Box>
  );
}

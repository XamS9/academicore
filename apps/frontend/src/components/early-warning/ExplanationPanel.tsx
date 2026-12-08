import { useEffect, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import CloseIcon from "@mui/icons-material/Close";
import { getApiErrorMessage } from "../../services/api";
import { earlyWarningService, type Explanation } from "../../services/early-warning.service";
import { formatDateTime, formatPercent, formatScore, scoreLabel } from "./format";
import SeverityChip from "./SeverityChip";

const OPERATORS: Record<string, string> = { GT: ">", GTE: "≥", LT: "<", LTE: "≤", EQ: "=" };
const fmt = (v: number | null) => (v === null ? "—" : Number.isInteger(v) ? String(v) : v.toFixed(1));

/**
 * «¿Cómo se calculó?» (FB-3). Every step from the indicators to the severity, with
 * the configuration version the assessment was computed with.
 */
export function ExplanationContent({ explanation: e }: { explanation: Explanation }) {
  const fired = e.criteria;
  const shownIndicators = e.indicators.filter((i) => i.value !== null);
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <Box>
        <Typography variant="overline" color="text.secondary">{scoreLabel(e.method)}</Typography>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
          <Typography variant="h4" fontWeight={700}>{formatScore(e.method, e.score)}</Typography>
          <SeverityChip severity={e.severity} size="medium" />
        </Box>
        <Typography variant="caption" color="text.secondary">
          Calculado el {formatDateTime(e.computedAt)}
          {e.configVersion ? ` con la configuración v${e.configVersion.version}` : " (antes de los criterios configurables)"}
        </Typography>
      </Box>

      {e.legacy && (
        <Alert severity="info">
          Esta evaluación es anterior a los criterios configurables: se muestra con los niveles actuales y no tiene criterios
          registrados.
        </Alert>
      )}

      {e.method === "MODEL" && e.model && (
        <Box>
          <Typography fontWeight={600}>Modelo estadístico v{e.model.version}</Typography>
          <Typography variant="body2" color="text.secondary">
            La probabilidad la calcula el modelo entrenado con períodos anteriores. Los criterios de abajo explican la
            situación, pero no suman a la probabilidad.
          </Typography>
          {e.model.calibration && <Alert severity="info" sx={{ mt: 1 }}>{e.model.calibration.text}</Alert>}
          {e.model.topContributions.length > 0 && (
            <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
              {e.model.topContributions.map((c) => (
                <li key={c.code}><Typography variant="body2">{c.text}</Typography></li>
              ))}
            </Box>
          )}
        </Box>
      )}

      <Box>
        <Typography fontWeight={600} sx={{ mb: 0.5 }}>1. Criterios que se cumplen</Typography>
        {fired.length === 0 ? (
          <Typography variant="body2" color="text.secondary">Ningún criterio se cumple.</Typography>
        ) : (
          <Table size="small" aria-label="Criterios que se cumplen">
            <TableHead>
              <TableRow>
                <TableCell>Criterio</TableCell>
                <TableCell>Valor</TableCell>
                <TableCell align="right">Puntos</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {fired.map((c) => (
                <TableRow key={c.code} sx={{ opacity: c.counted ? 1 : 0.6 }}>
                  <TableCell>
                    <Typography variant="body2">{c.name}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {OPERATORS[c.operator] ?? c.operator} {fmt(c.threshold)}
                      {c.floorSeverity && ` · mínimo ${c.floorSeverityName ?? c.floorSeverity}`}
                      {c.forcesAlert && " · abre alerta aunque falte evidencia"}
                      {!c.counted && " · no suma: ya cuenta otro criterio del mismo indicador"}
                    </Typography>
                  </TableCell>
                  <TableCell>{fmt(c.value)}</TableCell>
                  <TableCell align="right">{c.counted ? `+${c.points}` : <s>{c.points}</s>}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell colSpan={2} sx={{ fontWeight: 600 }}>Suma (máximo {e.cap})</TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>
                  {e.sum}
                  {e.sum > e.cap && ` → ${e.cap}`}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        )}
      </Box>

      <Box>
        <Typography fontWeight={600} sx={{ mb: 0.5 }}>2. Banda y gravedad</Typography>
        <Typography variant="body2">
          {e.band
            ? `${e.method === "MODEL" ? "La probabilidad" : "El índice"} ${formatScore(e.method, e.score)} cae en la banda ${e.band.name} (${e.band.minIndex}–${e.band.maxIndex}).`
            : "Sin bandas activas."}
          {e.raisedByFloor &&
            ` Un criterio con nivel mínimo la sube a ${e.severity.name}: ${e.floors.filter((f) => f.floorSeverity).map((f) => f.name).join(", ")}.`}
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.5 }}>
          {e.severity.opensAlert ? `El nivel ${e.severity.name} abre una alerta.` : `El nivel ${e.severity.name} no abre alertas.`}
        </Typography>
      </Box>

      <Box>
        <Typography fontWeight={600} sx={{ mb: 0.5 }}>3. Evidencia</Typography>
        <Typography variant="body2">
          Calificado: {formatPercent(e.gradedWeightPct)}
          {e.minGradedWeightPct !== null && ` (mínimo ${formatPercent(e.minGradedWeightPct)})`}.{" "}
          {e.sufficientEvidence
            ? "Hay evidencia suficiente."
            : e.forcedAlert
              ? "Aún no hay evidencia suficiente, pero un criterio obliga a abrir la alerta."
              : "Aún no hay evidencia suficiente: no se abren alertas por ahora."}
        </Typography>
      </Box>

      <Box>
        <Typography fontWeight={600} sx={{ mb: 0.5 }}>Indicadores</Typography>
        <Table size="small" aria-label="Indicadores">
          <TableBody>
            {shownIndicators.map((i) => (
              <TableRow key={i.code}>
                <TableCell title={i.description}>{i.label}</TableCell>
                <TableCell align="right">{fmt(i.value)}{i.unit === "%" ? " %" : ""}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
      <Link component={RouterLink} to="/alertas-riesgo/ayuda" variant="body2">
        ¿Qué significa cada criterio y nivel?
      </Link>
    </Box>
  );
}

/** Loads one assessment's explanation into a side drawer (P-01). */
export function ExplanationDrawer({ assessmentId, title, onClose }: { assessmentId: string | null; title?: string; onClose: () => void }) {
  const [data, setData] = useState<Explanation | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!assessmentId) return;
    let current = true;
    setData(null);
    setError(null);
    earlyWarningService
      .getExplanation(assessmentId)
      .then((r) => current && setData(r))
      .catch((err) => current && setError(getApiErrorMessage(err, "No se pudo cargar el cálculo.")));
    return () => {
      current = false;
    };
  }, [assessmentId]);
  return (
    <Drawer anchor="right" open={assessmentId !== null} onClose={onClose}>
      <Box sx={{ width: { xs: "100vw", sm: 460 }, p: 3 }} role="dialog" aria-labelledby="explanation-title">
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 2 }}>
          <Typography id="explanation-title" variant="h6">¿Cómo se calculó?{title && ` — ${title}`}</Typography>
          <IconButton aria-label="Cerrar" onClick={onClose}><CloseIcon /></IconButton>
        </Box>
        {error && <Alert severity="error">{error}</Alert>}
        {!data && !error && <CircularProgress size={28} />}
        {data && <ExplanationContent explanation={data} />}
      </Box>
    </Drawer>
  );
}

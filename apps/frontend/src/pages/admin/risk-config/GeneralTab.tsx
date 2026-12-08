import { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import Link from "@mui/material/Link";
import Switch from "@mui/material/Switch";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import NumericTextField from "../../../components/ui/NumericTextField";
import { ReassessmentSection } from "../RiskSettingsSection";
import type { TabProps } from "./RiskConfiguration";

/** P-06 «General»: on/off, minimum evidence, reference credits, versions and reevaluation. */
export default function GeneralTab({ draft, setDraft, meta, readOnly }: TabProps) {
  const [showAll, setShowAll] = useState(false);
  const p = draft.parameters;
  const set = (patch: Partial<typeof p>) => setDraft({ ...draft, parameters: { ...p, ...patch } });
  return (
    <Box>
      <FormControlLabel
        control={<Switch checked={p.enabled} disabled={readOnly} onChange={(e) => set({ enabled: e.target.checked })} />}
        label="Alerta temprana activada"
      />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Evalúa el riesgo de reprobar cada materia al guardar una calificación o la asistencia, y una vez al día para las
        entregas que vencen. No cambia la inscripción ni el estado académico del estudiante.
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2, maxWidth: 760 }}>
        <NumericTextField
          label="Evidencia mínima (% del peso calificado)"
          value={p.minGradedWeightPct}
          onValueChange={(minGradedWeightPct) => set({ minGradedWeightPct })}
          min={0}
          max={100}
          disabled={readOnly}
          helperText="Por debajo, el riesgo se calcula pero solo abre alerta un criterio que «abre alerta aunque falte evidencia»."
          margin="normal"
        />
        <NumericTextField
          label="Créditos de referencia"
          value={p.maxCreditsReference}
          onValueChange={(maxCreditsReference) => set({ maxCreditsReference })}
          min={1}
          max={99}
          integer
          disabled={readOnly}
          helperText="Créditos que equivalen a una carga del 100 %."
          margin="normal"
        />
      </Box>
      <Typography variant="body2" sx={{ mt: 1 }}>
        Modelo estadístico:{" "}
        <Link component={RouterLink} to="/alertas-riesgo/modelo">ver modelos y métricas</Link>. Con un modelo activo el número
        es una probabilidad; sin él, el índice de riesgo de los criterios.
      </Typography>

      <Divider sx={{ my: 3 }} />
      <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>Versiones de la configuración</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Cada evaluación guarda la versión con que se calculó, para poder explicarla después.
      </Typography>
      <Table size="small" sx={{ maxWidth: 600 }} aria-label="Versiones de la configuración">
        <TableHead>
          <TableRow>
            <TableCell>Versión</TableCell>
            <TableCell>Fecha</TableCell>
            <TableCell>Por</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {(showAll ? meta.versions : meta.versions.slice(0, 5)).map((v) => (
            <TableRow key={v.id} selected={v.id === meta.version.id}>
              <TableCell>v{v.version}{v.id === meta.version.id && " (vigente)"}</TableCell>
              <TableCell>{new Date(v.createdAt).toLocaleString("es-MX")}</TableCell>
              <TableCell>{v.createdBy}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {meta.versions.length > 5 && (
        <Button size="small" onClick={() => setShowAll((x) => !x)} sx={{ mt: 0.5 }}>
          {showAll ? "Ver menos" : `Ver las ${meta.versions.length} versiones`}
        </Button>
      )}

      {!readOnly && (
        <>
          <Divider sx={{ my: 3 }} />
          <ReassessmentSection />
        </>
      )}
    </Box>
  );
}

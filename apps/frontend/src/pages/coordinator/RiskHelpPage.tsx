import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import SeverityChip from "../../components/early-warning/SeverityChip";
import { earlyWarningService, type RiskConfigResponse } from "../../services/early-warning.service";
import { conditionText } from "../admin/risk-config/CriterionDialog";

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Paper sx={{ p: 2.5, mb: 2 }}>
      <Typography variant="h6" sx={{ mb: 1 }}>{title}</Typography>
      {children}
    </Paper>
  );
}

/**
 * «Cómo se calcula el riesgo» — static help (FB-3). The tables of criteria and levels
 * in force are shown to whoever may read the configuration (coordinators and admins).
 */
export default function RiskHelpPage() {
  const navigate = useNavigate();
  const [config, setConfig] = useState<RiskConfigResponse | null>(null);
  useEffect(() => {
    earlyWarningService.getConfig().then(setConfig).catch(() => setConfig(null));
  }, []);
  const global = config?.config.criteria.filter((c) => c.careerId === null && c.isActive) ?? [];
  const levels = config?.config.levels.filter((l) => l.isActive).sort((a, b) => a.minIndex - b.minIndex) ?? [];

  return (
    <Box sx={{ maxWidth: 920 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
        <IconButton size="small" onClick={() => navigate(-1)} aria-label="Volver"><ArrowBackIcon /></IconButton>
        <Typography variant="h5">Cómo se calcula el riesgo</Typography>
      </Box>

      <Block title="1. Señales (indicadores)">
        <Typography variant="body2" paragraph>
          Cada vez que se guarda una calificación o la asistencia —y una vez al día, para las entregas que vencen— SATA mide
          la situación del estudiante en la materia: promedio de lo calificado, nota que necesita en lo que falta, entregas sin
          realizar, faltas (las justificadas nunca cuentan), intento en la materia, promedio general y otras.
        </Typography>
      </Block>

      <Block title="2. Criterios e índice de riesgo">
        <Typography variant="body2" paragraph>
          Un criterio es una regla con puntos, por ejemplo «3 o más entregas sin realizar: 30 puntos». El <strong>índice de
          riesgo</strong> es la suma de los puntos de los criterios que se cumplen, con un máximo de 100. No es una
          probabilidad.
        </Typography>
        <Typography variant="body2" paragraph>
          <strong>Regla de la banda:</strong> de los criterios de un mismo indicador solo suma el de más puntos (si tiene 3
          entregas pendientes suma «3 o más», no también «1» y «2»). Lo mismo entre los criterios de asistencia (faltas, %
          de faltas y faltas seguidas) y entre los de entregas. Los demás se muestran en la explicación, tachados.
        </Typography>
        <Typography variant="body2" paragraph>
          Algunos criterios tienen un <strong>nivel mínimo</strong>: si se cumplen, la gravedad es al menos ese nivel aunque
          el índice sea bajo. Otros <strong>abren alerta aunque falte evidencia</strong>, por ejemplo varias faltas seguidas
          al inicio del período. Cada carrera puede personalizar los criterios.
        </Typography>
        {global.length > 0 && (
          <Table size="small" aria-label="Criterios vigentes">
            <TableHead>
              <TableRow><TableCell>Criterio</TableCell><TableCell>Condición</TableCell><TableCell align="right">Puntos</TableCell><TableCell>Efecto</TableCell></TableRow>
            </TableHead>
            <TableBody>
              {global.map((c) => (
                <TableRow key={c.code}>
                  <TableCell>{c.name}</TableCell>
                  <TableCell>{conditionText(c, config!.indicators.find((i) => i.code === c.indicator), config!.evaluationTypes)}</TableCell>
                  <TableCell align="right">{c.points}</TableCell>
                  <TableCell>
                    {[c.minSeverityCode && `mínimo ${levels.find((l) => l.code === c.minSeverityCode)?.name ?? c.minSeverityCode}`, c.forcesAlert && "abre alerta sin evidencia"].filter(Boolean).join(" · ") || "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Block>

      <Block title="3. Niveles de gravedad">
        <Typography variant="body2" paragraph>
          El índice cae en una banda; la banda y los niveles mínimos deciden la gravedad. Los niveles que abren alertas
          avisan al docente y a la coordinación y fijan un plazo para responder. Si la gravedad sube, la alerta se escala; si
          baja, se desescala; si vuelve a un nivel que resuelve solo, la alerta se cierra automáticamente.
        </Typography>
        {levels.length > 0 && (
          <Table size="small" aria-label="Niveles vigentes">
            <TableHead>
              <TableRow><TableCell>Nivel</TableCell><TableCell>Índice</TableCell><TableCell>Abre alerta</TableCell><TableCell>Responder en</TableCell></TableRow>
            </TableHead>
            <TableBody>
              {levels.map((l, i) => (
                <TableRow key={l.code}>
                  <TableCell><SeverityChip severity={l} /></TableCell>
                  <TableCell>{l.minIndex}–{levels[i + 1]?.minIndex ?? 100}</TableCell>
                  <TableCell>{l.opensAlert ? "Sí" : l.autoResolves ? "No; cierra la alerta" : "No"}</TableCell>
                  <TableCell>{l.responseDays ? `${l.responseDays} días` : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Block>

      <Block title="4. Evidencia mínima">
        <Typography variant="body2">
          Mientras se haya calificado menos del porcentaje mínimo del peso de la materia, el riesgo se calcula pero no abre
          alertas, salvo que un criterio diga lo contrario. Así una primera nota baja no genera una alerta prematura.
        </Typography>
      </Block>

      <Block title="5. Con modelo estadístico">
        <Typography variant="body2">
          Si el administrador activa un modelo entrenado con períodos anteriores, el número pasa a ser la{" "}
          <strong>probabilidad de reprobar</strong> (por ejemplo, «de cada 10 estudiantes con un valor similar, 7
          reprobaron»). Las bandas se aplican a la probabilidad × 100 y los criterios se siguen mostrando para explicar la
          situación. El modelo solo se puede activar si ordena mejor que el índice en datos que no vio al entrenarse.
        </Typography>
      </Block>

      <Block title="6. Qué no hace">
        <Typography variant="body2">
          SATA no cambia la inscripción, el estado académico ni las notas del estudiante. El docente ve el riesgo de su grupo;
          las intervenciones, causas y compromisos solo los ven la coordinación y la administración.
        </Typography>
      </Block>
    </Box>
  );
}

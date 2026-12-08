import { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TrajectoryPoint } from "../../services/early-warning.service";
import { formatDateTime, formatGrade, formatPercent, formatScore } from "./format";
import SeverityChip from "./SeverityChip";

const SERIES = "#4f46e5";
const INK = "#475569";
const GRID = "#e2e8f0";

interface Threshold {
  value: number;
  label: string;
}

/** One measure per chart: probability and average share neither meaning nor axis. */
function Plot({
  title,
  description,
  data,
  unit,
  thresholds,
}: {
  title: string;
  description: string;
  data: { index: number; at: string; value: number | null }[];
  unit: string;
  thresholds: Threshold[];
}) {
  return (
    <Box role="img" aria-label={description} sx={{ flex: "1 1 320px", minWidth: 0 }}>
      <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>{title}</Typography>
      <ResponsiveContainer width="100%" height={210}>
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: -12 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="index" tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={24} />
          <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={false} />
          {thresholds.map((t) => (
            <ReferenceLine
              key={t.label}
              y={t.value}
              stroke="#94a3b8"
              strokeDasharray="4 4"
              label={{ value: t.label, position: "insideBottomLeft", fill: INK, fontSize: 11 }}
            />
          ))}
          <Tooltip
            formatter={(v) => [`${v}${unit}`, title]}
            labelFormatter={(_, payload) => (payload?.[0] ? formatDateTime(payload[0].payload.at) : "")}
          />
          <Line dataKey="value" stroke={SERIES} strokeWidth={2} dot={{ r: 4, fill: SERIES, stroke: "#fff", strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} connectNulls />
        </LineChart>
      </ResponsiveContainer>
      <Typography variant="caption" color="text.secondary" display="block" textAlign="center">
        Evaluación n.º
      </Typography>
    </Box>
  );
}

interface Props {
  points: TrajectoryPoint[];
  passingGrade: number;
  /** Bands of the levels that open alerts, drawn as reference lines. */
  bands: { minIndex: number; name: string }[];
}

/** Trajectory of P-03, with a table view of the same data. */
export default function TrajectoryChart({ points, passingGrade, bands }: Props) {
  const [asTable, setAsTable] = useState(false);
  const first = points[0];
  const last = points[points.length - 1];
  const series = (value: (p: TrajectoryPoint) => number | null) =>
    points.map((p, i) => ({ index: i + 1, at: p.computedAt, value: value(p) }));

  return (
    <Box>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1 }}>
        <Typography variant="subtitle1">Trayectoria</Typography>
        <Button size="small" onClick={() => setAsTable(!asTable)}>
          {asTable ? "Ver gráfico" : "Ver tabla"}
        </Button>
      </Box>
      {asTable ? (
        <Box sx={{ maxHeight: 280, overflow: "auto" }}>
          <Table size="small" stickyHeader aria-label="Evaluaciones de riesgo">
            <TableHead>
              <TableRow>
                {["N.º", "Fecha", "Calificado", "Promedio", "Índice / probabilidad", "Gravedad"].map((h) => (
                  <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {points.map((p, i) => (
                <TableRow key={p.computedAt}>
                  <TableCell>{i + 1}</TableCell>
                  <TableCell>{formatDateTime(p.computedAt)}</TableCell>
                  <TableCell>{formatPercent(p.gradedWeightPct)}</TableCell>
                  <TableCell>{formatGrade(p.currentAvg)}</TableCell>
                  <TableCell>{formatScore(p.method, p.score)}</TableCell>
                  <TableCell><SeverityChip severity={p.severity} />{!p.sufficientEvidence && " · sin evidencia suficiente"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      ) : (
        <Box sx={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
          <Plot
            title={last.method === "MODEL" ? "Probabilidad de reprobar (%)" : "Índice de riesgo (0–100)"}
            description={`Riesgo en ${points.length} evaluaciones, de ${formatScore(first.method, first.score)} a ${formatScore(last.method, last.score)}`}
            data={series((p) => Math.round(p.score))}
            unit={last.method === "MODEL" ? " %" : ""}
            thresholds={bands.map((b) => ({ value: b.minIndex, label: b.name.toUpperCase() }))}
          />
          <Plot
            title="Promedio de lo calificado"
            description={`Promedio de lo calificado en ${points.length} evaluaciones, de ${formatGrade(first.currentAvg)} a ${formatGrade(last.currentAvg)}`}
            data={series((p) => p.currentAvg)}
            unit=""
            thresholds={[{ value: passingGrade, label: "Nota mínima" }]}
          />
        </Box>
      )}
    </Box>
  );
}

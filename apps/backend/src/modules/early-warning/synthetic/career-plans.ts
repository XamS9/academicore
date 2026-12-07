/**
 * Full career plans used by the synthetic cohort: ISC completed to 9 semesters and
 * LAE to 8. Codes and credits of the subjects seeded in shared/seed.ts are kept.
 */

export interface PlanSubject {
  code: string;
  name: string;
  credits: number;
  semester: number;
  prerequisites: string[];
  /** Relative difficulty for the generator: > 0 is harder than average. */
  difficulty: number;
}

type Row = [code: string, name: string, credits: number, difficulty: number, prerequisites?: string[]];

function plan(semesters: Row[][]): PlanSubject[] {
  return semesters.flatMap((rows, i) =>
    rows.map(([code, name, credits, difficulty, prerequisites = []]) => ({
      code,
      name,
      credits,
      difficulty,
      prerequisites,
      semester: i + 1,
    })),
  );
}

export const ISC_PLAN = plan([
  [
    ["MAT101", "Cálculo Diferencial", 6, 0.9],
    ["PRG101", "Fundamentos de Programación", 5, 0.5],
    ["ISC101", "Introducción a la Ingeniería en Sistemas", 3, -0.8],
    ["ESP101", "Lengua Española", 3, -0.5],
    ["ETH101", "Ética Profesional", 3, -0.9],
  ],
  [
    ["MAT201", "Cálculo Integral", 5, 0.9, ["MAT101"]],
    ["MAT102", "Álgebra Lineal", 5, 0.6, ["MAT101"]],
    ["PRG201", "Programación Orientada a Objetos", 6, 0.6, ["PRG101"]],
    ["FIS101", "Física I", 4, 0.7, ["MAT101"]],
    ["ING101", "Inglés Técnico I", 3, -0.6],
  ],
  [
    ["EDA201", "Estructuras de Datos", 5, 0.8, ["PRG201"]],
    ["BD101", "Base de Datos", 6, 0.3, ["MAT101"]],
    ["MAT203", "Matemática Discreta", 4, 0.5, ["MAT102"]],
    ["FIS201", "Física II", 4, 0.6, ["FIS101", "MAT201"]],
    ["ING102", "Inglés Técnico II", 3, -0.6, ["ING101"]],
  ],
  [
    ["RED101", "Redes de Computadoras", 5, 0.2],
    ["BD201", "Base de Datos Avanzada", 4, 0.4, ["BD101"]],
    ["EST201", "Probabilidad y Estadística", 4, 0.5, ["MAT201"]],
    ["ARQ201", "Arquitectura de Computadoras", 4, 0.3, ["FIS201"]],
    ["ADM201", "Administración de Empresas", 3, -0.7],
  ],
  [
    ["SOP301", "Sistemas Operativos", 5, 0.5, ["ARQ201", "EDA201"]],
    ["RED201", "Redes Avanzadas", 4, 0.4, ["RED101"]],
    ["ALG301", "Análisis de Algoritmos", 4, 0.9, ["EDA201", "MAT203"]],
    ["WEB301", "Desarrollo Web", 4, 0, ["BD101", "PRG201"]],
    ["MNU301", "Métodos Numéricos", 4, 0.6, ["MAT201", "PRG101"]],
  ],
  [
    ["ISW301", "Ingeniería de Software I", 4, 0.1, ["WEB301"]],
    ["COM301", "Teoría de la Computación", 4, 0.8, ["MAT203"]],
    ["IOP301", "Investigación de Operaciones", 4, 0.5, ["EST201"]],
    ["MOV301", "Desarrollo Móvil", 4, 0.1, ["WEB301"]],
    ["CON301", "Contabilidad de Costos", 3, -0.2, ["ADM201"]],
  ],
  [
    ["ISW401", "Ingeniería de Software II", 4, 0.1, ["ISW301"]],
    ["SEG401", "Seguridad Informática", 4, 0.3, ["RED201", "SOP301"]],
    ["IAR401", "Inteligencia Artificial", 4, 0.5, ["ALG301", "EST201"]],
    ["SDI401", "Sistemas Distribuidos", 4, 0.5, ["SOP301", "RED201"]],
    ["MTI401", "Metodología de la Investigación", 3, -0.6],
  ],
  [
    ["GPR401", "Gestión de Proyectos de Software", 4, -0.2, ["ISW401"]],
    ["CMP401", "Compiladores", 4, 0.8, ["COM301"]],
    ["MIN401", "Minería de Datos", 4, 0.3, ["IAR401", "BD201"]],
    ["NUB401", "Computación en la Nube", 4, 0.1, ["SDI401"]],
    ["EMP401", "Emprendimiento Tecnológico", 3, -0.8, ["ADM201"]],
  ],
  [
    ["PGR501", "Proyecto de Grado", 6, 0, ["GPR401", "MTI401"]],
    ["AUD501", "Auditoría de Sistemas", 4, -0.1, ["SEG401"]],
    ["CAL501", "Calidad de Software", 4, 0, ["ISW401"]],
    ["PAS501", "Pasantía Profesional", 4, -1, ["ISW401"]],
  ],
]);

export const LAE_PLAN = plan([
  [
    ["ADM110", "Introducción a la Administración", 4, -0.4],
    ["ETH101", "Ética Profesional", 3, -0.9],
    ["ESP101", "Lengua Española", 3, -0.5],
    ["MAT110", "Matemática Básica", 4, 0.6],
  ],
  [
    ["MAT101", "Cálculo Diferencial", 6, 0.9],
    ["CTB120", "Contabilidad I", 4, 0.5],
    ["ECO120", "Microeconomía", 4, 0.4, ["MAT110"]],
    ["ADM120", "Proceso Administrativo", 4, -0.3, ["ADM110"]],
  ],
  [
    ["CTB210", "Contabilidad II", 4, 0.6, ["CTB120"]],
    ["ECO210", "Macroeconomía", 4, 0.4, ["ECO120"]],
    ["EST210", "Estadística para Negocios", 4, 0.6, ["MAT110"]],
    ["MER210", "Fundamentos de Mercadeo", 4, -0.4],
  ],
  [
    ["FIN220", "Finanzas I", 4, 0.6, ["CTB210"]],
    ["RHU220", "Recursos Humanos", 4, -0.5, ["ADM120"]],
    ["DER220", "Derecho Comercial", 3, 0],
    ["MER220", "Investigación de Mercados", 4, 0.2, ["MER210", "EST210"]],
  ],
  [
    ["FIN310", "Finanzas II", 4, 0.7, ["FIN220"]],
    ["OPE310", "Gestión de Operaciones", 4, 0.3, ["EST210"]],
    ["PRE310", "Presupuestos", 4, 0.3, ["CTB210"]],
    ["COM310", "Comunicación Organizacional", 3, -0.7],
  ],
  [
    ["EVP320", "Evaluación de Proyectos", 4, 0.4, ["FIN310"]],
    ["EST320", "Gerencia Estratégica", 4, 0, ["RHU220"]],
    ["NIN320", "Negocios Internacionales", 4, 0, ["ECO210"]],
    ["TRI320", "Tributación", 4, 0.5, ["CTB210"]],
  ],
  [
    ["AUD410", "Auditoría Administrativa", 4, 0.1, ["PRE310"]],
    ["LID410", "Liderazgo y Equipos", 3, -0.8, ["RHU220"]],
    ["CAL410", "Gestión de la Calidad", 4, -0.1, ["OPE310"]],
    ["INV410", "Seminario de Investigación", 3, -0.4],
  ],
  [
    ["PGA420", "Trabajo de Grado en Administración", 6, 0, ["EVP320", "INV410"]],
    ["PAA420", "Pasantía en Administración", 4, -1, ["EST320"]],
  ],
]);

export const CAREER_PLANS = [
  { code: "ISC", name: "Ingeniería en Sistemas Computacionales", semesters: 9, plan: ISC_PLAN, share: 0.6 },
  { code: "LAE", name: "Licenciatura En Administración (demo)", semesters: 8, plan: LAE_PLAN, share: 0.4 },
];

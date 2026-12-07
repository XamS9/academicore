# Academicore Backend

API REST con Express.js para el sistema de gestión académica Academicore.

## Descripción General

El backend proporciona endpoints REST para todas las características de gestión académica: autenticación de usuarios, matrícula, calificaciones, certificaciones, pagos, la Alerta Temprana Académica (SATA) y operaciones administrativas. Está construido con Express, ORM Prisma, validación Zod y autenticación JWT.

## Stack Tecnológico

- **Framework**: Express 4
- **Base de Datos**: PostgreSQL 16 (via ORM Prisma 7 con `@prisma/adapter-pg`)
- **Pruebas**: Vitest 3 (unitarias e integración)
- **Validación**: Zod 3
- **Autenticación**: JWT (jsonwebtoken) + bcryptjs
- **Almacenamiento de Archivos**: AWS S3 + sistema de archivos local
- **Otros**: Helmet (seguridad), CORS, Multer (cargas), Puppeteer (generación de PDF)

## Inicio Rápido

### Requisitos Previos

- Node.js 18+
- PostgreSQL 16+ (o Docker)

### Instalación

Desde la raíz del monorepo:
```bash
npm install
npm run prisma:migrate
cd apps/backend && npm run prisma:seed
npm run dev:backend
```

El servidor escucha en `http://localhost:3000/api`

### Configuración de Entorno

Copiar `.env.example` de la raíz a `.env` y configurar:

```env
DATABASE_URL=postgresql://academicore:academicore_pass@localhost:5432/academicore
JWT_SECRET=change-this-to-a-long-random-secret
JWT_REFRESH_SECRET=change-this-to-another-long-random-secret
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
PORT=3000
NODE_ENV=development
```

## Estructura del Proyecto

```
src/
├── main.ts                     # Punto de entrada del servidor
├── app.ts                      # Configuración de app Express, montaje de middleware
├── config/
│   └── env.ts                  # Validación Zod de variables de entorno
├── middleware/
│   ├── auth.middleware.ts      # Middleware authenticate & authorize
│   ├── error.middleware.ts     # Manejo centralizado de errores
│   └── ...
├── modules/                    # Módulos de características (cada uno sigue patrón de 5 archivos)
│   ├── auth/
│   │   ├── auth.router.ts
│   │   ├── auth.controller.ts
│   │   ├── auth.service.ts
│   │   ├── auth.dto.ts
│   │   └── index.ts
│   ├── students/
│   ├── teachers/
│   ├── enrollments/
│   ├── grades/
│   ├── certifications/
│   ├── early-warning/          # SATA: evaluación del riesgo, alertas, intervenciones y consultas
│   └── ...
├── shared/
│   ├── http-error.ts           # Clase HttpError
│   ├── prisma.client.ts        # Cliente Prisma singleton
│   ├── storage/                # Almacenamiento de archivos (local o S3)
│   └── seed.ts                 # Lógica de carga reutilizable
├── test/integration/           # Pruebas de integración (requieren base de datos)
└── migrations/                 # SQL manual: triggers y procedimientos adicionales
    ├── 001_trigger_and_sp.sql
    ├── 002_improvements.sql
    └── 003_settings_in_triggers.sql

prisma/
├── schema.prisma               # Esquema de base de datos
├── migrations/                 # Migraciones de Prisma
└── seed.ts                     # Punto de entrada de carga de datos

scripts/
├── generate-manual.js          # Manual de usuario (HTML/PDF con capturas)
├── seed-sata-demo.ts           # Datos de demostración de SATA
├── generate-synthetic-cohort.ts# Cohorte sintética
├── measure-sata.ts             # Medición de tiempos de SATA
└── evaluate-sata-offline.ts    # Evaluación fuera de línea de la estimación
```

## Patrón de Módulo

Cada módulo de características sigue una estructura consistente de 5 archivos:

### `<modulo>.router.ts` — Definiciones de rutas
```typescript
const router = express.Router();

router.get('/', authenticate, authorize('ADMIN', 'TEACHER'), studentController.list);
router.post('/', authenticate, authorize('ADMIN'), studentController.create);
// ...
export { router as studentRouter };
```

### `<modulo>.controller.ts` — Manejadores de solicitudes
```typescript
export const studentController = {
  list: async (req, res, next) => {
    try {
      const students = await studentService.list();
      res.json(students);
    } catch (err) {
      next(err);
    }
  },
  // ...
};
```

### `<modulo>.service.ts` — Lógica de negocio y consultas de base de datos
```typescript
export const studentService = {
  list: async () => {
    return prisma.student.findMany({
      where: { deletedAt: null },
      include: { user: true }
    });
  },
  // Lanzar HttpError para errores de validación/no encontrado
  create: async (data) => {
    // validar, verificar duplicados, luego crear
  }
};
```

### `<modulo>.dto.ts` — Esquemas Zod y tipos
```typescript
const createStudentSchema = z.object({
  userId: z.string().uuid(),
  cardinality: z.string(),
});

export type CreateStudentDto = z.infer<typeof createStudentSchema>;
```

### `index.ts` — Re-exportaciones
```typescript
export { studentRouter } from './student.router';
export { studentService } from './student.service';
```

## Autenticación y Autorización

Autenticación basada en JWT con tokens de acceso + refresh.

### Middleware `authenticate`
Verifica token Bearer; adjunta `user` a `req`:
```typescript
req.user = { sub, email, roles, userType }
```

### Middleware `authorize`
Verifica roles del usuario:
```typescript
router.post('/', authenticate, authorize('ADMIN'), ...)
```

### Tipos de Usuarios
- `ADMIN` — Acceso completo al sistema
- `TEACHER` — Gestión de clases y calificaciones
- `STUDENT` — Ver calificaciones propias, contenido

Además existe el rol `COORDINATOR` (asignado mediante `user_roles`): atiende las alertas de SATA solo de las carreras que el administrador le asigna en `coordinator_careers`. Se autoriza con `authorize("COORDINATOR", "ADMIN")`.

### JWT Payload
```typescript
{
  sub: string;        // ID de usuario
  email: string;
  roles: string[];
  userType: 'ADMIN' | 'TEACHER' | 'STUDENT';
}
```

## Esquema de Base de Datos

Definido en `prisma/schema.prisma`. Modelos clave:

**Usuarios y Acceso**
- `User` — Usuario base (correo, contraseña, roles, eliminación lógica)
- `Student` → extiende User
- `Teacher` → extiende User
- `AuditLog` — Registro de cambios de solo-escritura

**Estructura Académica**
- `Career` — Programa de grado
- `Subject` — Curso con requisitos previos
- `AcademicPeriod` — Semestre/año
- `Group` — Clase (profesor + materia + período)

**Matrícula y Calificaciones**
- `Enrollment` → `EnrollmentSubject` — Estudiante en materia
- `EvaluationType` — Examen, tarea, etc.
- `Evaluation` → `Grade` — Calificaciones individuales
- `AcademicRecord` — Calificación final por materia (auto-generado por trigger)

**Alerta Temprana (SATA)**
- `RiskAssessment` — Evaluación de riesgo de una materia inscrita (indicadores, probabilidad, nivel y factores); solo inserción, una vigente por estudiante y grupo
- `RiskAlert` — Alerta de nivel ALTO y su ciclo de vida (OPEN, ACKNOWLEDGED, IN_INTERVENTION, RESOLVED, DISMISSED, EXPIRED)
- `RiskIntervention` — Intervención registrada por el coordinador
- `RiskModel` — Versiones del modelo predictivo opcional
- `CoordinatorCareer` — Carreras asignadas a cada coordinador

**Otros**
- `Certification` — Certificado (con verificación de código QR)
- `SystemSettings` — Configuración de aplicación (incluye los parámetros de riesgo de SATA)
- `Notification`, `Payment`, `Announcement`, `CalendarEvent` — Avisos, pagos, anuncios y calendario

**Convención de Nombres**: Los nombres de tabla en BD usan `@@map("snake_case")` mientras que los modelos Prisma usan PascalCase.

### Triggers y Procedimientos Almacenados
Las migraciones de Prisma instalan:
- `trg_generate_academic_record` — Genera el `AcademicRecord` con la regla oficial de nota final (promedio ponderado normalizado por la puntuación máxima y nota mínima de `system_settings`)
- `sp_enroll_student` — Inscripción validada de un estudiante

Los scripts de `src/migrations/` agregan, **aplicándolos manualmente**, el trigger de estado académico `AT_RISK`, la auditoría de cambios de nota y `sp_drop_enrollment_subject`:
```bash
psql -U $POSTGRES_USER -d $POSTGRES_DB -f src/migrations/003_settings_in_triggers.sql
```

## Endpoints de API

Todos los endpoints prefijados con `/api`. Autenticación requerida a menos que se indique lo contrario.

### Auth (Público)
- `POST /api/auth/login` — Iniciar sesión con correo/contraseña
- `POST /api/auth/register` — Solicitud de registro
- `POST /api/auth/refresh` — Actualizar token de acceso

### Prefijos por módulo

| Prefijo | Módulo |
|---------|--------|
| `/api/users`, `/api/students`, `/api/teachers` | Usuarios, estudiantes y profesores |
| `/api/careers`, `/api/subjects`, `/api/departments`, `/api/syllabus` | Estructura académica |
| `/api/academic-periods`, `/api/classrooms`, `/api/groups` | Períodos, aulas y grupos |
| `/api/enrollments`, `/api/admission-documents` | Inscripciones y documentos de admisión |
| `/api/evaluation-types`, `/api/evaluations`, `/api/grades`, `/api/student-submissions` | Evaluaciones, calificaciones y entregas |
| `/api/academic-records`, `/api/certifications` | Historial académico y certificados |
| `/api/topics`, `/api/content-items`, `/api/uploads` | Contenido y archivos |
| `/api/notifications`, `/api/announcements`, `/api/calendar-events` | Avisos, anuncios y calendario |
| `/api/payments`, `/api/reports`, `/api/audit-logs`, `/api/configuracion` | Pagos, reportes, auditoría y configuración |
| `/api/early-warning` | Alerta Temprana Académica (SATA) |

### Alerta Temprana (`/api/early-warning`)
- `GET /groups/:groupId/risk` — Riesgo de los estudiantes de un grupo (profesor del grupo)
- `GET /alerts`, `GET /alerts/:id` — Bandeja priorizada y detalle explicado (coordinador de la carrera, administrador)
- `PATCH /alerts/:id/acknowledge`, `/resolve`, `/dismiss` — Acciones sobre la alerta (coordinador)
- `POST /alerts/:id/interventions` — Registrar intervención (coordinador)
- `POST /reassess`, `GET /reassess/preview`, `GET /reassess/:jobId` — Reevaluación de un período y su progreso (administrador)
- `POST /periods/:periodId/expire-alerts` — Vencer las alertas de un período cerrado (administrador)
- `GET /coordinators`, `PUT /coordinators/:userId/careers` — Asignación de carreras a coordinadores (administrador)
- `GET /models`, `POST /models/train`, `POST /models/:id/activate`, `POST /models/:id/deactivate` — Modelo predictivo opcional (administrador)

> **Aviso — modelo predictivo:** las rutas `/models*`, la tabla `risk_models` (`RiskModel`), el código de `src/modules/early-warning/model/` y `synthetic/`, y los scripts `sata:cohort` y `sata:evaluate` son una funcionalidad experimental de aprendizaje automático, **no implementada por completo y fuera del alcance del análisis y diseño de SATA**. Puede omitirse en la revisión: sin un modelo activo, SATA estima el riesgo con los pesos fijos de la regla (`assessment/probability.ts`).

**Lista completa de endpoints:** Ver routers de módulos individuales en `src/modules/`.

## Manejo de Errores

Centralizado en `src/middleware/error.middleware.ts` (debe ser último middleware):

- **ZodError** → 400 Bad Request con detalles de campos
- **HttpError** → Código de estado personalizado + mensaje
- **Otros** → 500 Internal Server Error

Ejemplo de uso:
```typescript
// En servicio
if (!student) {
  throw new HttpError(404, 'Estudiante no encontrado');
}

// En controlador
try {
  const data = createStudentSchema.parse(req.body);
} catch (err) {
  next(err); // Middleware maneja
}
```

## Comandos de Base de Datos

Desde raíz del monorepo o `apps/backend`:

```bash
# Generar/actualizar cliente Prisma después de cambios de esquema
npm run prisma:generate

# Ejecutar migraciones pendientes (interactivo)
npm run prisma:migrate

# Ver/editar datos en GUI
npm run prisma:studio

# Cargar base de datos con datos de ejemplo
npm run prisma:seed

# Configuración completa: migrar + cargar
npm run db:setup
```

## Pruebas

```bash
npm test                  # Pruebas unitarias (Vitest)
npm run test:watch        # Modo observación
npm run test:integration  # Pruebas de integración contra la base de datos (RUN_INTEGRATION=1)
```

## Scripts de SATA

```bash
npm run sata:demo -- [--clean]                 # Estudiantes de demostración con alertas en todos los estados
npm run sata:cohort -- --confirm [--clean]     # Cohorte sintética de estudiantes y períodos
npm run sata:measure                           # Tiempos de respuesta de SATA
npm run sata:evaluate                          # Evaluación fuera de línea sobre la cohorte sintética
```

## Desarrollo

### Iniciar Servidor
```bash
npm run dev              # Desde raíz del monorepo
# o
cd apps/backend && npm run dev
```

Auto-recarga en cambios de archivo (ts-node-dev).

### Agregar una Característica Nueva

1. **Actualizar esquema Prisma** (`prisma/schema.prisma`)
   ```bash
   npm run prisma:generate
   npm run prisma:migrate
   ```

2. **Crear archivos de módulo** en `src/modules/<caracteristica>/`:
   - `<caracteristica>.dto.ts` — Esquemas Zod
   - `<caracteristica>.service.ts` — Lógica
   - `<caracteristica>.controller.ts` — Manejadores
   - `<caracteristica>.router.ts` — Rutas
   - `index.ts` — Exportaciones

3. **Registrar router** en `src/app.ts`:
   ```typescript
   app.use('/api', characteristicRouter);
   ```

4. **Probar** con curl, Postman o frontend

### Prisma Studio

Herramienta GUI para examinar y editar datos:
```bash
npm run prisma:studio
# Abre http://localhost:5555
```

## Seguridad

- **Helmet** — Encabezados de seguridad HTTP (HSTS, CSP, X-Frame-Options, etc.)
- **CORS** — Configurado para origen del frontend
- **bcryptjs** — Hash de contraseñas (10 rondas)
- **JWT** — Autenticación basada en tokens, sin almacenamiento de sesión
- **Eliminación Lógica** — Eliminación lógica preserva auditoría
- **AuditLog** — Todos los cambios registrados
- **Validación de Entrada** — Zod en cada límite de API
- **Prevención de Inyección SQL** — Consultas parametrizadas de Prisma

## Cargas de Archivos

Datos multiples vía Multer:
- Almacenamiento local: directorio `uploads/`
- Almacenamiento S3: Configurado vía `@aws-sdk/client-s3`

Cambiar en `src/shared/storage/` — interfaz `StorageProvider` con implementaciones `LocalProvider` y `S3Provider`.

## Carga de Datos

`prisma/seed.ts` (con la lógica en `src/shared/seed.ts`) crea datos de ejemplo para desarrollo:
- Usuarios admin (`admin@academicore.com` / `admin123`), profesor (`prof.garcia@academicore.com` / `teacher123`), coordinador (`coord.sistemas@academicore.com` / `coord123`) y estudiante (`ana.garcia@academicore.com` / `student123`), además de los usuarios E2E
- Carreras y materias
- Períodos académicos y grupos
- Matrículas y calificaciones

**Se ejecuta automáticamente** al arranque si BD está vacía (solo no-producción).

Ejecutar manualmente:
```bash
cd apps/backend && npm run prisma:seed
```

## Despliegue

### Construir
```bash
npm run build:backend
# Salida: dist/main.js
```

### Ejecutar
```bash
node dist/main.js
```

### Docker
```bash
docker build -t academicore-api apps/backend/
docker run -e DATABASE_URL=... -e JWT_SECRET=... -p 3000:3000 academicore-api
```

O con Docker Compose (desde raíz):
```bash
docker-compose up
```

## Solución de Problemas

### Puerto 3000 ya en uso
```bash
lsof -i :3000          # Encontrar proceso
kill -9 <PID>          # Matarlo
# O cambiar PORT en .env
```

### Conexión a base de datos fallida
```bash
# Verificar que PostgreSQL está ejecutándose
psql -U postgres

# Verificar formato de DATABASE_URL
postgresql://user:password@host:5432/database
```

### Cliente Prisma no encontrado
```bash
npm run prisma:generate
npm install
```

### Errores de tipo en controladores/servicios
```bash
npm run build
```

## Referencias

- [Docs de Express.js](https://expressjs.com/)
- [Docs de Prisma](https://www.prisma.io/docs/)
- [Validación Zod](https://zod.dev/)
- [JWT.io](https://jwt.io/)
- [Docs de PostgreSQL](https://www.postgresql.org/docs/)

## Licencia

[Añade tu licencia]

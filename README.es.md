# Academicore

Un sistema integral de gestión académica para universidades y colegios. Construido como una aplicación full-stack moderna con una API REST en Express y un frontend en React.

## Descripción General

Academicore proporciona a las instituciones herramientas para gestionar:
- **Programas Académicos** — Carreras, materias, requisitos previos y organización de cursos
- **Gestión de Matrículas** — Registro de estudiantes, seguimiento de matrículas y validación
- **Períodos Académicos** — Organizar la instrucción por semestre o año académico
- **Grupos y Horarios** — Crear clases (grupos) que vinculen profesores, materias y períodos
- **Sistema de Calificaciones** — Múltiples tipos de evaluación, registro de calificaciones y récords académicos
- **Certificaciones de Estudiantes** — Generar y verificar certificados con códigos QR
- **Alerta Temprana Académica (SATA)** — Estimar, con cada calificación, el riesgo de que un estudiante repruebe una materia; abrir alertas, registrar intervenciones y guardar el resultado al cierre del período
- **Pagos, Anuncios y Calendario** — Cuotas y pagos del estudiante, avisos institucionales y eventos académicos
- **Auditoría** — Rastrear todos los cambios del sistema para cumplimiento y responsabilidad
- **Gestión de Usuarios** — Control de acceso basado en roles (Administrador, Profesor, Estudiante y Coordinador)

**Idioma de la UI**: Español (rutas, etiquetas y flujos de trabajo)

## Stack Tecnológico

| Capa | Tecnología |
|------|-----------|
| **Frontend** | React 18 + React Router 6 + Material-UI 6 + Tailwind CSS 3 + Recharts |
| **Backend** | Express 4 + Prisma 7 + Zod 3 |
| **Base de Datos** | PostgreSQL 16 |
| **Autenticación** | JWT (tokens de acceso + refresh) + bcryptjs |
| **Pruebas** | Vitest (backend) + Playwright (frontend) |
| **Despliegue** | Docker y Docker Compose |

## Inicio Rápido

### Requisitos Previos

- **Node.js** 18+ y npm 10+ (opcional: instalar o cambiar de versión con **[nvm](https://github.com/nvm-sh/nvm)** — p. ej. `nvm install 20` y luego `nvm use 20`)
- **PostgreSQL** 16+ (local o Docker)
- **Git**

### 1. Clonar e Instalar

```bash
git clone <repository-url>
cd academicore
npm install
```

### 2. Configurar Entorno

```bash
cp .env.example .env
# Editar .env con tus credenciales de base de datos y secretos JWT
```

Para PostgreSQL local:
```env
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/academicore"
```

Para Docker Compose (ver paso 3):
```env
DATABASE_URL="postgresql://academicore:academicore_pass@db:5432/academicore"
```

### 3. Configurar Base de Datos

**Opción A: PostgreSQL Local**
```bash
npm run prisma:migrate    # Ejecutar migraciones (incluyen triggers de nota final y SATA)
cd apps/backend
npm run prisma:seed       # Cargar datos de ejemplo
```

`npm run db:setup` (desde `apps/backend`) hace las dos cosas: migra y carga los datos de ejemplo.

**Opción B: Docker Compose (incluye PostgreSQL)**
```bash
docker-compose up -d      # Iniciar PostgreSQL en segundo plano
npm run prisma:migrate
cd apps/backend
npm run prisma:seed
```

### 4. Iniciar Servidores de Desarrollo

```bash
npm run dev
```

Esto inicia tanto el backend (http://localhost:3000) como el frontend (http://localhost:5173) simultáneamente.

**O por separado:**
```bash
npm run dev:backend       # Solo backend
npm run dev:frontend      # Solo frontend
```

### 5. Iniciar Sesión

Visita http://localhost:5173 e inicia sesión con uno de los usuarios de ejemplo (definidos en `apps/backend/src/shared/seed.ts`):

| Rol | Correo | Contraseña |
|-----|--------|------------|
| Administrador | `admin@academicore.com` | `admin123` |
| Profesor | `prof.garcia@academicore.com` | `teacher123` |
| Coordinador | `coord.sistemas@academicore.com` | `coord123` |
| Estudiante | `ana.garcia@academicore.com` | `student123` |

También existen usuarios para pruebas E2E (`admin.e2e`, `teacher.e2e`, `student.e2e` en `@academicore.com`, con las mismas contraseñas por rol).

## Estructura del Proyecto

```
academicore/
├── apps/
│   ├── backend/          # API REST con Express
│   │   ├── src/
│   │   │   ├── main.ts   # Punto de entrada del servidor
│   │   │   ├── app.ts    # Configuración de la aplicación Express
│   │   │   ├── modules/  # Módulos de características (auth, estudiantes, early-warning, etc.)
│   │   │   ├── middleware/
│   │   │   ├── shared/
│   │   │   └── test/     # Pruebas de integración (Vitest)
│   │   ├── prisma/       # Esquema de ORM y migraciones
│   │   ├── scripts/      # Manual de usuario y scripts de SATA
│   │   └── package.json
│   ├── frontend/         # Aplicación SPA en React
│   │   ├── src/
│   │   │   ├── pages/    # Componentes de rutas
│   │   │   ├── components/
│   │   │   ├── services/ # Clientes de API
│   │   │   ├── store/    # Context (auth, estado)
│   │   │   ├── App.tsx   # Enrutamiento
│   │   │   └── main.tsx  # Punto de entrada
│   │   ├── tests/visual/ # Pruebas Playwright (visuales y flujo de SATA)
│   │   └── package.json
├── docs/                 # Documentación
│   ├── processes.md      # Documentación de procesos de negocio
│   ├── schema.dbml       # Esquema de base de datos (formato DBML)
│   └── sata/             # Notas de implementación y guía de prueba de SATA
├── docker-compose.yml    # Contenedores de PostgreSQL + backend
├── .env.example          # Plantilla de entorno
└── package.json          # Raíz del workspace
```

## Comandos Disponibles

### Desarrollo

```bash
npm run dev              # Iniciar backend + frontend concurrentemente
npm run dev:backend      # Solo backend (ts-node-dev con recarga automática)
npm run dev:frontend     # Solo frontend (servidor de desarrollo Vite)
```

**Desde dentro de `apps/` (opcional):** El monorepo usa *npm workspaces*. Tras `npm install` en la raíz del repositorio, puedes ejecutar los mismos scripts en cada paquete; equivalen a los atajos de la raíz:

```bash
cd apps/frontend && npm run dev   # igual que: npm run dev:frontend (desde la raíz)
cd apps/backend && npm run dev    # igual que: npm run dev:backend (desde la raíz)
cd apps/frontend && npm run build && npm run lint
cd apps/backend && npm run prisma:seed
```

### Construcción

```bash
npm run build:backend    # TypeScript → JavaScript
npm run build:frontend   # TypeScript → Vite bundle
```

### Base de Datos

```bash
npm run prisma:generate  # Regenerar cliente Prisma después de cambios de esquema
npm run prisma:migrate   # Ejecutar migraciones pendientes (interactivo)
npm run prisma:studio    # Abrir GUI de Prisma Studio
```

Desde `apps/backend`:
```bash
npm run prisma:seed      # Cargar base de datos con datos de ejemplo
npm run db:setup         # Migrar + cargar datos de ejemplo
```

### Calidad de Código y Pruebas

```bash
cd apps/frontend && npm run lint   # Verificación de ESLint (solo frontend)
npm test                           # Pruebas unitarias del backend (Vitest)
npm run test:integration           # Pruebas de integración del backend (requiere la base de datos)
npm run test:visual                # Pruebas Playwright del frontend (requiere `npm run dev`)
npm run test:visual:update         # Regenerar las capturas de referencia
```

### Scripts de SATA (desde `apps/backend`)

```bash
npm run sata:demo        # Cargar estudiantes de demostración con alertas en todos los estados (--clean para quitarlos)
npm run sata:cohort      # Cargar la cohorte sintética (--confirm; --clean para quitarla)
npm run sata:measure     # Medir los tiempos de respuesta de SATA
npm run sata:evaluate    # Evaluar fuera de línea la estimación del riesgo sobre la cohorte sintética
```

## Descripción General de la Arquitectura

### Backend (Express + Prisma + Zod)

El backend sigue una arquitectura modular con patrones consistentes:

**Cada módulo tiene 5 archivos:**
- `<modulo>.router.ts` — Definiciones de endpoints REST con middleware de autenticación
- `<modulo>.controller.ts` — Manejadores de solicitudes que analizan DTOs y delegan al servicio
- `<modulo>.service.ts` — Lógica de negocio y consultas Prisma
- `<modulo>.dto.ts` — Esquemas de validación Zod + tipos TypeScript
- `index.ts` — Re-exporta router y servicio

**Archivos Clave:**
- `src/main.ts` — Arranque del servidor; auto-carga si la BD está vacía (solo no-prod)
- `src/app.ts` — Monta todos los routers de módulos bajo `/api`
- `src/config/env.ts` — Validación Zod de todas las variables de entorno (fail-fast al inicio)
- `src/middleware/auth.middleware.ts` — Validación JWT y autorización basada en roles
- `src/middleware/error.middleware.ts` — Manejo centralizado de errores
- `src/shared/http-error.ts` — Clase `HttpError` para manejo limpio de errores
- `src/shared/prisma.client.ts` — Cliente Prisma singleton
- `src/shared/seed.ts` — Lógica de carga reutilizable

**Autenticación:**
- JWT con tokens de acceso (15m por defecto) + refresh (7d por defecto)
- Payload: `{ sub, email, roles[], userType }`; tipos de usuario ADMIN, TEACHER y STUDENT
- Rol COORDINATOR: se asigna a un usuario mediante `user_roles` y limita su acceso a las carreras que el administrador le asigna (`coordinator_careers`)
- Eliminación lógica: La mayoría de entidades usan campo `deletedAt`; los servicios filtran

**Base de Datos:**
- PostgreSQL 16 con ORM Prisma
- Esquema: `apps/backend/prisma/schema.prisma`
- Triggers y procedimientos almacenados: las migraciones de Prisma instalan la generación del historial académico (`fn_generate_academic_record`) y `sp_enroll_student`. El trigger de estado `AT_RISK`, la auditoría de cambios de nota y `sp_drop_enrollment_subject` están en `apps/backend/src/migrations/*.sql` y se aplican manualmente
- Modelos clave: User → Student/Teacher, Career, Subject, AcademicPeriod, Group, Enrollment, Grade, AcademicRecord, Certification, AuditLog y, para SATA, RiskAssessment, RiskAlert, RiskIntervention, RiskModel y CoordinatorCareer

### Frontend (React + Vite + Material-UI)

Una aplicación de página única moderna con rutas y interfaz en español.

**Archivos Clave:**
- `src/App.tsx` — Configuración de enrutamiento (rutas públicas y autenticadas)
- `src/main.tsx` — Punto de entrada de React
- `src/services/api.ts` — Instancia Axios con interceptor JWT; redirige a `/login` en 401
- `src/store/auth.context.tsx` — Estado de autenticación (React Context); token y usuario en localStorage
- `src/services/<modulo>.service.ts` — Cliente de API para cada módulo backend
- `src/pages/` — Componentes de ruta
- `src/components/layout/` — AppLayout, Sidebar, TopBar, NotificationBell

**Rutas Clave:**
- Públicas: `/login`, `/registro` (solicitud de admisión), `/verify/:code` (verificación de certificados)
- Todos los roles: `/dashboard`, `/anuncios`
- Administrador: `/usuarios`, `/carreras`, `/materias`, `/periodos`, `/aulas`, `/departamentos`, `/grupos`, `/inscripciones`, `/contenido`, `/evaluaciones`, `/calificaciones`, `/solicitudes-registro`, `/certifications`, `/auditoria`, `/configuracion`, `/calendario`, `/pagos`, `/reportes`
- Profesor: `/mis-grupos` y `/mis-grupos/:groupId` (pestañas Evaluaciones, Calificaciones, Contenido, Temario y Riesgo)
- Estudiante: `/mi-inscripcion`, `/inscribir-materias`, `/mi-contenido`, `/mis-calificaciones`, `/mi-carrera`, `/historial-calificaciones`, `/academic-history`, `/certifications`, `/mis-pagos`
- Alerta temprana: `/alertas-riesgo` y `/alertas-riesgo/:id` (coordinador y administrador), `/alertas-riesgo/modelo` y `/coordinadores` (administrador)

## Alerta Temprana Académica (SATA)

SATA estima el riesgo de que cada estudiante repruebe cada materia inscrita y avisa a tiempo para intervenir:

1. **Evaluación del riesgo.** Cada calificación guardada (o una reevaluación pedida por el administrador) recalcula once indicadores de la inscripción: avance, promedio, tendencia, entregas omitidas, intento, prerrequisitos, promedio general, materias pendientes, carga, retiros y nota requerida. Con ellos se proyecta la nota final, se calcula la probabilidad de reprobar y se asigna un nivel BAJO, MEDIO o ALTO con sus tres factores principales en lenguaje claro.
2. **Alertas.** Un nivel ALTO con evidencia suficiente abre una alerta y avisa al profesor del grupo y a los coordinadores de la carrera. La alerta se reconoce, se atiende con intervenciones (tutoría, reunión, ajuste de carga, etc.), se descarta o se resuelve; se resuelve sola si el riesgo baja y se reabre si vuelve a ALTO.
3. **Cierre.** Al cerrar el período, las alertas vencen y guardan si el estudiante aprobó.

SATA nunca cambia el estado académico ni la inscripción del estudiante; es independiente del estado `AT_RISK`. Los umbrales y la evidencia mínima se configuran en `/configuracion` (sección «Alerta temprana»). El código está en `apps/backend/src/modules/early-warning`; el proceso completo se describe en `docs/processes.md`.

> **Aviso — modelo predictivo:** la pantalla `/alertas-riesgo/modelo`, la tabla `risk_models`, las rutas `/api/early-warning/models*` y los scripts `sata:cohort` y `sata:evaluate` pertenecen a un modelo predictivo (aprendizaje automático) experimental, **no implementado por completo y fuera del alcance del análisis y diseño de SATA**. Puede omitirse en la revisión: sin un modelo activo, SATA estima el riesgo con los pesos fijos de la regla.

## Documentación

- **`docs/processes.md`** — Flujos de procesos de negocio (matrícula, calificación, certificación, pagos, etc.), reglas de validación y responsabilidades por rol. Incluye **candados de UI del estudiante frente al ciclo académico** (ventana de inscripción, cuota de inscripción por período, siguiente período). **Debe mantenerse sincronizado con cambios de código.**
- **`docs/schema.dbml`** — Esquema de base de datos en formato DBML (todas las tablas, enums, relaciones, índices). **Debe actualizarse cuando cambia el esquema Prisma.**
- **`docs/e2e-admin-playbook.md`**, **`docs/e2e-teacher-playbook.md`**, **`docs/e2e-student-playbook.md`** — Guías E2E para usuarios de prueba sembrados (`admin.e2e`, `teacher.e2e`, `student.e2e`).
- **`docs/business-processes-catalog.md`** — Catálogo de procesos de negocio.
- **`docs/sata/MANUAL_TEST_GUIDE.md`** y **`docs/sata/IMPLEMENTATION_NOTES.md`** — Guía de prueba manual de SATA con los cuatro roles y notas de implementación.
- **`CLAUDE.md`** — Guía del asistente de IA para trabajar con este código.

**Manual de usuario (opcional):** Con ambos servidores en marcha (`npm run dev`), `npm run generate:manual` genera `manuals/user-manual.html` y `user-manual.pdf` a partir de `apps/backend/scripts/generate-manual.js`.

## Variables de Entorno

Variables requeridas (copiar de `.env.example`):

```env
# Base de Datos
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/academicore

# JWT (mín 32 caracteres cada una)
JWT_SECRET=tu-secreto-aleatorio-largo-aqui
JWT_REFRESH_SECRET=otro-secreto-aleatorio-largo-aqui

# Opcional
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
PORT=3000
NODE_ENV=development
VITE_API_URL=http://localhost:3000/api
VITE_E2E_PREFILL=false   # true: precarga el login con usuarios de prueba
```

## Despliegue con Docker

Se proporciona `docker-compose.yml` para despliegue en contenedores:

```bash
docker-compose up       # Iniciar PostgreSQL + backend
docker-compose down     # Detener servicios
```

Servicios:
- `db` — PostgreSQL 16 (puerto 5432, health-check)
- `api` — Backend Express (puerto 3000), construido desde `apps/backend/Dockerfile`

El frontend generalmente se sirve por separado (hosting estático, imagen Docker o servidor de desarrollo).

## Flujo de Trabajo de Desarrollo

1. **Desarrollo de Características**: Crear rama desde `main`
2. **Cambios de Esquema**: Modificar `apps/backend/prisma/schema.prisma`, luego:
   ```bash
   npm run prisma:generate    # Actualizar cliente Prisma
   npm run prisma:migrate     # Crear migración
   ```
3. **Agregar Características**: Crear archivos de módulo siguiendo el patrón de 5 archivos
4. **Actualizar Documentación**: Mantener sincronizado `docs/processes.md` y `docs/schema.dbml`
5. **Probar**: Ejecutar localmente con `npm run dev`
6. **Commit**: Usar commits convencionales (feat, fix, refactor, docs, chore)
7. **Push y PR**: Crear PR contra `main`

## Rendimiento y Seguridad

- **Helmet** — Encabezados de seguridad HTTP
- **CORS** — Configurado para origen del frontend
- **JWT** — Autenticación segura basada en tokens con rotación de refresh
- **bcryptjs** — Hash de contraseñas
- **Eliminación Lógica** — Preserva integridad de datos sin eliminación física
- **Auditoría** — Registro de solo-escritura de todos los cambios
- **Validación Zod** — Validación de entrada en límites de API

## Problemas Comunes

### Error de conexión a base de datos
- Verifica que PostgreSQL está ejecutándose: `psql -U postgres`
- Comprueba `DATABASE_URL` en `.env`
- Para Docker: Asegúrate de que Docker Compose está activo: `docker-compose ps`

### La migración falla
```bash
npm run prisma:migrate    # Resolver conflictos interactivamente
npm run prisma:generate   # Regenerar cliente
```

### Puerto ya en uso
- Backend (3000): `lsof -i :3000` y matar proceso, o cambiar `PORT` en `.env`
- Frontend (5173): Vite incrementará automáticamente el puerto si no está disponible

### Datos de ejemplo no aparecen
Asegúrate de que la base de datos esté vacía, o borra manualmente las tablas antes de cargar:
```bash
cd apps/backend && npm run prisma:seed
```

## Licencia

[Añade tu licencia aquí]

## Soporte

Para problemas, solicitudes de características o contribuciones, utiliza el rastreador de problemas de GitHub.

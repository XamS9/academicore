# Business Processes — Academicore

This document describes every business process the application currently handles. It must be kept up to date whenever a process is added, modified, or removed.

---

## 1. Authentication & Session Management

**Actors:** All users (public)

| Step | Description |
|------|-------------|
| 1 | User submits email + password to `POST /api/auth/login` |
| 2 | System verifies credentials (bcrypt), checks user is active (`isActive=true`) and not soft-deleted |
| 3 | Returns JWT access token (short-lived) + refresh token (long-lived) + user info |
| 4 | Frontend stores tokens in localStorage, attaches Bearer token on every request |
| 5 | On 401, frontend redirects to `/login` |

**Refresh flow:** `POST /api/auth/refresh` exchanges a valid refresh token for a new access token.

**Login page:** Includes a "¿Eres nuevo? Crear cuenta" link to `/registro` for student self-registration.

---

## 2. User Management

**Actors:** ADMIN

CRUD on the `User` entity (supertype for Student/Teacher/Admin).

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List | `GET /api/usuarios` | Includes roles |
| Get | `GET /api/usuarios/:id` | Full user with roles |
| Create | `POST /api/usuarios` | Hashes password (bcrypt 10 rounds), assigns userType |
| Update | `PATCH /api/usuarios/:id` | firstName, lastName, email |
| Delete | `DELETE /api/usuarios/:id` | Soft delete (sets `deletedAt`) |
| Toggle active | `PATCH /api/usuarios/:id/toggle-active` | Enables/disables login |

**Rules:** Email must be unique. Deleted/inactive users cannot log in.

**Frontend:** All user types are managed from a single `/usuarios` page. A `ToggleButtonGroup` filter (Todos / Administradores / Docentes / Estudiantes) switches the table columns, row actions, and create/edit forms to the appropriate type. The separate `/estudiantes` and `/profesores` routes redirect to `/usuarios`.

---

## 3. Student Lifecycle Management

**Actors:** ADMIN (full CRUD), TEACHER (read), STUDENT (read own)

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List | `GET /api/estudiantes` | With user (id, name, email, isActive) & career (id, name) |
| Get | `GET /api/estudiantes/:id` | Full profile |
| Get by user | `GET /api/estudiantes/by-user/:userId` | Lookup by user FK |
| Self-register | `POST /api/auth/register` | Public — see Process 1a below |
| Admin create | `POST /api/usuarios` (userType=STUDENT) | Admin creates from the Estudiantes filter on `/usuarios`; backend auto-generates student profile |
| Update user fields | `PATCH /api/usuarios/:userId` | firstName, lastName, email — called in parallel with student update |
| Update student fields | `PATCH /api/estudiantes/:id` | academicStatus, careerId (optional) |
| Approve | `PATCH /api/estudiantes/:id/approve` | Sets `User.isActive=true` + `academicStatus=ACTIVE` atomically |
| Delete | `DELETE /api/estudiantes/:id` | Soft delete (also used to reject a pending registration) |

**Academic statuses:** PENDING, ACTIVE, AT_RISK, ELIGIBLE_FOR_GRADUATION, SUSPENDED, GRADUATED, WITHDRAWN.
- `PENDING` — set on self-registered students awaiting admin approval; user login is blocked (`isActive=false`)
- All other transitions are manual admin actions via the edit dialog

**Frontend admin create flow:** With the Estudiantes filter active on `/usuarios`, "Nuevo Usuario" opens a unified create form with role selector. Setting role to Estudiante and saving calls `POST /api/usuarios` with `userType: "STUDENT"`.

**Frontend edit flow:** The edit dialog shows Nombre, Apellido, Correo, Código (read-only), Estado académico, and Carrera. The career selector is locked by default — admin must click the lock icon to unlock it, which displays a warning about academic history impact. Saving fires two parallel requests: `PATCH /api/usuarios/:userId` and `PATCH /api/estudiantes/:id`.

**Frontend approve flow:** PENDING students show a green checkmark button in the Estudiantes table and on the `/solicitudes-registro` page. One click calls `PATCH /api/estudiantes/:id/approve`.

---

## 3a. Student Self-Registration

**Actors:** Public (unauthenticated)

| Step | Description |
|------|-------------|
| 1 | Prospective student visits `/registro` (public page, no auth required) |
| 2 | Step 1 — fills in firstName, lastName, email, password (min 6 chars) |
| 3 | Step 2 — selects a career from the active careers grid (fetched from the now-public `GET /api/carreras`) |
| 4 | Step 3 — reviews a summary and submits |
| 5 | `POST /api/auth/register` creates User (`isActive=false`) + Student (`academicStatus=PENDING`, auto-generated `studentCode`) in one transaction. Returns `{ message, studentId, uploadToken }` where `uploadToken` is a short-lived JWT (30 min) scoped to `purpose: "admission_upload"` |
| 6 | Step 4 — **Upload admission documents**: the frontend advances to a document upload step showing required doc types (ID card, high school diploma, photo). Each file is uploaded via `POST /api/admission-documents` authenticated with the `uploadToken`. The "Finalizar" button is enabled only when all required docs are uploaded |
| 7 | Success screen informs student their account and documents are pending review |
| 8 | Admin reviews the request at `/solicitudes-registro`: views uploaded docs, approves/rejects each one individually (see Process 30) |
| 9 | On approval: admin clicks "Aprobar estudiante" (only enabled when all required docs are APPROVED). Backend calls `PATCH /api/usuarios/:id/toggle-active` which checks `allRequiredApproved(studentId)` before activating; sets `isActive=true` + `academicStatus=ACTIVE` atomically |
| 10 | Student can now log in |

**Rules:** Email must be unique. Duplicate email returns HTTP 409. Career must be active. Student cannot log in until approved (`isActive=false` blocks login). All three required admission document types (ID_CARD, HIGH_SCHOOL_DIPLOMA, PHOTO) must be uploaded and APPROVED before the admin can activate the account.

---

## 4. Teacher Management

**Actors:** ADMIN (full CRUD), TEACHER (read own)

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List | `GET /api/profesores` | With full user object (id, name, email, …) |
| Get | `GET /api/profesores/:id` | Includes groups taught |
| Get by user | `GET /api/profesores/by-user/:userId` | Lookup by user FK |
| Create | `POST /api/usuarios` (userType=TEACHER) | Admin creates from the Docentes filter on `/usuarios`; role locked to TEACHER; backend auto-generates teacher profile |
| Update user fields | `PATCH /api/usuarios/:userId` | firstName, lastName, email — called in parallel with teacher update |
| Update teacher fields | `PATCH /api/profesores/:id` | employeeCode, department |
| Delete | `DELETE /api/profesores/:id` | Soft delete |

**Rules:** Employee code must be unique. One-to-one with User. Department is selected from the `departments` catalogue (see Process 23; admins maintain it at `/departamentos`).

**Frontend create flow:** With the Docentes filter active on `/usuarios`, the "Nuevo Docente" button opens a user-creation form (Nombre, Apellido, Correo, Contraseña) with the role field pre-set to "Docente" and disabled.

**Frontend edit flow:** The edit dialog shows Nombre, Apellido, Correo, Código de empleado, and a Departamento dropdown populated from `GET /api/departments`. Saving fires two parallel requests: `PATCH /api/usuarios/:userId` and `PATCH /api/profesores/:id`.

---

## 5. Career Management

**Actors:** ADMIN (full CRUD), TEACHER/STUDENT (read)

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List | `GET /api/carreras` | Basic list — **public, no auth required** (needed for self-registration) |
| Get | `GET /api/carreras/:id` | Includes CareerSubjects with subject details — **public, no auth required** |
| Create | `POST /api/carreras` | name, code (unique), totalSemesters |
| Update | `PATCH /api/carreras/:id` | Any field |
| Delete | `DELETE /api/carreras/:id` | Soft delete |
| Toggle active | `PATCH /api/carreras/:id/toggle-active` | Enable/disable |
| Add subject to plan | `POST /api/carreras/:id/subjects` | ADMIN — body: `subjectId`, `semesterNumber`, `isMandatory` |
| Update plan row | `PATCH /api/carreras/:id/subjects/:subjectId` | ADMIN — `semesterNumber` / `isMandatory` |
| Remove from plan | `DELETE /api/carreras/:id/subjects/:subjectId` | ADMIN |

A career has many subjects via the `CareerSubject` bridge (semesterNumber, isMandatory).

**Frontend:** On `/carreras`, the **plan de estudios** action (icono de libro) opens a dialog to list, add, and remove materias for that carrera. La pantalla `/materias` solo define catálogo global; el vínculo carrera↔materia se gestiona aquí.

---

## 6. Subject & Prerequisite Management

**Actors:** ADMIN (full CRUD), TEACHER/STUDENT (read)

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List | `GET /api/materias` | Includes prerequisites and tuitionAmount |
| Get | `GET /api/materias/:id` | Both "prereqs of this" and "is prereq for" |
| Create | `POST /api/materias` | name, code (unique), credits, optional `prerequisiteIds[]`, optional `tuitionAmount` |
| Update | `PATCH /api/materias/:id` | Any field including `prerequisiteIds[]` and `tuitionAmount` |
| Delete | `DELETE /api/materias/:id` | Soft delete |
| Add prerequisite | `POST /api/materias/:id/prerequisites` | Links subject to prereq |
| Remove prerequisite | `DELETE /api/materias/:id/prerequisites/:prereqId` | Removes link |

**Prerequisite cycle validation:** When `prerequisiteIds` is provided in create/update, the service runs a BFS traversal (`assertNoCycle`) that follows transitive prerequisites to detect if adding the new prereqs would create a cycle. If a cycle is detected, the request is rejected with HTTP 400.

**Tuition amount:** Each subject may have an optional `tuitionAmount` (Decimal). **Open enrollment** (available groups, cart) always uses **`credits × SystemSettings.creditCost`** for displayed totals. **Monthly installments** use **`credits × creditCost`** per enrolled subject by default; if the student has a **PENDING or APPROVED** `tuition_group_request` for that subject in the period, that line uses **`tuitionAmount` when set** (otherwise credits × cost), matching the tutoría request pricing.

**Frontend:** The admin `/materias` page includes inline prerequisite selection (MUI Autocomplete multiple), a tuition amount field, and a "Temario" button per subject to manage syllabus topics (see Process 29).

**Rules:** Subject codes are globally unique. Prerequisites form a directed acyclic graph — cycles are rejected. Prerequisites are checked at enrollment time (see Process 10).

---

## 7. Academic Period Management

**Actors:** ADMIN (full CRUD + toggle), TEACHER/STUDENT (read)

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List | `GET /api/periodos` | All periods |
| Active | `GET /api/periodos/active` | Only isActive=true |
| Get | `GET /api/periodos/:id` | Full details |
| Create | `POST /api/periodos` | name, startDate, endDate, enrollmentOpen; optional `enrollmentPhaseStartDate`, `enrollmentPhaseEndDate` (ISO dates) |
| Update | `PATCH /api/periodos/:id` | Dates, name, optional enrollment phase dates |
| Toggle enrollment | `PATCH /api/periodos/:id/toggle-enrollment` | Opens/closes enrollment window |

**Rules:** `enrollmentOpen` gates student enrollment together with optional **enrollment phase dates**: if set, self-service enrollment is only effective between those calendar days (UTC). After the end date, the API sets `enrollmentOpen` to false automatically on the next relevant request (`syncEnrollmentPhaseAutoClose`). List/get responses include `enrollmentOpenEffective` for UI. `isActive` marks the current semester.

**Fase de calificación vs inscripciones:** Cuando `status = GRADING`, las inscripciones deben estar siempre cerradas (`enrollmentOpen = false`). La fase de calificación ocurre al **final** del ciclo; no puede activarse con inscripciones abiertas. Al pasar a `GRADING` (`start-grading`), el sistema cierra inscripciones automáticamente. No se permite abrir inscripciones ni alternarlas mientras el período está en `GRADING`; cualquier `PATCH` que intente `enrollmentOpen: true` en ese estado es rechazado, y si hubiera datos inconsistentes se corrige a cerrado al guardar.

---

## 8. Classroom Management

**Actors:** ADMIN (full CRUD), TEACHER/STUDENT (read)

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List | `GET /api/aulas` | Active classrooms |
| Get | `GET /api/aulas/:id` | Details |
| Create | `POST /api/aulas` | name, building, capacity |
| Update | `PATCH /api/aulas/:id` | Any field |
| Toggle active | `PATCH /api/aulas/:id/toggle-active` | Enable/disable |
| Delete | `DELETE /api/aulas/:id` | Soft delete |

Classrooms are assigned to groups via the scheduling process (see Process 9).

---

## 9. Group & Schedule Management

**Actors:** ADMIN (full CRUD + scheduling), TEACHER (read own groups + manage content/evaluations/grades via group detail page), STUDENT (read enrolled groups)

### Group CRUD

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List | `GET /api/grupos?periodId=` | Optional period filter |
| Get | `GET /api/grupos/:id` | Includes subject, teacher, classrooms, period |
| By teacher | `GET /api/grupos/teacher/:teacherId` | Teacher's groups |
| Students in group | `GET /api/grupos/:id/students` | Enrolled students (status=ENROLLED) for grade entry |
| Create | `POST /api/grupos` | `subjectId`, `academicPeriodId`, `teacherId`, `maxStudents`, optional `groupCode` (vacío = auto: prefijo desde código/nombre de materia + secuencia por materia/período), optional `deliveryMode` (`ON_SITE` \| `VIRTUAL` \| `HYBRID`, default presencial) |
| Update | `PATCH /api/grupos/:id` | `maxStudents`, optional `groupCode`, optional `deliveryMode` |
| Toggle active | `PATCH /api/grupos/:id/toggle-active` | Enable/disable |

### Teacher Group Hub (Frontend UX)

Teachers access all group-specific actions from a dedicated **Group Detail Page** reachable from **Mis Grupos**. The list page shows each group with a "Ver Detalles" button that navigates to `/mis-grupos/:groupId`. The detail page has three tabs:

| Tab | Content |
|-----|---------|
| Evaluaciones | Evaluation table + create/edit/delete + submissions viewer with inline grade entry |
| Calificaciones | Grade matrix for all enrolled students across all evaluations |
| Contenido | Topic accordion + content item CRUD |
| Temario | Subject-level syllabus progress — mark topics as covered (week number, date, notes), undo, progress bar (see Process 29) |

The **Evaluaciones** tab includes a submissions viewer dialog (opened per evaluation) that shows each enrolled student's submission content (text, link, or file) and a grade input field next to each row. Teachers can review submissions and enter grades in one view, then save all grades with a single button.

The separate `/contenido`, `/evaluaciones`, and `/calificaciones` routes remain available for ADMIN users with their group-dropdown selectors. They are no longer shown in the TEACHER sidebar.

### Classroom Scheduling

| Step | Description |
|------|-------------|
| 1 | Admin submits `classroomId`, `dayOfWeek` (1=Lunes … 7=Domingo), `startTime`, `endTime` (`HH:mm`) for a group |
| 2 | System checks for **room conflicts** (same classroom, same day, overlapping times) |
| 3 | System checks for **teacher conflicts** (same teacher, same day, overlapping times) |
| 4 | If conflict found: returns 409 with message |
| 5 | If clear: creates `GroupClassroom` record |

**Endpoint:** `POST /api/grupos/:id/classrooms`

**Frontend:** On `/grupos`, **Aulas y horario** (icono de calendario) lists `GroupClassroom` slots and adds new ones. Grupos con modalidad **virtual** no requieren aula física; **mixto** puede combinar bloques presenciales y actividad en línea (la modalidad es informativa/reglamentaria).

### Modalidad presencial / virtual

Each `Group` has `deliveryMode`: **ON_SITE** (presencial), **VIRTUAL** (sin sede), **HYBRID** (mixto). No sustituye el horario en `group_classrooms` para aulas físicas; sirve para reglas de negocio y UX (p. ej. ocultar asignación de aula si es solo virtual).

---

## 10. Student Enrollment (Core Process)

**Actors:** ADMIN (enroll any student), STUDENT (self-enrollment to own profile)

**Endpoint:** `POST /api/enrollments/enroll`

**Implementation:** `enrollments.service.ts` runs a Prisma transaction (the REST API does **not** call SQL `sp_enroll_student`; migrations still ship that function for parity or direct DB use).

| Step | Validation | HTTP |
|------|------------|------|
| 1 | Academic period exists | 400 |
| 2 | Period has `enrollmentOpen = true` | 400 |
| 3 | Student exists and not soft-deleted | 400 |
| 4 | Student status in {ACTIVE, AT_RISK, ELIGIBLE_FOR_GRADUATION} | 400 |
| 5 | Group exists and `isActive = true` | 400 |
| 6 | Group has capacity (`currentStudents < maxStudents`) | 400 |
| 7 | Prerequisites satisfied (records + co-requisite in same period allowed) | 400 |
| 8 | Student not already enrolled in this group | 400 |
| 9 | Enrolled subject count for period is below `maxSubjectsPerEnrollment` (system settings) | 400 |

**On success:**
- Creates or retrieves `Enrollment` for student+period
- Creates `EnrollmentSubject` (status = ENROLLED)
- Increments `group.currentStudents`
- **Inscription fee:** If this call created the **first** `Enrollment` row for that student+period, and `SystemSettings.inscriptionFee > 0`, creates a `StudentFee` for the active `FeeConcept` whose name contains `"inscripci"` (if one exists), unless one already exists for that student+concept+period. **Amount** = `SystemSettings.inscriptionFee` (not the fee concept catalog amount). If `inscriptionFee` is 0, no automatic inscription fee is created. Due date: +30 days from enrollment.
- **Monthly tuition (matrícula por período):** El sistema ya **no** crea un cargo único de «Matrícula de materia» por cada inscripción a grupo. Por materia inscrita, la base de mensualidades es **`credits × SystemSettings.creditCost`**, salvo que exista solicitud de tutoría **PENDING o APPROVED** para esa materia en el período, en cuyo caso aplica **`tuitionAmount` si está definido** (precio tutoría). Tras cumplir la inscripción al período (cuota de inscripción **pagada** si `inscriptionFee > 0`, o de inmediato si es 0), las **mensualidades** se sincronizan: el total se divide en **`12 ÷ cyclesPerYear`** cuotas (`StudentFee` del concepto «Mensualidad», `installmentNumber` 1…N, vencimientos mensuales desde `academic_period.start_date`). Al inscribir, dar de baja materias o **crear solicitud de tutoría** se **recalculan** las cuotas **pendientes** respetando las ya pagadas.

### Subject Drop

**Endpoint:** `PATCH /api/enrollments/drop` — `enrollments.service.dropSubject` (Prisma); updates subject to DROPPED and decrements group count.

### Read Operations

| Endpoint | Roles |
|----------|-------|
| `GET /api/enrollments/student/:studentId` | Authenticated (STUDENT: own only via resource checks) |
| `GET /api/enrollments/period/:periodId` | ADMIN |
| `GET /api/enrollments/me/nav-state` | STUDENT (UI gating: pending inscription payment, enrollment window) |

---

## 11. Assessment & Grading (Core Process)

**Actors:** ADMIN, TEACHER (CRUD); STUDENT (read own)

### Evaluation Types

| Operation | Endpoint |
|-----------|----------|
| List | `GET /api/tipos-evaluaciones` |
| Create | `POST /api/tipos-evaluaciones` |

Types: Examen, Practica, Proyecto, etc.

### Evaluations (per group)

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| By group | `GET /api/evaluaciones/group/:groupId` | All evaluations |
| Get | `GET /api/evaluaciones/:id` | With type details |
| Create | `POST /api/evaluaciones` | Validates weight sum <= 100 per group |
| Update | `PATCH /api/evaluaciones/:id` | Re-validates weight sum |
| Delete | `DELETE /api/evaluaciones/:id` | Hard delete |

**Rule:** Sum of evaluation weights per group must not exceed 100%.

### Grades

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| By evaluation | `GET /api/grades/evaluation/:evaluationId` | All grades for one assessment |
| My grades in group (current) | `GET /api/grades/me/group/:groupId` | STUDENT only; requires active `enrollment_subject.status = ENROLLED` |
| My grades in group (historial) | `GET /api/grades/me/group/:groupId/history` | STUDENT only; any non-`DROPPED` enrollment for that group (e.g. COMPLETED/FAILED) — used by **Historial de calificaciones** |
| By student+group | `GET /api/grades/student/:studentId/group/:groupId` | ADMIN/TEACHER unrestricted; STUDENT only if `ENROLLED` in group |
| Record | `POST /api/grades` | Upsert (evaluationId, studentId, score) |
| Bulk record | `POST /api/grades/bulk` | Transactional array upsert |

**Rules:**
- Score stored as decimal(5,2) and never above the evaluation's `maxScore` (HTTP 400). `maxScore` cannot be lowered below a grade already given.
- `gradedBy` captures the user who entered the grade. `gradedAt` changes only when the score changes: saving the whole grade matrix again keeps the dates of the other grades.
- After the grades are committed, the affected enrollments are sent to the early warning system (Process 31). Saving a grade never waits for it and never fails because of it.

---

## 12. Academic Record Generation (Automated)

**Trigger:** `fn_generate_academic_record` — fires AFTER INSERT OR UPDATE on `grades`.

| Step | Description |
|------|-------------|
| 1 | Get groupId from the evaluation |
| 2 | Get academicPeriodId from the group |
| 3 | Calculate total weight of all evaluations in the group |
| 4 | Calculate weight already graded for this student |
| 5 | If `graded_weight < total_weight` → EXIT (wait for remaining grades) |
| 6 | Calculate weighted final grade: `SUM(score / max_score * 100 * weight) / SUM(weight)` |
| 7 | Determine `passed = (finalGrade >= system_settings.passing_grade)` (60 if there are no settings) |
| 8 | Determine attemptNumber (increment on retry, keep on update) |
| 9 | UPSERT into `academic_records` |

### Read Operations

| Endpoint | Description |
|----------|-------------|
| `GET /api/academic-records/student/:studentId` | All records |
| `GET /api/academic-records/student/:studentId/period/:periodId` | Records by period |
| `GET /api/academic-records/student/:studentId/averages` | Credit-weighted GPA per period |
| `GET /api/academic-records/student/:studentId/passed` | Passed subjects only |
| `GET /api/academic-records/student/:studentId/failed` | Failed subjects only |

**Rules:** Final grade only generated when ALL evaluations are graded. Pass threshold: `passingGrade` in System Settings. Changing the rule or the threshold does not recalculate existing records; a record is recalculated when one of its grades is saved again. GPA: `SUM(grade * credits) / SUM(credits)`.

---

## 13. Certification & Credential Issuance (Core Process)

**Actors:** ADMIN (issue/revoke/manage criteria), STUDENT (read own), PUBLIC (verify)

### Certification Types
- **DEGREE** — career-specific (criteria row with `careerId`): typically `requireAllMandatory`, `minGrade`, `minCredits`
- **TRANSCRIPT** — historial / expediente; eligibility from criteria (GPA, credits)
- **COMPLETION** — constancia de terminación; also the type used when **auto-issuing** after all mandatory career subjects are passed (see `grades.service` → `checkAndAutoIssueCertifications`)

Enrollment status is **not** a certification type: inscripción vigente se consulta en **Mi inscripción** / datos de matrícula, no como certificado verificable.

**Not implemented:** certificados ligados a un **conjunto arbitrario de materias** o a **una sola materia** definida al crear el criterio (habría que extender el modelo, p. ej. tabla de requisitos por materia o por lista de `subject_id`).

### Criteria Management

| Operation | Endpoint |
|-----------|----------|
| List criteria | `GET /api/certificaciones/criteria` |
| Create criteria | `POST /api/certificaciones/criteria` |

Each criteria defines: certificationType, careerId (optional), minGrade, validityMonths, minCredits, requireAllMandatory.

### Issue Certificate

**Endpoint:** `POST /api/certificaciones/issue`

| Step | Description |
|------|-------------|
| 1 | Fetch `CertificationCriteria` for the requested type |
| 2 | Calculate student's cumulative credit-weighted GPA |
| 3 | If `minGrade` set: verify GPA >= minGrade |
| 4 | If `requireAllMandatory` and careerId: verify all mandatory subjects passed |
| 5 | If `minCredits` set: verify total passed credits >= minCredits |
| 6 | Generate unique `verificationCode` (UUID) |
| 7 | Generate `documentHash` = SHA256(JSON.stringify({dto, issuedAt, issuedBy})) |
| 8 | Calculate `expiresAt` = now + validityMonths |
| 9 | Create certification with status = ACTIVE |
| 10 | Create audit log entry (action = ISSUED) |

### Other Operations

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| Verify (public) | `GET /api/certificaciones/verify/:code` | No auth required |
| List all | `GET /api/certificaciones` | ADMIN |
| By student | `GET /api/certificaciones/student/:studentId` | Authenticated |
| Revoke | `POST /api/certificaciones/:id/revoke` | ADMIN, sets status=REVOKED + reason |
| Download PDF | `GET /api/certificaciones/:id/pdf` | Authenticated |

---

## 14. Audit Logging

**Actors:** ADMIN (read-only)

Append-only log capturing changes across the system.

| Field | Description |
|-------|-------------|
| entityType | Which model was affected |
| entityId | UUID of the affected record |
| action | CREATED, UPDATED, DELETED, REVOKED, ISSUED, ENROLLED, DROPPED, STATUS_CHANGE |
| performedBy | UserId of actor (nullable) |
| oldValues / newValues | JSONB snapshots |
| ipAddress | Request origin |

| Endpoint | Description |
|----------|-------------|
| `GET /api/auditoria` | Latest 50, filterable by entityType |
| `GET /api/auditoria/entity/:entityType/:entityId` | History of a single entity |

**Rules:** No updates or deletes allowed — append-only for compliance.

---

## 15. Course Content Management

**Actors:** ADMIN (full CRUD on all groups), TEACHER (CRUD on own groups), STUDENT (read-only on enrolled groups with paid inscription fee)

Content is organized per **Group** (not per Subject), so each teacher customizes their own section's materials.

### Topics (syllabus sections)

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List by group | `GET /api/topics/group/:groupId` | All authenticated |
| Get | `GET /api/topics/:id` | All authenticated |
| Create | `POST /api/topics` | ADMIN, TEACHER |
| Update | `PATCH /api/topics/:id` | ADMIN, TEACHER |
| Delete | `DELETE /api/topics/:id` | ADMIN, TEACHER (cascades content items) |
| Reorder | `PATCH /api/topics/group/:groupId/reorder` | ADMIN, TEACHER |

Topics have a `sortOrder` (unique per group), optional description, and an optional `weekNumber` that maps the topic to a specific week of the academic period.

**Week-based organization:** When `weekNumber` is set, the UI groups topics under a week header showing the calendar date range automatically computed from the period's `startDate` (Week N starts at `startDate + (N-1)*7 days`). No manual date entry is needed — dates update automatically when content is reused in a new period.

**Automatic content cloning on group creation:** When a new group is created (`POST /api/grupos`), the system automatically looks for the most recently created group for the same subject that has topics. If found, all its topics and content items are cloned into the new group, preserving `weekNumber`, `sortOrder`, title, description, and material content. The week-based dates auto-derive from the new period's `startDate`. No teacher action is required — the new group is ready to use immediately.

### Content Items (materials within a topic)

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List by topic | `GET /api/content-items/topic/:topicId` | All authenticated |
| Get | `GET /api/content-items/:id` | All authenticated |
| Create | `POST /api/content-items` | ADMIN, TEACHER |
| Update | `PATCH /api/content-items/:id` | ADMIN, TEACHER |
| Delete | `DELETE /api/content-items/:id` | ADMIN, TEACHER |

Each content item has a `type` field:
- **TEXT** — plain text notes or descriptions
- **LINK** — URL to an external resource
- **FILE_REF** — reference/URL to a file (no upload — just a pointer)

The UI shows each item's `createdAt` as "Publicado el DD MMM YYYY" for both teachers and students.

**Rules:**
- Topics and content items use `sortOrder` with a unique constraint per parent for ordering
- Deleting a topic cascades to delete all its content items
- Hard deletes (no soft delete — content is ephemeral per semester)
- Auto-clone on group creation replaces any pre-existing topics in the new group (new groups are empty, so this is always a fresh copy)
- Student access to topics/content/evaluations/submissions for a group requires `ENROLLED` status **and** the period's inscription fee in `PAID` status. If unpaid, API returns 403 and content remains locked.

---

## 16. System Settings Management

**Actors:** ADMIN (read/write), TEACHER/COORDINATOR/STUDENT (read; students do not receive the `risk*` fields)

Single-row configuration table that controls system-wide academic parameters. Previously hardcoded values are now admin-configurable.

### Settings

| Setting | Field | Default | Description |
|---------|-------|---------|-------------|
| Passing Grade | `passingGrade` | 60 | Minimum grade to pass a subject (0–100 scale). Used by DB trigger `fn_generate_academic_record`. |
| Max Subjects per Enrollment | `maxSubjectsPerEnrollment` | 7 | Maximum subjects a student can enroll in per academic period. Enforced by `enrollments.service` (and mirrored in SQL `sp_enroll_student` if used outside the API). |
| Max Evaluation Weight | `maxEvaluationWeight` | 100 | Maximum sum of evaluation weights per group. Enforced by the evaluations service. |
| AT_RISK Threshold | `atRiskThreshold` | 3 | Number of failed subjects that triggers AT_RISK status. Used by DB trigger `fn_update_student_academic_status`. |
| Credit Cost | `creditCost` | 0 | Global rate per credit. **Open enrollment** display uses `credits × creditCost`. **Monthly installments** sum that per enrolled subject, unless the student has a **PENDING/APPROVED** tutoría request for that subject—then `tuitionAmount` applies when set (`syncMonthlyTuitionInstallments`). |
| Inscription fee | `inscriptionFee` | 5000 | Amount for the automatic **first enrollment per period** inscription charge. Used when creating the pending `StudentFee` tied to the active `"inscripci"` fee concept. If set to **0**, the automatic inscription fee is not generated. |
| Cycles per year | `cyclesPerYear` | 2 | Must be one of **1, 2, 3, 4, 6, 12**. **Months per academic cycle** = `12 / cyclesPerYear` (e.g. 2 → 6 months per period). Drives how many monthly tuition installments are generated per period. |
| Max credits per subject | `maxCreditsPerSubject` | 24 | Upper limit for `Subject.credits` on create/update. Enforced by `subjects.service`. Admins cannot lower this value while any non-deleted subject has a higher `credits` count. |
| Early warning enabled | `riskEnabled` | false | Turns on risk evaluation (Process 31). The demo seed sets it to true. |
| Minimum evidence | `riskMinGradedWeightPct` | 20 | Graded weight (%) from which an assessment can open alerts. Must be ≤ 100 − `passingGrade`. |
| MEDIUM threshold | `riskMediumThreshold` | 0.35 | Probability of failing from which the level is MEDIUM. Must be below the HIGH one. |
| HIGH threshold | `riskHighThreshold` | 0.60 | Probability of failing from which the level is HIGH and an alert opens. |
| Reference credits | `riskMaxCreditsReference` | 30 | Credits that count as a 100 % load. |

### Operations

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| Get settings | `GET /api/configuracion` | All authenticated |
| Update settings | `PATCH /api/configuracion` | ADMIN |

**Rules:**
- Exactly one row exists (seeded on first run, no create/delete via API)
- SQL triggers read from `system_settings` with `COALESCE` fallbacks for safety
- Changes take effect immediately for new operations (no restart needed)
- `updatedBy` tracks which admin last modified settings

---

## 17. In-App Notifications

**Actors:** All authenticated users (read own), System (creates via services)

Polling-based notification system. Other services create notifications as side effects (enrollment, grading, payments, announcements, certifications).

### Notification Types

`GRADE_POSTED`, `ENROLLMENT_CONFIRMED`, `CERTIFICATION_ISSUED`, `ANNOUNCEMENT`, `PAYMENT_DUE`, `PAYMENT_CONFIRMED`, `GENERAL`, `RISK_ALERT`

### Operations

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List own | `GET /api/notifications?unreadOnly&limit&offset` | Authenticated |
| Unread count | `GET /api/notifications/unread-count` | Authenticated |
| Mark read | `PATCH /api/notifications/:id/read` | Authenticated (own only) |
| Mark all read | `PATCH /api/notifications/read-all` | Authenticated |

### Integration Points

| Trigger | Source service | Type |
|---------|---------------|------|
| Grade posted | `grades.service` → `bulkUpsert()` | `GRADE_POSTED` |
| Enrollment confirmed | `enrollments.service` → `enrollStudent()` | `ENROLLMENT_CONFIRMED` |
| Certification issued | `certifications.service` → `issue()` | `CERTIFICATION_ISSUED` |
| Announcement published | `announcements.service` → `create()` | `ANNOUNCEMENT` |
| Fee assigned | `payments.service` → `assignFee()` | `PAYMENT_DUE` |
| Payment confirmed | `payments.service` → `pay()` | `PAYMENT_CONFIRMED` |
| Risk alert opened or reopened | `early-warning` → `alerts.service` | `RISK_ALERT` (teacher → group, coordinators → alert) |

**Frontend:** Bell icon with badge in TopBar, polls unread count every 30 seconds.

---

## 18. Payments (Simulated)

**Actors:** ADMIN (manage fee concepts + assign fees), STUDENT (view own fees + pay)

Mock payment flow — no real payment gateway. Generates reference codes and records transactions.

### Fee Concepts (catalog)

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List | `GET /api/payments/fee-concepts` | ADMIN |
| Create | `POST /api/payments/fee-concepts` | ADMIN |
| Update | `PATCH /api/payments/fee-concepts/:id` | ADMIN |

### Student Fees

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List (student's own) | `GET /api/payments/student-fees` | Authenticated |
| Assign fee | `POST /api/payments/student-fees` | ADMIN |
| Assign bulk | `POST /api/payments/student-fees/bulk` | ADMIN |

**Automatic inscription fee:** When a student enrolls in **at least one group** for a period for the **first** time (first `Enrollment` row for that student+period), if `SystemSettings.inscriptionFee > 0`, the system creates a pending `StudentFee` using the active fee concept whose name contains `"inscripci"` (e.g. “Inscripción semestral”), if such a concept exists. The charged **amount** comes from **`SystemSettings.inscriptionFee`**. One fee per student per period for that concept; further group adds in the same period do not duplicate it. With `inscriptionFee = 0`, no automatic inscription fee line is created.

**Monthly tuition installments:** After the inscription requirement is satisfied (`inscriptionFee = 0` or the inscription `StudentFee` is **PAID**), `syncMonthlyTuitionInstallments` materializes **`12 / cyclesPerYear`** pending fees (concept «Mensualidad académica» / name contains `"mensualidad"`). The total sums, per enrolled subject, **`credits × creditCost`** by default, or **`tuitionForSubject`** (fixed `tuitionAmount` when set) when the student has a **PENDING or APPROVED** `tuition_group_request` for that subject in the period. Paying the inscription triggers generation; enroll/drop/**tuition request create** triggers recalculation of **pending** installments (paid installments kept).

### Payment Flow

**Endpoint:** `POST /api/payments/pay/:studentFeeId`

| Step | Description |
|------|-------------|
| 1 | Validate fee exists, status=PENDING, student owns it |
| 2 | Accept payment method (CARD, TRANSFER, CASH) |
| 3 | Generate reference code: `PAY-{uuid.slice(0,8).toUpperCase()}` |
| 4 | Transaction: create Payment record + update StudentFee.status=PAID |
| 5 | Create notification (PAYMENT_CONFIRMED) |
| 6 | Create audit log entry |

**Fee statuses:** PENDING, PAID, OVERDUE, CANCELLED.

---

## 19. Student Self-Enrollment

**Actors:** STUDENT (enroll self), ADMIN (enroll any student)

Extended from Process 10. Students can now enroll themselves into available groups for their career.

### New Endpoints

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| Available groups | `GET /api/enrollments/available-groups` | STUDENT |
| Enroll (self) | `POST /api/enrollments/enroll` | ADMIN, STUDENT |

### Self-Enrollment Flow

| Step | Description |
|------|-------------|
| 1 | Student browses available groups (filtered by career, active period, excluding already-enrolled) |
| 2 | Student selects a group and submits enrollment |
| 3 | Controller resolves `studentId` from JWT for STUDENT; ADMIN must pass `studentId` in body |
| 4 | `enrollments.service.enrollStudent` validates prerequisites, capacity, max subjects, etc. (same rules as Process 10) |
| 5 | On success: enrollment row + subject + group counter + inscription `StudentFee` on first period enrollment + per-subject tuition `StudentFee` (see Process 10) + notification (`ENROLLMENT_CONFIRMED`) |

### Tuition Display

`GET /api/enrollments/available-groups` returns a `computedTuition` field per group as **`credits × SystemSettings.creditCost` only** (open enrollment ignores `Subject.tuitionAmount`). For **solicitudes de tutoría** (active groups below `minStudentsToOpenGroup` after enrollment closes), `GET /api/enrollments/tuition-request-options` lists career groups under the minimum **and** groups the student is **already enrolled in** that are still under the minimum (`isMyEnrolledGroup`). It returns `computedTuition` using **`Subject.tuitionAmount` when set**, otherwise the same credit-based formula. `POST /api/enrollments/tuition-request` rejects duplicate enrollment in another section of the same subject but **allows** the request when the student is already in the same under-minimum `groupId`. Creating a request triggers **mensualidad resync** so installments include tutoría-priced subjects when applicable. The cart sidebar on `/inscribir` shows:
- Per-row "Matrícula: $X" for each group with tuition > 0
- A "Total matrícula" summary at the bottom
- The confirmation dialog also lists per-item and total tuition

**Rules:** Same validation chain as admin enrollment (Process 10). Student ownership enforced at the controller level.

---

## 20. Announcements

**Actors:** ADMIN (full CRUD), TEACHER (CRUD own), all authenticated (read relevant)

Targeted communication system with audience-based delivery.

### Operations

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List all | `GET /api/announcements` | ADMIN, TEACHER |
| My announcements | `GET /api/announcements/my` | Authenticated |
| Get | `GET /api/announcements/:id` | Authenticated |
| Create | `POST /api/announcements` | ADMIN, TEACHER |
| Update | `PATCH /api/announcements/:id` | ADMIN, TEACHER |
| Delete | `DELETE /api/announcements/:id` | ADMIN |

**List pagination:** `GET /api/announcements` and `GET /api/announcements/my` accept optional query `page` (default `1`) and `pageSize` (default `20`, max `100`). Response shape: `{ data, total, page, pageSize }` (newest first by `publishedAt`).

**Frontend:** `/anuncios` uses that pagination (table footer). Admin flows for **inscripciones** (período + diálogo estudiante/grupo), **contenido**, **evaluaciones** y **calificaciones** use searchable autocomplete pickers for período/grupo so large catalogues stay usable without rendering huge dropdowns.

### Audience Types

| Audience | Target resolution |
|----------|------------------|
| `ALL` | All students |
| `CAREER` | Students in the specified career (`targetId` = careerId) |
| `GROUP` | Students enrolled in the specified group (`targetId` = groupId) |

### On Create

1. Resolve targeted user IDs based on audience type
2. Create announcement record
3. Fan-out notifications to all resolved users via `notificationsService.createBulk()`

---

## 21. Calendar Events

**Actors:** ADMIN (full CRUD), all authenticated (read)

Academic calendar management for holidays, exam weeks, deadlines, and other events.

### Operations

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List | `GET /api/calendar-events?periodId&upcoming` | Authenticated |
| Get | `GET /api/calendar-events/:id` | Authenticated |
| Create | `POST /api/calendar-events` | ADMIN |
| Update | `PATCH /api/calendar-events/:id` | ADMIN |
| Delete | `DELETE /api/calendar-events/:id` | ADMIN |

### Event Types

`HOLIDAY`, `EXAM_WEEK`, `DEADLINE`, `OTHER`

Events optionally link to an academic period. The `upcoming` filter returns events with `startDate >= today`.

---

## 22. Reports & Analytics

**Actors:** ADMIN (read-only)

Aggregation queries on existing data — no new tables required.

| Endpoint | Returns |
|----------|---------|
| `GET /api/reports/enrollment-stats` | Enrollment count per period, grouped by career |
| `GET /api/reports/pass-fail` | Pass/fail counts from academic records per period |
| `GET /api/reports/gpa-trends` | Average GPA per period from academic records |
| `GET /api/reports/at-risk` | At-risk student count + list |
| `GET /api/reports/summary` | Combined dashboard stats (students, teachers, periods, enrollments, at-risk, pending fees) |

**Frontend:** Admin reports page with 4 chart cards (recharts): enrollment bar chart, pass/fail pie chart, GPA trend line chart, at-risk student count.

---

## 23. Department Catalogue

**Actors:** ADMIN (create/update/delete), all authenticated (list)

Catalogue of academic departments for the **Departamento** dropdown when creating/editing teachers (`/usuarios`). The `teachers.department` field remains a **string** matching `departments.name` (not an FK).

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List | `GET /api/departments` | All authenticated |
| Create | `POST /api/departments` `{ name }` | ADMIN |
| Update | `PATCH /api/departments/:id` `{ name }` | ADMIN |
| Delete | `DELETE /api/departments/:id` | ADMIN |

**Rename:** `PATCH` updates `departments.name` and runs `UPDATE teachers SET department = newName WHERE department = oldName` for non-deleted teachers so docente assignments stay aligned.

**Delete:** Rejected if any non-deleted teacher has `department` equal to that catalogue name (admin must clear or reassign in Usuarios first).

**Frontend:** `/departamentos` (admin sidebar — Gestión Académica). Non-admin users are redirected from the page; API still enforces `authorize("ADMIN")` on writes.

Initial seed still creates a baseline set of department names; admins may extend the catalogue from the UI.

---

## 24. Signup Request Management

**Actors:** ADMIN

Admin-facing queue for reviewing and acting on pending student self-registrations (see Process 3a).

| Operation | Endpoint | Notes |
|-----------|----------|-------|
| List pending | `GET /api/estudiantes` (filtered client-side to `academicStatus=PENDING`) | Returns all students; PENDING ones shown in the queue |
| Get student docs | `GET /api/admission-documents/student/:studentId` | Lists uploaded admission documents per student |
| Approve doc | `POST /api/admission-documents/:id/approve` | Marks individual document as APPROVED |
| Reject doc | `POST /api/admission-documents/:id/reject` | Marks individual document as REJECTED with reason |
| Approve student | `PATCH /api/usuarios/:id/toggle-active` | Activates login + sets ACTIVE status atomically. **Blocked** unless all required doc types are APPROVED |
| Reject student | `DELETE /api/estudiantes/:id` | Soft-deletes student record; associated User is not deleted |

**Frontend:** `/solicitudes-registro` page shows only PENDING students with a summary card (pending count), a DataTable (name, email, career, date, **docs status**), and per-row Approve / Reject actions. A "Documentos" column shows a chip with approved/total count — clicking opens a document review dialog where admin can view each uploaded file, approve or reject individual documents (with rejection reason), and see current status. The "Aprobar estudiante" button is **disabled** until all 3 required document types are APPROVED (matches backend gate). Reject opens a confirmation dialog. Empty state is shown when the queue is clear. Also accessible from the admin dashboard quick actions.

---

## 25. Draft Enrollment (Cart-Based Self-Enrollment)

**Actors:** STUDENT

Extended from Process 19. Students build a "cart" of desired groups before confirming enrollment.

### Frontend UX

The `/inscribir` page has a two-panel layout:
- **Left panel** — Available groups table with prerequisite status indicators (✓ or ⚠), capacity chip, and "Add to cart" button per row
- **Right panel** — Cart showing selected groups, total credits, prerequisite warnings, and a "Confirm" button

| Icon | Meaning |
|------|---------|
| ✓ green | All prerequisites passed |
| ⚠ yellow | One or more prerequisites not yet passed (hover to see which) |

### Prerequisite Information

`GET /api/enrollments/available-groups` now returns enriched data per group:
- `prerequisitesMet: boolean` — whether the student has passed all prerequisites
- `subject.prerequisites[]` — list of prerequisites, each with `{ id, name, code, met: boolean }`

Computed server-side by comparing the student's `AcademicRecord` (passed=true) against each subject's `subject_prerequisites`.

### Enrollment Flow

| Step | Description |
|------|-------------|
| 1 | Student adds groups to cart (no enrollment yet — pure UI state) |
| 2 | Student can remove groups from cart freely |
| 3 | Student clicks "Confirmar inscripción" |
| 4 | System calls `POST /api/enrollments/enroll` for each cart item sequentially |
| 5 | Each item is validated by `sp_enroll_student` (prerequisites, capacity, etc.) |
| 6 | Items that fail show individual error messages; successful items are confirmed |
| 7 | Available groups list refreshes to exclude newly enrolled subjects |

**Rules:** Students can add subjects with unmet prerequisites to the cart but receive a warning. Final validation is server-side. Students can freely modify the cart before confirming.

---

## 26. Subject Drop (Baja de Materia)

**Actors:** STUDENT (own active-period subjects), ADMIN

Students can drop individual subjects while the enrollment is still ACTIVE (i.e., before period is closed).

### Frontend UX

`/mi-inscripcion` page shows all enrollment history. Subjects with `status = ENROLLED` and belonging to an ACTIVE enrollment show a "Dar de baja" button. Clicking it opens a confirmation dialog.

### Drop Flow

| Step | Description |
|------|-------------|
| 1 | Student clicks "Dar de baja" on an ENROLLED subject |
| 2 | Confirmation dialog shown with subject name |
| 3 | On confirm: `PATCH /api/enrollments/drop` with `{ enrollmentSubjectId }` |
| 4 | Stored procedure `sp_drop_enrollment_subject` sets status = DROPPED, decrements `group.currentStudents` |
| 5 | Page refreshes; dropped subject shows "Baja" chip |

**Rules:** Only ENROLLED subjects in an ACTIVE enrollment can be dropped. COMPLETED, FAILED, and DROPPED subjects do not show the button.

---

## 27. End Academic Period Workflow

**Actors:** ADMIN

### Period Lifecycle

Academic periods follow a three-phase state machine:

```
OPEN  →  GRADING  →  CLOSED
```

| Status | enrollmentOpen | Description |
|--------|---------------|-------------|
| OPEN | true or false | Ciclo en curso; las inscripciones pueden estar abiertas o cerradas según la ventana institucional |
| GRADING | **always false** | Fase final del ciclo: inscripciones **cerradas** obligatoriamente; docentes cargan calificaciones finales |
| CLOSED | false | Período cerrado; histórico inmutable |

**Invariante:** `status = GRADING` y `enrollmentOpen = true` **nunca** pueden darse a la vez. El backend lo valida en `PATCH` y rechaza `toggle-enrollment` en fase `GRADING`.

### Phase 1 — Iniciar Calificación (OPEN → GRADING)

**Endpoint:** `PATCH /api/academic-periods/:id/start-grading` (ADMIN)

| Step | Description |
|------|-------------|
| 1 | Admin clicks "Iniciar Calificación" button on a period row |
| 2 | Sets `enrollmentOpen = false` (siempre), `status = GRADING` — cierra inscripciones aunque estuvieran abiertas |
| 3 | Writes AuditLog entry (STATUS_CHANGE) |
| 4 | Teachers see their groups but can no longer accept new students |

### Phase 2 — Monitoring

**Endpoint:** `GET /api/academic-periods/:id/progress` (ADMIN)

Returns per-group grading completion:
- `totalGroups` / `completedGroups` / `overallPct`
- Per group: total grade slots (enrolled students × evaluations) vs graded slots

Admin can open the **Progress Drawer** from the period row (AssessmentIcon button) to view live grading progress.

A group is "complete" when all enrolled students have grades for all evaluations. Groups with no evaluations or no enrolled students are automatically considered complete.

### Phase 3 — Cerrar Período (GRADING → CLOSED)

**Endpoint:** `POST /api/academic-periods/:id/close` (ADMIN)
Body: `{ force: boolean }`

| Step | Description |
|------|-------------|
| 1 | Admin opens Progress Drawer, clicks "Cerrar Período" |
| 2 | Confirmation dialog shows incomplete groups (if any) |
| 3 | If incomplete groups exist: admin must check "Forzar cierre" checkbox to proceed |
| 4 | On confirm: backend runs the close transaction (see below) |

**Close transaction (atomic):**
1. Lock period row for update
2. If `force=true`: generate `AcademicRecord(finalGrade=0, passed=false)` for any student-group pair missing a record
3. Update all ENROLLED `EnrollmentSubject` → COMPLETED (if passed) or FAILED
4. Update all ACTIVE `Enrollment` → CLOSED
5. Deactivate all `Group` rows in the period (`isActive=false`)
6. Update `AcademicPeriod`: `status=CLOSED`, `isActive=false`, `enrollmentOpen=false`
7. Write AuditLog entry
8. After the commit: expire the period's active risk alerts with the final result (Process 31). If this step fails the close stands and `expiredAlerts` is `null` in the response
9. Send GENERAL notification to all students: "Tu período académico ha sido cerrado. Tus calificaciones finales ya están disponibles."

**Rules:**
- A period must be in GRADING status to be closed
- While `status = GRADING`, `enrollmentOpen` must remain `false`; opening enrollments or toggling them in that phase is rejected by the API
- Closed periods are immutable (update and toggle-enrollment endpoints reject changes)
- `force=true` is required if any groups have incomplete grading
- The existing DB trigger `fn_generate_academic_record` continues to handle individual grade-level record generation during GRADING phase; the close transaction only fills gaps for force-closed groups

---

## 28. Student UI Locks vs Academic Cycle

**Source:** `GET /api/enrollments/me/nav-state` and `StudentNavProvider` (`apps/frontend`).

The student sidebar and route gates use the **active** period (`isActive = true`), **`enrollmentOpen`**, and whether there is a **pending inscription fee** (PENDING/OVERDUE `StudentFee` for that period whose fee concept name contains `"inscripci"`).

| Lock | Meaning in UI |
|------|----------------|
| `pendingInscriptionPayment` | **Mi Inscripción**, **Mi Contenido**, **Mis Calificaciones** are hidden; user is steered to **Mis pagos** until the inscription fee is paid. |
| `enrollmentOpen === false` | **Inscribir materias** is hidden (no new enrollments this period). |
| No active period | Enrollment-related routes follow the same “no period” handling as when flags are false. |

**Intended behavior across the cycle**

1. **Enrollment window** (`period.status = OPEN` and `enrollmentOpen = true`): the student enrolls in groups first; the **first** enrollment in that period generates the period’s inscription charge; then they **pay** to unlock learning content and grades for that period.

2. **After the enrollment window closes until grading starts** (`OPEN` with `enrollmentOpen = false`): **Inscribir materias** disappears. For students who **already paid**, there are **no further payment-related UI changes** in the sidebar—**Mi Inscripción**, **Contenido**, and **Calificaciones** stay available as before. Students who never enrolled during the window can no longer self-enroll for that period.

3. **Grading phase** (`status = GRADING`, `enrollmentOpen` always false): same sidebar logic as (2) for payment and visibility—**no extra gating step** is introduced solely because the period entered grading; teachers enter final grades.

4. **Period closed; later a new period becomes active**: the student must **enroll again** in groups for the **new** period and **pay the new period’s inscription fee** again (a new `StudentFee` is created on first enrollment in that period—see Process 18).

**Note:** The frontend does **not** read `period.status` (OPEN/GRADING/CLOSED) for these flags; behavior is driven by `isActive`, `enrollmentOpen`, and pending inscription payment. Closing a period deactivates it; the next `isActive` period resets the enrollment/payment story for that cycle.

---

## 29. Course Syllabus & Progress Tracking

**Actors:** ADMIN (manage syllabus topics per subject), TEACHER (mark progress per group), STUDENT (read-only progress)

Standardized curriculum topics are defined per **Subject** (not per Group). Teachers track which topics they've covered in their specific group, and students can see overall progress.

### Syllabus Topic Management (Admin)

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| List topics | `GET /api/syllabus/subjects/:subjectId/topics` | All authenticated |
| Create topic | `POST /api/syllabus/subjects/:subjectId/topics` | ADMIN |
| Update topic | `PUT /api/syllabus/topics/:id` | ADMIN |
| Delete topic | `DELETE /api/syllabus/topics/:id` | ADMIN |
| Reorder topics | `PUT /api/syllabus/subjects/:subjectId/topics/reorder` | ADMIN |

Topics have `sortOrder` (unique per subject), `title`, and optional `description`. Reorder uses a two-phase update (offset then final) to avoid unique constraint conflicts.

**Frontend:** Admin manages syllabus topics from the `/materias` page via a "Temario" button per subject row. Opens a dialog with ordered topic list, up/down reorder arrows, add/edit/delete actions.

### Teacher Progress Tracking

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| Get group progress | `GET /api/syllabus/groups/:groupId/progress` | TEACHER, STUDENT (enrolled) |
| Mark topic covered | `POST /api/syllabus/groups/:groupId/progress` | TEACHER (own group only) |
| Remove progress | `DELETE /api/syllabus/groups/:groupId/progress/:topicId` | TEACHER (own group only) |

**Frontend (Teacher):** The "Temario" tab on the group detail page (`/mis-grupos/:groupId`) shows:
- Progress bar: `N/total` topics covered with percentage
- Topic list with CheckCircle/RadioButtonUnchecked icons
- "Marcar como visto" button → dialog with week number, date, and optional notes
- Undo button to remove progress entry

**Frontend (Student):** The student content page shows a read-only "Temario" tab (visible only when syllabus topics exist) with the same progress bar and checked/unchecked topic list.

**Rules:**
- Teacher can only mark progress in their own groups
- One progress entry per (group, topic) — upsert semantics
- Topic must belong to the group's subject
- Student can only view progress for groups they are enrolled in
- Deleting a SyllabusTopic cascades to delete all GroupTopicProgress for that topic
- Deleting a Group cascades to delete all GroupTopicProgress for that group

---

## 30. Admission Document Management

**Actors:** Public (upload during registration), STUDENT (view own), ADMIN (review/approve/reject)

Scanned documents uploaded by prospective students during self-registration. Required document types must all be APPROVED before the admin can activate the student account.

### Required Document Types

Constant `REQUIRED_ADMISSION_DOC_TYPES`: `ID_CARD`, `HIGH_SCHOOL_DIPLOMA`, `PHOTO`

All types: `ID_CARD`, `HIGH_SCHOOL_DIPLOMA`, `PHOTO`, `MEDICAL_CERT`, `OTHER` (last two are optional/future use).

### Operations

| Operation | Endpoint | Roles |
|-----------|----------|-------|
| Get required types | `GET /api/admission-documents/required-types` | Public |
| Upload document | `POST /api/admission-documents` | Upload token OR authenticated student |
| List own docs | `GET /api/admission-documents/me` | STUDENT |
| List by student | `GET /api/admission-documents/student/:studentId` | ADMIN |
| Approve document | `POST /api/admission-documents/:id/approve` | ADMIN |
| Reject document | `POST /api/admission-documents/:id/reject` | ADMIN (body: `{ reason }`) |

### Upload Flow

1. During self-registration, `POST /api/auth/register` returns an `uploadToken` (JWT, 30-minute expiry, claim `{ sub: studentId, purpose: "admission_upload" }`)
2. Frontend shows the required doc types with file upload inputs
3. Each file is uploaded via the existing `/api/uploads` multer middleware, then a document record is created via `POST /api/admission-documents`
4. The `authenticateAdmissionUpload` middleware accepts either the upload token or a regular JWT (for re-uploads from student profile)
5. Re-uploading the same document type replaces the previous one (old file is cleaned up)

### Review Flow

1. Admin opens `/solicitudes-registro` and sees pending students with a "Documentos" column
2. Clicking the docs chip opens a review dialog listing each uploaded document
3. Admin can approve or reject each document individually (rejection requires a reason)
4. A notification is sent to the student on each approve/reject action
5. The "Aprobar estudiante" button is disabled until all 3 required types are APPROVED

### Enrollment Gate

The admission document check rides on the existing `academicStatus` gate:
- Student stays `PENDING` (and `isActive=false`) until admin activates them
- `users.service.toggleActive()` checks `admissionDocumentsService.allRequiredApproved(studentId)` before activating a STUDENT
- If any required doc is missing or not APPROVED, activation fails with HTTP 400
- `enrollments.service` already rejects enrollment for non-ACTIVE students (line 20) — no additional code needed

---

## 31. Early Academic Warning (SATA)

**Actors:** System (evaluates, daily job), TEACHER (reads their own groups, records attendance), COORDINATOR (works the alerts of their careers; reads the risk configuration), ADMIN (risk configuration, catalogs, reevaluation, model, coordinator assignment; reads every alert). Students never see SATA data. Teachers never see interventions, causes or commitments.

Measures each student's risk of failing each enrolled subject with configurable criteria, explains the number, opens alerts by severity and records the follow-up. It never changes `students.academic_status`, an enrollment or a grade. Design documents: `docs/tareas markdown/`, `docs/proposal/prompt_SATA_configurabilidad.md`. What was built and how it differs from them: `docs/sata/IMPLEMENTATION_NOTES.md`.

### Risk evaluation (2.0)

| Step | Description |
|------|-------------|
| 1 | Triggered when a grade is committed (single or bulk), when attendance is saved or imported, by the daily job, or by the admin for a whole period (optionally one career) |
| 2 | Stops if `riskEnabled` is false, the period is CLOSED or the subject is not `ENROLLED` |
| 3 | Computes the indicators: graded weight, average, trend, missed submissions (count and %), late submissions, attempt, prerequisite grade, GPA, pending failed subjects, load, drops, required grade, absences (count, %, consecutive). Excused absences never count |
| 4 | Loads the criteria in force: the global ones, with the student's career overrides replacing those with the same code |
| 5 | Evaluates each active criterion (indicator, condition, threshold, optional window of days, evaluation-type filter, late-as-absence) |
| 6 | **Band rule:** within one indicator group (same indicator; all attendance indicators; all submission indicators) only the criterion with most points counts |
| 7 | **Risk index** = sum of counted points, capped at 100 (RULES). With an active model the number is the probability × 100 (MODEL) |
| 8 | **Severity** = the level whose band contains the number, raised to the highest floor (`min_severity`) of the criteria that fired |
| 9 | Skipped criteria and decided results: if the result is already decided (passed or failed for sure) only REQ_UNREACHABLE can fire |
| 10 | Stores the assessment with its config version, triggered criteria and explanation; in the same transaction, updates the alert |

**Rules:** While the period is OPEN the total weight is at least `maxEvaluationWeight`. Below `riskMinGradedWeightPct` the assessment is stored but opens no alert, unless a criterion with `forces_alert` fires; in that case only the floors decide the severity. REQ_UNREACHABLE (required grade above 100) is a system criterion: its indicator and condition cannot change.

### Risk configuration (P-06)

| Step | Description |
|------|-------------|
| 1 | ADMIN edits a draft: General (on/off, evidence, load reference), Criterios (global or per career; «Restaurar valores por defecto»), Niveles de gravedad (bands, colours, alerts, notifications, response days), Catálogos |
| 2 | The draft is validated (first band at 0, no overlapping bands, most severe level opens alerts, codes unique per scope, windows only on absence/submission indicators) |
| 3 | «Simular» evaluates an open period with the draft without writing: counts by severity now vs. draft, alerts that would open, reopen, escalate, de-escalate or resolve |
| 4 | «Guardar cambios» stores the whole configuration as a new `risk_config_versions` row and writes an audit log. «Guardar y reevaluar» also reevaluates the chosen period |
| 5 | Levels and system items are never deleted, only deactivated. Deleting a career deletes its overrides |

Catalog changes apply at once and are audited. COORDINATOR sees P-06 read-only at `/alertas-riesgo/configuracion`.

### Alerts (3.0)

`OPEN → ACKNOWLEDGED → IN_INTERVENTION → RESOLVED / DISMISSED / EXPIRED`

| Event | Effect |
|-------|--------|
| Severity reaches a level that opens alerts (with evidence, or forced) | Opens the alert, or reopens it if it was resolved or dismissed. Sets `response_due_at` = now + the level's response days. Notifies the teacher and/or coordinators as the level says |
| Severity goes up to another alerting level | ESCALATE: severity updated, new due date, notifications again |
| Severity goes down but still alerts | DE_ESCALATE: severity updated, no notification |
| Severity goes to a level that auto-resolves | Resolves the active alert automatically |
| Coordinator takes it | ACKNOWLEDGED, with a person responsible |
| Coordinator registers an intervention | IN_INTERVENTION. Type, channel, date (not in the future), participants, duration, outcome, causes, notes, optional commitments. «Referido» needs the destination; «Plan acordado» needs the next follow-up date; items marked «requiere nota» need notes (≥ 10 characters) |
| Coordinator updates a commitment | Status MET, PARTIALLY_MET or NOT_MET, with history (`risk_commitment_updates`) |
| Coordinator resolves | RESOLVED with a reason from the catalog (and a note if it requires one). «Compromisos cumplidos» is only allowed with no pending commitments |
| Coordinator dismisses | DISMISSED with a reason (and a note if required). Not allowed if it has interventions |
| Period closes | Active alerts become EXPIRED, pending commitments CANCELLED. Every alert stores whether the student passed |

Each change writes a `risk_alert_events` row (timeline) and an `audit_logs` row with `entityType = 'risk_alert'`. An action not allowed in the current status answers 409. The inbox shows overdue alerts («Sin respuesta» when `response_due_at` passed without an intervention).

### Attendance

| Step | Description |
|------|-------------|
| 1 | The teacher opens the «Asistencia» tab of the group, picks a date and marks each student Presente, Falta, Tardanza or Justificada |
| 2 | Saving replaces the session of that date. The date cannot be in the future, every student must be enrolled in the group, and a CLOSED period is read-only |
| 3 | CSV import (`código,fecha,estado`, comma or semicolon, up to 2 MB): every row is validated first; any error rejects the whole file and lists every error |
| 4 | The affected students are reevaluated |

### Daily job

Runs once per day (checked every hour; `system_settings.risk_last_daily_run_at`). Reevaluates the enrollments whose indicators change with time alone (an evaluation became overdue, attendance recorded, a windowed criterion's window moved) and sends `RISK_FOLLOW_UP` reminders for commitments due and follow-up dates reached, to the coordinator assigned to the alert or, if none, to the coordinators of the student's career. ADMIN can run it with `POST /daily-job/run`.

### Explanation

Every assessment answers «¿Cómo se calculó?»: the criteria that fired with their points (the ones not counted by the band rule shown apart), the sum and cap, the band and floors that set the severity, the evidence, and the config version. Under MODEL it shows the contribution of each indicator instead of points. Teachers see it for their groups (drawer from the «Riesgo» tab); coordinators in the alert detail.

### Predictive model (7.0)

The admin trains a logistic regression with closed periods and tests it on a later one. A version can be activated only if its AUC beats the risk index and the «average below the passing grade» rule by 0.05, and the false-negative rate differs by at most 10 points between careers. P-07 shows the calibration as a chart and a table and the coefficients in plain words. Activation affects the next evaluations; use the reevaluation to apply it to the current period.

### Effectiveness report

Median days to first intervention, alerts attended within the response deadline, commitments fulfilled, dismissals by reason, interventions by type and outcome, and pass rate by intervention type and outcome (descriptive, not causal). Filters by period and career.

### Endpoints (`/api/early-warning`, `/api/attendance`)

| Endpoint | Roles |
|----------|-------|
| `POST /reassess`, `GET /reassess/preview`, `GET /reassess/:jobId` | ADMIN |
| `GET /alerts`, `GET /alerts/:id` | COORDINATOR (own careers), ADMIN |
| `PATCH /alerts/:id/acknowledge`, `/resolve`, `/dismiss`, `POST /alerts/:id/interventions`, `PATCH /commitments/:id` | COORDINATOR (own careers) |
| `GET /groups/:groupId/risk` | TEACHER (own groups), ADMIN |
| `GET /assessments/:id/explanation` | TEACHER (own groups), COORDINATOR (own careers), ADMIN |
| `GET /reports/effectiveness`, `GET /catalogs`, `GET /config`, `GET /config/versions/:id` | COORDINATOR, ADMIN |
| `PUT /config`, `POST /config/simulate`, `POST/PATCH/DELETE /catalogs/items[/:id]`, `POST /daily-job/run` | ADMIN |
| `POST /periods/:periodId/expire-alerts` | ADMIN — repeats the last step of the period close if it failed |
| `GET /models`, `POST /models/train`, `POST /models/:id/activate`, `/deactivate` | ADMIN |
| `GET /coordinators`, `PUT /coordinators/:userId/careers` | ADMIN |
| `GET /attendance/groups/:groupId`, `PUT /attendance/groups/:groupId/sessions`, `POST /attendance/groups/:groupId/import`, `DELETE /attendance/sessions/:id` | TEACHER (own groups), ADMIN |

### Frontend

| Screen | Route |
|--------|-------|
| Group tabs «Asistencia» and «Riesgo» (teacher) | `/mis-grupos/:groupId?tab=asistencia`, `?tab=riesgo` |
| Alert inbox and detail | `/alertas-riesgo`, `/alertas-riesgo/:id` |
| Risk configuration (P-06) | `/configuracion`, tab «Alerta temprana» (ADMIN); `/alertas-riesgo/configuracion` (read-only for COORDINATOR) |
| Effectiveness report | `/alertas-riesgo/efectividad` |
| Help «Cómo se calcula el riesgo» | `/alertas-riesgo/ayuda` |
| Predictive model | `/alertas-riesgo/modelo` |
| Coordinators by career | `/coordinadores` |

---

## Not Implemented

The following academic processes are **not** currently handled:
- **Attendance beyond SATA** — attendance is recorded per group session for the early-warning system only; it does not affect grades or academic status
- **Faculty workload / contracts** — no HR-related processes
- **Library / resources** — no resource management
- **Transfer credits** — no mechanism for external credit recognition
- **Monthly or recurring tuition fees** — not implemented. Only the **per-period inscription** charge is auto-generated on first group enrollment (Process 18). Automated monthly/weekly fee generation was considered as a possible extension and is **out of scope** for the current product; may be revisited later.

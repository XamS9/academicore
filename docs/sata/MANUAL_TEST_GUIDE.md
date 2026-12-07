# Manual test guide: Early Warning (SATA) feature

Date: 2026-12-06

This guide walks through SATA (early warning) on branch `feature/early-warning` in about 30 minutes, using four browser sessions: admin, teacher, coordinator and student.

## 1. Setup

1. Check out the branch: `git checkout feature/early-warning && npm install`.
2. Start PostgreSQL: `docker compose up -d academicore_db`.
3. From `apps/backend`, apply the three new migrations and seed: `npm run db:setup`. A clean DB is best: `npx prisma migrate reset` also works.
4. Do not re-run `001_trigger_and_sp.sql` or `003_settings_in_triggers.sql` afterwards. Migration `canonical_final_grade` replaces `fn_generate_academic_record()`, and those scripts would revert it.
5. From the repo root: `npm run dev`. Open the frontend in four separate browser profiles or incognito windows, one per role.
6. Optional, to skip the manual setup: from `apps/backend`, run `npm run sata:demo`. It creates 14 demo students (`DEMO-SATA-xx`) whose alerts end in every status, produced by the real engine and alert services. The result is described in "Demo data" below. Remove it with `npm run sata:demo -- --clean`.
7. Optional, for the model screen (P-07): from `apps/backend`, load the synthetic cohort with `npm run sata:cohort -- --confirm --open 0.5`. Remove it later with `npm run sata:cohort -- --confirm --clean`.

| Role | Email | Password | Sees |
| --- | --- | --- | --- |
| Admin | admin@academicore.com | admin123 | All alerts (read only), settings, model, coordinators |
| Teacher | prof.garcia@academicore.com | teacher123 | «Riesgo» tab in own groups |
| Coordinator | coord.sistemas@academicore.com | coord123 | Alerts of ISC only; acts on them |
| Student | ana.garcia@academicore.com | student123 | Nothing from SATA |

The seed turns SATA on (`riskEnabled = true`). Defaults: minimum evidence 20 % of graded weight, MEDIUM at p ≥ 0.35, HIGH at p ≥ 0.60. LAE has no coordinator on purpose.

### Demo data (`npm run sata:demo`)

| Student | Group | Ends as |
| --- | --- | --- |
| Valeria Ríos | BD101 SATA-DEMO, 2026-1 | Open, HIGH (cannot reach the passing grade) |
| Mateo Herrera | BD101 SATA-DEMO, 2026-1 | Open, MEDIUM (opened HIGH, partly recovered) |
| Camila Torres | BD101 SATA-DEMO, 2026-1 | Acknowledged by Patricia, HIGH |
| Diego Navarro | BD101 SATA-DEMO, 2026-1 | In intervention: meeting and tutoring, 1 missed submission |
| Lucía Fernández | BD101 SATA-DEMO, 2026-1 | Resolved by Patricia after a message |
| Andrés Molina | BD101 SATA-DEMO, 2026-1 | Dismissed with a reason |
| Sofía Castillo | BD101 SATA-DEMO, 2026-1 | Resolved automatically (risk dropped to LOW) |
| Gabriel Ortiz, Elena Vargas | BD101 SATA-DEMO, 2026-1 | LOW, no alert |
| Tomás Aguilar, Renata Silva | RED101 SATA-DEMO, 2026-1 | Insufficient evidence (10 % graded), no alert |
| Paula Medina | ADM110 SATA-DEMO, 2026-1 (LAE) | Open, HIGH: only the admin sees it |
| Ricardo Peña | MAT102 SATA-DEMO, «Demo SATA 2026-V» (closed) | Expired with the close, final result failed |
| Isabel Romero | MAT102 SATA-DEMO, «Demo SATA 2026-V» (closed) | LOW, no alert |

The SATA-DEMO groups in ISC belong to prof.garcia, so the «Riesgo» tab (P-01) shows them too. Students log in as `<name>.<surname>.sata@academicore.test` / `student123` (no accents). Timestamps are the moment the script ran; grade dates and intervention dates are spread over the past weeks.

## 2. Walkthrough

Each step names the actor and screen, then what you should see. Tick steps as you go.

### A. Admin: settings and coordinators

- [ ] **P-06 Settings.** Admin → `/configuracion` → tab «Alerta temprana». Set «Evidencia mínima» to 50.
  - Expect: «Con nota mínima 60 la evidencia no puede superar 40 %» and no save. Put it back to 20.
- [ ] **P-06 Reassess.** Pick period «2026-1» → «Reevaluar período». The dialog shows how many enrollments it will evaluate; confirm.
  - Expect: a progress bar, then «… inscripciones evaluadas en …». This fills the inbox with alerts from the seed data.
- [ ] **P-08 Coordinators.** Admin → `/coordinadores`.
  - Expect: Patricia Coordinadora with ISC, and the warning «La carrera LAE no tiene coordinador; sus alertas solo las verá el administrador.»

### B. Prepare a test student (admin)

- [ ] Create a student in ISC in «Usuarios», e.g. «Prueba SATA».
- [ ] Create a new OPEN period, a group of ETH101 taught by prof.garcia, and two evaluations of 50 % each, «Parcial» and «Final», max score 100.
- [ ] Enroll the student in the group.

### C. Teacher: a low grade opens an alert

- [ ] **Score bound.** Teacher → «Mis grupos» → the new group → «Calificaciones». Enter 120 in «Parcial» → «Guardar Todo».
  - Expect: an error that the score exceeds the maximum («supera la puntuación máxima»).
- [ ] **Alert.** Change it to 12 → «Guardar Todo».
  - Expect: «Calificaciones guardadas». 50 % graded is above the 20 % evidence minimum, so an assessment runs.
- [ ] **P-01 via the bell.** Reload. Open the notification bell and click the notice for the student.
  - Expect: lands on `/mis-grupos/<id>?tab=riesgo`. The row shows level ALTO, a probability, and «No alcanza la nota mínima con lo que falta». No method, model version or raw indicators.

### D. Coordinator: triage and intervention

- [ ] **P-02 Inbox.** Coordinator → «Alertas de riesgo» (`/alertas-riesgo`). Search the student by name.
  - Expect: the row appears within 5 s of saving, level ALTO. Only ISC alerts are listed. Try the level, status and period filters.
- [ ] **P-03 Detail.** Open the row.
  - Expect: a «Por qué» section with factor phrases, two trajectory charts (probability and grades) with a table view, history and allowed actions.
- [ ] **Acknowledge.** «Asignarme».
  - Expect: «La alerta quedó a su cargo.» Status becomes acknowledged.
- [ ] **P-04 Intervention.** «Registrar intervención». The submit button stays disabled until the form is valid. Choose «Tutoría» and write notes of at least 10 characters.
  - Expect: «Intervención registrada. La alerta está en intervención.» «Descartar alerta» is now disabled with the reason «No se puede descartar: tiene intervenciones».
- [ ] **P-05 Resolve dialog.** Click «Resolver alerta», check the note field, then «Cancelar» to keep the alert open for step E.

### E. Period close expires the alert

- [ ] Teacher enters 40 in «Final» → «Guardar Todo».
- [ ] Admin → «Períodos»: start grading the test period, then close it.
  - Expect: the close result reports 1 expired alert.
- [ ] Coordinator reloads the alert detail.
  - Expect: «Resultado final: Reprobó», status «Vencida», and «Asignarme», «Registrar intervención», «Resolver alerta» and «Descartar alerta» all disabled.

### F. Admin: model and read-only access

- [ ] **P-03 as admin.** Admin → «Alerta Temprana» → «Alertas de riesgo». Admin sees ISC and LAE alerts but every action is disabled.
- [ ] **P-07 Model.** Admin → `/alertas-riesgo/modelo` (heading «Modelo predictivo»). With the cohort loaded, pick training periods and a test period → train.
  - Expect: a new version with AUC at 30, 50 and 70 % cuts and a pass/fail gate against the baselines. Activate it, then deactivate it. Without the cohort, training is refused for lack of data (30 rows per class minimum).
- [ ] **Method switch.** After activating, save any grade or reassess. The new assessment uses method MODEL. Stored assessments keep the old method until then.

## 3. Edge cases and guards

| Check | How | Expected |
| --- | --- | --- |
| Not enough evidence | New group with evaluations of 10 % and 90 %; grade only the 10 % one low | No alert. P-01 says evidence is insufficient (below 20 %) |
| Auto-resolve | On an open alert, raise grades so the risk drops to LOW | Alert resolved with «Resuelta automáticamente: el riesgo bajó a BAJO.» |
| Reopen | Lower the grades again on that student | Alert reopens: assignee and resolution cleared, new opened date |
| Dismiss | On a fresh alert with no interventions, «Descartar alerta» with a reason | Status Dismissed; the reason appears in history |
| Lower max score | Set an evaluation's max score below a saved grade | 400 error, max score unchanged |
| Thresholds | In P-06 set MEDIUM ≥ HIGH | Save rejected |
| SATA off | P-06: turn SATA off, save a grade | No new assessments or alerts; P-01 says SATA is off |
| Teacher and student routes | As teacher and student, open `/alertas-riesgo`, `/alertas-riesgo/modelo`, `/coordinadores` | Redirect to `/dashboard`; no «Alertas de riesgo» in the menu |
| Student config | As student, check `GET /api/configuracion` in DevTools | No `risk*` fields |
| Coordinator type | In «Usuarios», change an existing user to or from COORDINATOR | 400 error |
| Coordinator scope | As coordinator, open the URL of an LAE alert taken from the admin view | 403 / access denied |

Known gaps, not bugs: P-03 only offers «Asignarme» (assigning another coordinator is API-only); missed submissions are recalculated only on the next grade or reassessment; the P-04 date picker uses the browser's date format.

## 4. Cleanup

- Remove the synthetic cohort, if loaded: `npm run sata:cohort -- --confirm --clean` from `apps/backend`.
- To start over: `npx prisma migrate reset` from `apps/backend` (drops all data and reseeds).
- Automated equivalents of this guide: `apps/frontend/tests/visual/sata.e2e.spec.ts` and `apps/backend/src/test/integration/sata.int.test.ts`.

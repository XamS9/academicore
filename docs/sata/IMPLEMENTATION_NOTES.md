# SATA — Implementation notes
Commit range: 505dc5e..HEAD of `feature/early-warning` · Date: 2026-12-03

References: **T3** = Tarea 3 (analysis), **T4** = Tarea 4 (design), **Brief** = the implementation task. The design documents were not edited.

## 1. Summary

| Increment | Implemented |
| --- | --- |
| 0 Validation prototype | Pure functions for 2.2–2.6, RULES weights, ISC plan of 9 semesters and LAE of 8 with prerequisites, synthetic cohort, offline harness. **Decision: GO** (§8.3) |
| 1 Risk engine | Migrations, official final-grade rule, evaluation on CE1 and CE2, risk parameters, P-06 |
| 2 Alerts and intervention | T1–T10, interventions, notifications, period-close hook, COORDINATOR role and scoping, P-01 to P-05, P-08 |
| 3 Model | Logistic regression, versions, metrics, activation gate, P-07 |
| 4 Hardening | Unit, integration and E2E tests, time measurements, `docs/processes.md`, `docs/schema.dbml`, catalog and user-manual script |

**Not done**

- AWS deployment (documented target only, T4 §3.2) and k6 (DEV-19).
- Any validation with real data. All model figures come from a synthetic cohort (§9, L-01).
- A formal WCAG 2.1 AA audit. Labels, keyboard access, text with every colour and text alternatives for charts are in place, but no screen reader was used.
- Choosing another coordinator as responsible exists in the API (`assignedTo`), not on the screen, which only offers «Asignarme».

The backend of increments 1 to 3 is in one commit (`f55ca7c`) instead of one per increment, because the engine, the alerts and the close hook share a transaction and do not compile separately.

## 2. Changes from the spec (DEV-xx)

| ID | Spec reference | What the spec said | What was implemented | Why | Impact on the docs (sections to update) |
| --- | --- | --- | --- | --- | --- |
| DEV-01 | T4 §2.1 M1; T3 §11 (2.0) | Move to Prisma the rule of `003_settings_in_triggers.sql`, «with normalization by max_score» | A new function. `003` divides by Σweight but **does not use `max_score`**; none of the three versions did | The documents describe `003` incorrectly | T4 §2.1 M1. T3 §11 is right about the Prisma version |
| DEV-02 | T3 §3 ROL; T4 §2.1 M9, §5.1 | COORDINATOR is «data, not schema» | Row in `roles` **and** value `COORDINATOR` in the `UserType` enum | `users.user_type` is mandatory and `authorize()` accepts it as a role. A coordinator typed ADMIN would be an administrator, and one typed TEACHER could write grades | T3 §3 and §11; T4 §2.1 M9, §5.1, §5.3 |
| DEV-03 | T4 §2.1 M9 | The role is created by the seed | The migration creates it too | The seed does not run in production (Docker uses `NODE_ENV=production`) | T4 §2.1 M9 |
| DEV-04 | T3 §6.1 step 2, §6.2; Brief 2.2 | GW = graded weight / total weight of the group | While the period is OPEN, total weight = max(Σ weights, `max_evaluation_weight`). In GRADING and CLOSED it is Σ weights | Teachers create evaluations during the term. With only a first 10 % quiz, GW would be 100 % and a bad quiz would open an alert. Same result as the spec when the weights add up to 100 | T3 §6.1, §6.2, §10; T4 §5.3 `graded_weight_pct` |
| DEV-05 | T3 §8 R3, C3; Brief R3 | Only REQ > 100 skips 2.5 (p = 1) | Any **decided** result skips it: REQ > 100 or everything graded below the minimum → p = 1; REQ ≤ 0 or everything graded at or above it → p = 0 | With no weight left REQ is null, so a student already failed could get MEDIUM, and one already passed could keep an alert open | T3 §6.1 step 5, §8 (C3, R3, N1), §9.1 |
| DEV-06 | T4 §3.1 «Transacciones» | 2.7 in one transaction, 3.0 in another | One transaction for the assessment, the alert, its audit row and the notifications | If 3.0 failed after 2.7 was committed, the level would not change again and the alert would be lost. The grade is committed earlier, so it is never reverted | T4 §3.1 (Transacciones, Eventos) |
| DEV-07 | T3 §9.2; Brief §5 | An active alert updates `level` and `last_assessment_id` on CS1 | It updates them on every assessment with sufficient evidence | Otherwise the inbox would show and sort by an old probability while the level stays HIGH | T3 §9.2 last paragraph |
| DEV-08 | T4 §3.2, §5.3; Brief §4 | `related_entity = 'risk_alert'` in every notification | Coordinators: `risk_alert`. The teacher: `group` with the group's id | Teachers cannot open an alert; their notice must lead to P-01 (T4 §4.1) | T4 §3.2, §5.3 `notifications.type` |
| DEV-09 | T4 §5.3 `risk_enabled` (example `true`) | No default stated | Default **false**; the demo seed sets `true` | Installing the migration must not start sending alerts before parameters and coordinators are ready | T4 §5.3 |
| DEV-10 | T4 §3.3 «Información según el rol» | The teacher does not see p | P-01 shows p, as the Brief asks (§6) and as T3 §10 «panel de riesgo del grupo» defines. It hides method, model version and raw indicators | The sources disagree; the Brief prevails | T4 §3.3, §4.1 P-01 |
| DEV-11 | T4 §4.1 P-03; T4 §3.3 | The administrator's rights over alerts are not stated | Reads every alert, cannot act on any | T3 §9.2 and the Brief give the transitions to the coordinator of the career | T4 §4.1 P-02, P-03 |
| DEV-12 | T4 §2.1 M2 | `POST /reassess` | Answers 202 with a job and runs in the background. Added `GET /reassess/preview` (number of enrollments to confirm) and `GET /reassess/:jobId` (progress and summary) | P-06 asks for confirmation with the count, and for progress | T4 §2.1 M2 |
| DEV-13 | T4 §2.1 M6 | `closePeriod` sends the results to 3.0 | It does, after the commit, and returns `expiredAlerts`. If that step fails, the close stands and `expiredAlerts` is `null`. Added `POST /periods/:periodId/expire-alerts` to repeat it (idempotent) | A closed period cannot be closed again, so there was no other way to recover | T4 §2.1 M6; T3 §10 «resumen de cierre» |
| DEV-14 | — (existing 6.0) | — | The transaction of `closePeriod` allows 2 min instead of Prisma's default 5 s | With 5,519 enrollments the original close **failed** («expired transaction»); now it takes 9.7 s | T4 §2.1 M6 |
| DEV-15 | T4 §2.1 M1; T3 §3 NOTA | `graded_at` is the grading date | `gradedAt` changes only if the score changes. CE1 is still sent for every grade saved | «Guardar Todo» resends the whole matrix and reset every date, which destroys the order needed to train the model | T4 §2.1 M1 |
| DEV-16 | Brief, prerequisite task | `grades.score` bounded by `max_score` | Checked when saving a grade (400; unknown evaluation 404) and also when lowering `maxScore` (400) | Without the second check the bound could be broken later | T4 §2.1 M1 (add `evaluations.service.ts`) |
| DEV-17 | T4 §2.1 M9 | One migration `add_early_warning` with everything | Three: `canonical_final_grade`, `add_coordinator_and_risk_enums`, `add_early_warning` | The grade rule stays isolated; PostgreSQL cannot use a new enum value in the transaction that adds it | T4 §2.1 M1, M9; §7 |
| DEV-18 | T4 §2.1 M9, §7; Brief §7 | Complete the ISC plan | The plan is in `synthetic/career-plans.ts` and is applied by the cohort script, **not by the normal seed** | The seeded certificates («all mandatory subjects passed») and the visual baselines depend on the short plan | T4 §7 |
| DEV-19 | T4 §7, RT2, RT4, RT5 | k6 | `npm run sata:measure`, a Node script | Same measurements without another tool to install | T4 §1.1, §7 |
| DEV-20 | T4 §1.2; T3 §5 (7.0) | Cuts of 30, 50 and 70 % | Same cuts. For training, a second row is added when the state just before the next grade has missed submissions | In a closed period everything ends up graded, so MISS was always 0 and the model ignored it | T4 §2.1 M7 |
| DEV-21 | T4 CI1; Brief §7 | T4: beat «average < passing grade» by 0.05. Brief: beat RULES | Both are required, plus the career gap ≤ 10 points. Careers with fewer than 20 failures are shown but not compared; with fewer than two comparable careers the gap does not block | The sources use different baselines | T4 §1.2 CI1, CI5; §4.1 P-07 |
| DEV-22 | T4 §2.1 M7 | Train, list, activate | Added `POST /models/:id/deactivate`; activation and deactivation are audited (`entity_type = 'risk_model'`) | P-07 has «Desactivar» | T4 §2.1 M7, §5.1 |
| DEV-23 | T4 §2.1 M8 | `PUT /coordinators/:userId/careers` | Added `GET /coordinators` (with the careers that have none). Assignments are audited (`entity_type = 'coordinator_careers'`) | P-08 needs the list | T4 §2.1 M8 |
| DEV-24 | T3 §6.2; T4 §5.3 `factors` | «Necesita REQ en el X % restante» | REQ is rounded **up**. If decided: «Ya alcanzó la nota mínima» or «Promedio final de X; no quedan evaluaciones» | Rounding 66.15 to 66 would promise a grade that is not enough | T4 §5.3 example → 67 |
| DEV-25 | T3 §6.1 step 6 | Top 3 positive contributions | Those whose value is adverse: on the side of the RULES mean that the RULES weight marks as risk (GW, weight 0, is never a reason). A factor like «sin retiros» or a light load is never shown, even if a trained coefficient has an odd sign. N1 and N4 use one of the three places, so there are never more than 4 | Explanations must make sense to a coordinator | T3 §6.1 step 6 |
| DEV-26 | T4 §2.1 M2 | `enrollment-selector.ts` checks C1 and C2 | `assessment.service.ts` checks them through `risk-control.ts`, in batches. Added `evaluate.ts`, the only composition of 2.2–2.6, also used by training | Keeps the control separate (T4 §3.1) and guarantees the model is served the same indicators it was trained on | T4 §2.1 M2 |
| DEV-27 | T4 §5.3 | Indexes listed there | Also `idx_risk_assessment_history`, `idx_risk_alert_period_status`, `idx_risk_alert_student_group`, `idx_risk_intervention_alert`, `idx_coordinator_career_career`, and CHECKs (§5) | Previous level, inbox and scope queries; invariants also in the database | T4 §5.3 |
| DEV-28 | T3 §8 (R3 note); T4 §4.1 P-06 | 8.0 rejects evidence > 100 − `passing_grade` | Also when only `passing_grade` changes and SATA is on, and when SATA is turned on | The rule could otherwise be broken from the other side | T4 §4.1 P-06 |
| DEV-29 | Brief §2 «the student never sees SATA data» | — | `GET /api/configuracion` omits the `risk*` fields for students | That endpoint is open to every user | T4 §3.2 |
| DEV-30 | — (users module) | — | `COORDINATOR` can be created in Usuarios. Converting a user to or from coordinator is rejected (400) | Changing the type never changed the role in `user_roles` | T4 §2.1 M9, §4.1 P-08 |
| DEV-31 | T4 §2.2 | Files per screen | Also `RiskSettingsSection.tsx`, `TrajectoryChart.tsx`, `RiskLevelChip.tsx`, `AlertContext.tsx`, `HelpTip.tsx`, `format.ts` and `RoleRoute.tsx`. P-06 is a tab of `/configuracion`. The admin menu has a section «Alerta Temprana» | Reuse among screens; the settings page already uses tabs | T4 §2.2 |
| DEV-32 | T4 §4.1 P-03 | Trajectory of p and of the grades | Two charts, and a table view | Probability and average have different meanings; one axis would invite a false comparison | T4 §4.1, §6 P-03 |
| DEV-33 | T4 §3.3 | Probability as a whole percentage | Same, but 0 % and 100 % are kept for decided results (99.6 % shows as 99 %) | «100 %» means there is no way to pass | T4 §3.3 |
| DEV-34 | T3 §9.2 T7 | `outcome_passed` from `academic_records.passed` | Null if there is no record (the student dropped the subject) | There is no result to copy | T3 §9.2 T7, T10; T4 §5.3 |
| DEV-35 | T3 §9.2 T8, T9 | Reopen: update `level` and `last_assessment_id` | Also clears `assigned_to`, `resolved_at` and `resolution_note` (kept in `audit_logs`) and renews `opened_at` | T4 §5.3 says `assigned_to` is null while OPEN | T3 §9.2 |
| DEV-36 | — (`generate-manual.js`) | — | New sections for the coordinator, «Riesgo», «Alerta temprana», model and coordinators. The PDF is rendered from the HTML on disk | With the synthetic cohort loaded the HTML takes 70 MB and the previous method never finished | None |

## 3. Open questions for the client/analyst (Q-xx)

| ID | Question | Context / where it blocks | Assumption taken meanwhile |
| --- | --- | --- | --- |
| Q-01 | Is the normalized weighted average with a configurable passing grade the official rule? (T3 question 15) | It labels the training data and decides who passes | Yes. Isolated in `20261203100000_canonical_final_grade` |
| Q-02 | Should existing `academic_records` be recalculated with the new rule? | Records of groups with `max_score` ≠ 100 may be wrong today. A record changes only if one of its grades is saved again | No. No existing grade or record was changed |
| Q-03 | Is an exam that the teacher has not graded yet a «missed submission»? | MISS counts every overdue evaluation without a grade or a submission. Exams have no submission, so a slow teacher raises the risk of the whole group | The definition of the documents was kept (SUG-01) |
| Q-04 | Do the evaluations of every group add up to `max_evaluation_weight` (100)? | DEV-04. In a group that stays at 80, the last 20 % looks pending until the period is in GRADING | Yes |
| Q-05 | Are 20 %, 0.35, 0.60 and 30 credits acceptable? (T3 questions 18, 20, 21) | They set the volume of alerts | Yes; configurable |
| Q-06 | How many alerts per week can a coordinator attend? (T3 question 25; OC4) | OC4 cannot be checked without it. On the synthetic cohort 19–21 % of the enrollments of a half-graded period were HIGH | None |
| Q-07 | What should happen with the alert of a dropped subject? | It stays active until the period closes and expires without outcome | Nothing automatic; the coordinator can resolve it |
| Q-08 | May the same person be a teacher and a coordinator? | Each account has one type. The API would accept both roles, the menu shows one | Two accounts |
| Q-09 | Is a career gap of 10 points measured on false negatives at 50 % graded, with level HIGH as «detected»? | CI5 does not say at which cut or threshold | Yes |
| Q-10 | How long are assessments kept? (T3 question 31) | One row per saved grade and student; «Guardar Todo» evaluates the whole group | Kept forever |

## 4. Suggestions (SUG-xx)

| ID | Suggestion | Benefit | Cost / risk |
| --- | --- | --- | --- |
| SUG-01 | Count MISS only for evaluation types that expect a submission, or after N days without a grade | Removes false risk caused by late grading | A flag in `evaluation_types` |
| SUG-02 | Evaluate also when an evaluation is created, changed or deleted, and once a day for due dates | MISS, GW and REQ change without a grade; today that needs a manual reevaluation | A CE4 event and a scheduled task, which T4 §3.2 avoids |
| SUG-03 | Pick the HIGH threshold from the coordinators' capacity (for example, the top 15 %) | Controls the volume directly (OC4) | The level stops having a fixed meaning |
| SUG-04 | Check in `POST /grades` that the teacher owns the group and that the period is not CLOSED | Today any teacher can grade any group, also after the close, and change a final result that SATA already stored | Changes existing behaviour; out of scope |
| SUG-05 | Restrict by role the endpoints that only require a session (grades by evaluation, academic records by student, students) | Any logged-in user, now also a coordinator, can read students outside their scope through them. The SATA endpoints are scoped | Review of existing screens |
| SUG-06 | Group the notifications of one reevaluation | A first reevaluation can send hundreds of notices to one coordinator | A summary type of notice |
| SUG-07 | In a forced close, compute the attempt number (`closePeriod` always writes 1) | Correct history. SATA is not affected: ATT counts records | One query |
| SUG-08 | Install ESLint and repair the visual test «configure cost per credit» | `npm run lint` and that test were already broken at `505dc5e` | Small |

## 5. Final data model

Migrations: `20261203100000_canonical_final_grade`, `20261203101000_add_coordinator_and_risk_enums`, `20261203102000_add_early_warning`. `prisma migrate diff` reports no drift. Full definition: `apps/backend/prisma/schema.prisma` and `docs/schema.dbml`.

**Enums.** New: `RiskLevel` (LOW, MEDIUM, HIGH), `RiskMethod` (RULES, MODEL), `RiskAlertStatus` (OPEN, ACKNOWLEDGED, IN_INTERVENTION, RESOLVED, DISMISSED, EXPIRED), `InterventionType` (MEETING, TUTORING, MESSAGE, LOAD_ADJUSTMENT, REFERRAL, OTHER). Extended: `NotificationType` + RISK_ALERT, `UserType` + COORDINATOR. `AuditAction` unchanged: `STATUS_CHANGE` already existed.

| Table | Columns | Indexes and constraints |
| --- | --- | --- |
| `risk_assessments` | id uuid PK · student_id, group_id, academic_period_id uuid FK · model_id uuid FK null · computed_at timestamptz · graded_weight_pct decimal(5,2) · current_avg decimal(5,2) null · required_avg_remaining decimal(7,2) null · projected_grade decimal(5,2) null · probability decimal(5,4) · level RiskLevel · method RiskMethod · sufficient_evidence bool · features jsonb · factors jsonb · is_latest bool | `uq_risk_assessment_latest` unique (student_id, group_id) WHERE is_latest · (group_id, is_latest) · (student_id, academic_period_id) · (student_id, group_id, computed_at) · CHECK probability 0–1 |
| `risk_alerts` | id uuid PK · student_id uuid FK · group_id uuid FK null · academic_period_id uuid FK · last_assessment_id uuid FK · level RiskLevel · status RiskAlertStatus · opened_at timestamptz · assigned_to uuid FK null · resolved_at timestamptz null · resolution_note varchar(500) null · outcome_passed bool null · updated_at timestamptz | `uq_risk_alert_active` unique (student_id, group_id, academic_period_id) WHERE status is active · (academic_period_id, status) · (student_id, group_id) · CHECK note ≥ 10 characters |
| `risk_interventions` | id uuid PK · alert_id, performed_by uuid FK · type InterventionType · performed_on date · notes varchar(1000) · created_at timestamptz | (alert_id) · CHECK notes ≥ 10 characters |
| `risk_models` | id uuid PK · version int unique · trained_at timestamptz · trained_by uuid FK · training_periods uuid[] · feature_spec, coefficients, metrics jsonb · is_active bool · activated_at timestamptz null | `uq_risk_model_active` unique (is_active) WHERE is_active |
| `coordinator_careers` | user_id, career_id uuid FK · assigned_at timestamptz | PK (user_id, career_id) · (career_id) |
| `system_settings` (new columns) | risk_enabled bool = false · risk_min_graded_weight_pct decimal(5,2) = 20 · risk_medium_threshold decimal(5,4) = 0.35 · risk_high_threshold decimal(5,4) = 0.60 · risk_max_credits_reference smallint = 30 | CHECK 0 < medium < high < 1 |
| `roles` | Row COORDINATOR | — |

Data: `fn_generate_academic_record()` is replaced (Q-01, Q-02). No existing row is updated.

## 6. Final API and screens

Base path `/api/early-warning`. Errors: `{ error }`; 400 validation, 401, 403 out of scope, 404, 409 action not allowed in the current state. DTOs in `early-warning.dto.ts`.

| Process | Method and path | Role | Request → response |
| --- | --- | --- | --- |
| 2.0 | `GET /reassess/preview` | ADMIN | `academicPeriodId, careerId?` → `{ enrollments }` |
| 2.0 | `POST /reassess` | ADMIN | `{ academicPeriodId, careerId? }` → 202 job |
| 2.0 | `GET /reassess/:jobId` | ADMIN | → `{ status, total, processed, summary, durationMs }` |
| 3.0 | `PATCH /alerts/:id/acknowledge` | COORDINATOR | `{ assignedTo? }` → alert detail |
| 3.0 | `PATCH /alerts/:id/resolve` | COORDINATOR | `{ note }` → alert detail |
| 3.0 | `PATCH /alerts/:id/dismiss` | COORDINATOR | `{ reason }` → alert detail |
| 4.0 | `POST /alerts/:id/interventions` | COORDINATOR | `{ type, performedOn, notes }` → 201 alert detail |
| 5.0 | `GET /alerts` | COORDINATOR, ADMIN | `careerId?, academicPeriodId?, level?, status?, search?, page, pageSize` → `{ items, total, page, pageSize, careers }` |
| 5.0 | `GET /alerts/:id` | COORDINATOR, ADMIN | → alert, current assessment, trajectory, interventions, history, allowed actions with reasons |
| 5.0 | `GET /groups/:groupId/risk` | TEACHER (own groups), ADMIN | → `{ riskEnabled, minGradedWeightPct, students }` |
| 6.0 | `POST /periods/:periodId/expire-alerts` | ADMIN | → `{ expiredAlerts }` |
| 7.0 | `GET /models` | ADMIN | → `{ models, closedPeriods }` |
| 7.0 | `POST /models/train` | ADMIN | `{ trainingPeriodIds, testPeriodId }` → 201 model with metrics and gate |
| 7.0 | `POST /models/:id/activate`, `/deactivate` | ADMIN | → model |
| 8.0 | `GET /coordinators` | ADMIN | → `{ coordinators, careersWithoutCoordinator }` |
| 8.0 | `PUT /coordinators/:userId/careers` | ADMIN | `{ careerIds }` → same list |
| 8.0 | `GET`, `PATCH /api/configuracion` (existing) | all / ADMIN | + `riskEnabled, riskMinGradedWeightPct, riskMediumThreshold, riskHighThreshold, riskMaxCreditsReference` |
| 1.0 | `POST /api/grades`, `/api/grades/bulk` (existing) | ADMIN, TEACHER | Same contract; new 400 and 404; emit CE1 |
| 6.0 | `POST /api/academic-periods/:id/close` (existing) | ADMIN | Response + `expiredAlerts` (number or null) |

| Screen | Route | Component | Role | Process |
| --- | --- | --- | --- | --- |
| P-01 | `/mis-grupos/:groupId?tab=riesgo` | `panels/GroupRiskPanel.tsx` | TEACHER | 5.0 |
| P-02 | `/alertas-riesgo` | `coordinator/RiskAlertsPage.tsx` | COORDINATOR, ADMIN (reads) | 3.0, 5.0 |
| P-03 | `/alertas-riesgo/:id` | `coordinator/RiskAlertDetailPage.tsx` | COORDINATOR, ADMIN (reads) | 3.0, 5.0 |
| P-04 | dialog of P-03 | `early-warning/InterventionDialog.tsx` | COORDINATOR | 4.0 |
| P-05 | dialog of P-03 | `early-warning/AlertStatusDialog.tsx` | COORDINATOR | 3.0 |
| P-06 | `/configuracion`, tab «Alerta temprana» | `admin/RiskSettingsSection.tsx` | ADMIN | 8.0, 2.0 (CE2) |
| P-07 | `/alertas-riesgo/modelo` | `admin/RiskModelPage.tsx` | ADMIN | 7.0 |
| P-08 | `/coordinadores` | `admin/CoordinatorCareersPage.tsx` | ADMIN | 8.0 |

## 7. Parameters and constants

**RULES weights** (`assessment/probability.ts`). Intercept −1.4. Written from domain reasoning before generating any data and not fitted afterwards, because RULES is the baseline the model must beat.

| | GW | AVG | TREND | MISS | ATT | PRE | GPA | FAILS | LOAD | DROPS | REQ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| β | 0 | −0.70 | −0.15 | 0.35 | 0.25 | −0.20 | −0.45 | 0.25 | 0.15 | 0.10 | 0.90 |
| Mean | 50 | 72 | 0 | 0.3 | 1.2 | 75 | 74 | 0.5 | 0.65 | 0.2 | 50 |
| Std. dev. | 25 | 14 | 10 | 0.8 | 0.5 | 9 | 9 | 1 | 0.2 | 0.5 | 20 |

**Phrases** (`assessment/factor-templates.ts`)

| Code | Text |
| --- | --- |
| UNREACHABLE (N1) | «No alcanza la nota mínima con lo que falta» · «Todo está calificado y no alcanza la nota mínima» |
| REQ_HIGH (N4) | «Necesita más de 85 en lo que falta» |
| REQ | «Necesita 67 en el 65 % restante» · «Ya alcanzó la nota mínima» · «Promedio final de 55; no quedan evaluaciones» |
| GW, AVG, GPA, PRE | «Se ha calificado el 35 % del peso» · «Promedio actual de 48.5» · «Promedio general de 61» · «Nota de 61 en el prerrequisito» |
| TREND | «Notas en descenso: 8 puntos menos por evaluación» |
| MISS, ATT, FAILS, DROPS | «2 entregas omitidas» · «2.º intento en la materia» · «1 materia reprobada pendiente» · «1 materia retirada en el período» |
| LOAD | «Carga del 93 % de los créditos de referencia» |
| NONE | «Sin factores de riesgo relevantes» |
| Automatic resolution | «Resuelta automáticamente: el riesgo bajó a BAJO.» |

**Invented values**

| Constant | Value |
| --- | --- |
| Regression | L2 0.001 · learning rate 0.3 · at most 4,000 iterations · gradient tolerance 1e-5 |
| Minimum training data | 30 rows of each class |
| Minimum failures to compare a career | 20 |
| REQ limit of N4 (from T3, not configurable) | 85 |
| Batch of enrollments per transaction | 100 |
| Cohort | Seed 20261201 · 600 students (60 % ISC, 40 % LAE) · 6 closed periods · base score 77 |

**Commands** (from `apps/backend`): `npm run sata:evaluate` (offline, no database), `npm run sata:cohort -- --confirm --open 0.5`, `npm run sata:cohort -- --confirm --clean`, `npm run sata:measure`, `npm run sata:demo` (demo alerts in every status through the real engine; `-- --clean` removes them). Demo coordinator: `coord.sistemas@academicore.com` / `coord123` (ISC). LAE has none on purpose, to show the warning of P-08.

## 8. Tests and results

### 8.1 Suites

| Suite | Result |
| --- | --- |
| Backend unit (`npm test`) | 120 passed: 106 new, 14 existing |
| Backend integration (`npm run test:integration`, PostgreSQL 16, real HTTP) | 31 passed: 23 new, 8 existing |
| Playwright `sata.e2e.spec.ts` | 2 passed: the flow grade → alert → intervention → close, and administrator screens with route guards |
| Playwright `features.visual.spec.ts` (existing) | See below |
| User manual (`generate-manual.js`) | 107 of 107 captures, PDF rendered. Run from a temporary copy with other ports, against the synthetic cohort |
| Builds (backend and frontend) | Pass |

Existing visual tests. Before any change, in this environment, 3 of 6 already failed against the committed images: «configure cost per credit» looks for a field in a hidden tab, and two differ by pixels. The other comparisons were made against screenshots taken from `505dc5e`:

- `admin-materias-catalog`, `admin-admision-documentos-dialog` and `teacher-grupo-temario` changed on purpose (menu section «Alerta Temprana», tab «Riesgo») and were updated.
- `student-inscribir-materias` differs only in row order, which changes with every fresh seed. Not updated.
- «configure cost per credit» still fails, as before (SUG-08).

Four guards were removed on purpose to check that the tests notice: the advisory lock, the scope of the alert detail, the atomicity of 2.7 and 3.0, and the `gradedAt` rule. Each one made at least one test fail.

Upgrade: on a database at `505dc5e` with a grade of 40/50, the record (40.00, failed) stayed the same after the migrations and became 80.00, passed, when the grade was saved again.

### 8.2 Coverage of the decision tables

| Table | Unit | Integration |
| --- | --- | --- |
| R1–R7 | All, with precedence (`assessment.test.ts`) | R1 to R6. R7 through R2 and the close |
| N1–N5 | All, at their limits | N1, N2 and N5 |
| T1–T10 | Every status × every event, except IN_INTERVENTION with «dismiss without interventions», which cannot occur (`alert-transitions.test.ts`) | T1–T10 with their audit rows |
| OC3 role × resource | — | 19 resources; 401 without a session; 403 out of scope, also after losing a career with a valid token |

### 8.3 Model against the baselines (synthetic data)

Training: periods 1–5. Test: period 6. AUC, Brier and recall at 50 % graded. «Average» is the rule «current average < passing grade».

| Cohort | Failed (whole cohort) | AUC model | AUC rules | AUC average | Brier model / rules | Recall in top 15 %, model / rules | False negatives ISC / LAE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 600 students, seed 20261201 | 23.1 % | 0.891 | 0.867 | 0.802 | 0.095 / 0.124 | 55.6 % / 50.5 % | 47.2 % / 46.8 % |
| Seed 20261202 | 24.1 % | 0.888 | 0.868 | 0.789 | 0.101 / 0.124 | 53.8 % / 46.8 % | 45.9 % / 48.4 % |
| Seed 20261203 | 23.2 % | 0.893 | 0.879 | 0.797 | 0.092 / 0.113 | 56.0 % / 51.9 % | 44.9 % / 48.0 % |
| Seed 20261204 | 26.2 % | 0.889 | 0.862 | 0.806 | 0.100 / 0.132 | 52.9 % / 46.3 % | 39.8 % / 44.6 % |
| Seed 20261205 | 23.8 % | 0.890 | 0.871 | 0.804 | 0.095 / 0.125 | 54.6 % / 50.5 % | 42.3 % / 45.3 % |
| 1,800 students, trained from the API | 23.5 % of the test period | 0.881 | 0.866 | 0.792 | 0.098 / 0.121 | 54.6 % / 51.2 % | 48.0 % / 48.6 % |

| Criterion | Target | Result |
| --- | --- | --- |
| CI1 | AUC ≥ average rule + 0.05 | Met: + 0.083 to + 0.099. Over RULES the gain is small: + 0.014 to + 0.027 |
| CI2 | ≥ 60 % of failures in the top 15 % | **Not met**: 52.9 % to 56.0 %. With 23–24 % of failures in the test period, the 15 % of highest risk can contain at most 61–66 % of them, so the target asks for an almost perfect ranking. It should depend on the failure rate (T4 §1.2) |
| CI3 | Brier below RULES | Met |
| CI4 | Median first HIGH at ≤ 50 % graded | Met at the limit: 50 %. RULES gave 35 % to 50 % |
| CI5 | Career gap ≤ 10 points | Met: 0.4 to 4.8 points |

At 50 % graded, 40 to 49 % of the students who end up failing do not have level HIGH. Lowering `risk_high_threshold` finds more of them at the cost of more alerts.

Change made to the generator: the first run used a base score of 72 and 32–36 % of enrollments failed, which made CI2 impossible (maximum 40–44 %) and seemed high. It was raised once to 77. With 72, and before DEV-20, the model also passed the gate in the 5 seeds (AUC at 50 %: 0.899 to 0.913; RULES: 0.859 to 0.884). Nothing else was adjusted after seeing results, except DEV-20.

The generator and the database trigger implement the final-grade rule separately. They agreed on 100 % of the records: 9,230 with 600 students and 28,035 with 1,800.

**Go / no-go of increment 0: GO.** Data sufficiency: enough with 6 periods. Early signal: yes, AUC 0.87–0.88 with 30 % graded. Consistency of the grade rule: solved by DEV-01, pending Q-01.

### 8.4 Response times

Local machine, PostgreSQL 16 in Docker, 1,800 students, 5,519 open enrollments, 141,330 grades.

| Criterion | Target | Result |
| --- | --- | --- |
| RT1 One assessment | p95 ≤ 50 ms | p50 11.6 ms, p95 16.9 ms (1,000) |
| RT2 Impact on `POST /grades` | p95 + ≤ 100 ms | 5.6 ms off, 8.3 ms on: + 2.7 ms (500 each) |
| RT3 Alert visible after saving | ≤ 5 s | 0.2 s, from the confirmation on screen to the row in P-02 (one run) |
| RT4 Reevaluation | 5,000 in < 120 s; other requests ≤ 1 s | 5,519 in 6.7 s; `GET /alerts` meanwhile at most 38 ms |
| RT5 Queries with 1,145 active alerts | p95 ≤ 1 s with paint | API only: inbox 10.8 ms, detail 5.9 ms, group 9.0 ms. **Paint time was not measured** |
| RT6 Training | ≤ 120 s | 15.5 s with 61,548 rows; longest pause of the API 0.9 s |
| OC1 Assessments without factors | 0 | 0 |
| OC2 Audited transitions | 100 % | Checked for T1–T9 in the integration tests. T10 does not change the status and is not audited, as in T3 §9.2 |
| OC4 Alerts per coordinator | Capacity | Not measurable yet (Q-06) |

## 9. Known limitations and follow-ups

- **L-01 Synthetic validation only.** The cohort proves that the pipeline works, not that the model predicts real students. Train and check the gate again with real closed periods before activating anything.
- **L-02 Historical dates.** Periods graded before DEV-15 have `graded_at` overwritten by «Guardar Todo», so their cuts follow the due dates at best. A corrected grade keeps only its last value. The date of a drop is taken from `updated_at`.
- **L-03 Forced closes** label as failed every student with an incomplete group. Those periods distort the training.
- **L-04 One process.** The CE1 queue and the reevaluation job live in memory. A restart loses what is pending (a reevaluation recovers it), and with several API instances the progress is only known by the one that runs it. The data stays correct in both cases because the locks are in the database.
- **L-05 No time trigger.** MISS grows when a due date passes, but it is recalculated only with the next grade or a reevaluation (SUG-02).
- **L-06 Model vs. rules.** After activating or deactivating a model, stored assessments keep the old method until the next grade or a reevaluation.
- **L-07** The date picker of P-04 uses the browser's format; the other dates are dd/mm/aaaa.
- **L-08** `docs/tareas markdown/` is not in version control; it was left as it was.

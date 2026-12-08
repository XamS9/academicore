# Change request: make SATA configurable, add alert severity levels, make the risk score explainable

You are continuing the SATA (Sistema de Alerta Temprana Académica) work in the AcademiCore repository. The original implementation prompt and the design documents (Tarea 3 = analysis, Tarea 4 = design) still apply. **This request changes parts of that spec.** Where the two disagree, this request wins.

SATA may be partly implemented already. First check what exists, then adapt the existing code (migrations, services, screens) instead of building in parallel. Keep the same quality bar: additive migrations where possible, tests, and Spanish UI text.

## Why: client feedback

Reviewers raised three issues:

1. **FB-1. "Alert criteria cannot be configured (number of missing assignments, absences, etc.)."**
   - Today the 11 indicators and the rule weights are hard-coded. Only a few thresholds are configurable (`risk_enabled`, `risk_min_graded_weight_pct`, `risk_medium_threshold`, `risk_high_threshold`, `risk_max_credits_reference`).
   - Nobody can say "3 missing assignments must raise an alert".
   - Attendance is not used at all; AcademiCore probably does not store it.
2. **FB-2. "There are no severity levels per alert."**
   - Assessments have LOW, MEDIUM or HIGH, but only HIGH opens an alert. Every alert is effectively the same severity: no escalation, no response time, no different treatment.
3. **FB-3. "It is not explained how the failure-probability percentage is assigned."**
   - Under the RULES method the probability comes from a logistic function with weights nobody defined or showed. The UI shows the top 3 factors, but not how they add up to the number.

## Target behaviour (summary)

- The admin configures **criteria**: conditions on indicators that add points to a risk index and can force a minimum severity. Each criterion has a global default and an optional per-career override.
- The admin configures **severity levels**: name, color, index range, whether the level opens an alert, who is notified, response time, and whether reaching it auto-resolves an alert.
- Under **RULES**, the number shown is a transparent **risk index from 0 to 100**: the sum of the points of the criteria that fired. It is labelled «Índice de riesgo», not «probabilidad».
- Under **MODEL**, the number is a calibrated **probability** (0–100 %), shown with the model's calibration evidence.
- In both cases criteria still apply severity floors and supply the explanation.
- Every assessment and alert shows **«¿Cómo se calculó?»**: indicator values, which criteria fired, the points of each, the formula and the configuration version used.

## 1. Criteria engine (FB-1)

### 1.1 Indicators available to criteria

Keep the existing 11: `GW`, `AVG`, `TREND`, `MISS`, `ATT`, `PRE`, `GPA`, `FAILS`, `LOAD`, `DROPS`, `REQ`.

Add:

- `ABSENCE_PCT`: absent sessions / sessions held in the group so far × 100. Excused absences do not count.
- `LATE_SUBMISSIONS`: submissions made after `due_date`, if the data supports it.
- `MISS_PCT`: missed evaluations / evaluations past due × 100. A count alone is unfair between subjects with 3 evaluations and subjects with 12.
- `ABSENCE_COUNT`: number of absences (ABSENT) in the group. EXCUSED never counts; LATE counts only if the criterion says so (see `count_late_as_absence`).
- `CONSECUTIVE_ABSENCES`: longest current run of consecutive absent sessions, up to the latest session.

**Absolute counts must be first-class.** The client explicitly wants rules like «avisar si faltó X días a clase» and «avisar si no ha entregado X tareas». `MISS` (missed evaluations: past due, no grade, no submission) and `ABSENCE_COUNT` cover these directly, with the admin choosing X.

**Attendance.** Check whether AcademiCore stores attendance anywhere.
- If it does not, add a minimal module:
  - `attendance_sessions` (`id`, `group_id`, `session_date`, `created_by`), unique on (`group_id`, `session_date`);
  - `attendance_records` (`session_id`, `student_id`, `status` enum PRESENT | ABSENT | LATE | EXCUSED), PK (`session_id`, `student_id`);
  - a teacher screen to take attendance per session (a new «Asistencia» tab in the group page) and an endpoint to import a CSV.
- Saving attendance emits the same re-evaluation event as saving a grade (treat it like CE1).
- A criterion on `ABSENCE_PCT` is skipped, not treated as 0, while the group has no sessions recorded.

### 1.2 Table `risk_criteria`

| Column | Notes |
|---|---|
| `id` | UUID |
| `code` | Unique per scope, e.g. `MISS_3` |
| `name` | Spanish label shown to users |
| `indicator` | Enum of the indicators above |
| `operator` | GT, GTE, LT, LTE, EQ |
| `threshold` | decimal |
| `points` | 0–100; contribution to the risk index |
| `min_severity_id` | nullable FK to `risk_severity_levels`; forces at least this severity when the criterion fires |
| `forces_alert` | bool. When the criterion fires (with or without enough evidence), the alert opens even if the index is low. Implement it as a floor to the lowest severity that opens alerts, and record the reason `CRITERION_FLOOR` with the criterion code |
| `window_days` | nullable int. Counts only the last N days (e.g. «3 faltas en los últimos 14 días»). Null = the whole period so far |
| `evaluation_type_filter` | nullable. For `MISS`/`MISS_PCT`/`LATE_SUBMISSIONS`: restrict to certain evaluation types (e.g. only assignments, not exams) if `evaluations` has a type column. Check the schema; if there is no type, omit this column and log it |
| `count_late_as_absence` | bool, attendance criteria only. Default false |
| `factor_text` | Spanish template for the explanation, with placeholders, e.g. «{value} entregas sin realizar (umbral: {threshold})» |
| `career_id` | nullable; null = global default, set = override for that career |
| `is_active` | bool |
| `is_system` | bool; system criteria cannot be deleted, only edited or deactivated |
| `created_by`, `updated_at` | |

**Rules:**

- **Bands, not double counting.** If several criteria on the same indicator fire, only the one with the most points counts toward the index. All of them may still apply severity floors.
- **Scope resolution.** For a student, use the career overrides where they exist and the global criteria otherwise. Match overrides to globals by `code`.
- **System criterion.** Keep one: `REQ_UNREACHABLE` (REQ > 100, 100 points, floor = highest severity). It replaces the old rule N1 / R3.
- **Minimum evidence.** The existing `risk_min_graded_weight_pct` rule stays. Below it the assessment is stored as «sin evidencia suficiente» and opens no alert, **except** for criteria with `forces_alert = true`. Absences and missed work early in the period are exactly what the client wants to catch, so those criteria open the alert even before 20 % of the weight is graded. The setting `attendance_ignores_min_evidence` from earlier is replaced by this per-criterion flag.
- **Re-evaluation triggers.** Saving attendance re-evaluates the affected students. An evaluation's `due_date` passing without a submission must also count, without waiting for the next grade. Add a daily job that re-evaluates enrollments whose evaluations became overdue, or sessions recorded, since the last run; treat it like CE2 scoped to those enrollments.

### 1.3 Default criteria (seed; validate and tune with the synthetic cohort, then report the final values)

| Indicator | Bands → points | Floor |
|---|---|---|
| AVG | < 60 → 20 · < 50 → 30 | — |
| REQ | > 85 → 20 · > 100 → 100 (system) | > 100 → Crítico |
| MISS (count of assignments not submitted) | ≥ 1 → 10 · ≥ 2 → 20 · ≥ 3 → 30 | ≥ 3 → forces alert (Alto) |
| ABSENCE_COUNT (days absent) | ≥ 3 → 15 · ≥ 5 → 25 | ≥ 5 → forces alert (Alto) |
| CONSECUTIVE_ABSENCES | ≥ 3 → 20 | ≥ 3 → forces alert (Alto) |
| ABSENCE_PCT | ≥ 15 → 15 · ≥ 25 → 25 | ≥ 25 → Alto |

`ABSENCE_COUNT`, `CONSECUTIVE_ABSENCES` and `ABSENCE_PCT` belong to the same «attendance» group for the band rule: only the highest-scoring one counts toward the index, but every floor and `forces_alert` still applies. Do the same for `MISS` and `MISS_PCT` («missed work» group). Add a `group` column to `risk_criteria` (or derive it from the indicator) so the band rule works across related indicators.
| TREND | < −10 → 10 | — |
| ATT | = 2 → 10 · ≥ 3 → 20 | ≥ 3 → Alto |
| PRE | < 70 → 10 | — |
| GPA | < 70 → 10 · < 60 → 15 | — |
| FAILS | ≥ 2 → 10 | — |
| LOAD | > 1.0 → 5 · > 1.2 → 10 | — |
| DROPS | ≥ 1 → 5 | — |

The risk index is `min(100, Σ points of the counted criteria)`.

## 2. Severity levels (FB-2)

### 2.1 Table `risk_severity_levels`

| Column | Notes |
|---|---|
| `id`, `code`, `name`, `color` | e.g. BAJO, MODERADO, ALTO, CRITICO |
| `rank` | integer; higher = more severe |
| `min_index` | lower bound of the 0–100 band (inclusive) |
| `opens_alert` | bool |
| `auto_resolves` | bool; an active alert whose new severity has this flag is resolved automatically |
| `notify_teacher`, `notify_coordinators` | bool |
| `response_days` | nullable int; time to act on an alert at this severity |
| `is_active` | bool |

**Defaults:**

| Level | Index band | Opens alert | Auto-resolves | Response time |
|---|---|---|---|---|
| Bajo | 0–29 | No | Yes | — |
| Moderado | 30–49 | No | No | — |
| Alto | 50–74 | Yes | No | 5 days |
| Crítico | 75–100 | Yes | No | 2 days |

The admin can switch Moderado to open alerts (this was also an open question). Validate on save that the bands are contiguous from 0 to 100 and do not overlap, and that at least one level opens an alert.

### 2.2 Severity of an assessment

`severity = max( level whose band contains the index (or the probability × 100 under MODEL), highest floor among the fired criteria )`

### 2.3 Alert changes

- `risk_alerts.level` becomes `severity_id`.
- Add `response_due_at`, computed from `response_days` when the alert opens or escalates, and `escalated_at`.
- **Open** when the severity has `opens_alert` and there is no active alert (old T1).
- **Escalate** when an active alert's severity rises: update the severity, recompute `response_due_at`, notify again, record the event. This is a new transition.
- **De-escalate**: when the severity drops but still does not auto-resolve, update only.
- **Auto-resolve** when the new severity has `auto_resolves` (old T5 via CS1).
- **Reopen** a resolved or dismissed alert when the severity again reaches a level that opens alerts (old T8/T9).
- **Inbox (P-02):** sort by severity rank, then by overdue response, then by index. Show an «Vencido» badge when `response_due_at` has passed.
- CS1 «nivel cambió» now means «severity changed» under the same evidence rule as before.

## 3. Explainable score (FB-3)

### 3.1 Data to store per assessment

Add to `risk_assessments`:

- `risk_index` (0–100);
- `severity_id`;
- `triggered_criteria` jsonb: `[{criterion_id, code, indicator, value, operator, threshold, points, counted, floor_severity}]`;
- `config_version_id`.

Keep `features`, `method` and, under MODEL, `probability` plus the per-indicator contributions.

### 3.2 Configuration versions

Add a table `risk_config_versions` (`id`, `created_at`, `created_by`, `snapshot` jsonb with all criteria, levels and parameters). Every saved configuration change creates a new version. This lets you explain an assessment from three weeks ago with the rules that applied then.

### 3.3 UI

- **«¿Cómo se calculó?»** panel in P-03 (alert detail) and as a drawer from P-01 (teacher risk tab):
  - a table of indicator values;
  - the fired criteria with their points, struck through when not counted because of the band rule;
  - the sum and the cap;
  - the severity band and any floor that raised it;
  - the configuration version and date.
- Under MODEL, show «Probabilidad estimada por el modelo vN» and the top contributions. Also show «En la validación, de cada 10 estudiantes con un valor similar, X reprobaron» from the calibration table.
- **P-07 (models):** add a calibration table (predicted vs. observed failure rate by decile on the holdout) and the coefficient of each indicator in plain words.
- **Labels:** RULES shows «Índice de riesgo: 62/100»; MODEL shows «Probabilidad de reprobar: 62 %». Never call the RULES number a probability.
- **A short static help page,** linked from P-06, explaining the method in plain Spanish with a worked example.

## 4. Configuration screens (extend P-06)

Organize P-06 «Parámetros de SATA» in tabs:

1. **General:** `risk_enabled`, minimum evidence, credits reference, `attendance_ignores_min_evidence`.
2. **Criterios:** CRUD table with a career selector (Global or a career) to manage overrides; an «Activo» toggle; a «Restaurar valores por defecto» button.
3. **Niveles de gravedad:** edit the bands, flags, colors and response times, with live validation.
4. **Simulación (dry run):** pick a period (and optionally a career), run the current or the edited configuration against existing data without saving, and show how many enrollments land in each severity and how many alerts would open or close. «Guardar y reevaluar» saves a new config version and triggers CE2 for the open period.

Only ADMIN can edit. Coordinators can view the active configuration read-only. Every change is audited.

## 5. Standardized alert reasons and intervention follow-up

Today an intervention is just a type, a date and free-text notes, and alert decisions keep only a free-text note that is overwritten. Coordinators cannot record in a comparable way what was agreed, whether it was met, or why a case was closed, and nobody can measure which interventions work. Standardize all of it.

### 5.1 Configurable catalogs

Replace hard-coded enums for user-chosen values with one lookup table, `risk_catalog_items`, so the institution can rename, add or deactivate values without a deploy:

| Column | Notes |
|---|---|
| `id`, `catalog` | `catalog` is an enum, listed below |
| `code` | Stable code used in reports; unique per catalog |
| `label` | Spanish text shown in the UI |
| `sort_order`, `is_active` | |
| `is_system` | Seeded values: they can be relabelled or deactivated, never deleted |
| `requires_note` | When chosen, a free-text note is mandatory (e.g. `OTHER`) |

A value that is already used can be deactivated, but not deleted. Only ADMIN edits catalogs; this is a fifth tab in P-06. The seeded values are below, and every catalog has `OTHER` with `requires_note = true`.

| Catalog | Seed values |
|---|---|
| `INTERVENTION_TYPE` | MEETING (reunión), TUTORING (tutoría), ACADEMIC_ADVISING (asesoría académica), MESSAGE (mensaje), LOAD_ADJUSTMENT (ajuste de carga), REFERRAL (referimiento), FOLLOW_UP (seguimiento), FAMILY_CONTACT (contacto con familia o tutor) |
| `INTERVENTION_CHANNEL` | IN_PERSON (presencial), VIRTUAL, PHONE (teléfono), EMAIL (correo), IN_APP (mensaje en AcademiCore) |
| `INTERVENTION_OUTCOME` | PLAN_AGREED (plan acordado), REFERRED (referido), LOAD_ADJUSTED (carga ajustada), NO_SHOW (no asistió), NOT_REACHED (no se pudo contactar), STUDENT_DECLINED (rechazó el apoyo), FOLLOW_UP_PENDING (queda seguimiento), NO_ACTION_NEEDED (no requiere acción) |
| `REFERRAL_TARGET` | ORIENTATION (Orientación y Bienestar), TUTORING_CENTER (centro de tutorías), TEACHER (docente de la materia), ACADEMIC_ADVISOR (asesor académico), FINANCIAL_AID (asistencia financiera), HEALTH_SERVICES (servicios de salud) |
| `CAUSE_CATEGORY` | ACADEMIC_DIFFICULTY (dificultad con el contenido), ATTENDANCE (inasistencia), MISSING_WORK (entregas pendientes), COURSE_LOAD (carga excesiva), WORK_SCHEDULE (horario laboral), PERSONAL_OR_FAMILY (situación personal o familiar), HEALTH (salud), FINANCIAL (económica), MOTIVATION (motivación), UNKNOWN (no identificada) |
| `COMMITMENT_TYPE` | ATTEND_TUTORING (asistir a tutorías), SUBMIT_PENDING_WORK (entregar trabajos pendientes), IMPROVE_ATTENDANCE (mejorar asistencia), MEET_TEACHER (reunirse con el docente), REDUCE_LOAD (reducir carga o retirar materia), ATTEND_REFERRAL (asistir al referimiento), STUDY_PLAN (cumplir plan de estudio) |
| `RESOLVE_REASON` | PERFORMANCE_IMPROVED (mejoró su rendimiento), PLAN_IN_PROGRESS (plan acordado en curso), COMMITMENTS_MET (cumplió los compromisos), REFERRED (lo atiende otra instancia), SUBJECT_DROPPED (retiró la materia) |
| `DISMISS_REASON` | GRADE_ERROR (nota mal registrada), FALSE_POSITIVE (el riesgo no es real), ALREADY_ATTENDED (ya lo atienden por otra vía), JUSTIFIED_SITUATION (situación justificada), DUPLICATE (alerta duplicada) |

### 5.2 Interventions (extend `risk_interventions`, still insert-only)

Add these columns:

- `channel_id` (catalog INTERVENTION_CHANNEL);
- `outcome_id` (catalog INTERVENTION_OUTCOME, required);
- `cause_ids` (one or more CAUSE_CATEGORY items, optional);
- `referral_target_id` (required when the type or outcome is a referral);
- `participants`: a set of STUDENT, TEACHER, ORIENTATION, FAMILY;
- `duration_minutes` (optional);
- `next_follow_up_on` (date, optional; required when the outcome is FOLLOW_UP_PENDING or PLAN_AGREED);
- `parent_intervention_id` (nullable; a FOLLOW_UP points to the intervention it follows up);
- `recorded_by`: who typed it, while `performed_by` is who did it. A coordinator may record an intervention done by Orientación or a teacher; `performed_by` can then be any user, chosen from a list.

`notes` stays free text but is no longer the only record.

### 5.3 Commitments (new table `risk_commitments`)

| Column | Notes |
|---|---|
| `id`, `alert_id`, `intervention_id` | The intervention where it was agreed |
| `type_id` | Catalog COMMITMENT_TYPE |
| `description` | Optional detail, e.g. «Entregar tareas 3 y 4» |
| `responsible` | STUDENT, TEACHER, ORIENTATION or COORDINATOR |
| `due_on` | date |
| `status` | PENDING, MET, PARTIALLY_MET, NOT_MET, CANCELLED |
| `status_note`, `status_updated_by`, `status_updated_at` | |

- Status changes are written to an insert-only history (`risk_commitment_updates`) or to `risk_alert_events`. Never overwrite without leaving a trace.
- A commitment past `due_on` that is still PENDING is flagged as overdue.

### 5.4 Follow-up rules

- **Reminders:** daily, notify the alert's responsible coordinator about follow-ups due today or overdue, and commitments due or overdue. Use RISK_ALERT notifications, or add `RISK_FOLLOW_UP` if that reads better.
- **Inbox (P-02):** add the columns «Próximo seguimiento» and «Compromisos pendientes», and filters «Seguimiento vencido» and «Compromiso vencido».
- **Resolving an alert:** you cannot resolve with reason COMMITMENTS_MET while there are commitments in PENDING; the others must be closed or cancelled first.
- **When an alert expires** at period close, PENDING commitments become CANCELLED with an automatic note.
- **The teacher** still sees only the risk view. Interventions, causes and commitments are visible only to coordinators of the career and to admins. CAUSE_CATEGORY values such as HEALTH or PERSONAL_OR_FAMILY are sensitive: never put them in notifications or exports meant for teachers.

### 5.5 Alert events and reasons

- **New insert-only table `risk_alert_events`:** `id`, `alert_id`, `transition` (T1–T10 plus ESCALATE / DE_ESCALATE), `from_status`, `to_status`, `from_severity_id`, `to_severity_id`, `reason_code`, `reason_item_id` (catalog item for manual transitions), `note`, `assessment_id`, `performed_by` (null = system), `created_at`.
- **System transitions use fixed codes** (an enum, not configurable):
  - open / reopen: `INDEX_THRESHOLD`, `CRITERION_FLOOR`, `GRADE_UNREACHABLE`;
  - `SEVERITY_INCREASED`, `SEVERITY_DECREASED`;
  - auto-resolve: `RISK_DECREASED`;
  - expire: `PERIOD_CLOSED`.
- **Acknowledge / assign** records `SELF_ASSIGNED` or `ASSIGNED_TO_OTHER`.
- **Manual resolve and dismiss** require a catalog item (RESOLVE_REASON / DISMISS_REASON). The note is required when the item has `requires_note`.
- `risk_alerts.resolution_note` becomes `close_reason_item_id` (latest only, for filtering). The history lives in the events table. Corrections are new events, never edits.

### 5.6 UI

- **P-04 «Registrar intervención»:** dropdowns for type, channel, outcome and referral target (shown only when relevant); a multi-select of causes; participants; performed by; duration; next follow-up; notes; and an inline list to add commitments (type, responsible, due date).
- **P-05 «Resolver / Descartar»:** a reason dropdown from the catalog, and a note field that becomes mandatory when the reason needs it. It shows any pending commitments before confirming.
- **P-03 «Detalle de alerta»:** one timeline that mixes assessments (severity changes), alert events with reasons, interventions and commitment updates. Plus a commitments panel where the coordinator marks each commitment met, partially met, not met or cancelled.

### 5.7 Effectiveness report (small, read-only)

For coordinators and admins, per period and career:

- alerts by severity;
- median time to first intervention;
- percentage of alerts handled within the response time;
- interventions by type and outcome;
- commitment fulfilment rate;
- `outcome_passed` rate by intervention type and by outcome;
- dismissals by reason. A high FALSE_POSITIVE or GRADE_ERROR rate signals that the criteria need tuning.

Use Recharts. This can be a new page or a tab of P-02.

## 6. What this supersedes in the spec

- `system_settings.risk_medium_threshold` and `risk_high_threshold` are replaced by `risk_severity_levels`. Migrate the existing values into the default bands, then drop or deprecate the columns.
- Enum `RiskLevel` (LOW / MEDIUM / HIGH) is replaced by `severity_id`. Map LOW→Bajo, MEDIUM→Moderado, HIGH→Alto when migrating existing rows.
- Level table N1–N5 is replaced by section 2.2.
- Decision rules R3, R5 and R6 change: RULES now means the criteria index, and REQ > 100 is the system criterion.
- Process 2.0 is updated:
  - 2.2 / 2.3 add the new indicators;
  - 2.5 computes the index (RULES) or the probability (MODEL);
  - 2.6 resolves criteria, bands and floors and builds the explanation from `triggered_criteria`.
- Process 3.0 gets the escalation transition and the event table.
- Process 8.0 manages criteria, levels, versions, catalogs and the dry run.
- Process 4.0 now records structured interventions and commitments. Process 5.0 adds follow-up reminders, the new inbox columns and filters, and the effectiveness report.
- Model training (7.0) uses the same indicator set, including attendance once it has data. Keep the activation rule: it must beat the RULES baseline, and the gap in false-negative rate between careers must be ≤ 10 points.

## 7. Tests

- **Unit tests:**
  - scope resolution (global vs. career override);
  - band rule (one counted criterion per indicator);
  - floors;
  - cap at 100;
  - skipped criteria without data;
  - `forces_alert` opens the alert below the minimum evidence and with a low index;
  - `window_days` counts only the window;
  - consecutive-absence runs reset with a present or excused session;
  - EXCUSED never counts and LATE counts only when configured;
  - the daily job picks up evaluations that became overdue;
  - the band rule works across indicator groups;
  - severity resolution at band edges;
  - escalation, de-escalation, auto-resolve and reopen;
  - required reasons and the mandatory note when a catalog item has `requires_note`;
  - config-version stamping;
  - dry run produces no writes;
  - catalog items in use cannot be deleted;
  - required fields of an intervention depend on its type and outcome;
  - commitment status history is kept;
  - overdue follow-ups and commitments are detected;
  - COMMITMENTS_MET is blocked while commitments are pending;
  - pending commitments are cancelled when the alert expires;
  - teachers cannot read interventions, causes or commitments.
- **Validation tests** for the level bands and the criteria inputs.
- **E2E:** an admin changes a criterion, simulates, saves; a grade or attendance entry triggers a re-evaluation; the alert opens at the right severity; the coordinator sees «¿Cómo se calculó?» with matching numbers; the alert escalates and is then resolved with a reason.

## 8. Report back

Update `docs/sata/IMPLEMENTATION_NOTES.md` (same format as before) and add a section:

```markdown
## 10. Feedback changes
| Feedback | What was implemented | Where (tables, endpoints, screens) | Spec items superseded | Open points |
| FB-1 Configurable criteria | ... |
| FB-2 Severity levels | ... |
| FB-3 Explainable score | ... |
| Follow-up standardization | ... |
```

Also include:

- the final default criteria and level bands, after tuning with the synthetic cohort and with evidence;
- the decision on attendance (module added or found existing);
- any criterion or indicator you could not support, and why;
- screenshots or descriptions of P-06 (four tabs) and of the «¿Cómo se calculó?» panel.

**The spec stays open to change.** If any part of this request is impractical or there is a clearly better option, implement the better option and log it as a DEV item with the reasoning. Stop and ask only before destructive migrations of existing grade or alert data.

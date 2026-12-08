-- SATA: configurable criteria, severity levels, explainable score, attendance,
-- catalogs, structured interventions, commitments and alert events.
--
-- Additive: no existing row is deleted and no column is dropped. Replaced columns
-- (level, type, risk_medium_threshold, risk_high_threshold) become nullable or
-- unused and are marked deprecated in schema.prisma.

-- CreateEnum
CREATE TYPE "RiskIndicator" AS ENUM ('GW', 'AVG', 'TREND', 'MISS', 'ATT', 'PRE', 'GPA', 'FAILS', 'LOAD', 'DROPS', 'REQ', 'ABSENCE_PCT', 'ABSENCE_COUNT', 'CONSECUTIVE_ABSENCES', 'LATE_SUBMISSIONS', 'MISS_PCT');

-- CreateEnum
CREATE TYPE "RiskOperator" AS ENUM ('GT', 'GTE', 'LT', 'LTE', 'EQ');

-- CreateEnum
CREATE TYPE "RiskCatalog" AS ENUM ('INTERVENTION_TYPE', 'INTERVENTION_CHANNEL', 'INTERVENTION_OUTCOME', 'REFERRAL_TARGET', 'CAUSE_CATEGORY', 'COMMITMENT_TYPE', 'RESOLVE_REASON', 'DISMISS_REASON');

-- CreateEnum
CREATE TYPE "RiskParticipant" AS ENUM ('STUDENT', 'TEACHER', 'ORIENTATION', 'FAMILY');

-- CreateEnum
CREATE TYPE "RiskResponsible" AS ENUM ('STUDENT', 'TEACHER', 'ORIENTATION', 'COORDINATOR');

-- CreateEnum
CREATE TYPE "RiskCommitmentStatus" AS ENUM ('PENDING', 'MET', 'PARTIALLY_MET', 'NOT_MET', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RiskReasonCode" AS ENUM ('INDEX_THRESHOLD', 'CRITERION_FLOOR', 'GRADE_UNREACHABLE', 'SEVERITY_INCREASED', 'SEVERITY_DECREASED', 'RISK_DECREASED', 'PERIOD_CLOSED', 'SELF_ASSIGNED', 'ASSIGNED_TO_OTHER', 'INTERVENTION_RECORDED', 'MANUAL_RESOLVE', 'MANUAL_DISMISS');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'RISK_FOLLOW_UP';

-- CreateTable
CREATE TABLE "risk_severity_levels" (
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "color" VARCHAR(9) NOT NULL,
    "rank" SMALLINT NOT NULL,
    "min_index" DECIMAL(5,2) NOT NULL,
    "opens_alert" BOOLEAN NOT NULL,
    "auto_resolves" BOOLEAN NOT NULL,
    "notify_teacher" BOOLEAN NOT NULL DEFAULT true,
    "notify_coordinators" BOOLEAN NOT NULL DEFAULT true,
    "response_days" SMALLINT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "risk_severity_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_criteria" (
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "indicator" "RiskIndicator" NOT NULL,
    "operator" "RiskOperator" NOT NULL,
    "threshold" DECIMAL(8,2) NOT NULL,
    "points" SMALLINT NOT NULL,
    "min_severity_id" UUID,
    "forces_alert" BOOLEAN NOT NULL DEFAULT false,
    "window_days" SMALLINT,
    "evaluation_type_filter" UUID[] DEFAULT ARRAY[]::UUID[],
    "count_late_as_absence" BOOLEAN NOT NULL DEFAULT false,
    "factor_text" VARCHAR(200) NOT NULL,
    "career_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "risk_criteria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_config_versions" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "risk_config_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_catalog_items" (
    "id" UUID NOT NULL,
    "catalog" "RiskCatalog" NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "requires_note" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "risk_catalog_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_intervention_causes" (
    "intervention_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,

    CONSTRAINT "risk_intervention_causes_pkey" PRIMARY KEY ("intervention_id","item_id")
);

-- CreateTable
CREATE TABLE "risk_commitments" (
    "id" UUID NOT NULL,
    "alert_id" UUID NOT NULL,
    "intervention_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "description" VARCHAR(300),
    "responsible" "RiskResponsible" NOT NULL,
    "due_on" DATE NOT NULL,
    "status" "RiskCommitmentStatus" NOT NULL DEFAULT 'PENDING',
    "status_note" VARCHAR(500),
    "status_updated_by" UUID,
    "status_updated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_commitments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_commitment_updates" (
    "id" UUID NOT NULL,
    "commitment_id" UUID NOT NULL,
    "from_status" "RiskCommitmentStatus" NOT NULL,
    "to_status" "RiskCommitmentStatus" NOT NULL,
    "note" VARCHAR(500),
    "performed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_commitment_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_alert_events" (
    "id" UUID NOT NULL,
    "alert_id" UUID NOT NULL,
    "transition" VARCHAR(20) NOT NULL,
    "from_status" "RiskAlertStatus",
    "to_status" "RiskAlertStatus" NOT NULL,
    "from_severity_id" UUID,
    "to_severity_id" UUID,
    "reason_code" "RiskReasonCode",
    "reason_item_id" UUID,
    "note" VARCHAR(500),
    "assessment_id" UUID,
    "performed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_alert_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_sessions" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "session_date" DATE NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "attendance_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "session_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "status" "AttendanceStatus" NOT NULL,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("session_id","student_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "risk_severity_levels_code_key" ON "risk_severity_levels"("code");

-- CreateIndex
CREATE INDEX "idx_risk_criteria_career" ON "risk_criteria"("career_id");

-- CreateIndex
CREATE UNIQUE INDEX "risk_config_versions_version_key" ON "risk_config_versions"("version");

-- CreateIndex
CREATE UNIQUE INDEX "risk_catalog_items_catalog_code_key" ON "risk_catalog_items"("catalog", "code");

-- CreateIndex
CREATE INDEX "idx_risk_commitment_alert" ON "risk_commitments"("alert_id");

-- CreateIndex
CREATE INDEX "idx_risk_commitment_status_due" ON "risk_commitments"("status", "due_on");

-- CreateIndex
CREATE INDEX "idx_risk_commitment_update_commitment" ON "risk_commitment_updates"("commitment_id");

-- CreateIndex
CREATE INDEX "idx_risk_alert_event_alert" ON "risk_alert_events"("alert_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_sessions_group_id_session_date_key" ON "attendance_sessions"("group_id", "session_date");

-- CreateIndex
CREATE INDEX "idx_attendance_record_student" ON "attendance_records"("student_id");

-- ── Default severity levels ───────────────────────────────────────────────
-- If the installation had customized the old probability thresholds, they become
-- the lower bounds of Moderado and Alto (× 100). Otherwise the new defaults apply.
INSERT INTO "risk_severity_levels"
  ("id", "code", "name", "color", "rank", "min_index", "opens_alert", "auto_resolves",
   "notify_teacher", "notify_coordinators", "response_days", "is_active", "updated_at")
SELECT gen_random_uuid(), v.code, v.name, v.color, v.rank, v.min_index, v.opens_alert, v.auto_resolves,
       v.notify, v.notify, v.response_days, true, NOW()
FROM (
  SELECT
    COALESCE((SELECT CASE WHEN risk_medium_threshold <> 0.35 OR risk_high_threshold <> 0.60
                          THEN ROUND(risk_medium_threshold * 100) END FROM system_settings LIMIT 1), 30) AS medium,
    COALESCE((SELECT CASE WHEN risk_medium_threshold <> 0.35 OR risk_high_threshold <> 0.60
                          THEN ROUND(risk_high_threshold * 100) END FROM system_settings LIMIT 1), 50) AS high
) t
CROSS JOIN LATERAL (VALUES
  ('BAJO',     'Bajo',     '#2e7d32', 1, 0::numeric,                                     false, true,  false, NULL::smallint),
  ('MODERADO', 'Moderado', '#ed6c02', 2, t.medium::numeric,                              false, false, false, NULL::smallint),
  ('ALTO',     'Alto',     '#d32f2f', 3, t.high::numeric,                                true,  false, true,  5::smallint),
  ('CRITICO',  'Crítico',  '#7b1fa2', 4, GREATEST(75, LEAST(99, t.high + 1))::numeric,   true,  false, true,  2::smallint)
) AS v(code, name, color, rank, min_index, opens_alert, auto_resolves, notify, response_days);

-- ── Catalogs (seeded values are system values: relabel or deactivate, never delete) ──
INSERT INTO "risk_catalog_items" ("id", "catalog", "code", "label", "sort_order", "is_active", "is_system", "requires_note")
SELECT gen_random_uuid(), v.catalog::"RiskCatalog", v.code, v.label, v.sort_order, true, true, v.requires_note
FROM (VALUES
  ('INTERVENTION_TYPE', 'MEETING', 'Reunión', 10, false),
  ('INTERVENTION_TYPE', 'TUTORING', 'Tutoría', 20, false),
  ('INTERVENTION_TYPE', 'ACADEMIC_ADVISING', 'Asesoría académica', 30, false),
  ('INTERVENTION_TYPE', 'MESSAGE', 'Mensaje', 40, false),
  ('INTERVENTION_TYPE', 'LOAD_ADJUSTMENT', 'Ajuste de carga', 50, false),
  ('INTERVENTION_TYPE', 'REFERRAL', 'Referimiento', 60, false),
  ('INTERVENTION_TYPE', 'FOLLOW_UP', 'Seguimiento', 70, false),
  ('INTERVENTION_TYPE', 'FAMILY_CONTACT', 'Contacto con familia o tutor', 80, false),
  ('INTERVENTION_TYPE', 'OTHER', 'Otro', 90, true),
  ('INTERVENTION_CHANNEL', 'IN_PERSON', 'Presencial', 10, false),
  ('INTERVENTION_CHANNEL', 'VIRTUAL', 'Virtual', 20, false),
  ('INTERVENTION_CHANNEL', 'PHONE', 'Teléfono', 30, false),
  ('INTERVENTION_CHANNEL', 'EMAIL', 'Correo', 40, false),
  ('INTERVENTION_CHANNEL', 'IN_APP', 'Mensaje en AcademiCore', 50, false),
  ('INTERVENTION_CHANNEL', 'OTHER', 'Otro', 60, true),
  ('INTERVENTION_OUTCOME', 'PLAN_AGREED', 'Plan acordado', 10, false),
  ('INTERVENTION_OUTCOME', 'REFERRED', 'Referido', 20, false),
  ('INTERVENTION_OUTCOME', 'LOAD_ADJUSTED', 'Carga ajustada', 30, false),
  ('INTERVENTION_OUTCOME', 'NO_SHOW', 'No asistió', 40, false),
  ('INTERVENTION_OUTCOME', 'NOT_REACHED', 'No se pudo contactar', 50, false),
  ('INTERVENTION_OUTCOME', 'STUDENT_DECLINED', 'Rechazó el apoyo', 60, false),
  ('INTERVENTION_OUTCOME', 'FOLLOW_UP_PENDING', 'Queda seguimiento', 70, false),
  ('INTERVENTION_OUTCOME', 'NO_ACTION_NEEDED', 'No requiere acción', 80, false),
  ('INTERVENTION_OUTCOME', 'OTHER', 'Otro', 90, true),
  ('REFERRAL_TARGET', 'ORIENTATION', 'Orientación y Bienestar', 10, false),
  ('REFERRAL_TARGET', 'TUTORING_CENTER', 'Centro de tutorías', 20, false),
  ('REFERRAL_TARGET', 'TEACHER', 'Docente de la materia', 30, false),
  ('REFERRAL_TARGET', 'ACADEMIC_ADVISOR', 'Asesor académico', 40, false),
  ('REFERRAL_TARGET', 'FINANCIAL_AID', 'Asistencia financiera', 50, false),
  ('REFERRAL_TARGET', 'HEALTH_SERVICES', 'Servicios de salud', 60, false),
  ('REFERRAL_TARGET', 'OTHER', 'Otro', 70, true),
  ('CAUSE_CATEGORY', 'ACADEMIC_DIFFICULTY', 'Dificultad con el contenido', 10, false),
  ('CAUSE_CATEGORY', 'ATTENDANCE', 'Inasistencia', 20, false),
  ('CAUSE_CATEGORY', 'MISSING_WORK', 'Entregas pendientes', 30, false),
  ('CAUSE_CATEGORY', 'COURSE_LOAD', 'Carga excesiva', 40, false),
  ('CAUSE_CATEGORY', 'WORK_SCHEDULE', 'Horario laboral', 50, false),
  ('CAUSE_CATEGORY', 'PERSONAL_OR_FAMILY', 'Situación personal o familiar', 60, false),
  ('CAUSE_CATEGORY', 'HEALTH', 'Salud', 70, false),
  ('CAUSE_CATEGORY', 'FINANCIAL', 'Económica', 80, false),
  ('CAUSE_CATEGORY', 'MOTIVATION', 'Motivación', 90, false),
  ('CAUSE_CATEGORY', 'UNKNOWN', 'No identificada', 100, false),
  ('CAUSE_CATEGORY', 'OTHER', 'Otro', 110, true),
  ('COMMITMENT_TYPE', 'ATTEND_TUTORING', 'Asistir a tutorías', 10, false),
  ('COMMITMENT_TYPE', 'SUBMIT_PENDING_WORK', 'Entregar trabajos pendientes', 20, false),
  ('COMMITMENT_TYPE', 'IMPROVE_ATTENDANCE', 'Mejorar asistencia', 30, false),
  ('COMMITMENT_TYPE', 'MEET_TEACHER', 'Reunirse con el docente', 40, false),
  ('COMMITMENT_TYPE', 'REDUCE_LOAD', 'Reducir carga o retirar materia', 50, false),
  ('COMMITMENT_TYPE', 'ATTEND_REFERRAL', 'Asistir al referimiento', 60, false),
  ('COMMITMENT_TYPE', 'STUDY_PLAN', 'Cumplir plan de estudio', 70, false),
  ('COMMITMENT_TYPE', 'OTHER', 'Otro', 80, true),
  ('RESOLVE_REASON', 'PERFORMANCE_IMPROVED', 'Mejoró su rendimiento', 10, false),
  ('RESOLVE_REASON', 'PLAN_IN_PROGRESS', 'Plan acordado en curso', 20, false),
  ('RESOLVE_REASON', 'COMMITMENTS_MET', 'Cumplió los compromisos', 30, false),
  ('RESOLVE_REASON', 'REFERRED', 'Lo atiende otra instancia', 40, false),
  ('RESOLVE_REASON', 'SUBJECT_DROPPED', 'Retiró la materia', 50, false),
  ('RESOLVE_REASON', 'OTHER', 'Otro', 60, true),
  ('DISMISS_REASON', 'GRADE_ERROR', 'Nota mal registrada', 10, false),
  ('DISMISS_REASON', 'FALSE_POSITIVE', 'El riesgo no es real', 20, false),
  ('DISMISS_REASON', 'ALREADY_ATTENDED', 'Ya lo atienden por otra vía', 30, false),
  ('DISMISS_REASON', 'JUSTIFIED_SITUATION', 'Situación justificada', 40, false),
  ('DISMISS_REASON', 'DUPLICATE', 'Alerta duplicada', 50, false),
  ('DISMISS_REASON', 'OTHER', 'Otro', 60, true)
) AS v(catalog, code, label, sort_order, requires_note);

-- AlterTable
ALTER TABLE "risk_alerts" ADD COLUMN     "close_reason_item_id" UUID,
ADD COLUMN     "escalated_at" TIMESTAMPTZ(6),
ADD COLUMN     "response_due_at" TIMESTAMPTZ(6),
ADD COLUMN     "severity_id" UUID,
ALTER COLUMN "level" DROP NOT NULL;

-- AlterTable
ALTER TABLE "risk_assessments" ADD COLUMN     "config_version_id" UUID,
ADD COLUMN     "forced_alert" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "risk_index" DECIMAL(5,2),
ADD COLUMN     "severity_id" UUID,
ADD COLUMN     "triggered_criteria" JSONB NOT NULL DEFAULT '[]',
ALTER COLUMN "probability" DROP NOT NULL,
ALTER COLUMN "level" DROP NOT NULL;

-- AlterTable
ALTER TABLE "risk_interventions" ADD COLUMN     "channel_id" UUID,
ADD COLUMN     "duration_minutes" SMALLINT,
ADD COLUMN     "next_follow_up_on" DATE,
ADD COLUMN     "outcome_id" UUID,
ADD COLUMN     "parent_intervention_id" UUID,
ADD COLUMN     "participants" "RiskParticipant"[],
ADD COLUMN     "recorded_by" UUID,
ADD COLUMN     "referral_target_id" UUID,
ADD COLUMN     "type_id" UUID,
ALTER COLUMN "type" DROP NOT NULL,
ALTER COLUMN "notes" DROP NOT NULL;

-- AlterTable
ALTER TABLE "system_settings" ADD COLUMN     "risk_last_daily_run_at" TIMESTAMPTZ(6);

-- ── Backfill of existing rows ─────────────────────────────────────────────
-- LOW → Bajo, MEDIUM → Moderado, HIGH → Alto. Legacy assessments keep their
-- probability; their index is that probability × 100 and they have no config version.
UPDATE "risk_assessments" a SET
  "severity_id" = s."id",
  "risk_index" = ROUND(a."probability" * 100, 2)
FROM "risk_severity_levels" s
WHERE s."code" = CASE a."level" WHEN 'LOW' THEN 'BAJO' WHEN 'MEDIUM' THEN 'MODERADO' ELSE 'ALTO' END;

UPDATE "risk_alerts" a SET "severity_id" = s."id"
FROM "risk_severity_levels" s
WHERE s."code" = CASE a."level" WHEN 'LOW' THEN 'BAJO' WHEN 'MEDIUM' THEN 'MODERADO' ELSE 'ALTO' END;

-- Old intervention types map to the catalog code of the same name.
UPDATE "risk_interventions" i SET
  "type_id" = c."id",
  "recorded_by" = i."performed_by"
FROM "risk_catalog_items" c
WHERE c."catalog" = 'INTERVENTION_TYPE' AND c."code" = i."type"::text;

ALTER TABLE "risk_assessments" ALTER COLUMN "severity_id" SET NOT NULL, ALTER COLUMN "risk_index" SET NOT NULL;
ALTER TABLE "risk_alerts" ALTER COLUMN "severity_id" SET NOT NULL;
ALTER TABLE "risk_interventions" ALTER COLUMN "type_id" SET NOT NULL, ALTER COLUMN "recorded_by" SET NOT NULL;

-- Alert history: one event per audited transition so far (audit_logs stays as it is).
INSERT INTO "risk_alert_events"
  ("id", "alert_id", "transition", "from_status", "to_status", "to_severity_id", "reason_code", "note", "performed_by", "created_at")
SELECT gen_random_uuid(), l."entity_id", l."new_values"->>'transition',
       (l."old_values"->>'status')::"RiskAlertStatus", (l."new_values"->>'status')::"RiskAlertStatus",
       s."id",
       (CASE l."new_values"->>'transition'
          WHEN 'T1' THEN 'INDEX_THRESHOLD' WHEN 'T8' THEN 'INDEX_THRESHOLD' WHEN 'T9' THEN 'INDEX_THRESHOLD'
          WHEN 'T2' THEN CASE WHEN l."new_values"->>'assignedTo' = l."performed_by"::text THEN 'SELF_ASSIGNED' ELSE 'ASSIGNED_TO_OTHER' END
          WHEN 'T3' THEN 'INTERVENTION_RECORDED' WHEN 'T4' THEN 'INTERVENTION_RECORDED'
          WHEN 'T5' THEN CASE WHEN l."performed_by" IS NULL THEN 'RISK_DECREASED' ELSE 'MANUAL_RESOLVE' END
          WHEN 'T6' THEN 'MANUAL_DISMISS'
          WHEN 'T7' THEN 'PERIOD_CLOSED'
        END)::"RiskReasonCode",
       LEFT(l."new_values"->>'resolutionNote', 500),
       l."performed_by", l."created_at"
FROM "audit_logs" l
JOIN "risk_alerts" a ON a."id" = l."entity_id"
LEFT JOIN "risk_severity_levels" s ON s."code" =
  CASE l."new_values"->>'level' WHEN 'LOW' THEN 'BAJO' WHEN 'MEDIUM' THEN 'MODERADO' WHEN 'HIGH' THEN 'ALTO' END
WHERE l."entity_type" = 'risk_alert' AND l."new_values" ? 'transition';

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_severity_id_fkey" FOREIGN KEY ("severity_id") REFERENCES "risk_severity_levels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_config_version_id_fkey" FOREIGN KEY ("config_version_id") REFERENCES "risk_config_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_severity_id_fkey" FOREIGN KEY ("severity_id") REFERENCES "risk_severity_levels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_close_reason_item_id_fkey" FOREIGN KEY ("close_reason_item_id") REFERENCES "risk_catalog_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_interventions" ADD CONSTRAINT "risk_interventions_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_interventions" ADD CONSTRAINT "risk_interventions_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "risk_catalog_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_interventions" ADD CONSTRAINT "risk_interventions_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "risk_catalog_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_interventions" ADD CONSTRAINT "risk_interventions_outcome_id_fkey" FOREIGN KEY ("outcome_id") REFERENCES "risk_catalog_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_interventions" ADD CONSTRAINT "risk_interventions_referral_target_id_fkey" FOREIGN KEY ("referral_target_id") REFERENCES "risk_catalog_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_interventions" ADD CONSTRAINT "risk_interventions_parent_intervention_id_fkey" FOREIGN KEY ("parent_intervention_id") REFERENCES "risk_interventions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_criteria" ADD CONSTRAINT "risk_criteria_min_severity_id_fkey" FOREIGN KEY ("min_severity_id") REFERENCES "risk_severity_levels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_criteria" ADD CONSTRAINT "risk_criteria_career_id_fkey" FOREIGN KEY ("career_id") REFERENCES "careers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_criteria" ADD CONSTRAINT "risk_criteria_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_config_versions" ADD CONSTRAINT "risk_config_versions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_intervention_causes" ADD CONSTRAINT "risk_intervention_causes_intervention_id_fkey" FOREIGN KEY ("intervention_id") REFERENCES "risk_interventions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_intervention_causes" ADD CONSTRAINT "risk_intervention_causes_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "risk_catalog_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_commitments" ADD CONSTRAINT "risk_commitments_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "risk_alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_commitments" ADD CONSTRAINT "risk_commitments_intervention_id_fkey" FOREIGN KEY ("intervention_id") REFERENCES "risk_interventions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_commitments" ADD CONSTRAINT "risk_commitments_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "risk_catalog_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_commitment_updates" ADD CONSTRAINT "risk_commitment_updates_commitment_id_fkey" FOREIGN KEY ("commitment_id") REFERENCES "risk_commitments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_commitment_updates" ADD CONSTRAINT "risk_commitment_updates_performed_by_fkey" FOREIGN KEY ("performed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_events" ADD CONSTRAINT "risk_alert_events_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "risk_alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_events" ADD CONSTRAINT "risk_alert_events_from_severity_id_fkey" FOREIGN KEY ("from_severity_id") REFERENCES "risk_severity_levels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_events" ADD CONSTRAINT "risk_alert_events_to_severity_id_fkey" FOREIGN KEY ("to_severity_id") REFERENCES "risk_severity_levels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_events" ADD CONSTRAINT "risk_alert_events_reason_item_id_fkey" FOREIGN KEY ("reason_item_id") REFERENCES "risk_catalog_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_events" ADD CONSTRAINT "risk_alert_events_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "risk_assessments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_events" ADD CONSTRAINT "risk_alert_events_performed_by_fkey" FOREIGN KEY ("performed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "attendance_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Checks ────────────────────────────────────────────────────────────────
-- The free-text minimum now depends on the catalog item (requires_note); the API checks it.
ALTER TABLE "risk_alerts" DROP CONSTRAINT "ck_risk_alert_note";
ALTER TABLE "risk_interventions" DROP CONSTRAINT "ck_risk_intervention_notes";
-- The old thresholds are no longer read.
ALTER TABLE "system_settings" DROP CONSTRAINT "ck_risk_thresholds";

ALTER TABLE "risk_assessments" ADD CONSTRAINT "ck_risk_assessment_index" CHECK ("risk_index" BETWEEN 0 AND 100);
ALTER TABLE "risk_assessments" ADD CONSTRAINT "ck_risk_assessment_probability_model"
  CHECK ("method" = 'RULES' OR "probability" IS NOT NULL);
ALTER TABLE "risk_severity_levels" ADD CONSTRAINT "ck_risk_severity_band" CHECK ("min_index" BETWEEN 0 AND 100);
ALTER TABLE "risk_severity_levels" ADD CONSTRAINT "ck_risk_severity_response" CHECK ("response_days" IS NULL OR "response_days" > 0);
ALTER TABLE "risk_criteria" ADD CONSTRAINT "ck_risk_criteria_points" CHECK ("points" BETWEEN 0 AND 100);
ALTER TABLE "risk_criteria" ADD CONSTRAINT "ck_risk_criteria_window" CHECK ("window_days" IS NULL OR "window_days" > 0);
ALTER TABLE "risk_interventions" ADD CONSTRAINT "ck_risk_intervention_duration" CHECK ("duration_minutes" IS NULL OR "duration_minutes" > 0);

-- One criterion per code and scope (global = career_id null)
CREATE UNIQUE INDEX "uq_risk_criteria_scope_code"
  ON "risk_criteria"(COALESCE("career_id", '00000000-0000-0000-0000-000000000000'::uuid), "code");

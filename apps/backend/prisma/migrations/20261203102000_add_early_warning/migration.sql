-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "RiskMethod" AS ENUM ('RULES', 'MODEL');

-- CreateEnum
CREATE TYPE "RiskAlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'IN_INTERVENTION', 'RESOLVED', 'DISMISSED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "InterventionType" AS ENUM ('MEETING', 'TUTORING', 'MESSAGE', 'LOAD_ADJUSTMENT', 'REFERRAL', 'OTHER');

-- AlterTable
ALTER TABLE "system_settings" ADD COLUMN     "risk_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "risk_high_threshold" DECIMAL(5,4) NOT NULL DEFAULT 0.60,
ADD COLUMN     "risk_max_credits_reference" SMALLINT NOT NULL DEFAULT 30,
ADD COLUMN     "risk_medium_threshold" DECIMAL(5,4) NOT NULL DEFAULT 0.35,
ADD COLUMN     "risk_min_graded_weight_pct" DECIMAL(5,2) NOT NULL DEFAULT 20;

-- CreateTable
CREATE TABLE "risk_assessments" (
    "id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "academic_period_id" UUID NOT NULL,
    "model_id" UUID,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "graded_weight_pct" DECIMAL(5,2) NOT NULL,
    "current_avg" DECIMAL(5,2),
    "required_avg_remaining" DECIMAL(7,2),
    "projected_grade" DECIMAL(5,2),
    "probability" DECIMAL(5,4) NOT NULL,
    "level" "RiskLevel" NOT NULL,
    "method" "RiskMethod" NOT NULL,
    "sufficient_evidence" BOOLEAN NOT NULL,
    "features" JSONB NOT NULL,
    "factors" JSONB NOT NULL,
    "is_latest" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "risk_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_alerts" (
    "id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "group_id" UUID,
    "academic_period_id" UUID NOT NULL,
    "last_assessment_id" UUID NOT NULL,
    "level" "RiskLevel" NOT NULL,
    "status" "RiskAlertStatus" NOT NULL DEFAULT 'OPEN',
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assigned_to" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "resolution_note" VARCHAR(500),
    "outcome_passed" BOOLEAN,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "risk_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_interventions" (
    "id" UUID NOT NULL,
    "alert_id" UUID NOT NULL,
    "performed_by" UUID NOT NULL,
    "type" "InterventionType" NOT NULL,
    "performed_on" DATE NOT NULL,
    "notes" VARCHAR(1000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_interventions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_models" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "trained_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trained_by" UUID NOT NULL,
    "training_periods" UUID[],
    "feature_spec" JSONB NOT NULL,
    "coefficients" JSONB NOT NULL,
    "metrics" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "activated_at" TIMESTAMPTZ(6),

    CONSTRAINT "risk_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coordinator_careers" (
    "user_id" UUID NOT NULL,
    "career_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coordinator_careers_pkey" PRIMARY KEY ("user_id","career_id")
);

-- CreateIndex
CREATE INDEX "idx_risk_assessment_group_latest" ON "risk_assessments"("group_id", "is_latest");

-- CreateIndex
CREATE INDEX "idx_risk_assessment_student_period" ON "risk_assessments"("student_id", "academic_period_id");

-- CreateIndex
CREATE INDEX "idx_risk_assessment_history" ON "risk_assessments"("student_id", "group_id", "computed_at");

-- CreateIndex
CREATE INDEX "idx_risk_alert_period_status" ON "risk_alerts"("academic_period_id", "status");

-- CreateIndex
CREATE INDEX "idx_risk_alert_student_group" ON "risk_alerts"("student_id", "group_id");

-- CreateIndex
CREATE INDEX "idx_risk_intervention_alert" ON "risk_interventions"("alert_id");

-- CreateIndex
CREATE UNIQUE INDEX "risk_models_version_key" ON "risk_models"("version");

-- CreateIndex
CREATE INDEX "idx_coordinator_career_career" ON "coordinator_careers"("career_id");

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_academic_period_id_fkey" FOREIGN KEY ("academic_period_id") REFERENCES "academic_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "risk_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_academic_period_id_fkey" FOREIGN KEY ("academic_period_id") REFERENCES "academic_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_last_assessment_id_fkey" FOREIGN KEY ("last_assessment_id") REFERENCES "risk_assessments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_interventions" ADD CONSTRAINT "risk_interventions_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "risk_alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_interventions" ADD CONSTRAINT "risk_interventions_performed_by_fkey" FOREIGN KEY ("performed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_models" ADD CONSTRAINT "risk_models_trained_by_fkey" FOREIGN KEY ("trained_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coordinator_careers" ADD CONSTRAINT "coordinator_careers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coordinator_careers" ADD CONSTRAINT "coordinator_careers_career_id_fkey" FOREIGN KEY ("career_id") REFERENCES "careers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Partial unique indexes and checks (not expressible in schema.prisma)

-- One current assessment per enrollment
CREATE UNIQUE INDEX "uq_risk_assessment_latest" ON "risk_assessments"("student_id", "group_id") WHERE "is_latest";

-- One active alert per student, group and period
CREATE UNIQUE INDEX "uq_risk_alert_active" ON "risk_alerts"("student_id", "group_id", "academic_period_id")
  WHERE "status" IN ('OPEN', 'ACKNOWLEDGED', 'IN_INTERVENTION');

-- At most one active model
CREATE UNIQUE INDEX "uq_risk_model_active" ON "risk_models"("is_active") WHERE "is_active";

ALTER TABLE "risk_assessments" ADD CONSTRAINT "ck_risk_assessment_probability" CHECK ("probability" BETWEEN 0 AND 1);
ALTER TABLE "risk_alerts" ADD CONSTRAINT "ck_risk_alert_note" CHECK ("resolution_note" IS NULL OR char_length(btrim("resolution_note")) >= 10);
ALTER TABLE "risk_interventions" ADD CONSTRAINT "ck_risk_intervention_notes" CHECK (char_length(btrim("notes")) >= 10);
ALTER TABLE "system_settings" ADD CONSTRAINT "ck_risk_thresholds" CHECK (
  0 < "risk_medium_threshold" AND "risk_medium_threshold" < "risk_high_threshold" AND "risk_high_threshold" < 1
);

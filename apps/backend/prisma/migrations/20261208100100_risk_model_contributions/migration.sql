-- MODEL assessments keep the contribution of each indicator for «¿Cómo se calculó?».
ALTER TABLE "risk_assessments" ADD COLUMN "model_contributions" JSONB;

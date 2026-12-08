-- A career override has no meaning without its career. With SET NULL, deleting the
-- career would turn the override into a second global criterion with the same code.
ALTER TABLE "risk_criteria" DROP CONSTRAINT "risk_criteria_career_id_fkey";
ALTER TABLE "risk_criteria" ADD CONSTRAINT "risk_criteria_career_id_fkey"
  FOREIGN KEY ("career_id") REFERENCES "careers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

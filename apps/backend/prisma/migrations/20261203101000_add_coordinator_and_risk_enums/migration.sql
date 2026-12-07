-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'RISK_ALERT';

-- AlterEnum
ALTER TYPE "UserType" ADD VALUE 'COORDINATOR';

-- The seed does not run in production, so the role is installed here as well.
INSERT INTO "roles" ("id", "name", "description", "created_at")
VALUES (gen_random_uuid(), 'COORDINATOR', 'Coordinador académico', NOW())
ON CONFLICT ("name") DO NOTHING;

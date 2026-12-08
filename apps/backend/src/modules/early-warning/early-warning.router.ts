import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import { earlyWarningController as c } from "./early-warning.controller";

export const earlyWarningRouter = Router();

earlyWarningRouter.use(authenticate);
const admin = authorize("ADMIN");
const coordinator = authorize("COORDINATOR");

// 2.0 Evaluar riesgo académico
earlyWarningRouter.get("/reassess/preview", admin, c.previewReassessment);
earlyWarningRouter.get("/reassess/:jobId", admin, c.getReassessment);
earlyWarningRouter.post("/reassess", admin, c.reassess);

// 3.0 Gestionar alertas · 4.0 Registrar intervención · 5.0 Consultar alertas y riesgo
earlyWarningRouter.get("/alerts", authorize("COORDINATOR", "ADMIN"), c.listAlerts);
earlyWarningRouter.get("/alerts/:id", authorize("COORDINATOR", "ADMIN"), c.getAlert);
earlyWarningRouter.patch("/alerts/:id/acknowledge", coordinator, c.acknowledge);
earlyWarningRouter.patch("/alerts/:id/resolve", coordinator, c.resolve);
earlyWarningRouter.patch("/alerts/:id/dismiss", coordinator, c.dismiss);
earlyWarningRouter.post("/alerts/:id/interventions", coordinator, c.createIntervention);
earlyWarningRouter.patch("/commitments/:id", coordinator, c.updateCommitment);
earlyWarningRouter.get("/groups/:groupId/risk", authorize("TEACHER", "ADMIN"), c.getGroupRisk);
earlyWarningRouter.get(
  "/assessments/:id/explanation",
  authorize("TEACHER", "COORDINATOR", "ADMIN"),
  c.explainAssessment,
);
earlyWarningRouter.get("/reports/effectiveness", authorize("COORDINATOR", "ADMIN"), c.effectiveness);
earlyWarningRouter.get("/catalogs", authorize("COORDINATOR", "ADMIN"), c.listCatalogs);

// 6.0 Cerrar período académico (retry of the close hook)
earlyWarningRouter.post("/periods/:periodId/expire-alerts", admin, c.expireAlerts);

// 7.0 Entrenar y activar modelo
earlyWarningRouter.get("/models", admin, c.listModels);
earlyWarningRouter.post("/models/train", admin, c.trainModel);
earlyWarningRouter.post("/models/:id/activate", admin, c.activateModel);
earlyWarningRouter.post("/models/:id/deactivate", admin, c.deactivateModel);

// 8.0 Configurar parámetros: criteria, severity levels, versions, dry run, catalogs
earlyWarningRouter.get("/config", authorize("COORDINATOR", "ADMIN"), c.getConfig);
earlyWarningRouter.put("/config", admin, c.saveConfig);
earlyWarningRouter.get("/config/versions/:id", authorize("COORDINATOR", "ADMIN"), c.getConfigVersion);
earlyWarningRouter.post("/config/simulate", admin, c.simulate);
earlyWarningRouter.post("/catalogs/items", admin, c.createCatalogItem);
earlyWarningRouter.patch("/catalogs/items/:id", admin, c.updateCatalogItem);
earlyWarningRouter.delete("/catalogs/items/:id", admin, c.deleteCatalogItem);
earlyWarningRouter.post("/daily-job/run", admin, c.runDailyJob);
earlyWarningRouter.get("/coordinators", admin, c.listCoordinators);
earlyWarningRouter.put("/coordinators/:userId/careers", admin, c.assignCareers);

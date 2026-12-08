import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { alertsService } from "./alerts/alerts.service";
import { assessmentService } from "./assessment/assessment.service";
import { catalogsService } from "./catalogs/catalogs.service";
import { riskConfigService } from "./config/config.service";
import {
  AcknowledgeAlertDto,
  AlertsQueryDto,
  AssignCareersDto,
  CloseAlertDto,
  CreateCatalogItemDto,
  CreateInterventionDto,
  EffectivenessQueryDto,
  ReassessDto,
  SaveConfigDto,
  SimulateDto,
  TrainModelDto,
  UpdateCatalogItemDto,
  UpdateCommitmentDto,
} from "./early-warning.dto";
import { runDailyJob } from "./followup/daily-job";
import { effectivenessService } from "./queries/effectiveness.service";
import { earlyWarningService } from "./early-warning.service";
import { interventionsService } from "./interventions/interventions.service";
import { modelService } from "./model/model.service";
import { riskQueriesService } from "./queries/risk-queries.service";

/** A malformed id answers 400 instead of reaching the database. */
const param = (req: Request, name: string) =>
  z.object({ [name]: z.string().uuid() }).parse(req.params)[name];

function handle(status: number, action: (req: Request) => Promise<unknown> | unknown): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.status(status).json(await action(req));
    } catch (err) {
      next(err);
    }
  };
}

class EarlyWarningController {
  // 2.0
  previewReassessment = handle(200, (req) => {
    const dto = ReassessDto.parse(req.query);
    return assessmentService.previewReassessment(dto.academicPeriodId, dto.careerId);
  });
  reassess = handle(202, (req) => {
    const dto = ReassessDto.parse(req.body);
    return assessmentService.reassessPeriod(dto.academicPeriodId, dto.careerId);
  });
  getReassessment = handle(200, (req) => assessmentService.getJob(param(req, "jobId")));

  // 5.0
  listAlerts = handle(200, (req) =>
    riskQueriesService.listAlerts(AlertsQueryDto.parse(req.query), req.user!),
  );
  getAlert = handle(200, (req) => riskQueriesService.getAlert(param(req, "id"), req.user!));
  getGroupRisk = handle(200, (req) => riskQueriesService.getGroupRisk(param(req, "groupId"), req.user!));
  explainAssessment = handle(200, (req) => riskQueriesService.explainAssessment(param(req, "id"), req.user!));
  effectiveness = handle(200, (req) =>
    effectivenessService.report(EffectivenessQueryDto.parse(req.query), req.user!),
  );
  listCatalogs = handle(200, (req) => catalogsService.list(req.query.includeInactive === "true"));

  // 3.0 and 4.0 — every action answers with the updated detail
  acknowledge = handle(200, async (req) => {
    const id = param(req, "id");
    await alertsService.acknowledge(id, req.user!, AcknowledgeAlertDto.parse(req.body ?? {}).assignedTo);
    return riskQueriesService.getAlert(id, req.user!);
  });
  resolve = handle(200, async (req) => {
    const id = param(req, "id");
    const dto = CloseAlertDto.parse(req.body);
    await alertsService.resolve(id, req.user!, dto.reasonItemId, dto.note);
    return riskQueriesService.getAlert(id, req.user!);
  });
  dismiss = handle(200, async (req) => {
    const id = param(req, "id");
    const dto = CloseAlertDto.parse(req.body);
    await alertsService.dismiss(id, req.user!, dto.reasonItemId, dto.note);
    return riskQueriesService.getAlert(id, req.user!);
  });
  updateCommitment = handle(200, async (req) => {
    const alertId = await interventionsService.updateCommitment(
      param(req, "id"),
      UpdateCommitmentDto.parse(req.body),
      req.user!,
    );
    return riskQueriesService.getAlert(alertId, req.user!);
  });
  createIntervention = handle(201, async (req) => {
    const id = param(req, "id");
    await interventionsService.create(id, CreateInterventionDto.parse(req.body), req.user!);
    return riskQueriesService.getAlert(id, req.user!);
  });

  // 6.0
  expireAlerts = handle(200, async (req) => ({
    expiredAlerts: await alertsService.receivePeriodResults(param(req, "periodId"), req.user!.sub),
  }));

  // 7.0
  listModels = handle(200, () => modelService.list());
  trainModel = handle(201, (req) => modelService.train(TrainModelDto.parse(req.body), req.user!.sub));
  activateModel = handle(200, (req) => modelService.setActive(param(req, "id"), true, req.user!.sub));
  deactivateModel = handle(200, (req) => modelService.setActive(param(req, "id"), false, req.user!.sub));

  // 8.0
  getConfig = handle(200, () => riskConfigService.get());
  getConfigVersion = handle(200, (req) => riskConfigService.getVersion(param(req, "id")));
  saveConfig = handle(200, async (req) => {
    const saved = await riskConfigService.save(SaveConfigDto.parse(req.body), req.user!.sub);
    return { ...saved, ...(await riskConfigService.get()) };
  });
  simulate = handle(200, (req) => {
    const dto = SimulateDto.parse(req.body);
    return riskConfigService.simulate(dto.academicPeriodId, dto.careerId, dto.config);
  });
  createCatalogItem = handle(201, (req) =>
    catalogsService.create(CreateCatalogItemDto.parse(req.body), req.user!.sub),
  );
  updateCatalogItem = handle(200, (req) =>
    catalogsService.update(param(req, "id"), UpdateCatalogItemDto.parse(req.body), req.user!.sub),
  );
  deleteCatalogItem = handle(200, async (req) => {
    await catalogsService.remove(param(req, "id"), req.user!.sub);
    return { deleted: true };
  });
  runDailyJob = handle(200, () => runDailyJob());
  listCoordinators = handle(200, () => earlyWarningService.listCoordinators());
  assignCareers = handle(200, (req) =>
    earlyWarningService.assignCareers(
      param(req, "userId"),
      AssignCareersDto.parse(req.body).careerIds,
      req.user!.sub,
    ),
  );
}

export const earlyWarningController = new EarlyWarningController();

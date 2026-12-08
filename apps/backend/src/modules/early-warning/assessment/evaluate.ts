import { classify } from "./classifier";
import { computeHistoryIndicators } from "./history-indicators";
import { computePartialIndicators } from "./partial-indicators";
import { decidedEstimate, estimateProbability, rulesEstimate } from "./probability";
import { projectGrade } from "./projection";
import type {
  ActiveModel,
  ClassifiedResult,
  HistoryInput,
  PartialInput,
  RiskConfig,
} from "./types";

/**
 * Subprocesses 2.2 to 2.6 for one enrollment, without I/O. Live evaluation, the dry
 * run, model training and the offline harness all call this function, so the
 * indicators a model is trained on are exactly the ones it is served with.
 */
export function evaluateEnrollment(
  partialInput: PartialInput,
  historyInput: HistoryInput,
  config: RiskConfig,
  model: ActiveModel | null,
  careerId: string | null = null,
): ClassifiedResult {
  const partial = computePartialIndicators(partialInput);
  const history = computeHistoryIndicators(historyInput);
  const { features, projection } = projectGrade(partial, history, config.passingGrade);
  let estimate = rulesEstimate();
  if (model) {
    estimate =
      projection.outcome !== null
        ? decidedEstimate(projection.outcome, model)
        : estimateProbability(features, model);
  }
  return classify(estimate, projection, features, config, careerId, partialInput);
}

import type { Response } from "express";
import type {
  GetSuggestedPromptsQuery,
  GetSuggestedPromptsResponse,
} from "shared/validators";
import {
  buildTemplatePrompts,
  SUGGESTED_PROMPT_TEMPLATE_GENERATOR,
} from "shared/enterprise";
import { AuthRequest } from "back-end/src/types/AuthRequest";
import { getContextFromReq } from "back-end/src/services/organizations";
import { getDataSourceById } from "back-end/src/models/DataSourceModel";
import { getAllFactTablesForOrganization } from "back-end/src/models/FactTableModel";
import { NotFoundError } from "back-end/src/util/errors";

// Phase 0: template prompts built on request from the data source's Fact
// Tables and Fact Metrics. No job, no storage, no LLM, and no commercial
// feature gate, since each prompt only opens the manual explorer.
export const getSuggestedPrompts = async (
  req: AuthRequest<never, never, GetSuggestedPromptsQuery>,
  res: Response<GetSuggestedPromptsResponse>,
) => {
  const context = getContextFromReq(req);
  const { datasourceId } = req.query;
  // An empty or missing project means all projects, as in the project picker.
  const project = req.query.project || "";

  // Null when it doesn't exist or the member can't read it.
  const datasource = await getDataSourceById(context, datasourceId);
  if (!datasource) {
    throw new NotFoundError("Data Source not found");
  }

  // Both getters drop what the member can't read and, given a project, keep
  // only resources in it or in all projects.
  const [factTables, factMetrics] = await Promise.all([
    getAllFactTablesForOrganization(context, {
      datasourceId: datasource.id,
      projectId: project || undefined,
    }),
    context.models.factMetrics.getAllSorted({
      datasourceId: datasource.id,
      projectId: project || undefined,
    }),
  ]);

  const now = new Date();
  const prompts = buildTemplatePrompts(
    {
      datasource: {
        id: datasource.id,
        type: datasource.type,
        schemaFormat: datasource.settings?.schemaFormat,
      },
      project,
      factTables: factTables.filter((ft) => !ft.archived),
      factMetrics: factMetrics.filter((m) => !m.archived),
    },
    { now, maxPrompts: 6 },
  );

  if (!prompts.length) {
    return res.status(200).json({ status: 200, promptSet: null });
  }

  return res.status(200).json({
    status: 200,
    promptSet: {
      datasourceId: datasource.id,
      project,
      prompts,
      generatedAt: now.toISOString(),
      generator: SUGGESTED_PROMPT_TEMPLATE_GENERATOR,
    },
  });
};

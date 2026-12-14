import type { z } from "zod";
import type {
  ColumnInterface,
  ColumnRef,
  FactFilterInterface,
  FactMetricInterface,
  FactTableInterface,
} from "shared/types/fact-table";
import type { SchemaFormat } from "shared/types/datasource";
import type {
  ComparisonMode,
  explorationConfigValidator,
} from "../../../validators/product-analytics";
import type {
  SuggestedPromptKind,
  SuggestedPromptSourceIds,
} from "../../../validators/suggested-prompts";

// Light Picks so callers can pass real documents (or slim definitions) as-is.
// The caller is expected to pre-filter by data source and Project.
export type SuggestedPromptColumnInput = Pick<
  ColumnInterface,
  "column" | "datatype"
> &
  Partial<
    Pick<
      ColumnInterface,
      | "name"
      | "numberFormat"
      | "deleted"
      | "isAutoSliceColumn"
      | "alwaysInlineFilter"
      | "topValueCounts"
    >
  >;

export type SuggestedPromptFactTableInput = Pick<
  FactTableInterface,
  "id" | "name" | "userIdTypes"
> &
  Partial<
    Pick<
      FactTableInterface,
      | "description"
      | "tags"
      | "eventName"
      | "tableType"
      | "timestampColumn"
      | "userIdColumns"
      | "archived"
    >
  > & {
    columns: SuggestedPromptColumnInput[];
    filters?: Pick<FactFilterInterface, "id" | "name" | "value">[];
  };

export type SuggestedPromptFactMetricInput = Pick<
  FactMetricInterface,
  "id" | "name" | "metricType"
> &
  Partial<Pick<FactMetricInterface, "managedBy" | "archived">> & {
    numerator: Pick<ColumnRef, "factTableId" | "column"> | null;
  };

export type SuggestedPromptInput = {
  datasource: { id: string; type: string; schemaFormat?: SchemaFormat };
  project: string;
  factTables: SuggestedPromptFactTableInput[];
  factMetrics: SuggestedPromptFactMetricInput[];
};

/** The strict public config a chip can put in the explorer's `?config=`. */
export type SuggestedPromptExplorationConfig = z.infer<
  typeof explorationConfigValidator
>;

export type SuggestedPromptPackId = "segment" | "ga4" | "amplitude";

export type SuggestedPromptTemplateId =
  | "event_trend"
  | "active_users_trend"
  | "row_count_trend"
  | "revenue_trend"
  | "top_events"
  | "top_pages"
  | "top_dimension"
  | "revenue_by_dimension"
  | "event_funnel"
  | "share_by_dimension"
  | "period_comparison"
  | "metric_trend"
  | "new_subscriptions_by_plan"
  | "canceled_subscriptions_by_plan"
  | "segment_top_sources"
  | "ga4_sessions_by_source"
  | "amplitude_paying_users_trend";

export type ScoredCandidate = {
  /** Stable for the same input; used as the prompt id. */
  id: string;
  templateId: SuggestedPromptTemplateId;
  kind: SuggestedPromptKind;
  text: string;
  reason: string;
  score: number;
  explorationConfig: SuggestedPromptExplorationConfig;
  sourceIds: SuggestedPromptSourceIds;
  pack: SuggestedPromptPackId | null;
  /** Period comparisons only. The explorer reads the comparison from its own
   *  URL params, and SuggestedPrompt has no field for it yet, so these
   *  candidates never become template prompts. */
  comparisonMode?: ComparisonMode;
};

import { z } from "zod";
import { explorationConfigValidator } from "./product-analytics";

// Suggested prompts for Product Analytics: short questions shown as chips that
// each open a ready-made exploration. Phase 0 builds them from templates on
// request; later phases word them with an LLM, validate them against the
// warehouse, and store one set per data source and project.

/** The kind of question a prompt asks. Used to keep a set varied and, later,
 *  to rank and measure prompts by kind. */
export const suggestedPromptKindValidator = z.enum([
  "trend",
  "top_n_breakdown",
  "funnel",
  "period_comparison",
  "metric_trend",
  "share_by_dimension",
]);
export type SuggestedPromptKind = z.infer<typeof suggestedPromptKindValidator>;

/** Who wrote the prompt's text: a fixed template, or an LLM rewording the
 *  template. The UI can still show template prompts when AI is off. */
export const suggestedPromptOriginValidator = z.enum(["template", "llm"]);
export type SuggestedPromptOrigin = z.infer<
  typeof suggestedPromptOriginValidator
>;

/** Whether the prompt's exploration has been run to check that it returns
 *  rows. Phase 0 never runs them, so every prompt is `not_validated`. */
export const suggestedPromptValidationStatusValidator = z.enum([
  "not_validated",
  "passed",
  "failed",
]);
export type SuggestedPromptValidationStatus = z.infer<
  typeof suggestedPromptValidationStatusValidator
>;

/** The Fact Tables and fact metrics a prompt was built from, kept apart so
 *  invalidation can match on either. */
export const suggestedPromptSourceIdsValidator = z.strictObject({
  factTableIds: z.array(z.string()),
  metricIds: z.array(z.string()),
});
export type SuggestedPromptSourceIds = z.infer<
  typeof suggestedPromptSourceIdsValidator
>;

export const suggestedPromptValidator = z.strictObject({
  id: z.string(),
  /** The question shown on the chip. */
  text: z.string().min(1),
  /** One line on why it was suggested, e.g. "Based on your Purchases fact table". */
  reason: z.string(),
  kind: suggestedPromptKindValidator,
  origin: suggestedPromptOriginValidator,
  /** The public, strict config, so a chip can put it in the explorer's
   *  `?config=` URL param and it decodes there. Never carries `draftMetric`
   *  or a population dataset. */
  explorationConfig: explorationConfigValidator,
  /** Cache key of the config's query. Null until a phase computes it. */
  configHash: z.string().nullable(),
  sourceIds: suggestedPromptSourceIdsValidator,
  validationStatus: suggestedPromptValidationStatusValidator,
  generatedAt: z.iso.datetime(),
});
export type SuggestedPrompt = z.infer<typeof suggestedPromptValidator>;

/** Which generator built a set, and its version. Bump the version when the
 *  templates or wording rules change, so stored sets can be rebuilt. */
export const suggestedPromptGeneratorValidator = z.strictObject({
  type: z.enum(["template", "llm"]),
  version: z.number().int().min(1),
});
export type SuggestedPromptGenerator = z.infer<
  typeof suggestedPromptGeneratorValidator
>;

/** The prompts for one data source and project. */
export const suggestedPromptSetValidator = z.strictObject({
  datasourceId: z.string(),
  /** Project id. An empty string means all projects, as in the app's project picker. */
  project: z.string(),
  prompts: z.array(suggestedPromptValidator),
  generatedAt: z.iso.datetime(),
  generator: suggestedPromptGeneratorValidator,
});
export type SuggestedPromptSet = z.infer<typeof suggestedPromptSetValidator>;

/** Query for GET current set. A missing or empty `project` means all projects. */
export const getSuggestedPromptsQueryValidator = z.strictObject({
  datasourceId: z.string().min(1),
  project: z.string().optional(),
});
export type GetSuggestedPromptsQuery = z.infer<
  typeof getSuggestedPromptsQueryValidator
>;

/** Response for GET current set. `promptSet` is null when the data source has
 *  nothing to build prompts from (for example, no usable Fact Tables). */
export const getSuggestedPromptsResponseValidator = z.strictObject({
  status: z.literal(200),
  promptSet: suggestedPromptSetValidator.nullable(),
});
export type GetSuggestedPromptsResponse = z.infer<
  typeof getSuggestedPromptsResponseValidator
>;

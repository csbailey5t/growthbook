import { explorationConfigValidator } from "../../../validators/product-analytics";
import {
  suggestedPromptValidator,
  type SuggestedPrompt,
  type SuggestedPromptGenerator,
  type SuggestedPromptKind,
} from "../../../validators/suggested-prompts";
import { FUNNEL_SUPPORTED_DATASOURCE_TYPES } from "../sql";
import {
  classifySuggestedPromptFactTable,
  type SuggestedPromptTableProfile,
} from "./classify";
import {
  buildFactTableCandidates,
  buildMetricCandidates,
  type SuggestedPromptTemplateContext,
} from "./templates";
import type { ScoredCandidate, SuggestedPromptInput } from "./types";

export * from "./types";
export {
  classifySuggestedPromptFactTable,
  type SuggestedPromptColumnProfile,
  type SuggestedPromptColumnRole,
  type SuggestedPromptTableProfile,
  type SuggestedPromptTableShape,
} from "./classify";
export { SUGGESTED_PROMPT_PACKS, type SuggestedPromptPack } from "./packs";

/** Bump when templates or wording change, so stored sets get rebuilt. */
export const SUGGESTED_PROMPT_TEMPLATE_GENERATOR: SuggestedPromptGenerator = {
  type: "template",
  version: 1,
};

const MAX_CANDIDATES = 12;
const MIN_CANDIDATES = 10;
const MAX_CANDIDATES_PER_KIND = 3;
const MAX_CANDIDATES_PER_SOURCE = 3;
const DEFAULT_MAX_PROMPTS = 6;

function compareCandidates(a: ScoredCandidate, b: ScoredCandidate): number {
  return b.score - a.score || a.id.localeCompare(b.id);
}

function primaryFactTableId(candidate: ScoredCandidate): string {
  return candidate.sourceIds.factTableIds[0] ?? "";
}

/** The metric for a metric trend, otherwise the Fact Table. */
function primarySourceId(candidate: ScoredCandidate): string {
  return candidate.sourceIds.metricIds[0] ?? primaryFactTableId(candidate);
}

/** Two configs that differ only in value names run the same query. */
function configKey(candidate: ScoredCandidate): string {
  const config = candidate.explorationConfig;
  const dataset =
    "values" in config.dataset
      ? {
          ...config.dataset,
          values: config.dataset.values.map((v) => ({ ...v, name: "" })),
        }
      : config.dataset;
  return JSON.stringify({ ...config, dataset, cmp: candidate.comparisonMode });
}

/** Keeps the best of any candidates that share an id, a question, or a config. */
function dedupeCandidates(ranked: ScoredCandidate[]): ScoredCandidate[] {
  const seen = new Set<string>();
  return ranked.filter((c) => {
    const keys = [
      `id:${c.id}`,
      `text:${c.text.toLowerCase()}`,
      `config:${configKey(c)}`,
    ];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
}

function selectCandidates(ranked: ScoredCandidate[]): ScoredCandidate[] {
  const picked: ScoredCandidate[] = [];
  const pickedIds = new Set<string>();
  const perKind = new Map<SuggestedPromptKind, number>();
  const perSource = new Map<string, number>();
  const take = (c: ScoredCandidate) => {
    picked.push(c);
    pickedIds.add(c.id);
    perKind.set(c.kind, (perKind.get(c.kind) ?? 0) + 1);
    const source = primarySourceId(c);
    perSource.set(source, (perSource.get(source) ?? 0) + 1);
  };
  const withinCaps = (c: ScoredCandidate) =>
    (perKind.get(c.kind) ?? 0) < MAX_CANDIDATES_PER_KIND &&
    (perSource.get(primarySourceId(c)) ?? 0) < MAX_CANDIDATES_PER_SOURCE;

  // The best of each kind first, so every kind the data supports is present.
  const kinds = [...new Set(ranked.map((c) => c.kind))];
  for (const kind of kinds) {
    const best = ranked.find((c) => c.kind === kind && withinCaps(c));
    if (best) take(best);
  }
  for (const c of ranked) {
    if (picked.length >= MAX_CANDIDATES) break;
    if (!pickedIds.has(c.id) && withinCaps(c)) take(c);
  }
  // Fill up to the minimum when the caps left too few.
  for (const c of ranked) {
    if (picked.length >= MIN_CANDIDATES) break;
    if (!pickedIds.has(c.id)) take(c);
  }
  return picked.sort(compareCandidates);
}

/**
 * Turns Fact Table and Fact Metric metadata into 10 to 12 scored exploration
 * candidates, spread across question kinds and Fact Tables. Pure: the same
 * input always gives the same output, whatever the order of its arrays.
 * Returns fewer when the data supports fewer, and [] for empty input.
 */
export function buildSuggestedPromptCandidates(
  input: SuggestedPromptInput,
): ScoredCandidate[] {
  const ctx: SuggestedPromptTemplateContext = {
    datasourceId: input.datasource.id,
    funnelsSupported: FUNNEL_SUPPORTED_DATASOURCE_TYPES.some(
      (t) => t === input.datasource.type,
    ),
    hasDedicatedEventTable: false,
  };

  const profiles = new Map<string, SuggestedPromptTableProfile>();
  [...input.factTables]
    .sort((a, b) => a.id.localeCompare(b.id))
    .forEach((ft) => {
      const profile = classifySuggestedPromptFactTable(
        ft,
        input.datasource.schemaFormat,
      );
      if (profile) profiles.set(ft.id, profile);
    });

  ctx.hasDedicatedEventTable = [...profiles.values()].some(
    (p) => !p.eventColumnIsMixed && p.eventValues.length > 0,
  );

  const metrics = [...input.factMetrics].sort((a, b) =>
    a.id.localeCompare(b.id),
  );

  const all = [
    ...[...profiles.values()].flatMap((p) => buildFactTableCandidates(p, ctx)),
    ...buildMetricCandidates(metrics, (id) => profiles.get(id) ?? null, ctx),
  ].filter(
    (c) => explorationConfigValidator.safeParse(c.explorationConfig).success,
  );

  return selectCandidates(dedupeCandidates(all.sort(compareCandidates)));
}

/** One trend, one breakdown, then one of every other kind, before any kind
 *  repeats. Within a kind, a Fact Table not used yet wins. */
function orderForVariety(pool: ScoredCandidate[]): ScoredCandidate[] {
  const byKind = new Map<SuggestedPromptKind, ScoredCandidate[]>();
  [...pool].sort(compareCandidates).forEach((c) => {
    byKind.set(c.kind, [...(byKind.get(c.kind) ?? []), c]);
  });

  const leading: SuggestedPromptKind[] = ["trend", "top_n_breakdown"];
  const rest = [...byKind.keys()]
    .filter((k) => !leading.includes(k))
    .sort(
      (a, b) =>
        compareCandidates((byKind.get(a) ?? [])[0], (byKind.get(b) ?? [])[0]) ||
        a.localeCompare(b),
    );
  const kindOrder = [...leading, ...rest];

  const ordered: ScoredCandidate[] = [];
  const usedTables = new Set<string>();
  let remaining = pool.length;
  while (remaining > 0) {
    for (const kind of kindOrder) {
      const list = byKind.get(kind);
      if (!list?.length) continue;
      const index = Math.max(
        0,
        list.findIndex((c) => !usedTables.has(primaryFactTableId(c))),
      );
      const [next] = list.splice(index, 1);
      ordered.push(next);
      usedTables.add(primaryFactTableId(next));
      remaining--;
    }
  }
  return ordered;
}

/**
 * Template-worded prompts for Phase 0: the best `maxPrompts` candidates in a
 * varied order, each checked against the strict public prompt schema (one
 * that fails is dropped). Period comparisons are left out until a prompt can
 * carry the explorer's comparison mode.
 */
export function buildTemplatePrompts(
  input: SuggestedPromptInput,
  { now, maxPrompts = DEFAULT_MAX_PROMPTS }: { now: Date; maxPrompts?: number },
): SuggestedPrompt[] {
  const pool = buildSuggestedPromptCandidates(input).filter(
    (c) => !c.comparisonMode,
  );
  const generatedAt = now.toISOString();
  const prompts: SuggestedPrompt[] = [];
  for (const c of orderForVariety(pool)) {
    if (prompts.length >= maxPrompts) break;
    const parsed = suggestedPromptValidator.safeParse({
      id: c.id,
      text: c.text,
      reason: c.reason,
      kind: c.kind,
      origin: "template",
      explorationConfig: c.explorationConfig,
      configHash: null,
      sourceIds: c.sourceIds,
      validationStatus: "not_validated",
      generatedAt,
    });
    if (parsed.success) prompts.push(parsed.data);
  }
  return prompts;
}

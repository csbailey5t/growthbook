import type { RowFilter } from "shared/types/fact-table";
import type {
  ComparisonMode,
  ExplorationDateRange,
  FactTableValue,
  ProductAnalyticsDimension,
} from "../../../validators/product-analytics";
import type { SuggestedPromptKind } from "../../../validators/suggested-prompts";
import type {
  SuggestedPromptColumnProfile,
  SuggestedPromptTableProfile,
} from "./classify";
import type {
  ScoredCandidate,
  SuggestedPromptExplorationConfig,
  SuggestedPromptFactMetricInput,
  SuggestedPromptTemplateId,
} from "./types";
import { factTableReason, pluralize, slugify } from "./wording";

export type SuggestedPromptTemplateContext = {
  datasourceId: string;
  /** Whether the data source's engine can run funnel explorations. */
  funnelsSupported: boolean;
  /** Whether some Fact Table has an event column holding only event names.
   *  Event templates then skip columns that mix events with page paths. */
  hasDedicatedEventTable: boolean;
};

const LAST_30_DAYS: ExplorationDateRange = {
  predefined: "last30Days",
  lookbackValue: 30,
  lookbackUnit: "day",
  startDate: null,
  endDate: null,
};

const LAST_7_DAYS: ExplorationDateRange = {
  predefined: "last7Days",
  lookbackValue: 7,
  lookbackUnit: "day",
  startDate: null,
  endDate: null,
};

const BY_DAY: ProductAnalyticsDimension = {
  dimensionType: "date",
  column: "date",
  dateGranularity: "day",
};

const KEY_EVENT =
  /purchas|order|sign.?up|signed.?up|regist|subscri|upgrad|convert|checkout|form_submit|complet/i;
const FUNNEL_START =
  /view|visit|land|open|sign.?up|signed.?up|regist|start|add|creat|session/i;
const FUNNEL_END =
  /purchas|order|complet|upgrad|subscri|convert|paid|pay|submit/i;
const PAGE_VIEW_EVENT = /^(page.?view(ed)?|pages?)$/i;
const CANCELED_VALUE = /cancel|churn/i;

function byColumn(
  column: string,
  maxValues: number,
): ProductAnalyticsDimension {
  return { dimensionType: "dynamic", column, maxValues };
}

function equals(column: string, value: string): RowFilter {
  return { column, operator: "=", values: [value] };
}

function value(
  name: string,
  valueType: FactTableValue["valueType"],
  opts: {
    valueColumn?: string;
    unit?: string | null;
    rowFilters?: RowFilter[];
  } = {},
): FactTableValue {
  return {
    type: "fact_table",
    name,
    valueType,
    valueColumn: opts.valueColumn ?? null,
    unit: valueType === "unit_count" ? (opts.unit ?? null) : null,
    rowFilters: opts.rowFilters ?? [],
  };
}

function eventNoun(column: SuggestedPromptColumnProfile): string {
  if (/step/i.test(column.column)) return "steps";
  if (/action/i.test(column.column)) return "actions";
  return "events";
}

function pickKeyEvent(values: string[]): string | null {
  return values.find((v) => KEY_EVENT.test(v)) ?? values[0] ?? null;
}

function pickFunnelPair(
  values: string[],
  preferredPairs: [string, string][],
): [string, string] | null {
  const top = values.slice(0, 20);
  for (const [start, end] of preferredPairs) {
    if (top.includes(start) && top.includes(end)) return [start, end];
  }
  const end = top.find((v) => FUNNEL_END.test(v));
  const start = top.find((v) => v !== end && FUNNEL_START.test(v));
  if (start && end) return [start, end];
  if (top.length >= 2) return [top[0], top[1]];
  return null;
}

export function buildFactTableCandidates(
  p: SuggestedPromptTableProfile,
  ctx: SuggestedPromptTemplateContext,
): ScoredCandidate[] {
  const ft = p.factTable;
  const out: ScoredCandidate[] = [];
  // No warehouse check in Phase 0: stored top values (refreshed over the last
  // 14 days by default) are the best sign the table has recent data.
  const boost = (p.hasTopValues ? 8 : 0) + (p.pack ? 8 : 0);
  const isEvents = p.shape === "event_stream";
  const isWeb = p.shape === "web_traffic";
  const unit = p.unit;
  const revenueLabel =
    p.revenueColumn && /mrr/i.test(p.revenueColumn.column)
      ? "new MRR"
      : "revenue";

  const add = (
    templateId: SuggestedPromptTemplateId,
    kind: SuggestedPromptKind,
    param: string,
    text: string,
    score: number,
    explorationConfig: SuggestedPromptExplorationConfig,
    comparisonMode?: ComparisonMode,
  ) => {
    out.push({
      id: candidateId(templateId, ft.id, param),
      templateId,
      kind,
      text,
      reason: factTableReason(ft.name),
      score: score + boost,
      explorationConfig,
      sourceIds: { factTableIds: [ft.id], metricIds: [] },
      pack: p.pack?.id ?? null,
      ...(comparisonMode ? { comparisonMode } : {}),
    });
  };

  const config = (
    chartType: SuggestedPromptExplorationConfig["chartType"],
    dimensions: ProductAnalyticsDimension[],
    values: FactTableValue[],
    dateRange: ExplorationDateRange = LAST_30_DAYS,
  ): SuggestedPromptExplorationConfig => ({
    type: "fact_table",
    datasource: ctx.datasourceId,
    chartType,
    dimensions,
    dateRange,
    dataset: { type: "fact_table", factTableId: ft.id, values },
  });

  const eventCol = p.eventColumn;
  const mixed = p.eventColumnIsMixed;
  const skipMixed = mixed && ctx.hasDedicatedEventTable;
  // Only event names, never page paths, go into event wording and filters.
  const eventValues = skipMixed ? [] : p.eventValues;
  const mixedPenalty = mixed ? 10 : 0;
  const events =
    eventCol && !(mixed && p.eventOnlyFilter) ? eventNoun(eventCol) : "events";

  // Trends
  const keyEvent = pickKeyEvent(eventValues);
  if (eventCol && keyEvent) {
    add(
      "event_trend",
      "trend",
      keyEvent,
      `How many ${keyEvent} events happened each day in the last 30 days?`,
      62 - mixedPenalty,
      config(
        "line",
        [BY_DAY],
        [
          value(keyEvent, "count", {
            rowFilters: [equals(eventCol.column, keyEvent)],
          }),
        ],
      ),
    );
  }

  if (unit && (isEvents || isWeb)) {
    add(
      "active_users_trend",
      "trend",
      "",
      isWeb
        ? "How many people visited each day in the last 30 days?"
        : "How many daily active users did we have in the last 30 days?",
      60,
      config("line", [BY_DAY], [value("Active users", "unit_count", { unit })]),
    );
  }

  {
    let text = `How many ${p.noun} did we get each day in the last 30 days?`;
    let score = 48;
    if (isEvents) {
      text = `How many ${events} did we track each day in the last 30 days?`;
      score = 42;
    } else if (p.shape === "users") {
      text = `How many new ${p.noun} did we get each day in the last 30 days?`;
      score = 58;
    } else if (p.shape === "subscriptions") {
      text = "How many new subscriptions started each day in the last 30 days?";
      score = 56;
    } else if (isWeb || p.shape === "orders") {
      score = 54;
    }
    add(
      "row_count_trend",
      "trend",
      "",
      text,
      score,
      config("line", [BY_DAY], [value("Count", "count")]),
    );
  }

  const revenue = p.revenueColumn;
  if (revenue) {
    add(
      "revenue_trend",
      "trend",
      revenue.column,
      revenueLabel === "new MRR"
        ? "How much new MRR did we add each day in the last 30 days?"
        : "What was our daily revenue in the last 30 days?",
      64,
      config(
        "line",
        [BY_DAY],
        [value("Revenue", "sum", { valueColumn: revenue.column })],
      ),
    );
  }

  // Top-N breakdowns
  // A mixed column is ranked as events only when it can be filtered to them.
  if (eventCol && (!skipMixed || p.eventOnlyFilter)) {
    const distinct = mixed
      ? p.eventOnlyFilter
        ? eventValues.length
        : null
      : eventCol.distinctCount;
    const few = distinct !== null && distinct < 10;
    add(
      "top_events",
      "top_n_breakdown",
      eventCol.column,
      few
        ? `Which ${events} happened most often in the last 30 days?`
        : `Which 10 ${events} happened most often in the last 30 days?`,
      60 - mixedPenalty,
      config(
        "horizontalBar",
        [byColumn(eventCol.column, 10)],
        [
          value("Count", "count", {
            rowFilters: p.eventOnlyFilter ? [p.eventOnlyFilter] : [],
          }),
        ],
      ),
    );
  }

  const page = p.pageColumn;
  const pageViewEvent = eventCol?.topValues.find((v) =>
    PAGE_VIEW_EVENT.test(v),
  );
  if (page && (isWeb || (eventCol && pageViewEvent))) {
    add(
      "top_pages",
      "top_n_breakdown",
      page.column,
      "Which 10 pages got the most views in the last 30 days?",
      58,
      config(
        "horizontalBar",
        [byColumn(page.column, 10)],
        [
          value("Page views", "count", {
            rowFilters:
              eventCol && pageViewEvent
                ? [equals(eventCol.column, pageViewEvent)]
                : [],
          }),
        ],
      ),
    );
  }

  p.dimensions
    // Subscriptions get their own plan and cancellation templates below.
    .filter(
      (d) =>
        p.shape !== "subscriptions" ||
        (d !== p.planColumn && d !== p.statusColumn),
    )
    .slice(0, 2)
    .forEach((d, i) => {
      const plural = pluralize(d.label);
      const countUsers = isEvents && !!unit;
      let text = `Which ${plural} had the most ${p.noun} in the last 30 days?`;
      if (countUsers) {
        text = `Which ${plural} had the most active users in the last 30 days?`;
      } else if (p.shape === "users") {
        text = `Which ${plural} brought in the most new ${p.noun} in the last 30 days?`;
      } else if (p.shape === "subscriptions") {
        text = `Which ${plural} had the most new subscriptions in the last 30 days?`;
      }
      add(
        "top_dimension",
        "top_n_breakdown",
        d.column,
        text,
        50 + d.dimensionScore - i * 6,
        config(
          "horizontalBar",
          [byColumn(d.column, 10)],
          [
            countUsers
              ? value("Active users", "unit_count", { unit })
              : value("Count", "count"),
          ],
        ),
      );
    });

  const revenueBy =
    revenueLabel === "new MRR"
      ? (p.planColumn ?? p.dimensions[0])
      : p.dimensions[0];
  if (revenue && revenueBy) {
    add(
      "revenue_by_dimension",
      "top_n_breakdown",
      `${revenue.column}-${revenueBy.column}`,
      `Which ${pluralize(revenueBy.label)} brought in the most ${revenueLabel} in the last 30 days?`,
      58 + revenueBy.dimensionScore,
      config(
        "bar",
        [byColumn(revenueBy.column, 10)],
        [value("Revenue", "sum", { valueColumn: revenue.column })],
      ),
    );
  }

  // Funnel: two real top event names on this table, counted by one unit.
  if (eventCol && unit && ctx.funnelsSupported) {
    const pair = pickFunnelPair(eventValues, p.pack?.funnelPairs ?? []);
    if (pair) {
      const [start, end] = pair;
      out.push({
        id: candidateId("event_funnel", ft.id, `${start}-${end}`),
        templateId: "event_funnel",
        kind: "funnel",
        text: `Of users who did ${start}, how many also did ${end}?`,
        reason: factTableReason(ft.name),
        score: 66 - mixedPenalty + boost,
        explorationConfig: {
          type: "funnel",
          datasource: ctx.datasourceId,
          chartType: "bar",
          dimensions: [],
          dateRange: LAST_30_DAYS,
          dataset: {
            type: "funnel",
            unit,
            steps: [start, end].map((event) => ({
              name: event,
              factTableId: ft.id,
              rowFilters: [equals(eventCol.column, event)],
              optional: false,
            })),
          },
        },
        sourceIds: { factTableIds: [ft.id], metricIds: [] },
        pack: p.pack?.id ?? null,
      });
    }
  }

  // Share by dimension
  if (p.shape === "subscriptions" && p.planColumn) {
    const plan = p.planColumn;
    add(
      "new_subscriptions_by_plan",
      "share_by_dimension",
      plan.column,
      `How are new subscriptions split across ${pluralize(plan.label)}?`,
      60,
      config(
        "horizontalBar",
        [byColumn(plan.column, 10)],
        [value("Count", "count")],
      ),
    );

    const canceledValue = p.statusColumn?.topValues.find((v) =>
      CANCELED_VALUE.test(v),
    );
    const canceledFilter: RowFilter | null = p.canceledColumn
      ? { column: p.canceledColumn, operator: "not_null" }
      : p.statusColumn && canceledValue
        ? equals(p.statusColumn.column, canceledValue)
        : null;
    if (canceledFilter) {
      add(
        "canceled_subscriptions_by_plan",
        "top_n_breakdown",
        plan.column,
        `Of subscriptions started in the last 30 days, which ${pluralize(plan.label)} had the most cancellations?`,
        56,
        config(
          "horizontalBar",
          [byColumn(plan.column, 10)],
          [value("Canceled", "count", { rowFilters: [canceledFilter] })],
        ),
      );
    }
  } else {
    const shareBy = p.dimensions.find(
      (d) => d.distinctCount === null || d.distinctCount <= 20,
    );
    if (shareBy) {
      const countUsers = isEvents && !!unit;
      const text = countUsers
        ? `How are daily active users split by ${shareBy.label}?`
        : isWeb
          ? `How are daily page views split by ${shareBy.label}?`
          : p.shape === "users"
            ? `How are new ${p.noun} split by ${shareBy.label} each day?`
            : `How are daily ${p.noun} split by ${shareBy.label}?`;
      add(
        "share_by_dimension",
        "share_by_dimension",
        shareBy.column,
        text,
        46 + Math.round(shareBy.dimensionScore / 2),
        // Stacked area, not stacked bars: bar charts sort the x axis by total,
        // which would put the days out of order.
        config(
          "area",
          [BY_DAY, byColumn(shareBy.column, 5)],
          [
            countUsers
              ? value("Active users", "unit_count", { unit })
              : value("Count", "count"),
          ],
        ),
      );
    }
  }

  // Period comparison: a Big Number for the last 7 days, compared with the
  // 7 days before through the explorer's comparison mode.
  {
    const countUsers = isEvents && !!unit;
    const subject = revenue
      ? revenueLabel
      : countUsers
        ? "active users"
        : p.noun;
    add(
      "period_comparison",
      "period_comparison",
      "",
      `How did ${subject} in the last 7 days compare with the 7 days before?`,
      44,
      config(
        "bigNumber",
        [],
        [
          revenue
            ? value("Revenue", "sum", { valueColumn: revenue.column })
            : countUsers
              ? value("Active users", "unit_count", { unit })
              : value("Count", "count"),
        ],
        LAST_7_DAYS,
      ),
      "previousPeriod",
    );
  }

  // Pack templates
  const source = p.dimensions.find((d) => d.column === "source");
  if (p.pack?.id === "segment" && source && unit) {
    add(
      "segment_top_sources",
      "top_n_breakdown",
      source.column,
      "Which traffic sources brought the most visitors in the last 30 days?",
      66,
      config(
        "horizontalBar",
        [byColumn(source.column, 10)],
        [value("Visitors", "unit_count", { unit })],
      ),
    );
  }

  if (p.pack?.id === "ga4" && source && eventCol) {
    // session_start is a fixed GA4 event; still skip it when the stored top
    // values show the table doesn't have it.
    const hasSessionStart =
      eventCol.distinctCount === null ||
      eventCol.topValues.includes("session_start");
    if (hasSessionStart) {
      add(
        "ga4_sessions_by_source",
        "top_n_breakdown",
        source.column,
        "Which traffic sources brought the most sessions in the last 30 days?",
        62,
        config(
          "horizontalBar",
          [byColumn(source.column, 10)],
          [
            value("Sessions", "count", {
              rowFilters: [equals(eventCol.column, "session_start")],
            }),
          ],
        ),
      );
    }
  }

  const paying = ft.columns.find(
    (c) => c.column === "paying" && c.datatype === "boolean" && !c.deleted,
  );
  if (p.pack?.id === "amplitude" && paying && unit) {
    add(
      "amplitude_paying_users_trend",
      "trend",
      paying.column,
      "How many paying users were active each day in the last 30 days?",
      56,
      config(
        "line",
        [BY_DAY],
        [
          value("Paying users", "unit_count", {
            unit,
            rowFilters: [{ column: paying.column, operator: "is_true" }],
          }),
        ],
      ),
    );
  }

  return out;
}

export function isOfficialFactMetric(
  metric: Pick<SuggestedPromptFactMetricInput, "managedBy">,
): boolean {
  return !!metric.managedBy;
}

/** Up to 3 metric trends, official Fact Metrics first. */
export function buildMetricCandidates(
  metrics: SuggestedPromptFactMetricInput[],
  getProfile: (factTableId: string) => SuggestedPromptTableProfile | null,
  ctx: SuggestedPromptTemplateContext,
): ScoredCandidate[] {
  return metrics
    .filter(
      (m) =>
        !m.archived &&
        // The metric explorer can't run these.
        m.metricType !== "funnel" &&
        m.metricType !== "compound" &&
        !!m.numerator &&
        !!getProfile(m.numerator.factTableId),
    )
    .sort(
      (a, b) =>
        Number(isOfficialFactMetric(b)) - Number(isOfficialFactMetric(a)) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 3)
    .map((m, i): ScoredCandidate => {
      const factTableId = m.numerator?.factTableId ?? "";
      const official = isOfficialFactMetric(m);
      return {
        id: candidateId("metric_trend", m.id, ""),
        templateId: "metric_trend",
        kind: "metric_trend",
        text: `How has ${m.name} trended over the last 30 days?`,
        reason: official
          ? `Based on your official ${m.name} Fact Metric`
          : `Based on your ${m.name} Fact Metric`,
        score: (official ? 80 : 52) - i * 4,
        explorationConfig: {
          type: "metric",
          datasource: ctx.datasourceId,
          chartType: "line",
          dimensions: [BY_DAY],
          dateRange: LAST_30_DAYS,
          dataset: {
            type: "metric",
            values: [
              {
                type: "metric",
                name: m.name,
                metricId: m.id,
                unit: getProfile(factTableId)?.unit ?? null,
                denominatorUnit: null,
                rowFilters: [],
              },
            ],
          },
        },
        sourceIds: { factTableIds: [factTableId], metricIds: [m.id] },
        pack: null,
      };
    });
}

export function candidateId(
  templateId: SuggestedPromptTemplateId,
  sourceId: string,
  param: string,
): string {
  return ["sp", slugify(templateId), slugify(sourceId), slugify(param)]
    .filter(Boolean)
    .join("_");
}

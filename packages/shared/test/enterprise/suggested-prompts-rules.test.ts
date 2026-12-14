import type { DataSourceType } from "shared/types/datasource";
import type {
  FactMetricInterface,
  FactTableInterface,
} from "shared/types/fact-table";
import {
  buildSuggestedPromptCandidates,
  buildTemplatePrompts,
  classifySuggestedPromptFactTable,
  type ScoredCandidate,
  type SuggestedPromptInput,
} from "../../src/enterprise/product-analytics/suggested-prompts";
import { getFactTableDimensionColumns } from "../../src/enterprise/product-analytics/columns";
import { generateProductAnalyticsSQL } from "../../src/enterprise/product-analytics/sql";
import {
  decodeExplorationConfigJson,
  encodeExplorationConfig,
} from "../../src/enterprise/product-analytics/utils";
import { getDataSourceSqlDialect } from "../../src/dialects";
import {
  explorationConfigValidator,
  type ProductAnalyticsDimension,
} from "../../src/validators/product-analytics";
import { suggestedPromptValidator } from "../../src/validators/suggested-prompts";
import {
  ALL_FIXTURES,
  AMPLITUDE,
  EMPTY,
  GA4,
  GBSYNTH,
  SAMPLE_DATA,
  SEGMENT,
  RUDDERSTACK,
  SUBSCRIPTIONS,
  factMetric,
  gbsynthEventsAndActivity,
  gbsynthVertical,
  mixedActivityOnly,
  type Fixture,
} from "./suggested-prompts-rules.fixtures";

const NOW = new Date("2026-12-14T12:00:00.000Z");

function candidates(f: Fixture) {
  return buildSuggestedPromptCandidates(f.input);
}

function prompts(f: Fixture, maxPrompts?: number) {
  return buildTemplatePrompts(f.input, { now: NOW, maxPrompts });
}

function dynamicColumns(c: Pick<ScoredCandidate, "explorationConfig">) {
  return c.explorationConfig.dimensions
    .filter(
      (
        d,
      ): d is Extract<
        ProductAnalyticsDimension,
        { dimensionType: "dynamic" }
      > => d.dimensionType === "dynamic",
    )
    .map((d) => d.column);
}

function rowFilters(c: Pick<ScoredCandidate, "explorationConfig">) {
  const dataset = c.explorationConfig.dataset;
  if (dataset.type === "funnel")
    return dataset.steps.flatMap((s) => s.rowFilters);
  if ("values" in dataset) return dataset.values.flatMap((v) => v.rowFilters);
  return [];
}

function factTableIdOf(c: Pick<ScoredCandidate, "explorationConfig">) {
  const dataset = c.explorationConfig.dataset;
  return dataset.type === "fact_table" ? dataset.factTableId : null;
}

function shuffled<T>(items: T[]): T[] {
  // Deterministic: reverse, then rotate by one.
  const reversed = [...items].reverse();
  return [...reversed.slice(1), ...reversed.slice(0, 1)];
}

describe("suggested prompt rules engine", () => {
  describe.each(Object.entries(ALL_FIXTURES))("%s", (_name, f) => {
    const all = candidates(f);
    const factTableMap = new Map<string, FactTableInterface>(
      f.input.factTables.map((ft) => [ft.id, ft]),
    );
    const metricMap = new Map<string, FactMetricInterface>(
      f.input.factMetrics.map((m) => [m.id, m]),
    );

    it("returns valid, uniquely identified candidates", () => {
      expect(all.length).toBeGreaterThan(0);
      expect(all.length).toBeLessThanOrEqual(12);
      expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
      expect(new Set(all.map((c) => c.text)).size).toBe(all.length);
    });

    it("gives every candidate a config the explorer URL param accepts", () => {
      for (const c of all) {
        const decoded = explorationConfigValidator.parse(
          decodeExplorationConfigJson(
            encodeExplorationConfig(c.explorationConfig),
          ),
        );
        expect(decoded).toEqual(c.explorationConfig);
        expect(c.explorationConfig.datasource).toBe(f.input.datasource.id);
      }
    });

    it("generates SQL for every candidate config in the engine's dialect", () => {
      const dialect = getDataSourceSqlDialect(
        f.input.datasource.type as DataSourceType,
      );
      if (!dialect) throw new Error("Expected a SQL data source");
      for (const c of all) {
        expect(() =>
          generateProductAnalyticsSQL(
            c.explorationConfig,
            factTableMap,
            metricMap,
            dialect,
            { type: f.input.datasource.type, settings: {} },
          ),
        ).not.toThrow();
      }
    });

    it("only groups by columns the explorer offers for the Fact Table", () => {
      for (const c of all) {
        const ftId = factTableIdOf(c);
        if (!ftId) continue;
        const allowed = getFactTableDimensionColumns(
          factTableMap.get(ftId) as FactTableInterface,
        ).map((col) => col.column);
        for (const column of dynamicColumns(c)) {
          expect(allowed).toContain(column);
        }
      }
    });

    it("filters only on values the table has stored", () => {
      for (const c of all) {
        const ftId = factTableIdOf(c) ?? c.sourceIds.factTableIds[0];
        const ft = factTableMap.get(ftId) as FactTableInterface;
        for (const filter of rowFilters(c)) {
          if (filter.operator !== "=") continue;
          const column = ft.columns.find((col) => col.column === filter.column);
          const stored = (column?.topValueCounts ?? []).map((v) => v.value);
          for (const v of filter.values ?? []) expect(stored).toContain(v);
        }
      }
    });

    it("draws trends by date and breakdowns without one", () => {
      for (const c of all) {
        const { chartType, dimensions } = c.explorationConfig;
        const hasDate = dimensions.some((d) => d.dimensionType === "date");
        if (c.kind === "trend" || c.kind === "metric_trend") {
          expect(chartType).toBe("line");
          expect(hasDate).toBe(true);
        }
        if (c.kind === "share_by_dimension" && hasDate) {
          expect(chartType).toBe("area");
          expect(dimensions[0].dimensionType).toBe("date");
        }
        if (c.kind === "top_n_breakdown") {
          expect(["bar", "horizontalBar"]).toContain(chartType);
          expect(hasDate).toBe(false);
          expect(dynamicColumns(c)).toHaveLength(1);
        }
      }
    });

    it("builds valid template prompts with a trend first and a breakdown second", () => {
      const result = prompts(f);
      expect(result.length).toBeGreaterThan(0);
      expect(result.length).toBeLessThanOrEqual(6);
      for (const p of result) {
        expect(suggestedPromptValidator.parse(p)).toEqual(p);
        expect(p.origin).toBe("template");
        expect(p.validationStatus).toBe("not_validated");
        expect(p.configHash).toBeNull();
        expect(p.generatedAt).toBe(NOW.toISOString());
        expect(p.sourceIds.factTableIds.length).toBeGreaterThan(0);
        expect(p.kind).not.toBe("period_comparison");
      }
      expect(result[0].kind).toBe("trend");
      expect(result[1].kind).toBe("top_n_breakdown");
    });

    it("uses every available kind before repeating one", () => {
      const result = prompts(f);
      const available = new Set(
        all.filter((c) => !c.comparisonMode).map((c) => c.kind),
      );
      const firstRepeat = result.findIndex((p, i) =>
        result.slice(0, i).some((q) => q.kind === p.kind),
      );
      if (firstRepeat >= 0) {
        expect(
          new Set(result.slice(0, firstRepeat).map((p) => p.kind)),
        ).toEqual(available);
      }
    });

    it("is deterministic and ignores input order", () => {
      const shuffledInput: SuggestedPromptInput = {
        ...f.input,
        factTables: shuffled(f.input.factTables).map((ft) => ({
          ...ft,
          columns: [...ft.columns],
        })),
        factMetrics: shuffled(f.input.factMetrics),
      };
      expect(buildSuggestedPromptCandidates(shuffledInput)).toEqual(all);
      expect(buildTemplatePrompts(shuffledInput, { now: NOW })).toEqual(
        prompts(f),
      );
    });
  });

  it("returns nothing for empty input", () => {
    expect(candidates(EMPTY)).toEqual([]);
    expect(prompts(EMPTY)).toEqual([]);
  });

  it("returns nothing when every Fact Table is archived or has no timestamp", () => {
    const input: SuggestedPromptInput = {
      ...SAMPLE_DATA.input,
      factTables: SAMPLE_DATA.input.factTables.map((ft, i) =>
        i === 0
          ? { ...ft, archived: true }
          : { ...ft, timestampColumn: "missing" },
      ),
    };
    expect(buildSuggestedPromptCandidates(input)).toEqual([]);
  });

  describe("gbsynth event stream (Segment-tagged custom tables)", () => {
    const all = candidates(GBSYNTH);

    it("keeps 10 to 12 candidates spread across kinds and Fact Tables", () => {
      expect(all.length).toBeGreaterThanOrEqual(10);
      expect(all.length).toBeLessThanOrEqual(12);
      expect(new Set(all.map((c) => c.kind)).size).toBeGreaterThanOrEqual(5);
      expect(
        new Set(all.map((c) => c.sourceIds.factTableIds[0])).size,
      ).toBeGreaterThanOrEqual(3);
    });

    it("classifies the tables by their columns, not the Segment tag", () => {
      const [events, pageViews, users, activity] = GBSYNTH.input.factTables;
      const schema = GBSYNTH.input.datasource.schemaFormat;
      const ev = classifySuggestedPromptFactTable(events, schema);
      expect(ev?.shape).toBe("event_stream");
      expect(ev?.pack).toBeNull();
      expect(ev?.eventColumn?.column).toBe("event_name");
      expect(ev?.revenueColumn?.column).toBe("amount");
      expect(
        classifySuggestedPromptFactTable(pageViews, schema)?.pageColumn?.column,
      ).toBe("path");
      expect(classifySuggestedPromptFactTable(users, schema)?.shape).toBe(
        "users",
      );
      expect(
        classifySuggestedPromptFactTable(activity, schema)?.eventColumn?.column,
      ).toBe("step");
    });

    it("never groups by identifiers", () => {
      for (const c of all) {
        for (const column of dynamicColumns(c)) {
          expect(["user_id", "anonymous_id", "session_id"]).not.toContain(
            column,
          );
        }
      }
      for (const ft of GBSYNTH.input.factTables) {
        const dims =
          classifySuggestedPromptFactTable(ft)?.dimensions.map(
            (d) => d.column,
          ) ?? [];
        expect(dims).not.toContain("anonymous_id");
        expect(dims).not.toContain("session_id");
      }
    });

    it("builds funnels from two real top event names", () => {
      const funnels = all.filter((c) => c.kind === "funnel");
      const steps = funnels.map((c) =>
        c.explorationConfig.dataset.type === "funnel"
          ? c.explorationConfig.dataset.steps.map(
              (s) => s.rowFilters[0].values?.[0],
            )
          : [],
      );
      expect(steps).toEqual(
        expect.arrayContaining([
          ["product_viewed", "purchased"],
          ["signed_up", "upgraded"],
        ]),
      );
      for (const c of funnels) {
        const dataset = c.explorationConfig.dataset;
        if (dataset.type !== "funnel") throw new Error("Expected a funnel");
        expect(dataset.unit).toBe("user_id");
        expect(new Set(dataset.steps.map((s) => s.factTableId)).size).toBe(1);
        expect(c.explorationConfig.dimensions).toEqual([]);
      }
    });

    it("puts real event names in the wording and the filter", () => {
      const eventTrend = all.find((c) => c.templateId === "event_trend");
      expect(eventTrend?.text).toBe(
        "How many signed_up events happened each day in the last 30 days?",
      );
      expect(rowFilters(eventTrend as ScoredCandidate)).toEqual([
        { column: "event_name", operator: "=", values: ["signed_up"] },
      ]);
    });

    it("skips funnels when the engine can't run them", () => {
      const input = {
        ...GBSYNTH.input,
        datasource: { ...GBSYNTH.input.datasource, type: "mysql" },
      };
      expect(
        buildSuggestedPromptCandidates(input).some((c) => c.kind === "funnel"),
      ).toBe(false);
    });

    it("skips funnels and event filters for a vertical without top values", () => {
      const b2b = candidates(gbsynthVertical("b2b"));
      expect(b2b.length).toBeGreaterThanOrEqual(10);
      expect(b2b.some((c) => c.kind === "funnel")).toBe(false);
      expect(b2b.flatMap(rowFilters)).toEqual([]);
    });

    it("builds a full set from one vertical with top values", () => {
      const saas = candidates(gbsynthVertical("saas"));
      expect(saas.length).toBeGreaterThanOrEqual(10);
      expect(saas.some((c) => c.kind === "funnel")).toBe(true);
      expect(prompts(gbsynthVertical("saas"))).toHaveLength(6);
    });
  });

  describe("Sample Data", () => {
    it("builds six prompts across both Fact Tables before any column refresh", () => {
      const result = prompts(SAMPLE_DATA);
      expect(result).toHaveLength(6);
      expect(new Set(result.flatMap((p) => p.sourceIds.factTableIds))).toEqual(
        new Set(["ftb_demo-purchases", "ftb_demo-page-views"]),
      );
    });

    it("sums the currency column for revenue", () => {
      const revenue = candidates(SAMPLE_DATA).find(
        (c) => c.templateId === "revenue_trend",
      );
      expect(revenue?.text).toBe(
        "What was our daily revenue in the last 30 days?",
      );
      expect(revenue?.reason).toBe("Based on your Purchases fact table");
      const dataset = revenue?.explorationConfig.dataset;
      expect(dataset?.type === "fact_table" && dataset.values[0]).toMatchObject(
        {
          valueType: "sum",
          valueColumn: "value",
        },
      );
    });

    it("breaks page views down by path", () => {
      const topPages = candidates(SAMPLE_DATA).find(
        (c) => c.templateId === "top_pages",
      );
      expect(topPages?.explorationConfig.dimensions).toEqual([
        { dimensionType: "dynamic", column: "path", maxValues: 10 },
      ]);
    });

    it("adds a metric trend with the metric's unit", () => {
      const metricTrend = candidates(SAMPLE_DATA).find(
        (c) => c.kind === "metric_trend",
      );
      const dataset = metricTrend?.explorationConfig.dataset;
      expect(dataset?.type).toBe("metric");
      expect(dataset?.type === "metric" && dataset.values[0].unit).toBe(
        "user_id",
      );
      expect(metricTrend?.sourceIds.metricIds).toHaveLength(1);
    });
  });

  describe("subscriptions", () => {
    const all = candidates(SUBSCRIPTIONS);

    it("splits new subscriptions by plan and finds cancellations", () => {
      const share = all.find(
        (c) => c.templateId === "new_subscriptions_by_plan",
      );
      expect(share?.kind).toBe("share_by_dimension");
      expect(dynamicColumns(share as ScoredCandidate)).toEqual(["plan"]);

      const canceled = all.find(
        (c) => c.templateId === "canceled_subscriptions_by_plan",
      );
      expect(rowFilters(canceled as ScoredCandidate)).toEqual([
        { column: "canceled_at", operator: "not_null" },
      ]);
    });

    it("treats mrr as new MRR", () => {
      const mrr = all.find((c) => c.templateId === "revenue_trend");
      expect(mrr?.text).toBe(
        "How much new MRR did we add each day in the last 30 days?",
      );
    });

    it("falls back to the status value when there is no canceled_at column", () => {
      const [ft] = SUBSCRIPTIONS.input.factTables;
      const input = {
        ...SUBSCRIPTIONS.input,
        factTables: [
          {
            ...ft,
            columns: ft.columns.filter((c) => c.column !== "canceled_at"),
          },
        ],
      };
      const canceled = buildSuggestedPromptCandidates(input).find(
        (c) => c.templateId === "canceled_subscriptions_by_plan",
      );
      expect(rowFilters(canceled as ScoredCandidate)).toEqual([
        { column: "status", operator: "=", values: ["canceled"] },
      ]);
    });
  });

  describe("GA4 pack", () => {
    const all = candidates(GA4);

    it("applies to both GA4 tables", () => {
      const [events, pageViews] = GA4.input.factTables;
      expect(classifySuggestedPromptFactTable(events, "ga4")?.pack?.id).toBe(
        "ga4",
      );
      expect(classifySuggestedPromptFactTable(pageViews, "ga4")?.pack?.id).toBe(
        "ga4",
      );
    });

    it("prefers a known GA4 funnel over the most frequent events", () => {
      const funnel = all.find((c) => c.kind === "funnel");
      expect(funnel?.text).toBe(
        "Of users who did view_item, how many also did purchase?",
      );
    });

    it("leads metric trends with the official Fact Metric", () => {
      const metricTrends = candidates(GA4).filter(
        (c) => c.kind === "metric_trend",
      );
      expect(metricTrends[0].sourceIds.metricIds).toEqual([
        "fact_ga4_engaged_users",
      ]);
      expect(metricTrends[0].reason).toBe(
        "Based on your official Engaged Users Fact Metric",
      );
      expect(prompts(GA4).some((p) => p.kind === "metric_trend")).toBe(true);
    });

    it("counts sessions by traffic source", () => {
      const input = { ...GA4.input, factMetrics: [] };
      const sessions = buildSuggestedPromptCandidates(input).find(
        (c) => c.templateId === "ga4_sessions_by_source",
      );
      expect(sessions?.text).toBe(
        "Which traffic sources brought the most sessions in the last 30 days?",
      );
      expect(rowFilters(sessions as ScoredCandidate)).toEqual([
        { column: "event_name", operator: "=", values: ["session_start"] },
      ]);
    });
  });

  describe("Segment pack", () => {
    const all = candidates(SEGMENT);

    it("applies to Segment Tracks and Page Views but not without the Segment tag", () => {
      for (const ft of SEGMENT.input.factTables) {
        expect(classifySuggestedPromptFactTable(ft, "segment")?.pack?.id).toBe(
          "segment",
        );
        expect(
          classifySuggestedPromptFactTable(ft, "rudderstack")?.pack?.id,
        ).toBe("segment");
        expect(classifySuggestedPromptFactTable(ft)?.pack).toBeNull();
      }
    });

    it("builds the Segment e-commerce funnel and a traffic source breakdown", () => {
      expect(all.find((c) => c.kind === "funnel")?.text).toBe(
        "Of users who did Product Viewed, how many also did Order Completed?",
      );
      const sources = all.find((c) => c.templateId === "segment_top_sources");
      expect(dynamicColumns(sources as ScoredCandidate)).toEqual(["source"]);
      const dataset = sources?.explorationConfig.dataset;
      expect(dataset?.type === "fact_table" && dataset.values[0]).toMatchObject(
        {
          valueType: "unit_count",
          unit: "user_id",
        },
      );
    });

    it("keeps free-text page columns out of breakdowns", () => {
      const [, pages] = SEGMENT.input.factTables;
      const dims = classifySuggestedPromptFactTable(
        pages,
        "segment",
      )?.dimensions.map((d) => d.column);
      expect(dims).not.toEqual(
        expect.arrayContaining(["url", "title", "referrer", "search"]),
      );
    });
  });

  describe("a step column mixing events and page paths", () => {
    const eventTexts = (cs: ScoredCandidate[]) =>
      cs.filter((c) =>
        ["event_trend", "event_funnel", "top_events"].includes(c.templateId),
      );
    const stepValues = (cs: ScoredCandidate[]) =>
      cs
        .flatMap(rowFilters)
        .filter((f) => f.column === "step")
        .flatMap((f) => f.values ?? []);

    it("never words or filters a page path as an event", () => {
      for (const f of [
        GBSYNTH,
        mixedActivityOnly(true),
        mixedActivityOnly(false),
        gbsynthEventsAndActivity("ecom"),
      ]) {
        const all = candidates(f);
        for (const c of all) expect(c.text).not.toMatch(/(^|\s)\//);
        expect(stepValues(all).some((v) => v.startsWith("/"))).toBe(false);
      }
    });

    it("uses only event names when the mixed table is the only source", () => {
      const all = candidates(mixedActivityOnly(true));
      expect(all.find((c) => c.templateId === "event_trend")?.text).toBe(
        "How many checkout_started events happened each day in the last 30 days?",
      );
      const funnel = all.find((c) => c.kind === "funnel");
      expect(funnel?.text).toBe(
        "Of users who did product_viewed, how many also did purchased?",
      );
    });

    it("restricts the top events to step_type = event", () => {
      const top = candidates(mixedActivityOnly(true)).find(
        (c) => c.templateId === "top_events",
      );
      expect(top?.text).toBe(
        "Which events happened most often in the last 30 days?",
      );
      expect(rowFilters(top as ScoredCandidate)).toEqual([
        { column: "step_type", operator: "=", values: ["event"] },
      ]);
    });

    it("calls them steps when it can't filter to events", () => {
      const top = candidates(mixedActivityOnly(false)).find(
        (c) => c.templateId === "top_events",
      );
      expect(top?.text).toBe(
        "Which 10 steps happened most often in the last 30 days?",
      );
      expect(rowFilters(top as ScoredCandidate)).toEqual([]);
    });

    it("takes event templates from the dedicated events table", () => {
      const all = candidates(gbsynthEventsAndActivity("ecom"));
      const fromActivity = eventTexts(all).filter((c) =>
        c.sourceIds.factTableIds.includes("ftb_ecom_activity"),
      );
      expect(fromActivity.filter((c) => c.templateId !== "top_events")).toEqual(
        [],
      );
      expect(
        eventTexts(all).some((c) =>
          c.sourceIds.factTableIds.includes("ftb_ecom_events"),
        ),
      ).toBe(true);
    });
  });

  describe("RudderStack", () => {
    it("counts by an identifier type the table selects", () => {
      const all = candidates(RUDDERSTACK);
      const units = all.flatMap((c) => {
        const dataset = c.explorationConfig.dataset;
        if (dataset.type === "funnel") return [dataset.unit];
        if (dataset.type === "fact_table")
          return dataset.values.map((v) => v.unit).filter(Boolean);
        return [];
      });
      expect(units.length).toBeGreaterThan(0);
      expect(new Set(units)).toEqual(new Set(["anonymous_id"]));
      expect(all.find((c) => c.kind === "funnel")?.text).toBe(
        "Of users who did Signed Up, how many also did Order Completed?",
      );
    });
  });

  describe("Amplitude pack", () => {
    it("tracks paying users with a boolean filter", () => {
      const paying = candidates(AMPLITUDE).find(
        (c) => c.templateId === "amplitude_paying_users_trend",
      );
      expect(rowFilters(paying as ScoredCandidate)).toEqual([
        { column: "paying", operator: "is_true" },
      ]);
    });
  });

  describe("period comparisons", () => {
    it("are candidates with a comparison mode, never template prompts", () => {
      const comparisons = candidates(SAMPLE_DATA).filter(
        (c) => c.kind === "period_comparison",
      );
      expect(comparisons.length).toBeGreaterThan(0);
      for (const c of comparisons) {
        expect(c.comparisonMode).toBe("previousPeriod");
        expect(c.explorationConfig.chartType).toBe("bigNumber");
      }
      expect(
        prompts(SAMPLE_DATA, 20).some((p) => p.kind === "period_comparison"),
      ).toBe(false);
    });
  });

  describe("metrics", () => {
    it("skips archived, funnel, and compound metrics and those on unknown Fact Tables", () => {
      const input: SuggestedPromptInput = {
        ...SAMPLE_DATA.input,
        factMetrics: [
          factMetric({
            id: "fact_archived",
            name: "Archived",
            metricType: "mean",
            datasource: "ds_demo",
            archived: true,
            numerator: { factTableId: "ftb_demo-purchases", column: "value" },
          }),
          factMetric({
            id: "fact_funnel",
            name: "Funnel",
            metricType: "funnel",
            datasource: "ds_demo",
            numerator: null,
          }),
          factMetric({
            id: "fact_elsewhere",
            name: "Elsewhere",
            metricType: "mean",
            datasource: "ds_demo",
            numerator: { factTableId: "ftb_other", column: "value" },
          }),
        ],
      };
      expect(
        buildSuggestedPromptCandidates(input).some(
          (c) => c.kind === "metric_trend",
        ),
      ).toBe(false);
    });
  });

  it("caps template prompts at maxPrompts", () => {
    expect(prompts(GBSYNTH, 3)).toHaveLength(3);
    expect(prompts(GBSYNTH, 0)).toEqual([]);
  });
});

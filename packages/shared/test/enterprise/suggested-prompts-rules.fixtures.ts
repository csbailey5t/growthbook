import type {
  ColumnInterface,
  FactMetricInterface,
  FactTableInterface,
} from "shared/types/fact-table";
import type { SuggestedPromptInput } from "../../src/enterprise/product-analytics/suggested-prompts";

// Full documents, so the tests also prove the api can pass real Fact Tables
// and Fact Metrics to the rules engine unchanged.

type ColumnSpec = Partial<ColumnInterface> & Pick<ColumnInterface, "datatype">;

function topValues(values: string[]): ColumnInterface["topValueCounts"] {
  return values.map((value, i) => ({
    value,
    count: (values.length - i) * 100,
  }));
}

// Columns seeded with only the legacy `topValues` list read back with no counts.
function legacyTopValues(values: string[]): ColumnInterface["topValueCounts"] {
  return values.map((value) => ({ value }));
}

function mixedSteps(events: string[]): string[] {
  const pages = ["/checkout", "/", "/pricing", "/cart"];
  return events.flatMap((event, i) => [pages[i], event]);
}

function columns(spec: Record<string, ColumnSpec>): ColumnInterface[] {
  return Object.entries(spec).map(([column, c]) => ({
    dateCreated: new Date("2026-01-01"),
    dateUpdated: new Date("2026-01-01"),
    name: column,
    description: "",
    column,
    numberFormat: "",
    deleted: false,
    ...c,
  }));
}

export function factTable(
  ft: Pick<FactTableInterface, "id" | "name" | "datasource" | "columns"> &
    Partial<FactTableInterface>,
): FactTableInterface {
  return {
    organization: "org_1",
    dateCreated: new Date("2026-01-01"),
    dateUpdated: new Date("2026-01-01"),
    description: "",
    owner: "",
    projects: [],
    tags: [],
    userIdTypes: ["user_id"],
    sql: `SELECT * FROM ${ft.id}`,
    eventName: "",
    filters: [],
    ...ft,
  };
}

export function factMetric(
  m: Pick<FactMetricInterface, "id" | "name" | "metricType" | "datasource"> &
    Partial<FactMetricInterface>,
): FactMetricInterface {
  return {
    organization: "org_1",
    owner: "",
    dateCreated: new Date("2026-01-01"),
    dateUpdated: new Date("2026-01-01"),
    description: "",
    tags: [],
    projects: [],
    inverse: false,
    denominator: null,
    cappingSettings: { type: "", value: 0 },
    windowSettings: {
      type: "",
      delayValue: 0,
      delayUnit: "days",
      windowValue: 0,
      windowUnit: "days",
    },
    priorSettings: { override: false, proper: false, mean: 0, stddev: 0.3 },
    maxPercentChange: 0.5,
    minPercentChange: 0.005,
    minSampleSize: 150,
    regressionAdjustmentOverride: false,
    regressionAdjustmentEnabled: false,
    regressionAdjustmentDays: 14,
    quantileSettings: null,
    funnelSettings: null,
    compoundSettings: null,
    ...m,
  } as FactMetricInterface;
}

export type Fixture = {
  input: Omit<SuggestedPromptInput, "factTables" | "factMetrics"> & {
    factTables: FactTableInterface[];
    factMetrics: FactMetricInterface[];
  };
};

function fixture(
  datasource: SuggestedPromptInput["datasource"],
  factTables: FactTableInterface[],
  factMetrics: FactMetricInterface[] = [],
): Fixture {
  return { input: { datasource, project: "", factTables, factMetrics } };
}

// gbsynth demo workspace: ClickHouse tagged "segment", but custom tables with
// no tableType, eventName or numberFormat.
const GBSYNTH_EVENTS: Record<string, string[]> = {
  saas: ["signed_up", "project_created", "invite_sent", "upgraded"],
  ecom: ["product_viewed", "added_to_cart", "checkout_started", "purchased"],
};
const GBSYNTH_VERTICALS = ["saas", "ecom", "b2b", "fintech", "ai"];

function gbsynthTables(v: string): FactTableInterface[] {
  const datasource = "ds_gbsynth";
  const withValues = !!GBSYNTH_EVENTS[v];
  const tv = (values: string[]) => (withValues ? topValues(values) : undefined);
  const shared = {
    country: {
      datatype: "string",
      topValueCounts: tv(["US", "GB", "DE", "FR", "IN"]),
    },
    browser: {
      datatype: "string",
      topValueCounts: tv(["Chrome", "Safari", "Firefox", "Edge"]),
    },
    user_role: {
      datatype: "string",
      topValueCounts: tv(["admin", "member", "viewer"]),
    },
  } satisfies Record<string, ColumnSpec>;
  return [
    factTable({
      id: `ftb_${v}_events`,
      name: `${v} events`,
      datasource,
      columns: columns({
        user_id: { datatype: "string" },
        anonymous_id: { datatype: "string" },
        timestamp: { datatype: "date" },
        event_name: {
          datatype: "string",
          topValueCounts: withValues ? topValues(GBSYNTH_EVENTS[v]) : undefined,
        },
        amount: { datatype: "number" },
        qty: { datatype: "number" },
        ...shared,
        plan: {
          datatype: "string",
          topValueCounts: tv(["free", "pro", "enterprise"]),
        },
      }),
    }),
    factTable({
      id: `ftb_${v}_page_views`,
      name: `${v} page_views`,
      datasource,
      columns: columns({
        user_id: { datatype: "string" },
        anonymous_id: { datatype: "string" },
        session_id: { datatype: "string" },
        timestamp: { datatype: "date" },
        path: {
          datatype: "string",
          topValueCounts: tv(["/", "/pricing", "/docs", "/signup"]),
        },
        lcp: { datatype: "number" },
        cls: { datatype: "number" },
        fid: { datatype: "number" },
        ttfb: { datatype: "number" },
        fcp: { datatype: "number" },
        ...shared,
      }),
    }),
    factTable({
      id: `ftb_${v}_users`,
      name: `${v} users`,
      datasource,
      columns: columns({
        user_id: { datatype: "string" },
        anonymous_id: { datatype: "string" },
        timestamp: { datatype: "date" },
        plan: {
          datatype: "string",
          topValueCounts: tv(["free", "pro", "enterprise"]),
        },
        country: shared.country,
        referral_source: {
          datatype: "string",
          topValueCounts: tv(["google", "twitter", "newsletter", "partner"]),
        },
        user_role: shared.user_role,
      }),
    }),
    factTable({
      id: `ftb_${v}_activity`,
      name: `${v} activity`,
      datasource,
      columns: columns({
        user_id: { datatype: "string" },
        anonymous_id: { datatype: "string" },
        timestamp: { datatype: "date" },
        // Events and page views UNIONed into one column, as gbsynth seeds it.
        step: {
          datatype: "string",
          alwaysInlineFilter: true,
          topValueCounts: withValues
            ? legacyTopValues(mixedSteps(GBSYNTH_EVENTS[v]))
            : undefined,
        },
        step_type: {
          datatype: "string",
          topValueCounts: withValues
            ? legacyTopValues(["event", "page"])
            : undefined,
        },
        country: shared.country,
        browser: shared.browser,
        user_role: shared.user_role,
      }),
    }),
  ];
}

export const GBSYNTH = fixture(
  { id: "ds_gbsynth", type: "clickhouse", schemaFormat: "segment" },
  GBSYNTH_VERTICALS.flatMap(gbsynthTables),
);

// Built-in Sample Data, as created before its first column refresh.
export const SAMPLE_DATA = fixture(
  { id: "ds_demo", type: "postgres" },
  [
    factTable({
      id: "ftb_demo-purchases",
      name: "Purchases",
      datasource: "ds_demo",
      eventName: "purchases",
      columns: columns({
        user_id: { datatype: "string" },
        timestamp: { datatype: "date" },
        value: { datatype: "number", numberFormat: "currency" },
        browser: { datatype: "string" },
        country: { datatype: "string" },
      }),
    }),
    factTable({
      id: "ftb_demo-page-views",
      name: "Page Views",
      datasource: "ds_demo",
      eventName: "page_views",
      columns: columns({
        user_id: { datatype: "string" },
        timestamp: { datatype: "date" },
        browser: { datatype: "string" },
        country: { datatype: "string" },
        path: { datatype: "string", alwaysInlineFilter: true },
      }),
    }),
  ],
  [
    factMetric({
      id: "fact_demo-revenue-per-user",
      name: "Revenue per User",
      metricType: "mean",
      datasource: "ds_demo",
      numerator: { factTableId: "ftb_demo-purchases", column: "value" },
    }),
    factMetric({
      id: "fact_demo-any-purchases",
      name: "Any Purchases",
      metricType: "proportion",
      datasource: "ds_demo",
      numerator: {
        factTableId: "ftb_demo-purchases",
        column: "$$distinctUsers",
      },
    }),
  ],
);

export const SUBSCRIPTIONS = fixture({ id: "ds_billing", type: "postgres" }, [
  factTable({
    id: "ftb_subscriptions",
    name: "Subscriptions",
    datasource: "ds_billing",
    timestampColumn: "started_at",
    columns: columns({
      user_id: { datatype: "string" },
      plan: {
        datatype: "string",
        topValueCounts: topValues(["starter", "growth", "enterprise"]),
      },
      status: {
        datatype: "string",
        topValueCounts: topValues(["active", "canceled", "past_due"]),
      },
      mrr: { datatype: "number" },
      started_at: { datatype: "date" },
      canceled_at: { datatype: "date" },
    }),
  }),
]);

export const GA4 = fixture(
  { id: "ds_ga4", type: "bigquery", schemaFormat: "ga4" },
  [
    factTable({
      id: "ftb_ga4_events",
      name: "GA4 Events",
      datasource: "ds_ga4",
      userIdTypes: ["user_id", "anonymous_id"],
      columns: columns({
        timestamp: { datatype: "date" },
        user_id: { datatype: "string" },
        anonymous_id: { datatype: "string" },
        event_name: {
          datatype: "string",
          alwaysInlineFilter: true,
          topValueCounts: topValues([
            "page_view",
            "session_start",
            "scroll",
            "first_visit",
            "view_item",
            "add_to_cart",
            "purchase",
          ]),
        },
        country: {
          datatype: "string",
          topValueCounts: topValues(["United States", "India", "Canada"]),
        },
        device_category: {
          datatype: "string",
          topValueCounts: topValues(["desktop", "mobile", "tablet"]),
        },
        source: {
          datatype: "string",
          topValueCounts: topValues(["google", "(direct)", "facebook", "bing"]),
        },
        medium: {
          datatype: "string",
          topValueCounts: topValues(["organic", "(none)", "cpc", "referral"]),
        },
        campaign: { datatype: "string" },
        page_path: { datatype: "string" },
        session_engaged: {
          datatype: "string",
          topValueCounts: topValues(["1", "0"]),
        },
        event_value_in_usd: { datatype: "number", numberFormat: "currency" },
        session_id: { datatype: "string" },
        engagement_time: { datatype: "number", numberFormat: "time:seconds" },
      }),
    }),
    factTable({
      id: "ftb_ga4_page_views",
      name: "GA4 Page Views",
      datasource: "ds_ga4",
      userIdTypes: ["user_id", "anonymous_id"],
      columns: columns({
        timestamp: { datatype: "date" },
        user_id: { datatype: "string" },
        anonymous_id: { datatype: "string" },
        country: { datatype: "string" },
        device_category: { datatype: "string" },
        source: { datatype: "string" },
        medium: { datatype: "string" },
        campaign: { datatype: "string" },
        page_path: { datatype: "string", alwaysInlineFilter: true },
        session_id: { datatype: "string" },
      }),
    }),
  ],
  [
    factMetric({
      id: "fact_ga4_pages_per_user",
      name: "Page Views per User",
      metricType: "mean",
      datasource: "ds_ga4",
      numerator: {
        factTableId: "ftb_ga4_events",
        column: "$$count",
        rowFilters: [
          { column: "event_name", operator: "=", values: ["page_view"] },
        ],
      },
    }),
    factMetric({
      id: "fact_ga4_engaged_users",
      name: "Engaged Users",
      metricType: "proportion",
      managedBy: "api",
      datasource: "ds_ga4",
      numerator: { factTableId: "ftb_ga4_events", column: "$$distinctUsers" },
    }),
  ],
);

export const SEGMENT = fixture(
  { id: "ds_segment", type: "snowflake", schemaFormat: "segment" },
  [
    factTable({
      id: "ftb_segment_tracks",
      name: "Segment Tracks",
      datasource: "ds_segment",
      userIdTypes: ["user_id", "anonymous_id"],
      columns: columns({
        timestamp: { datatype: "date" },
        user_id: { datatype: "string" },
        anonymous_id: { datatype: "string" },
        event: {
          datatype: "string",
          alwaysInlineFilter: true,
          topValueCounts: topValues([
            "Product Viewed",
            "Signed Up",
            "Product Added",
            "Checkout Started",
            "Order Completed",
          ]),
        },
        source: {
          datatype: "string",
          topValueCounts: topValues(["google", "newsletter", "twitter"]),
        },
        medium: {
          datatype: "string",
          topValueCounts: topValues(["cpc", "email", "social"]),
        },
      }),
    }),
    factTable({
      id: "ftb_segment_pages",
      name: "Segment Page Views",
      datasource: "ds_segment",
      userIdTypes: ["user_id", "anonymous_id"],
      columns: columns({
        timestamp: { datatype: "date" },
        user_id: { datatype: "string" },
        anonymous_id: { datatype: "string" },
        path: { datatype: "string", alwaysInlineFilter: true },
        title: { datatype: "string" },
        url: { datatype: "string" },
        referrer: { datatype: "string" },
        search: { datatype: "string" },
        source: { datatype: "string" },
        medium: { datatype: "string" },
      }),
    }),
  ],
);

// RudderStack's tracks table lists user_id as an identifier type but doesn't
// select it.
export const RUDDERSTACK = fixture(
  { id: "ds_rudder", type: "redshift", schemaFormat: "rudderstack" },
  [
    factTable({
      id: "ftb_rudderstack_tracks",
      name: "Rudderstack Tracks",
      datasource: "ds_rudder",
      userIdTypes: ["user_id", "anonymous_id"],
      columns: columns({
        timestamp: { datatype: "date" },
        anonymous_id: { datatype: "string" },
        event: {
          datatype: "string",
          alwaysInlineFilter: true,
          topValueCounts: topValues([
            "Page Loaded",
            "Signed Up",
            "Order Completed",
          ]),
        },
        source: {
          datatype: "string",
          topValueCounts: topValues(["google", "bing", "newsletter"]),
        },
        medium: { datatype: "string" },
      }),
    }),
  ],
);

export function gbsynthVertical(vertical: string): Fixture {
  return fixture(GBSYNTH.input.datasource, gbsynthTables(vertical));
}

export const AMPLITUDE = fixture(
  { id: "ds_amp", type: "snowflake", schemaFormat: "amplitude" },
  [
    factTable({
      id: "ftb_amplitude_events",
      name: "Amplitude Events",
      datasource: "ds_amp",
      userIdTypes: ["user_id", "amplitude_id"],
      columns: columns({
        user_id: { datatype: "string" },
        amplitude_id: { datatype: "string" },
        timestamp: { datatype: "date" },
        event_type: { datatype: "string", alwaysInlineFilter: true },
        device: { datatype: "string" },
        os: { datatype: "string" },
        country: { datatype: "string" },
        paying: { datatype: "boolean" },
      }),
    }),
  ],
);

// A mixed activity table on its own, with and without a step_type column.
export function mixedActivityOnly(withStepType: boolean): Fixture {
  const activity = gbsynthTables("ecom")[3];
  return fixture(GBSYNTH.input.datasource, [
    withStepType
      ? activity
      : {
          ...activity,
          columns: activity.columns.filter((c) => c.column !== "step_type"),
        },
  ]);
}

export function gbsynthEventsAndActivity(vertical: string): Fixture {
  const [events, , , activity] = gbsynthTables(vertical);
  return fixture(GBSYNTH.input.datasource, [events, activity]);
}

export const EMPTY = fixture({ id: "ds_empty", type: "postgres" }, []);

export const ALL_FIXTURES: Record<string, Fixture> = {
  gbsynth: GBSYNTH,
  sampleData: SAMPLE_DATA,
  subscriptions: SUBSCRIPTIONS,
  ga4: GA4,
  segment: SEGMENT,
  amplitude: AMPLITUDE,
  rudderstack: RUDDERSTACK,
  gbsynthSaasOnly: gbsynthVertical("saas"),
  gbsynthB2bOnly: gbsynthVertical("b2b"),
  mixedActivityOnly: mixedActivityOnly(true),
  mixedActivityWithoutStepType: mixedActivityOnly(false),
};

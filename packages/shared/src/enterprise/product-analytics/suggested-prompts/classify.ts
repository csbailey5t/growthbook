import type { SchemaFormat } from "shared/types/datasource";
import type { RowFilter } from "shared/types/fact-table";
import { getSuggestedPromptPack, type SuggestedPromptPack } from "./packs";
import type {
  SuggestedPromptColumnInput,
  SuggestedPromptFactTableInput,
} from "./types";
import { getColumnLabel, humanize } from "./wording";

/** The top values query returns at most this many values per column, so a
 *  column with this many is "this many or more". */
export const TOP_VALUES_LIMIT = 50;

export type SuggestedPromptColumnRole =
  | "timestamp"
  | "identifier"
  | "event_name"
  | "page"
  | "revenue"
  | "dimension"
  | "other";

export type SuggestedPromptTableShape =
  | "event_stream"
  | "web_traffic"
  | "orders"
  | "subscriptions"
  | "users"
  | "generic";

export type SuggestedPromptColumnProfile = {
  column: string;
  label: string;
  role: SuggestedPromptColumnRole;
  /** Non-empty top values, most frequent first. */
  topValues: string[];
  /** Null when the column has no stored top values. */
  distinctCount: number | null;
  /** Higher is a better dimension. Only meaningful for dimensions. */
  dimensionScore: number;
};

export type SuggestedPromptTableProfile = {
  factTable: SuggestedPromptFactTableInput;
  pack: SuggestedPromptPack | null;
  shape: SuggestedPromptTableShape;
  /** The identifier type unit counts and funnels use; null if there is none. */
  unit: string | null;
  /** What one row is, in plain words, e.g. "page views". */
  noun: string;
  hasTopValues: boolean;
  eventColumn: SuggestedPromptColumnProfile | null;
  /** The event column's top values that read as event names, not page paths. */
  eventValues: string[];
  /** True when the event column also holds page paths (e.g. a UNION of
   *  events and page views into one `step` column). */
  eventColumnIsMixed: boolean;
  /** Restricts a mixed event column to events, e.g. `step_type = 'event'`.
   *  Null when the column isn't mixed or no such column exists. */
  eventOnlyFilter: RowFilter | null;
  pageColumn: SuggestedPromptColumnProfile | null;
  revenueColumn: SuggestedPromptColumnProfile | null;
  planColumn: SuggestedPromptColumnProfile | null;
  statusColumn: SuggestedPromptColumnProfile | null;
  canceledColumn: string | null;
  /** Groupable columns, best first. */
  dimensions: SuggestedPromptColumnProfile[];
};

const EVENT_COLUMN_NAMES = [
  "event_name",
  "event",
  "event_type",
  "action",
  "event_action",
  "step",
];
const PAGE_COLUMN_NAMES = [
  "page_path",
  "path",
  "url_path",
  "pathname",
  "page",
  "url",
  "page_url",
];
const REVENUE_NAME =
  /(^|_)(amount|revenue|price|value|mrr|arr|total|sales|gmv)(_|$)|value_in_usd/i;
const IDENTIFIER_NAME =
  /^(id|uuid|ip|email|.*_id|.*_uuid|.*_key|sdk_version|user_agent|context_user_agent)$/i;
// Free text with far too many values to group by.
const FREE_TEXT_NAME = /(^|_)(url|title|search|referrer|query|message|text)$/i;
// Columns that usually make a readable breakdown, best first.
const GOOD_DIMENSIONS = [
  /country/i,
  /device/i,
  /platform/i,
  /browser/i,
  /(^|_)os(_name)?$/i,
  /^plan|tier/i,
  /role/i,
  /source/i,
  /channel/i,
  /medium/i,
  /region|language|locale/i,
  /type$|category/i,
  /status/i,
  /campaign/i,
];

function dimensionPriority(column: string): number {
  const index = GOOD_DIMENSIONS.findIndex((re) => re.test(column));
  return index < 0 ? GOOD_DIMENSIONS.length : index;
}
const CANCELED_NAME = /^(canceled|cancelled|churned|ended)_(at|date|on)$/i;
const SUBSCRIPTION_NAME = /subscri|mrr|plan/i;
const USERS_NAME = /(^|[\s_])(users?|signups?|accounts?|customers?|members?)$/i;
const ORDERS_NAME = /order|purchase|transaction|checkout|sale|payment/i;

/** Page paths and URLs, which a mixed `step` column can hold next to events. */
export function looksLikePagePath(value: string): boolean {
  return /^\//.test(value) || /^https?:\/\//i.test(value);
}

// A sibling column such as `step_type` whose values tell events from pages.
function findEventOnlyFilter(
  eventColumn: SuggestedPromptColumnInput,
  strings: SuggestedPromptColumnInput[],
): RowFilter | null {
  for (const c of strings) {
    if (c === eventColumn || !/(type|kind)$/i.test(c.column)) continue;
    const eventValue = getTopValues(c).find((v) => /^events?$/i.test(v));
    if (eventValue) {
      return { column: c.column, operator: "=", values: [eventValue] };
    }
  }
  return null;
}

function getTopValues(column: SuggestedPromptColumnInput): string[] {
  return (column.topValueCounts ?? [])
    .filter((v) => v.value !== "" && (v.count ?? 1) > 0)
    .map((v) => v.value);
}

function profileColumn(
  column: SuggestedPromptColumnInput,
  role: SuggestedPromptColumnRole,
): SuggestedPromptColumnProfile {
  const topValues = getTopValues(column);
  const distinctCount = column.topValueCounts ? topValues.length : null;
  let dimensionScore = 0;
  if (role === "dimension") {
    if (dimensionPriority(column.column) < GOOD_DIMENSIONS.length)
      dimensionScore += 6;
    if (column.isAutoSliceColumn) dimensionScore += 6;
    if (distinctCount !== null) {
      if (distinctCount >= 3 && distinctCount <= 20) dimensionScore += 8;
      else if (distinctCount === 2 || distinctCount < TOP_VALUES_LIMIT)
        dimensionScore += 3;
    }
  }
  return {
    column: column.column,
    label: getColumnLabel(column),
    role,
    topValues,
    distinctCount,
    dimensionScore,
  };
}

function findByNames(
  columns: SuggestedPromptColumnInput[],
  names: string[],
): SuggestedPromptColumnInput | undefined {
  for (const name of names) {
    const match = columns.find((c) => c.column.toLowerCase() === name);
    if (match) return match;
  }
  return undefined;
}

// The first identifier type the table can actually select. RudderStack's
// tracks table, for one, lists user_id but has no user_id column.
function getUnit(
  factTable: SuggestedPromptFactTableInput,
  columns: SuggestedPromptColumnInput[],
): string | null {
  const names = new Set(columns.map((c) => c.column));
  return (
    factTable.userIdTypes.find(
      (t) => names.has(t) || !!factTable.userIdColumns?.[t],
    ) ??
    factTable.userIdTypes[0] ??
    null
  );
}

/**
 * Tags each column with a role and the table with a shape, from tableType when
 * set and otherwise from column names, types, number formats and top values.
 * Returns null when the table can't be explored (archived, or no timestamp).
 */
export function classifySuggestedPromptFactTable(
  factTable: SuggestedPromptFactTableInput,
  schemaFormat?: SchemaFormat,
): SuggestedPromptTableProfile | null {
  if (factTable.archived) return null;

  const columns = factTable.columns.filter((c) => !c.deleted);
  const timestampColumn = factTable.timestampColumn || "timestamp";
  const hasTimestamp = columns.some(
    (c) => c.column === timestampColumn && c.datatype === "date",
  );
  if (!hasTimestamp) return null;

  const pack = getSuggestedPromptPack(schemaFormat, factTable);
  const userIdTypes = new Set(factTable.userIdTypes);
  const identifierNames = new Set(pack?.identifierColumns ?? []);
  const strings = columns.filter(
    (c) =>
      c.datatype === "string" &&
      !userIdTypes.has(c.column) &&
      !identifierNames.has(c.column) &&
      !IDENTIFIER_NAME.test(c.column),
  );

  const eventName = factTable.eventName ?? "";
  const eventInput =
    findByNames(strings, [
      ...(pack?.eventColumns ?? []),
      ...EVENT_COLUMN_NAMES,
    ]) ??
    (eventName
      ? strings.find((c) => getTopValues(c).includes(eventName))
      : undefined);
  const pageInput = findByNames(
    strings.filter((c) => c !== eventInput),
    PAGE_COLUMN_NAMES,
  );

  const numbers = columns.filter((c) => c.datatype === "number");
  const revenueInput =
    numbers.find((c) => c.numberFormat === "currency") ??
    numbers.find(
      (c) =>
        (c.numberFormat ?? "") === "" &&
        REVENUE_NAME.test(c.column) &&
        !userIdTypes.has(c.column),
    );

  const canceledColumn =
    columns.find((c) => c.datatype === "date" && CANCELED_NAME.test(c.column))
      ?.column ?? null;

  const eventColumn = eventInput
    ? profileColumn(eventInput, "event_name")
    : null;
  const eventValues =
    eventColumn?.topValues.filter((v) => !looksLikePagePath(v)) ?? [];
  const eventColumnIsMixed =
    !!eventColumn && eventValues.length < eventColumn.topValues.length;
  const eventOnlyFilter =
    eventInput && eventColumnIsMixed
      ? findEventOnlyFilter(eventInput, strings)
      : null;
  const pageColumn = pageInput ? profileColumn(pageInput, "page") : null;
  const revenueColumn = revenueInput
    ? profileColumn(revenueInput, "revenue")
    : null;

  const dimensions = strings
    .filter(
      (c) =>
        c !== eventInput &&
        c !== pageInput &&
        !FREE_TEXT_NAME.test(c.column) &&
        // Too many values (or only one) to read as a breakdown.
        (c.topValueCounts === undefined ||
          (getTopValues(c).length >= 2 &&
            getTopValues(c).length < TOP_VALUES_LIMIT)),
    )
    .map((c) => profileColumn(c, "dimension"))
    .sort(
      (a, b) =>
        b.dimensionScore - a.dimensionScore ||
        dimensionPriority(a.column) - dimensionPriority(b.column) ||
        a.column.localeCompare(b.column),
    );

  const planColumn =
    dimensions.find((d) => /^plan|tier/i.test(d.column)) ?? null;
  const statusColumn =
    dimensions.find((d) => /status|state/i.test(d.column)) ?? null;

  const name = `${factTable.name} ${eventName}`;
  let shape: SuggestedPromptTableShape;
  if (factTable.tableType === "event" || eventColumn) {
    shape = "event_stream";
  } else if (pageColumn) {
    shape = "web_traffic";
  } else if (
    canceledColumn ||
    (planColumn &&
      (statusColumn || SUBSCRIPTION_NAME.test(revenueInput?.column ?? "")))
  ) {
    shape = "subscriptions";
  } else if (revenueColumn || ORDERS_NAME.test(name)) {
    shape = "orders";
  } else if (USERS_NAME.test(humanize(factTable.name))) {
    shape = "users";
  } else {
    shape = "generic";
  }

  let noun = humanize(eventName || factTable.name);
  if (shape === "event_stream") noun = "events";
  else if (shape === "web_traffic") noun = "page views";
  else if (shape === "subscriptions" && !/subscri/i.test(noun))
    noun = "subscriptions";

  return {
    factTable,
    pack,
    shape,
    unit: getUnit(factTable, columns),
    noun,
    hasTopValues: columns.some((c) => getTopValues(c).length > 0),
    eventColumn,
    eventValues,
    eventColumnIsMixed,
    eventOnlyFilter,
    pageColumn,
    revenueColumn,
    planColumn,
    statusColumn,
    canceledColumn,
    dimensions,
  };
}

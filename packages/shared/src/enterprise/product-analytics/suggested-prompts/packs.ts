import type { SchemaFormat } from "shared/types/datasource";
import type {
  SuggestedPromptFactTableInput,
  SuggestedPromptPackId,
} from "./types";

// Packs for trackers whose fact tables GrowthBook creates with a fixed shape
// (front-end/services/initial-resources.ts). A pack applies to a table only
// when its columns match, because fact table SQL can be edited and a data
// source tagged with a tracker can still hold custom tables.
export type SuggestedPromptPack = {
  id: SuggestedPromptPackId;
  schemaFormats: SchemaFormat[];
  /** Whether a fact table has the pack's known shape. */
  matches: (columnNames: Set<string>) => boolean;
  eventColumns: string[];
  identifierColumns: string[];
  /** Ordered [start, end] event pairs to prefer for a funnel, used only when
   *  both appear in the table's top values. */
  funnelPairs: [string, string][];
};

export const SUGGESTED_PROMPT_PACKS: SuggestedPromptPack[] = [
  {
    // "Segment Tracks" / "Segment Page Views", and RudderStack's copies.
    id: "segment",
    schemaFormats: ["segment", "rudderstack"],
    matches: (cols) =>
      cols.has("anonymous_id") &&
      cols.has("timestamp") &&
      (cols.has("event") ||
        (cols.has("path") && (cols.has("url") || cols.has("referrer")))),
    eventColumns: ["event"],
    identifierColumns: ["anonymous_id", "message_id"],
    funnelPairs: [
      ["Product Viewed", "Order Completed"],
      ["Product Added", "Order Completed"],
      ["Checkout Started", "Order Completed"],
      ["Signed Up", "Order Completed"],
    ],
  },
  {
    // "GA4 Events" and "GA4 Page Views".
    id: "ga4",
    schemaFormats: ["ga4"],
    matches: (cols) =>
      cols.has("device_category") &&
      (cols.has("event_name") || cols.has("page_path")),
    eventColumns: ["event_name"],
    identifierColumns: ["anonymous_id", "session_id"],
    funnelPairs: [
      ["view_item", "purchase"],
      ["add_to_cart", "purchase"],
      ["begin_checkout", "purchase"],
      ["session_start", "purchase"],
      ["session_start", "form_submit"],
      ["first_visit", "form_submit"],
    ],
  },
  {
    // "Amplitude Events".
    id: "amplitude",
    schemaFormats: ["amplitude"],
    matches: (cols) => cols.has("event_type") && cols.has("paying"),
    eventColumns: ["event_type"],
    identifierColumns: ["amplitude_id"],
    funnelPairs: [],
  },
];

export function getSuggestedPromptPack(
  schemaFormat: SchemaFormat | undefined,
  factTable: Pick<SuggestedPromptFactTableInput, "columns">,
): SuggestedPromptPack | null {
  if (!schemaFormat) return null;
  const pack = SUGGESTED_PROMPT_PACKS.find((p) =>
    p.schemaFormats.includes(schemaFormat),
  );
  if (!pack) return null;
  const cols = new Set(
    factTable.columns.filter((c) => !c.deleted).map((c) => c.column),
  );
  return pack.matches(cols) ? pack : null;
}

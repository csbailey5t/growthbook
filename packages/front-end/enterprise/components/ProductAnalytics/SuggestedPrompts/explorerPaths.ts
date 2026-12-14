import { encodeExplorationConfig } from "shared/enterprise";
import type { ExplorationConfig } from "shared/validators";
import { funnelExploreHref } from "@/enterprise/components/ProductAnalytics/journeyFunnel";

// The Explorer page for each config type; null until that type has one. Mirrors
// the map in AIChat/ExplorationBubble.tsx, which isn't exported.
export const EXPLORER_PATHS: Record<ExplorationConfig["type"], string | null> =
  {
    metric: "/product-analytics/explore/metrics",
    fact_table: "/product-analytics/explore/fact-table",
    data_source: "/product-analytics/explore/data-source",
    sql: "/product-analytics/explore/sql",
    funnel: "/product-analytics/explore/funnel",
    journey: "/product-analytics/explore/journey",
    population: null,
  };

/** The Explorer URL that opens `config`, or null when its type has no Explorer
 *  page. The Explorer reads `?config=` and runs it; a funnel also needs the
 *  auto-run param, or it waits for Analyze Funnel. */
export function getExplorerUrl(config: ExplorationConfig): string | null {
  if (config.type === "funnel") return funnelExploreHref(config);
  const path = EXPLORER_PATHS[config.type];
  if (!path) return null;
  return `${path}?config=${encodeExplorationConfig(config)}`;
}

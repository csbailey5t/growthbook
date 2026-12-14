import type {
  GetSuggestedPromptsResponse,
  SuggestedPrompt,
} from "shared/validators";
import useApi from "@/hooks/useApi";

export type SuggestedPromptsState = {
  status: "idle" | "loading" | "error" | "ready";
  /** Empty unless `status` is "ready". */
  prompts: SuggestedPrompt[];
};

/**
 * The suggested prompts for a Data Source and project, in API order. `project`
 * is the app's project picker value; "" means all projects. Skips the request
 * when there is no Data Source or `enabled` is false.
 */
export function useSuggestedPrompts({
  datasourceId,
  project,
  enabled = true,
}: {
  datasourceId: string;
  project: string;
  enabled?: boolean;
}): SuggestedPromptsState {
  const shouldRun = enabled && !!datasourceId;
  const params = new URLSearchParams({ datasourceId, project });
  const { data, error } = useApi<GetSuggestedPromptsResponse>(
    `/product-analytics/suggested-prompts?${params.toString()}`,
    { shouldRun: () => shouldRun },
  );

  if (!shouldRun) return { status: "idle", prompts: [] };
  // SWR keeps the last data when a background refresh fails; keep showing it.
  if (data) return { status: "ready", prompts: data.promptSet?.prompts ?? [] };
  if (error) return { status: "error", prompts: [] };
  return { status: "loading", prompts: [] };
}

import { Flex, Skeleton } from "@radix-ui/themes";
import { useRouter } from "next/router";
import type { ExplorationConfig } from "shared/validators";
import Button from "@/ui/Button";
import Text from "@/ui/Text";
import Tooltip from "@/ui/Tooltip";
import { getExplorerUrl } from "./explorerPaths";
import { trackSuggestedPromptClicked } from "./tracking";
import { useSuggestedPrompts } from "./useSuggestedPrompts";

export const MAX_SUGGESTED_PROMPTS = 4;

const LABEL = "Try one of these";

// Placeholder widths while loading, so the chips don't shift the centered
// composer above them when they arrive.
const SKELETON_WIDTHS = ["60%", "52%", "56%", "48%"];

// Matches the composer's width above it.
const CONTAINER_PROPS = {
  direction: "column",
  align: "start",
  gap: "2",
  width: "100%",
  maxWidth: "680px",
} as const;

/**
 * Up to four suggested questions for the selected Data Source. Each opens the
 * matching Explorer with the question's config filled in, so it works whether
 * or not AI is on. Renders nothing without a Data Source, on error, when the
 * Data Source has no prompts, or for a prompt whose Explorer the user can't run
 * (the same checks as the "Explore manually" links).
 */
export default function SuggestedPrompts({
  datasourceId,
  project,
  canRunMetricQueries,
  canRunFactQueries,
}: {
  datasourceId: string;
  project: string;
  canRunMetricQueries: boolean;
  canRunFactQueries: boolean;
}) {
  const router = useRouter();
  const { status, prompts } = useSuggestedPrompts({
    datasourceId,
    project,
    enabled: canRunMetricQueries || canRunFactQueries,
  });
  // The metric Explorer needs metric query rights; the others run against
  // Fact Tables or the Data Source directly.
  const canRun = (type: ExplorationConfig["type"]) =>
    type === "metric" ? canRunMetricQueries : canRunFactQueries;

  if (status === "loading") {
    return (
      <Flex {...CONTAINER_PROPS} aria-hidden>
        <Skeleton width="8rem" height="var(--line-height-2)" />
        {SKELETON_WIDTHS.map((width) => (
          <Skeleton key={width} width={width} height="var(--space-5)" />
        ))}
      </Flex>
    );
  }

  const chips = prompts
    .filter((prompt) => canRun(prompt.explorationConfig.type))
    .map((prompt) => ({
      prompt,
      url: getExplorerUrl(prompt.explorationConfig),
    }))
    .filter(
      (chip): chip is { prompt: typeof chip.prompt; url: string } =>
        chip.url !== null,
    )
    .slice(0, MAX_SUGGESTED_PROMPTS);

  if (!chips.length) return null;

  return (
    <Flex {...CONTAINER_PROPS}>
      <Text color="text-mid" size="md">
        {LABEL}
      </Text>
      <Flex
        role="group"
        aria-label="Suggested questions"
        direction="row"
        wrap="wrap"
        gap="2"
      >
        {chips.map(({ prompt, url }, position) => (
          <Tooltip
            key={prompt.id}
            content={prompt.reason}
            enabled={!!prompt.reason}
          >
            <Button
              variant="soft"
              color="gray"
              size="sm"
              wrap
              onClick={() => {
                trackSuggestedPromptClicked({
                  kind: prompt.kind,
                  origin: prompt.origin,
                  position,
                  explorationType: prompt.explorationConfig.type,
                  promptCount: chips.length,
                });
                router.push(url);
              }}
            >
              {prompt.text}
            </Button>
          </Tooltip>
        ))}
      </Flex>
    </Flex>
  );
}

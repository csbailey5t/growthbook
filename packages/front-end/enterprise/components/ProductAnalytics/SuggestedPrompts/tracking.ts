import type {
  ExplorationConfig,
  SuggestedPromptKind,
  SuggestedPromptOrigin,
} from "shared/validators";
import track from "@/services/track";

export const SUGGESTED_PROMPT_CLICKED_EVENT = "Suggested Prompt Clicked";

export type SuggestedPromptClickedProps = {
  kind: SuggestedPromptKind;
  origin: SuggestedPromptOrigin;
  /** 0-based position among the chips shown. */
  position: number;
  explorationType: ExplorationConfig["type"];
  /** How many chips were shown. */
  promptCount: number;
};

// POC: the event isn't in the typed registry (types/app-events.ts) yet, which
// is outside this folder, so `track` is loosened here only. Once the event is
// registered there with these props, call `track` directly and drop this cast.
const trackUnregistered = track as unknown as (
  event: string,
  props: SuggestedPromptClickedProps,
) => void;

export function trackSuggestedPromptClicked(
  props: SuggestedPromptClickedProps,
) {
  trackUnregistered(SUGGESTED_PROMPT_CLICKED_EVENT, props);
}

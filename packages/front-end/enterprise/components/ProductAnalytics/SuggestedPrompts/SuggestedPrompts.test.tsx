import { existsSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRouter } from "next/router";
import {
  buildTemplatePrompts,
  decodeExplorationConfigJson,
} from "shared/enterprise";
import {
  explorationConfigValidator,
  ExplorationConfig,
  GetSuggestedPromptsResponse,
  SuggestedPrompt,
  suggestedPromptSetValidator,
} from "shared/validators";
import sample from "shared/test/fixtures/suggested-prompt-set.sample.json";
import { ALL_FIXTURES } from "shared/test/enterprise/suggested-prompts-rules.fixtures";
import useApi from "@/hooks/useApi";
import track from "@/services/track";
import { useAISettings } from "@/hooks/useOrgSettings";
import { useDefinitions } from "@/services/DefinitionsContext";
import { useUser } from "@/services/UserContext";
import { useExplorerContext } from "@/enterprise/components/ProductAnalytics/ExplorerContext";
import EmptyState from "@/enterprise/components/ProductAnalytics/EmptyState";
import { RadixTheme } from "@/services/RadixTheme";
import { TooltipProvider } from "@/ui/Tooltip";
import { EXPLORER_AUTO_RUN_QUERY } from "@/enterprise/components/ProductAnalytics/journeyFunnel";
import SuggestedPrompts, { MAX_SUGGESTED_PROMPTS } from "./SuggestedPrompts";
import { getExplorerUrl } from "./explorerPaths";

vi.mock("next/router", () => ({ useRouter: vi.fn() }));
vi.mock("@/hooks/useApi", () => ({ default: vi.fn() }));

// EmptyState's own dependencies, for the wiring tests at the bottom.
vi.mock("@/hooks/useOrgSettings", () => ({
  default: vi.fn(),
  useAISettings: vi.fn(),
}));
vi.mock("@/services/DefinitionsContext", () => ({ useDefinitions: vi.fn() }));
vi.mock("@/services/UserContext", () => ({ useUser: vi.fn() }));
vi.mock("@/enterprise/components/ProductAnalytics/ExplorerContext", () => ({
  useExplorerContext: vi.fn(),
}));
vi.mock("@/enterprise/components/AIChat/Composer/ChatComposer", async () => {
  const { forwardRef } = await import("react");
  return {
    default: forwardRef<HTMLDivElement, { disabled?: boolean }>(
      function ChatComposer({ disabled }, ref) {
        return (
          <div
            ref={ref}
            data-testid="composer"
            data-disabled={String(!!disabled)}
          />
        );
      },
    ),
  };
});
vi.mock(
  "@/enterprise/components/AIChat/Composer/useMetricMentionItems",
  () => ({ useMetricMentionItems: () => ({ items: [], ready: true }) }),
);
vi.mock("@/components/EnableAICallout", () => ({ default: () => null }));
vi.mock(
  "@/enterprise/components/ProductAnalytics/MainSection/Toolbar/DataSourceDropdown",
  () => ({ default: () => null }),
);
vi.mock("@/components/Settings/DataSourceTypeSelector", () => ({
  default: () => null,
}));
vi.mock("@/services/track", () => ({ default: vi.fn() }));

const promptSet = suggestedPromptSetValidator.parse(sample);
const prompts = promptSet.prompts;

const push = vi.fn();

const canRunAll = { canRunMetricQueries: true, canRunFactQueries: true };

const NOW = new Date("2026-12-13T00:00:00.000Z");

function rulesEnginePrompts(): SuggestedPrompt[] {
  return Object.values(ALL_FIXTURES).flatMap((f) =>
    buildTemplatePrompts(f.input, { now: NOW }),
  );
}

function parseUrl(url: string | null): URL {
  if (url === null) throw new Error("Expected an Explorer URL");
  return new URL(url, "http://localhost");
}

// The Next.js page file that serves an Explorer path.
function explorerPageFile(pathname: string): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "../../../../pages", `.${pathname}.tsx`);
}

function mockApi(result: {
  data?: GetSuggestedPromptsResponse;
  error?: Error;
}) {
  vi.mocked(useApi).mockReturnValue({
    data: result.data,
    error: result.error,
    isLoading: !result.data && !result.error,
    isValidating: false,
    mutate: vi.fn(),
  } as unknown as ReturnType<typeof useApi>);
}

function withPrompts(list: SuggestedPrompt[]): GetSuggestedPromptsResponse {
  return { status: 200, promptSet: { ...promptSet, prompts: list } };
}

function wrap(children: ReactNode) {
  return render(
    <RadixTheme>
      <TooltipProvider>{children}</TooltipProvider>
    </RadixTheme>,
  );
}

function chipButtons() {
  return screen
    .queryAllByRole("button")
    .filter((b) => prompts.some((p) => p.text === b.textContent));
}

function lastRequest() {
  const calls = vi.mocked(useApi).mock.calls;
  const [path, options] = calls[calls.length - 1];
  return { path, shouldRun: options?.shouldRun?.() ?? true };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useRouter).mockReturnValue({
    push,
  } as unknown as ReturnType<typeof useRouter>);
});

describe("getExplorerUrl", () => {
  it("maps each config type to its Explorer page", () => {
    const base = prompts[0].explorationConfig;
    const asType = (type: string) =>
      ({ ...base, type }) as unknown as ExplorationConfig;

    expect(getExplorerUrl(asType("metric"))).toMatch(
      /^\/product-analytics\/explore\/metrics\?config=/,
    );
    expect(getExplorerUrl(asType("data_source"))).toMatch(
      /^\/product-analytics\/explore\/data-source\?config=/,
    );
    expect(getExplorerUrl(asType("population"))).toBeNull();
  });

  it("adds the auto-run param to funnel URLs only", () => {
    const funnel = rulesEnginePrompts().find(
      (p) => p.explorationConfig.type === "funnel",
    );
    if (!funnel) throw new Error("No fixture yields a funnel prompt");

    const funnelUrl = parseUrl(getExplorerUrl(funnel.explorationConfig));
    expect(funnelUrl.pathname).toBe("/product-analytics/explore/funnel");
    expect(funnelUrl.searchParams.get(EXPLORER_AUTO_RUN_QUERY)).toBe("1");
    expect(
      decodeExplorationConfigJson(funnelUrl.searchParams.get("config") ?? ""),
    ).toEqual(funnel.explorationConfig);

    const factTableUrl = parseUrl(getExplorerUrl(prompts[0].explorationConfig));
    expect(factTableUrl.searchParams.has(EXPLORER_AUTO_RUN_QUERY)).toBe(false);
  });
});

describe("SuggestedPrompts with rules-engine output", () => {
  it("gives every chip a real Explorer page and a strict, decodable config", async () => {
    const seenTypes = new Set<string>();

    for (const [name, fixture] of Object.entries(ALL_FIXTURES)) {
      const built = buildTemplatePrompts(fixture.input, { now: NOW });
      if (!built.length) continue;
      mockApi({ data: withPrompts(built) });
      push.mockClear();
      const { unmount } = wrap(
        <SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />,
      );

      const buttons = screen
        .queryAllByRole("button")
        .filter((b) => built.some((p) => p.text === b.textContent));
      expect(buttons.length, name).toBe(
        Math.min(MAX_SUGGESTED_PROMPTS, built.length),
      );

      for (const [i, button] of buttons.entries()) {
        fireEvent.click(button);
        await waitFor(() => expect(push).toHaveBeenCalledTimes(i + 1));
        const prompt = built.find((p) => p.text === button.textContent)!;
        const url = parseUrl(push.mock.calls[i][0]);

        expect(existsSync(explorerPageFile(url.pathname)), url.pathname).toBe(
          true,
        );
        const decoded = explorationConfigValidator.parse(
          decodeExplorationConfigJson(url.searchParams.get("config") ?? ""),
        );
        expect(decoded).toEqual(prompt.explorationConfig);
        expect(url.searchParams.get(EXPLORER_AUTO_RUN_QUERY)).toBe(
          decoded.type === "funnel" ? "1" : null,
        );
        seenTypes.add(decoded.type);
      }
      unmount();
    }

    // The rules engine emits these three types; make sure chips covered them.
    expect([...seenTypes].sort()).toEqual(["fact_table", "funnel", "metric"]);
  });
});

describe("SuggestedPrompts", () => {
  it("requests the prompts for the Data Source and project", () => {
    mockApi({ data: withPrompts(prompts) });
    wrap(
      <SuggestedPrompts datasourceId="ds_a b" project="prj_1" {...canRunAll} />,
    );

    const { path, shouldRun } = lastRequest();
    expect(path).toBe(
      "/product-analytics/suggested-prompts?datasourceId=ds_a+b&project=prj_1",
    );
    expect(shouldRun).toBe(true);
  });

  it("shows the first 4 prompts in API order", () => {
    mockApi({ data: withPrompts(prompts) });
    wrap(<SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />);

    expect(prompts.length).toBeGreaterThan(4);
    expect(chipButtons().map((b) => b.textContent)).toEqual(
      prompts.slice(0, 4).map((p) => p.text),
    );
    expect(screen.getByText("Try one of these")).toBeInTheDocument();
  });

  it("skips prompts whose config has no Explorer page", () => {
    const population = {
      ...prompts[0],
      id: "sp_population",
      text: "A population question",
      explorationConfig: {
        ...prompts[0].explorationConfig,
        type: "population",
      } as unknown as SuggestedPrompt["explorationConfig"],
    };
    mockApi({ data: withPrompts([population, ...prompts]) });
    wrap(<SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />);

    expect(screen.queryByText("A population question")).toBeNull();
    expect(chipButtons()).toHaveLength(4);
  });

  it("opens the Explorer with the prompt's config on click", async () => {
    mockApi({ data: withPrompts(prompts) });
    wrap(<SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />);

    const prompt = prompts[1];
    fireEvent.click(screen.getByRole("button", { name: prompt.text }));

    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const url: string = push.mock.calls[0][0];
    const [path, encoded] = url.split("?config=");
    expect(path).toBe("/product-analytics/explore/fact-table");
    expect(decodeExplorationConfigJson(encoded)).toEqual(
      prompt.explorationConfig,
    );
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("Suggested Prompt Clicked", {
      kind: prompt.kind,
      origin: prompt.origin,
      position: 1,
      explorationType: "fact_table",
      promptCount: 4,
    });
  });

  it("shows no chips and makes no request without query rights", () => {
    mockApi({ data: withPrompts(prompts) });
    const { container } = wrap(
      <SuggestedPrompts
        datasourceId="ds_1"
        project=""
        canRunMetricQueries={false}
        canRunFactQueries={false}
      />,
    );

    expect(lastRequest().shouldRun).toBe(false);
    expect(chipButtons()).toHaveLength(0);
    expect(container.textContent).toBe("");
  });

  it("hides only the prompts whose Explorer the user can't run", () => {
    const metricPrompt = {
      ...prompts[0],
      id: "sp_metric",
      text: "A metric question",
      explorationConfig: {
        ...prompts[0].explorationConfig,
        type: "metric",
      } as unknown as SuggestedPrompt["explorationConfig"],
    };
    mockApi({ data: withPrompts([metricPrompt, ...prompts]) });
    wrap(
      <SuggestedPrompts
        datasourceId="ds_1"
        project=""
        canRunMetricQueries={false}
        canRunFactQueries
      />,
    );

    expect(lastRequest().shouldRun).toBe(true);
    expect(screen.queryByText("A metric question")).toBeNull();
    expect(chipButtons().map((b) => b.textContent)).toEqual(
      prompts.slice(0, 4).map((p) => p.text),
    );
  });

  it("shows the prompt's reason in a tooltip on focus", async () => {
    mockApi({ data: withPrompts(prompts) });
    wrap(<SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />);

    fireEvent.focus(screen.getByRole("button", { name: prompts[0].text }));

    expect(
      (await screen.findAllByText(prompts[0].reason)).length,
    ).toBeGreaterThan(0);
  });

  it("renders nothing when the set is null", () => {
    mockApi({ data: { status: 200, promptSet: null } });
    const { container } = wrap(
      <SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />,
    );

    expect(screen.queryByText("Try one of these")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("renders nothing when the set has no prompts", () => {
    mockApi({ data: withPrompts([]) });
    wrap(<SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />);

    expect(screen.queryByText("Try one of these")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows a placeholder and no chips while loading", () => {
    mockApi({});
    const { container } = wrap(
      <SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />,
    );

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByText("Try one of these")).toBeNull();
    expect(container.querySelector("[aria-hidden]")).not.toBeNull();
  });

  it("renders nothing when the request fails", () => {
    mockApi({ error: new Error("Internal error") });
    const { container } = wrap(
      <SuggestedPrompts datasourceId="ds_1" project="" {...canRunAll} />,
    );

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(container.textContent).toBe("");
  });

  it("skips the request and renders nothing without a Data Source", () => {
    mockApi({});
    const { container } = wrap(
      <SuggestedPrompts datasourceId="" project="" {...canRunAll} />,
    );

    expect(lastRequest().shouldRun).toBe(false);
    expect(container.textContent).toBe("");
  });
});

describe("EmptyState suggested prompts", () => {
  function setup({
    aiEnabled,
    datasources,
    selected,
    canRunQueries = true,
  }: {
    aiEnabled: boolean;
    datasources: { id: string }[];
    selected: string;
    canRunQueries?: boolean;
  }) {
    vi.mocked(useAISettings).mockReturnValue({
      aiEnabled,
    } as ReturnType<typeof useAISettings>);
    vi.mocked(useUser).mockReturnValue({
      hasCommercialFeature: () => true,
      permissionsUtil: {
        canRunMetricQueries: () => canRunQueries,
        canRunFactQueries: () => canRunQueries,
      },
    } as unknown as ReturnType<typeof useUser>);
    vi.mocked(useDefinitions).mockReturnValue({
      datasources,
      project: "",
    } as unknown as ReturnType<typeof useDefinitions>);
    vi.mocked(useExplorerContext).mockReturnValue({
      draftExploreState: { datasource: selected },
    } as unknown as ReturnType<typeof useExplorerContext>);
    mockApi({ data: withPrompts(prompts) });
    wrap(<EmptyState />);
  }

  it("shows chips when AI is off and chat is disabled", () => {
    setup({
      aiEnabled: false,
      datasources: [{ id: "ds_1" }],
      selected: "ds_1",
    });

    expect(screen.getByTestId("composer")).toHaveAttribute(
      "data-disabled",
      "true",
    );
    expect(chipButtons()).toHaveLength(4);
    expect(lastRequest().path).toContain("datasourceId=ds_1");
  });

  it("shows chips when AI is on", () => {
    setup({ aiEnabled: true, datasources: [{ id: "ds_1" }], selected: "ds_1" });

    expect(chipButtons()).toHaveLength(4);
  });

  it("shows no chips when the organization has no Data Source", () => {
    setup({ aiEnabled: false, datasources: [], selected: "" });

    expect(screen.getByText("Connect a Data Source")).toBeInTheDocument();
    expect(chipButtons()).toHaveLength(0);
  });

  it("shows no chips and makes no request without query rights", () => {
    setup({
      aiEnabled: false,
      datasources: [{ id: "ds_1" }],
      selected: "ds_1",
      canRunQueries: false,
    });

    expect(lastRequest().shouldRun).toBe(false);
    expect(chipButtons()).toHaveLength(0);
  });

  it("skips the request when no Data Source is selected", () => {
    setup({ aiEnabled: false, datasources: [{ id: "ds_1" }], selected: "" });

    expect(lastRequest().shouldRun).toBe(false);
    expect(chipButtons()).toHaveLength(0);
  });
});

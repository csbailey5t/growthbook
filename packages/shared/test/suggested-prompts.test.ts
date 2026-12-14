import fs from "fs";
import path from "path";
import {
  decodeExplorationConfigJson,
  encodeExplorationConfig,
} from "../src/enterprise/product-analytics/utils";
import { explorationConfigValidator } from "../src/validators/product-analytics";
import {
  getSuggestedPromptsResponseValidator,
  suggestedPromptSetValidator,
  suggestedPromptValidator,
} from "../src/validators/suggested-prompts";

function loadFixture(): unknown {
  return JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "fixtures/suggested-prompt-set.sample.json"),
      "utf8",
    ),
  );
}

describe("suggested prompt contracts", () => {
  it("parses the Sample Data prompt set fixture", () => {
    const set = suggestedPromptSetValidator.parse(loadFixture());

    expect(set.datasourceId).toBe("ds_demo-datasource-project");
    expect(set.prompts.length).toBeGreaterThanOrEqual(4);
    expect(set.prompts.length).toBeLessThanOrEqual(6);
  });

  it("gives every fixture prompt a config the explorer URL param accepts", () => {
    const set = suggestedPromptSetValidator.parse(loadFixture());

    for (const prompt of set.prompts) {
      const encoded = encodeExplorationConfig(prompt.explorationConfig);
      const decoded = explorationConfigValidator.parse(
        decodeExplorationConfigJson(encoded),
      );
      expect(decoded).toEqual(prompt.explorationConfig);
    }
  });

  it("rejects a prompt whose config has an extra key", () => {
    const set = suggestedPromptSetValidator.parse(loadFixture());
    const prompt = set.prompts[0];

    const result = suggestedPromptValidator.safeParse({
      ...prompt,
      explorationConfig: {
        ...prompt.explorationConfig,
        globalControlSettings: {},
      },
    });

    expect(result.success).toBe(false);
  });

  it("rejects a prompt whose config is a population dataset", () => {
    const set = suggestedPromptSetValidator.parse(loadFixture());
    const prompt = set.prompts[0];

    const result = suggestedPromptValidator.safeParse({
      ...prompt,
      explorationConfig: {
        ...prompt.explorationConfig,
        type: "population",
        dataset: {
          type: "population",
          values: [
            {
              type: "population",
              name: "Buyers",
              unit: "user_id",
              source: { type: "factTable", factTableId: "ftb_demo-purchases" },
              rowFilters: [],
            },
          ],
        },
      },
    });

    expect(result.success).toBe(false);
  });

  // Metric values are not strict, so a draft metric is dropped, not rejected.
  it("drops a draft metric from a prompt's metric value", () => {
    const set = suggestedPromptSetValidator.parse(loadFixture());
    const prompt = set.prompts[0];

    const result = suggestedPromptValidator.safeParse({
      ...prompt,
      explorationConfig: {
        ...prompt.explorationConfig,
        type: "metric",
        dataset: {
          type: "metric",
          values: [
            {
              type: "metric",
              name: "Draft",
              metricId: "fact_draft",
              unit: "user_id",
              denominatorUnit: null,
              rowFilters: [],
              draftMetric: {},
            },
          ],
        },
      },
    });

    if (!result.success) throw result.error;
    const dataset = result.data.explorationConfig.dataset;
    if (dataset.type !== "metric") throw new Error("Expected a metric dataset");
    expect(dataset.values[0]).not.toHaveProperty("draftMetric");
  });

  it("accepts a response with no prompt set", () => {
    expect(
      getSuggestedPromptsResponseValidator.safeParse({
        status: 200,
        promptSet: null,
      }).success,
    ).toBe(true);
  });
});

import request from "supertest";
import mongoose from "mongoose";
import type {
  ColumnInterface,
  FactMetricInterface,
  FactTableInterface,
} from "shared/types/fact-table";
import type { OrganizationInterface } from "shared/types/organization";
import {
  getSuggestedPromptsResponseValidator,
  suggestedPromptValidator,
  type SuggestedPrompt,
} from "shared/validators";
import { encryptParams } from "back-end/src/services/datasource";
import { getAuthConnection } from "back-end/src/services/auth";
import { orgHasPremiumFeature } from "back-end/src/enterprise/licenseUtil";
import { factTableFactory } from "back-end/test/factories/FactTable.factory";
import { factMetricFactory } from "back-end/test/factories/FactMetric.factory";

// One session middleware for the whole process. app.ts captures it at load,
// and each test picks which member the session belongs to.
jest.mock("back-end/src/services/auth", () => {
  const actual = jest.requireActual<
    typeof import("back-end/src/services/auth")
  >("back-end/src/services/auth");
  const middleware = jest.fn();
  return {
    ...actual,
    getAuthConnection: () => ({ middleware }),
  };
});
import { setupApp } from "./api.setup";

const ORG_ID = "org_suggested_prompts";
const DS = "ds_events";
const DS_PROJ_A = "ds_proj_a";
const DS_EMPTY = "ds_empty";

const ADMIN = { id: "u_admin", email: "admin@example.com" };
// No access by default, read-only on proj_b.
const SCOPED = { id: "u_scoped", email: "scoped@example.com" };

const FT_GLOBAL = "ft_global_events";
const FT_A = "ft_proj_a_events";
const FT_B = "ft_proj_b_events";
const FM_A = "fact_proj_a_revenue";

function topValues(values: string[]): ColumnInterface["topValueCounts"] {
  return values.map((value, i) => ({
    value,
    count: (values.length - i) * 100,
  }));
}

function columns(
  spec: Record<
    string,
    Pick<ColumnInterface, "datatype"> & Partial<ColumnInterface>
  >,
): ColumnInterface[] {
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

// Each table gets its own events and dimension, since the rules engine drops
// prompts that ask the same question.
const VOCAB: Record<string, { events: string[]; dimension: string }> = {
  saas: {
    events: ["signed_up", "project_created", "invite_sent", "upgraded"],
    dimension: "plan",
  },
  alpha: {
    events: ["alpha_opened", "alpha_saved", "alpha_shared"],
    dimension: "alpha_tier",
  },
  beta: {
    events: ["beta_viewed", "beta_added", "beta_bought"],
    dimension: "beta_channel",
  },
  global: {
    events: ["global_login", "global_search", "global_logout"],
    dimension: "global_region",
  },
};

// A gbsynth-like events table: an event name column and a few dimensions,
// each with top values from a column refresh.
function eventsTable(
  id: string,
  vocab: keyof typeof VOCAB,
  datasource: string,
  projects: string[],
  extra: Partial<FactTableInterface> = {},
): FactTableInterface {
  const { events, dimension } = VOCAB[vocab];
  const name = `${vocab} events`;
  return factTableFactory.build({
    id,
    name,
    organization: ORG_ID,
    datasource,
    projects,
    userIdTypes: ["user_id", "anonymous_id"],
    sql: `SELECT * FROM ${id}`,
    columns: columns({
      user_id: { datatype: "string" },
      anonymous_id: { datatype: "string" },
      timestamp: { datatype: "date" },
      event_name: {
        datatype: "string",
        topValueCounts: topValues(events),
      },
      amount: { datatype: "number" },
      [dimension]: {
        datatype: "string",
        topValueCounts: topValues([`${vocab}_1`, `${vocab}_2`, `${vocab}_3`]),
      },
    }),
    ...extra,
  });
}

describe("GET /product-analytics/suggested-prompts", () => {
  const { app, isReady } = setupApp();
  let actorEmail = ADMIN.email;

  function installSessionMiddleware(): void {
    (getAuthConnection().middleware as jest.Mock).mockImplementation(
      (req, _res, next) => {
        req.user = { email: actorEmail, email_verified: true, name: "Member" };
        next();
      },
    );
  }

  async function getAs(
    member: { email: string },
    query: Record<string, string>,
  ) {
    actorEmail = member.email;
    installSessionMiddleware();
    return request(app)
      .get("/product-analytics/suggested-prompts")
      .query(query)
      .set("x-organization", ORG_ID);
  }

  async function insertFactTables(tables: FactTableInterface[]) {
    await mongoose.model("FactTable").create(tables);
  }

  async function insertFactMetrics(metrics: FactMetricInterface[]) {
    await mongoose.connection.collection("factmetrics").insertMany(metrics);
  }

  function factTableIds(prompts: SuggestedPrompt[]): string[] {
    return [...new Set(prompts.flatMap((p) => p.sourceIds.factTableIds))];
  }

  function metricIds(prompts: SuggestedPrompt[]): string[] {
    return [...new Set(prompts.flatMap((p) => p.sourceIds.metricIds))];
  }

  // Every prompt must point at the data source it was asked for.
  function expectValidSet(
    body: unknown,
    expected: { datasourceId: string; project: string },
  ): SuggestedPrompt[] {
    const parsed = getSuggestedPromptsResponseValidator.parse(body);
    expect(parsed.promptSet).not.toBeNull();
    const set = parsed.promptSet!;
    expect(set.datasourceId).toBe(expected.datasourceId);
    expect(set.project).toBe(expected.project);
    expect(set.generator).toEqual({ type: "template", version: 1 });
    expect(set.prompts.length).toBeGreaterThanOrEqual(1);
    expect(set.prompts.length).toBeLessThanOrEqual(6);
    for (const prompt of set.prompts) {
      expect(suggestedPromptValidator.safeParse(prompt).success).toBe(true);
      expect(prompt.origin).toBe("template");
      expect(prompt.explorationConfig.datasource).toBe(expected.datasourceId);
    }
    return set.prompts;
  }

  beforeEach(async () => {
    await isReady;
    actorEmail = ADMIN.email;
    installSessionMiddleware();

    await mongoose.model("User").create(
      [ADMIN, SCOPED].map((member) => ({
        id: member.id,
        email: member.email,
        name: member.id,
        verified: true,
        dateCreated: new Date("2026-01-01"),
      })),
    );

    await mongoose.model("Organization").create({
      id: ORG_ID,
      name: "Suggested Prompts",
      ownerEmail: ADMIN.email,
      url: "",
      dateCreated: new Date("2026-01-01"),
      invites: [],
      settings: {},
      members: [
        {
          id: ADMIN.id,
          role: "admin",
          limitAccessByEnvironment: false,
          environments: [],
        },
        {
          id: SCOPED.id,
          role: "noaccess",
          limitAccessByEnvironment: false,
          environments: [],
          projectRoles: [
            {
              project: "proj_b",
              role: "readonly",
              limitAccessByEnvironment: false,
              environments: [],
            },
          ],
        },
      ],
    });

    const datasource = (id: string, projects: string[]) => ({
      id,
      name: id,
      organization: ORG_ID,
      dateCreated: new Date("2026-01-01"),
      dateUpdated: new Date("2026-01-01"),
      type: "clickhouse",
      params: encryptParams({}),
      projects,
      settings: { schemaFormat: "segment" },
    });
    await mongoose
      .model("DataSource")
      .create([
        datasource(DS, []),
        datasource(DS_PROJ_A, ["proj_a"]),
        datasource(DS_EMPTY, []),
      ]);
  });

  it("returns template prompts built from the data source's Fact Tables", async () => {
    await insertFactTables([
      eventsTable(FT_GLOBAL, "saas", DS, []),
      // Another data source's table must never reach this set.
      eventsTable("ft_other_ds", "beta", DS_EMPTY, []),
      // Archived tables are skipped.
      eventsTable("ft_archived", "alpha", DS, [], {
        archived: true,
      }),
    ]);

    const res = await getAs(ADMIN, { datasourceId: DS });

    expect(res.status).toBe(200);
    const prompts = expectValidSet(res.body, { datasourceId: DS, project: "" });
    expect(factTableIds(prompts)).toEqual([FT_GLOBAL]);
  });

  it("still returns prompts to an org without the ai-suggestions feature", async () => {
    const org = (await mongoose
      .model("Organization")
      .findOne({ id: ORG_ID })
      .lean()) as unknown as OrganizationInterface;
    expect(orgHasPremiumFeature(org, "ai-suggestions")).toBe(false);

    await insertFactTables([eventsTable(FT_GLOBAL, "saas", DS, [])]);

    const res = await getAs(ADMIN, { datasourceId: DS, project: "" });

    expect(res.status).toBe(200);
    expectValidSet(res.body, { datasourceId: DS, project: "" });
  });

  it("leaves out Fact Tables and Fact Metrics the member can't read", async () => {
    await insertFactTables([
      eventsTable(FT_A, "alpha", DS, ["proj_a"]),
      eventsTable(FT_B, "beta", DS, ["proj_b"]),
      eventsTable(FT_GLOBAL, "global", DS, []),
    ]);
    // Readable table, unreadable metric: only the metric's project hides it.
    await insertFactMetrics([
      factMetricFactory.build({
        id: FM_A,
        name: "Alpha Revenue",
        organization: ORG_ID,
        datasource: DS,
        projects: ["proj_a"],
        metricType: "mean",
        numerator: { factTableId: FT_GLOBAL, column: "amount" },
      }),
    ]);

    // An admin sees them, so the scoped member's result is a real exclusion.
    const asAdmin = await getAs(ADMIN, { datasourceId: DS });
    expect(asAdmin.status).toBe(200);
    const adminPrompts = expectValidSet(asAdmin.body, {
      datasourceId: DS,
      project: "",
    });
    expect(factTableIds(adminPrompts)).toContain(FT_A);
    expect(metricIds(adminPrompts)).toContain(FM_A);

    const asScoped = await getAs(SCOPED, { datasourceId: DS });
    expect(asScoped.status).toBe(200);
    const scopedPrompts = expectValidSet(asScoped.body, {
      datasourceId: DS,
      project: "",
    });
    expect(factTableIds(scopedPrompts)).not.toContain(FT_A);
    expect(factTableIds(scopedPrompts)).toContain(FT_B);
    expect(metricIds(scopedPrompts)).not.toContain(FM_A);
    expect(JSON.stringify(asScoped.body)).not.toContain("alpha");
  });

  it("keeps only the requested project's and all-project Fact Tables", async () => {
    await insertFactTables([
      eventsTable(FT_A, "alpha", DS, ["proj_a"]),
      eventsTable(FT_B, "beta", DS, ["proj_b"]),
      eventsTable(FT_GLOBAL, "global", DS, []),
    ]);

    const res = await getAs(ADMIN, { datasourceId: DS, project: "proj_b" });

    expect(res.status).toBe(200);
    const prompts = expectValidSet(res.body, {
      datasourceId: DS,
      project: "proj_b",
    });
    expect(factTableIds(prompts)).not.toContain(FT_A);
    expect(factTableIds(prompts).sort()).toEqual([FT_B, FT_GLOBAL].sort());
  });

  it("returns 404 for an unknown data source", async () => {
    const res = await getAs(ADMIN, { datasourceId: "ds_missing" });

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ message: "Data Source not found" });
  });

  it("returns 404 for a data source the member can't read", async () => {
    await insertFactTables([
      eventsTable("ft_in_proj_a_ds", "alpha", DS_PROJ_A, []),
    ]);

    const res = await getAs(SCOPED, { datasourceId: DS_PROJ_A });

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ message: "Data Source not found" });
  });

  it("returns a null set when the data source has no Fact Tables", async () => {
    await insertFactTables([eventsTable(FT_GLOBAL, "saas", DS, [])]);

    const res = await getAs(ADMIN, { datasourceId: DS_EMPTY });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 200, promptSet: null });
  });

  it("rejects a request without a data source", async () => {
    const res = await getAs(ADMIN, {});

    expect(res.status).toBe(400);
  });
});

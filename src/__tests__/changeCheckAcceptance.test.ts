// Proves docs/acceptance/check-report.mjs against reports the real runChangeCheck produces when the
// workflow token lacks one permission (GitHub answers 403), and that it rejects the defects it exists
// to catch. The script is run as a separate process, exactly as the acceptance workflow runs it.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runChangeCheck, type ChangeCheckReport } from "../changeCheck";

const SCRIPT = join(__dirname, "..", "..", "docs", "acceptance", "check-report.mjs");
const API = "https://api.github.test";
const REPO = "acme/widgets";
const TOKEN = "ghs_" + "T".repeat(36);
const sha = (c: string) => c.repeat(40);

type Route = { match: RegExp; status: number; body?: unknown };
const fetchFrom = (list: Route[]) =>
  (async (url: string) => {
    const route = list.find((r) => r.match.test(url));
    if (!route) throw new Error(`no route: ${url}`);
    return {
      ok: route.status >= 200 && route.status < 300,
      status: route.status,
      headers: { get: () => null },
      json: async () => route.body,
      text: async () => JSON.stringify(route.body ?? { message: "Resource not accessible by integration" }),
    } as unknown as Response;
  }) as unknown as typeof fetch;

const pr = (n: number, mergedAt: string) => ({
  number: n, title: `Change ${n}`, user: { login: "alice", type: "User" }, merged_at: mergedAt, updated_at: mergedAt,
  merge_commit_sha: sha(String(n)), head: { sha: sha("a") }, base: { ref: "main", repo: { default_branch: "main" } },
});
const FORBIDDEN = { message: "Resource not accessible by integration" };

// One repository: #7 approved on its final revision and deployed to production (which requires
// reviewers), #8 merged by its own author with no approval and no deployment.
function routes(missing: "none" | "deployments" | "environments" | "pull-requests"): Route[] {
  const deny = (on: boolean, r: Route): Route => (on ? { match: r.match, status: 403, body: FORBIDDEN } : r);
  return [
    deny(missing === "pull-requests", { match: /\/pulls\?state=closed/, status: 200, body: [pr(8, "2026-11-06T12:00:00Z"), pr(7, "2026-11-05T12:00:00Z")] }),
    deny(missing === "pull-requests", { match: /\/pulls\/7\/reviews\?/, status: 200, body: [{ user: { login: "bob", type: "User" }, state: "APPROVED", commit_id: sha("a"), submitted_at: "2026-11-05T11:00:00Z" }] }),
    deny(missing === "pull-requests", { match: /\/pulls\/8\/reviews\?/, status: 200, body: [] }),
    deny(missing === "pull-requests", { match: /\/pulls\/7$/, status: 200, body: { number: 7, merged_by: { login: "bob", type: "User" } } }),
    deny(missing === "pull-requests", { match: /\/pulls\/8$/, status: 200, body: { number: 8, merged_by: { login: "alice", type: "User" } } }),
    deny(missing === "deployments", { match: new RegExp(`/deployments\\?sha=${sha("7")}&`), status: 200, body: [{ id: 501, sha: sha("7"), environment: "production", production_environment: true, created_at: "2026-11-05T13:30:00Z", creator: { login: "github-actions[bot]", type: "Bot" } }] }),
    deny(missing === "deployments", { match: new RegExp(`/deployments\\?sha=${sha("8")}&`), status: 200, body: [] }),
    deny(missing === "deployments", { match: /\/deployments\/501\/statuses\?/, status: 200, body: [{ id: 9, state: "success", created_at: "2026-11-05T13:35:00Z" }] }),
    deny(missing === "environments", { match: /\/environments\?per_page=100$/, status: 200, body: { total_count: 1, environments: [{ name: "production", protection_rules: [{ id: 2, type: "required_reviewers", prevent_self_review: true, reviewers: [{ type: "User", reviewer: { login: "release-lead" } }] }], deployment_branch_policy: null }] } }),
  ];
}

const report = (missing: Parameters<typeof routes>[0]): Promise<ChangeCheckReport> =>
  runChangeCheck({ repository: REPO, token: TOKEN, apiBase: API, serverUrl: "https://github.test", count: 10, fetchImpl: fetchFrom(routes(missing)), now: () => new Date("2026-11-10T00:00:00Z") });

function runScript(scenario: string, raw: string, summary: string) {
  const out = spawnSync(process.execPath, [SCRIPT, scenario], {
    env: { PATH: process.env.PATH ?? "", REPORT: raw, SUMMARY: summary, TOKEN, GITHUB_REPOSITORY: REPO },
    encoding: "utf8",
  });
  return { code: out.status, text: out.stdout + out.stderr };
}
const run = (scenario: string, r: ChangeCheckReport) => runScript(scenario, JSON.stringify(r), r.summary);

describe("acceptance check against real Change Check reports", () => {
  it("passes each scenario on the report that scenario's permissions produce", async () => {
    for (const [scenario, missing] of [["full", "none"], ["no-deployments", "deployments"], ["no-environments", "environments"], ["no-pull-requests", "pull-requests"]] as const) {
      const result = run(scenario, await report(missing));
      expect(result.text, scenario).toMatch(/: PASS/);
      expect(result.code, scenario).toBe(0);
    }
  });

  it("never prints the token, even when the report leaks it", async () => {
    const r = await report("none");
    r.merges[0].title = `leaked ${TOKEN}`;
    const result = run("full", r);
    expect(result.code).toBe(1);
    expect(result.text).toMatch(/contains the workflow token/);
    expect(result.text).not.toContain(TOKEN);
  });

  // Each mutation is a defect the acceptance run exists to catch; every one must fail.
  it("fails each defect it exists to catch", async () => {
    const full = await report("none");
    const cases: Array<{ label: string; scenario: string; raw: string; summary: string; re: RegExp }> = [];
    const add = (label: string, scenario: string, r: ChangeCheckReport, re: RegExp) => { cases.push({ label, scenario, raw: JSON.stringify(r), summary: r.summary, re }); };
    // A readable report presented for a missing-permission scenario: the 403 was not surfaced.
    add("no-deployments on a readable report", "no-deployments", full, /no part of the report says deployments are unknown/);
    add("no-environments on a readable report", "no-environments", full, /no part of the report says environment rules are unknown/);
    add("no-pull-requests on a readable report", "no-pull-requests", full, /no part of the report says pull requests are unknown/);
    // Unreadable deployments reported as "none recorded".
    const lying = await report("deployments");
    lying.merges.forEach((m) => { m.deployments.status = "none_recorded"; });
    add("unknown deployments claimed as none", "no-deployments", lying, /say "no deployment recorded" instead of unknown/);
    // A permission still missing in the full scenario.
    add("full with a 403", "full", await report("deployments"), /were still unreadable/);
    // Undocumented data and content bodies.
    add("extra top-level field", "full", { ...full, extra: 1 } as unknown as ChangeCheckReport, /undocumented top-level fields: extra/);
    const withBody = JSON.parse(JSON.stringify(full));
    withBody.merges[0].body = "the pull request description";
    add("a body field", "full", withBody, /carries a "body" field/);
    add("an AtlaSent key", "full", { ...full, summary: "ask_live_ABCDEFGHIJKL" }, /looks like an AtlaSent API key/);
    for (const { label, scenario, raw, summary, re } of cases) {
      const result = runScript(scenario, raw, summary);
      expect(result.code, label).toBe(1);
      expect(result.text, label).toMatch(re);
    }
    // Summary output that doesn't match the report.
    expect(runScript("full", JSON.stringify(full), "something else").text).toMatch(/differs from the report's summary/);
  });

  it("is inconclusive, not passing, when the repository has nothing to read", async () => {
    const empty = await runChangeCheck({ repository: REPO, token: TOKEN, apiBase: API, serverUrl: "https://github.test", count: 10,
      fetchImpl: fetchFrom([{ match: /\/pulls\?state=closed/, status: 200, body: [] }]), now: () => new Date("2026-11-10T00:00:00Z") });
    const result = run("full", empty);
    expect(result.code).toBe(2);
    expect(result.text).toMatch(/INCONCLUSIVE/);
  });
});

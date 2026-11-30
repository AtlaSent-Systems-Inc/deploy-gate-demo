#!/usr/bin/env node
// Checks one Change Check run during private-repository acceptance.
// Copy this file to .github/acceptance/check-report.mjs in the private test repository,
// next to the workflow in docs/acceptance/change-check-private-repo.yml.
//
// Usage: node check-report.mjs <scenario>
//   scenario: full | no-deployments | no-environments | no-pull-requests
// Reads (from the environment, never from arguments, so nothing lands in the process list):
//   REPORT   the step's change-check-report output (JSON)
//   SUMMARY  the step's change-check-summary output
//   TOKEN    the token the step used; only ever compared, never printed
//   GITHUB_REPOSITORY  owner/name of the repository the run is in
// Exit codes: 0 pass, 1 fail, 2 inconclusive (the repository lacks what the scenario needs).
// No dependencies: it runs on the runner's own Node.

const VERSION = "atlasent.action.change-check.v1";
const TOP_LEVEL = ["version", "repository", "repository_url", "default_branch", "requested_count", "generated_at", "limited", "summary",
  "merges", "counts", "environments", "attention", "unknowns", "remedies", "cannot_see"];
// Text that must never appear in a report: credentials, or content the mode has no reason to read.
const FORBIDDEN = [
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/, "a GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/, "a fine-grained GitHub token"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\b(?:authorization|bearer)\b\s*[:=]/i, "an Authorization header"],
  [/\bask_(?:live|test)_[A-Za-z0-9]{8,}/, "an AtlaSent API key"],
];
const BODY_KEYS = new Set(["body", "body_text", "body_html", "patch", "diff", "payload", "content"]);

export function checkReport({ scenario, report: raw, summary, token, repository }) {
  const fails = [], notes = [];
  let inconclusive = null;
  const fail = (m) => fails.push(m);
  let r;
  try { r = JSON.parse(raw || ""); } catch { return { result: "fail", fails: ["The change-check-report output is missing or isn't JSON."], notes }; }

  // Shape and identity
  if (r.version !== VERSION) fail(`Report version is ${JSON.stringify(r.version)}, expected ${VERSION}.`);
  const extra = Object.keys(r).filter((k) => !TOP_LEVEL.includes(k));
  if (extra.length) fail(`Report has undocumented top-level fields: ${extra.join(", ")}.`);
  if (repository && r.repository !== repository) fail(`Report names ${r.repository}, but the run is in ${repository}.`);
  if (!summary || summary !== r.summary) fail("change-check-summary is empty or differs from the report's summary.");

  // Privacy: no credential, no token, no content bodies anywhere in the report
  if (token && raw.includes(token)) fail("The report contains the workflow token.");
  for (const [re, what] of FORBIDDEN) if (re.test(raw)) fail(`The report contains text that looks like ${what}.`);
  const walk = (v, path) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (BODY_KEYS.has(k)) fail(`The report carries a "${k}" field at ${path}.${k}.`); walk(x, `${path}.${k}`); }
  };
  walk(r, "report");
  for (const m of Array.isArray(r.merges) ? r.merges : []) if (typeof m.title === "string" && m.title.length > 200) fail(`Merge #${m.number}'s title is longer than 200 characters.`);

  const unknowns = Array.isArray(r.unknowns) ? r.unknowns : [];
  const merges = Array.isArray(r.merges) ? r.merges : [];
  const byPermission = (p) => unknowns.filter((u) => u && u.likely_missing_permission === p);
  const permissionUnknowns = unknowns.filter((u) => u && u.likely_missing_permission);

  if (scenario === "full") {
    if (permissionUnknowns.length) fail(`With all four permissions, ${permissionUnknowns.length} part(s) were still unreadable: ${[...new Set(permissionUnknowns.map((u) => `${u.scope} (HTTP ${u.http_status}, ${u.likely_missing_permission})`))].join("; ")}.`);
    if (!merges.length) inconclusive = "The report has no merges. The test repository needs pull requests merged into its default branch.";
    else notes.push(`${merges.length} merge(s) read, ${r.counts?.deployments_recorded ?? 0} with a GitHub deployment.`);
  } else if (scenario === "no-deployments") {
    if (!byPermission("deployments: read").length) {
      if (!merges.some((m) => m.merge_commit_sha)) inconclusive = "No merge with a merge commit was read, so deployments were never requested.";
      else fail('Without deployments: read, no part of the report says deployments are unknown with "deployments: read" likely missing.');
    }
    const claimed = merges.filter((m) => m.deployments && m.deployments.status === "none_recorded");
    if (claimed.length) fail(`Without deployments: read, ${claimed.length} merge(s) say "no deployment recorded" instead of unknown.`);
  } else if (scenario === "no-environments") {
    const reached = merges.some((m) => Array.isArray(m.reached_environments) && m.reached_environments.length);
    if (!reached) inconclusive = "No merge reached an environment, so environment rules were never requested. Deploy one merge commit through an environment first.";
    else if (!byPermission("actions: read").length) fail('Without actions: read, no part of the report says environment rules are unknown with "actions: read" likely missing.');
    const asserted = (Array.isArray(r.environments) ? r.environments : []).filter((e) => e && (e.status !== "unknown" || e.requires_approval !== null));
    if (asserted.length) fail(`Without actions: read, ${asserted.length} environment(s) are still reported as configured or not, or as requiring approval or not, instead of unknown.`);
  } else if (scenario === "no-pull-requests") {
    if (!byPermission("pull-requests: read").length) fail('Without pull-requests: read, no part of the report says pull requests are unknown with "pull-requests: read" likely missing.');
    const judged = (r.counts?.approved_final ?? 0) + (r.counts?.approved_earlier ?? 0) + (r.counts?.no_approval ?? 0);
    if (judged) fail(`Without pull-requests: read, ${judged} merge(s) were still judged approved or unapproved.`);
  } else {
    return { result: "fail", fails: [`Unknown scenario ${JSON.stringify(scenario)}.`], notes };
  }

  return { result: fails.length ? "fail" : inconclusive ? "inconclusive" : "pass", fails, notes: inconclusive ? [...notes, inconclusive] : notes };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const scenario = process.argv[2];
  const out = checkReport({ scenario, report: process.env.REPORT, summary: process.env.SUMMARY, token: process.env.TOKEN, repository: process.env.GITHUB_REPOSITORY });
  console.log(`Change Check acceptance, scenario "${scenario}": ${out.result.toUpperCase()}`);
  for (const f of out.fails) console.log(`  FAIL ${f}`);
  for (const n of out.notes) console.log(`  note ${n}`);
  process.exit(out.result === "pass" ? 0 : out.result === "inconclusive" ? 2 : 1);
}

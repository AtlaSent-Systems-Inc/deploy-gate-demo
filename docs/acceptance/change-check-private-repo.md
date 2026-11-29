# Change Check: private-repository acceptance

Change Check (`change-check: "true"`, added in #224) has been tested only with a mocked GitHub API. Before any release includes it, run it once from a workflow in a real **private** repository and record the result here. This page says how, what each part proves, and what a person still has to look at.

It releases nothing and changes nothing in the test repository: every job's token is read-only.

## What this proves

1. **Token permissions.** With the four documented permissions, everything is readable. With any one removed, that part of the report says **unknown**, with the HTTP status and the permission likely missing. It never turns into "no deployments" or "no approval".
2. **Output privacy.** The report and the job summary carry only what the README lists: pull request numbers, titles (at most 200 characters), logins, merge times, environment names, deployment states and today's environment rules. No token, credential, pull request description, review text, code or deployment payload.
3. **Nothing leaves GitHub.** The token goes only to `GITHUB_API_URL`, and the run uses no AtlaSent key.

Point 3 rests on the code (`src/changeCheck.ts` sends requests only to `GITHUB_API_URL`) and on the run having no `ATLASENT_*` secret. The workflow can't observe network traffic; see [Optional: watch the network](#optional-watch-the-network).

## 1. Set up a private test repository

Use a private repository with nothing sensitive in its pull request titles. Every title read appears in the job summary. It needs:

- **At least two pull requests merged into the default branch:**
  - one approved by someone other than its author, on its final revision;
  - one merged without that, either with no approval or with an approval only on an earlier revision.
- **One GitHub deployment of a merge commit.** A job with `environment: production` that runs on a push to the default branch creates one automatically. Merge one pull request after adding it.
- **Required reviewers on `production`, if your plan allows them on private repositories.** If it doesn't, the report should say production doesn't require an approval to deploy, which is also a valid result.

Without merges, job 1 is **inconclusive**. Without a deployment, job 3 is inconclusive.

## 2. Add the two files

| Copy | To, in the test repository |
|---|---|
| `docs/acceptance/change-check-private-repo.yml` | `.github/workflows/change-check-acceptance.yml` |
| `docs/acceptance/check-report.mjs` | `.github/acceptance/check-report.mjs` |

The workflow pins this action to commit `826a1d7b2617ce3aaa3ef918c33664fb6a77ec86`, the merge of #224. It doesn't use `@v1`, because no release includes Change Check yet.

## 3. Run it

From the test repository's **Actions** tab, run **Change Check acceptance** (count 10 is fine). It runs four jobs:

| Job | Token permissions | Passes when |
|---|---|---|
| 1. All four permissions | `contents`, `pull-requests`, `deployments`, `actions`: read | Nothing is unknown because of a permission, and the merges were read |
| 2. Without `deployments: read` | the other three | Deployments are **unknown** with `deployments: read` named, and no merge says "no deployment recorded" |
| 3. Without `actions: read` | the other three | Environment rules are **unknown** with `actions: read` named, and no environment is described as requiring an approval or not |
| 4. Without `pull-requests: read` | the other three | Pull requests are **unknown** with `pull-requests: read` named, and no merge is judged approved or unapproved |

Every job also fails if the report:
- contains the token, or anything shaped like a GitHub token, a private key, an Authorization header or an AtlaSent key;
- has a field outside the documented report shape, or a `body`, `patch`, `diff`, `payload` or `content` field anywhere;
- has a `change-check-summary` that differs from the report's own summary.

The script never prints the token. A job marked with a warning annotation was **inconclusive**: the repository lacked what that check needs (see step 1).

`src/__tests__/changeCheckAcceptance.test.ts` checks `check-report.mjs` itself in this repository's CI. It runs the script on reports the real `runChangeCheck` produces when GitHub answers 403, and on nine broken reports, each of which must fail. It also checks that the script never echoes a leaked token.

## 4. Check by eye

The script checks the report's structure. A person checks what it says.

- [ ] **"Set up job" log of each job:** the **GITHUB_TOKEN Permissions** list matches the table above, and nothing is `write`.
- [ ] **Job summary of job 1:**
  - [ ] It opens with one plain sentence, then the merges table.
  - [ ] Each row's approval, merged-by and deployment match what you know about that pull request.
  - [ ] It shows only titles, numbers, logins, times, environment names and states.
  - [ ] It shows no description, review comment, code or secret.
- [ ] **Job summaries of jobs 2 to 4:** the missing part reads as **unknown** and names the permission. Nothing reads as "none" or "not approved" because of the missing permission.
- [ ] **No other output.** The run uploaded no artifacts and posted no comment or check on any pull request. With read-only tokens it can't.
- [ ] **No AtlaSent secret.** The run used no `ATLASENT_API_KEY` or other AtlaSent secret, and nothing in the logs mentions an AtlaSent host.

Anyone with read access to the private repository's Actions can see these summaries and logs. That is the same audience that can already see its pull requests. They are kept for the repository's log retention period.

## Optional: watch the network

To observe, not just infer, that requests go only to `api.github.com`, add an egress monitor in audit mode as the first step of job 1, for example `step-security/harden-runner` with `egress-policy: audit`, and review its report. That's a third-party action, so adding it is a separate decision.

## Optional: a fine-grained token

To check `change-check-token`, run job 1 once more with `change-check-token: ${{ secrets.CHANGE_CHECK_TOKEN }}`. Use a fine-grained token with read access to Pull requests, Deployments and Actions on the test repository only, and expect the same result as with the workflow token. Store the token only as a repository secret; never paste it into a workflow file, issue or chat.

## 5. Record the result

Add a row below with a link to the run, then decide on a release separately. Only a listed dispatcher can push a version tag; see `RELEASING.md`.

| Date | Run | Job 1 | Job 2 | Job 3 | Job 4 | Checked by eye by | Notes |
|---|---|---|---|---|---|---|---|
| 2026-11-29 | [46304444865](https://github.com/AtlaSent/atlasent-control-plane/actions/runs/46304444865), atlasent-control-plane (private), branch `claude/v3-console-design-db97d9`, count 30 | Pass | Pass | Pass | Pass | Pending (Betty) | See below |
| 2026-11-29 | [46304658140](https://github.com/AtlaSent/atlasent-console/actions/runs/46304658140), atlasent-console (private), branch `claude/v3-console-design-db97d9`, count 30 | Pass | Pass | Pass | Pass | Pending (Betty) | See below |

What the two runs show, read from their logs by Claude on 2026-11-29 (a person still checks the job summaries, section 4):

- **All eight jobs passed, none inconclusive.** No job emitted the inconclusive warning.
- **Token permissions.** Each job's "Set up job" log lists exactly the permissions in the table in section 3, every one `read`, plus `Metadata: read`, which GitHub always grants.
- **Unknown, not none.** Without `deployments: read`, all 30 merges in atlasent-console read as deployment unknown and the summary says deploys "could not be read (HTTP 403)". Without `actions: read`, environment rules are unknown with HTTP 403. Without `pull-requests: read`, nothing was judged.
- **No AtlaSent secret, host or artifact.** No log mentions an AtlaSent key or host, and neither run uploaded an artifact.
- **Real deployments were read.** atlasent-control-plane: 12 deployments, 8 merges reached `artifact-publish` or `aws-terraform-apply`. atlasent-console: 9 merges reached `atlasent-console / production` or `atlasent-console-staging / production`.

Not covered by these runs, so still covered only by the mocked tests:

- **An approved merge.** All 60 merges read had no approval on the code that merged, and each was merged by its author. The approved and approved-on-an-earlier-revision paths were not exercised on real data.
- **A production environment.** Neither repository has a deployment GitHub marks as production (`production_environment`). Railway names its environments `<project> / production` without setting that flag, so those deploys are listed by name but not counted as production. Whether to also treat such names as production is a separate product decision.

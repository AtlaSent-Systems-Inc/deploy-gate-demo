# Migrating to v1

This guide covers changes when upgrading to `atlasent-action@v1`.

## Breaking Changes from Pre-release

### Credentials moved from `with:` inputs to `env:`

Pre-release builds accepted the API key as a `with:` input. `action.yml`
does not declare any `api_key` / `atlasent_api_key` / `anon_key` input —
credentials are read from environment variables instead, so they use
GitHub's secret-masking on every log line:

| Old (`with:` input) | New (`env:` var) | Notes |
|-----|-----|-------|
| `api_key` | `ATLASENT_API_KEY` | Required on every mode |
| — | `ATLASENT_BASE_URL` | Optional on the hosted service, where it defaults to `https://api.atlasent.io/functions/v1`. Set it for a self-hosted or dedicated runtime, e.g. `https://<ref>.supabase.co/functions/v1` |

There is no `anon_key` / `atlasent_anon_key` input or env var in the current action.

### Input renames

| Old | New | Notes |
|-----|-----|-------|
| `action_type` | `action` | Shortened |

### Output additions

v1 adds these outputs (see `action.yml` for the full list):
- `permit-token`: pass to a later `verify-permit: 'true'` step to re-verify and consume it at the execution boundary
- `verified`: `"true"` only when `decision=allow` AND the permit was verified — gate on this, not `decision`
- `audit-hash`: tamper-evident audit hash, when the API returns one

## Upgrade Example

**Before (pre-release):**
```yaml
- uses: atlasent-systems-inc/atlasent-action@v0
  with:
    api_key: ${{ secrets.ATLASENT_API_KEY }}
    action_type: deploy
```

**After (v1):**
```yaml
- name: Gate with AtlaSent
  id: gate
  uses: AtlaSent/atlasent-action@v1
  env:
    ATLASENT_API_KEY: ${{ secrets.ATLASENT_API_KEY }}
  with:
    action: production.deploy
    environment: production

- name: Deploy
  if: steps.gate.outputs.verified == 'true'   # gate on verified, not decision
  run: ./scripts/deploy.sh
```

In the default `enforce` mode the gate step evaluates, verifies and consumes
the permit, so the deploy step only needs to check `verified`. When the gate
and the protected step are not adjacent (for example, in different jobs), run
the gate with `mode: evaluate-only` and consume the permit with a separate
`verify-permit: 'true'` step immediately before the protected step. That step
repeats the same `action`, `environment` and `target-id`, and for
`production.deploy` it also passes the gate's `execution-hash`. The full
pattern is in the README's
[Stronger execution-boundary pattern](../README.md#stronger-execution-boundary-pattern).

There is no `action: verify` mode, `permit_id` input, or `outcome:` input —
`verify-permit` is a separate boolean input (see above), and the permit
identifier is passed via `permit-token`, not `permit_id`.

## New: Verify Step

v1 introduces an optional `verify-permit: 'true'` mode that verifies (and
consumes) a permit issued by an earlier `mode: evaluate-only` gate step, at
the execution boundary. Run it immediately before the protected step, never
after it, and gate the protected step on its `verified` output. A permit the
gate step already consumed in `enforce` mode cannot be verified again; it is
refused with `PERMIT_ALREADY_USED`.

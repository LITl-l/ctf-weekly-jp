# ADR-0009: Leave the CONFIG KV namespace id out of the config

- Status: Proposed
- Date: 2026-12-22

## Context

`cloudflare.config.ts` carried `id: "REPLACE_WITH_YOUR_KV_NAMESPACE_ID"` for the
`CONFIG` binding. The real id was pasted in locally and never committed, so any
branch switch or fresh clone brought the placeholder back, and `cf deploy`
failed with `[10042] KV namespace ... is not valid`.

Committing the real id fixes that but ties the repository to one account's
namespace, which the owner wants to avoid.

## Decision

Declare the binding with no id: `CONFIG: bindings.kv()`.

`cf deploy` hands deployment to Wrangler with resource provisioning on (cf's
`--provision` defaults to true). Read from Wrangler 4.173's `provisionBindings`:
for a KV binding without an id it first fetches the deployed Worker's settings,
and if a KV binding with the same name already exists there it **inherits**
that namespace. Only when there is none (the very first deploy) does it create
one, named after the Worker and binding.

## Consequences

- The id never needs to be written down, so nothing can revert it.
- A first deploy creates the namespace itself; the manual `kv namespaces create`
  step is gone from the README.
- If the Worker is deleted, or deployed once without `CONFIG`, the next deploy
  creates a new, empty namespace. Config and `/ctf links` edits would then reset
  to defaults; the old namespace still exists and could be rebound by id.
- `cf deploy --no-provision` must not be used, since nothing would bind `CONFIG`.

## Rejected alternatives

- **Commit the real id** — works, but hardcodes one account's resource.
- **Read the id from an environment variable or `.env`** — moves the same file
  that can be forgotten to a new place; a new machine still fails until it is set.

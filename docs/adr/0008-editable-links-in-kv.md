# ADR-0008: Keep the `/ctf links` list editable in KV, admins only

- Status: Proposed
- Date: 2026-12-22

## Context

`/ctf links` shows a curated list of useful CTF sites. The first version kept
the list only in `src/links.ts`, so adding a site meant a code change and a
deploy. The server owner asked to add and remove sites from Discord.

ADR-0005 says the default is "KV, one key". That decision was about not
building per-guild storage; this adds a second fixed key, not a partition.

## Decision

- Edits from Discord are stored in the existing `CONFIG` namespace under the
  key `links`, as `{ [categoryId]: LinkSite[] }`. No new binding is needed.
- `LINK_CATEGORIES` in `src/links.ts` stays the source of categories (ids,
  labels, order) and the default sites. A category with no stored entry uses its
  defaults, so a category added in code appears without a migration.
- Categories are not editable from Discord. Their ids are slash-command choices,
  which only change on `npm run register`.
- `add`, `remove` and `reset` require Manage Server or Administrator. Discord can
  only gate a whole top-level command by permission, not a subcommand, so the
  Worker checks `member.permissions` on the interaction itself.
- Stored data is validated on read like `config`: an invalid site is dropped, not
  the whole list. `addSite` refuses anything that would exceed Discord's embed
  limits, so an edit can never make `/ctf links show` fail.

## Consequences

- Writes are a handful per month at most, well inside the free-tier KV limit.
- Concurrent edits are last-write-wins. With one small group editing rarely, this
  is accepted rather than adding coordination.
- `/ctf links` became a subcommand group (`show`, `add`, `remove`, `reset`), so
  showing the list is `/ctf links show`.

## Rejected alternatives

- **Moving the whole list into KV and deleting the defaults** — a fresh deploy or
  a lost key would show nothing, and categories would still need code.
- **Letting anyone edit** — the list is shared by the whole server and easy to
  vandalise.
- **A separate top-level admin command with `default_member_permissions`** —
  splits one feature across two commands for a check that is three lines here.

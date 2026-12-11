# Aspen CRM AI

The **agent-knowledge layer for an Aspen instance's hosted MCP server**: the skills that
teach Claude (and Codex) to work a live CRM well through it. The server carries four
generic tools over the instance's REST API — `summarize_api`, `search_api_operations`,
`execute_read_only_api_request`, `execute_api_request` — and sends no orientation of its own. This plugin adds the rest: the
namespace grammar, AQL, the describe-before-write and read-back loop, layout visibility,
bulk and delete procedures, files and contact merges.

Records lane only — **no metadata authoring, no deploy**. Changing the model is the
[aspen-code](https://github.com/aspen-crm/aspen-code) plugin's lane.

It replaces `aspen-cowork` and the runtime MCP (`.mcpb`), both retired.

**Platform release.** 0.2.0 teaches Aspen **26.4.2**'s API: describe bodies without
`filter_inactive`, `max_results` in paged request bodies, reads that answer their data
directly with `has_more`, `outcome` on every execute result, time-zoned `TODAY`, the AQL date
functions, and contact statuses. An instance on 26.4.1 refuses several of those requests; use
0.1.x there.

## Install

Two pieces: the **connector** (the instance's hosted MCP server, signed in as you) and **this
plugin** (the know-how). The plugin carries no server wiring — the server's address is
different for every instance — so each host adds the connector once, by URL:

```
https://<host>/<domain>/<instance>/mcp
```

That is the instance URL you use day to day, with `/mcp` on the end. Signing in is the
instance's own OAuth; there is no API key to create or paste.

| Host | Connector | Plugin |
|---|---|---|
| Claude and Cowork (desktop or web) | **Settings → Connectors → Add custom connector**, paste the URL, **Connect**, sign in to Aspen | Cowork: **Customize → Plugins → Upload**, the [plugin zip](https://github.com/aspen-crm/aspen-tools/releases/download/aspencrm-ai-latest/aspencrm-ai-plugin.zip) |
| Claude Code | `claude mcp add --transport http aspen <URL>`, then `/mcp` to sign in — or nothing, if the connector is already on the claude.ai account you sign in with | `/plugin marketplace add aspen-crm/aspen-tools`, then `/plugin install aspencrm-ai@aspen` |
| Codex | `codex mcp add aspen --url <URL>`, then `codex mcp login aspen` | `codex plugin marketplace add aspen-crm/aspen-tools`, then `codex plugin add aspencrm-ai@aspen` |

[docs/mcp-quickstart.md](../../../docs/mcp-quickstart.md) is the short version;
[docs/installing-for-cowork.md](../../../docs/installing-for-cowork.md) is the end-to-end
guide for Claude and Cowork users.

Start a new conversation after adding either piece: a conversation's tools and skills are
fixed when it starts.

**What the client must support.** The server speaks MCP protocol revisions 2026-07-28 and
2025-11-25, and refuses requests on older protocol revisions. It asks nobody before a write: `execute_api_request` runs any
operation at once, and it is annotated destructive, so a host that honors annotations asks
before each call. **Keep that tool on "ask" in the connector's permissions** — or switch it
off where the connector should only read. `execute_read_only_api_request` runs only `safe`
operations and is annotated read-only.

## What's inside

| Skill | What it does |
|---|---|
| `using-aspencrm-ai` | The router, plus what the server doesn't send: which execute tool to call and how to read its result, the namespace grammar, string values, the yes before every write, identity. |
| `explore` | The Describe API: the object catalog, an object's fields and constraints, record types, layouts (which fields the page shows), list views, tabs, picklists, `describe/me`. |
| `records` | Reads as AQL (list, get, search, related, activity, history) and writes through `/data/{object}` — create, update, bulk update up to 100 rows, delete — with the describe → show → write → read-back loop and the layout-visibility check. |
| `query-report` | AQL by hand: filters, joins (dot-walks and explicit parent-to-child joins), `ROWCOUNT`, `GROUP BY`/`HAVING` aggregates, date buckets and durations, fiscal periods, paging. |
| `files` | Upload a small file (`/data/files`), set a record's file field, read a file back; `attachment_p` for records with no file field. |
| `contact-merge` | Find duplicates, merge or unmerge `contact_p` pairs, and inactivate, reactivate or remove a contact — all through the platform's own endpoints. |
| `bulk-data` | Jobs past one request: more than 100 rows, creates at scale, deletes across a set, file-driven loads — in confirmed chunks, verified. |
| `schema-explorer` | A read-only sweep across many objects that returns a compact map. Also shipped as a subagent for Claude hosts. |

## Design notes

- **The server is not a gate.** It runs any request that reaches `execute_api_request`.
  The skills get an explicit yes in the conversation before every write, and read through
  `execute_read_only_api_request` so the host's prompt only ever means a change. The host's
  tool permission is the only gate the model cannot talk past — keep it on "ask".
- **Bulk updates and deletes are in.** One request takes up to 100 rows with one yes;
  `bulk-data` chunks larger jobs. Deletes are permanent and always confirmed in words first.
- **App URLs.** The hosted server returns no link fields in API responses, so the skills derive
  `<instance_url>` from the MCP connector URL (strip `/mcp`) and use Aspen's exact
  `/ui/objects/<object_name>[/<id_p>]` routes alongside the object label, display value and
  `id_p`.
- **No hooks, no scripts, no server wiring.** Credentials live in the host's connector and
  every write goes through one tool the host already gates; a hook would reach only Claude
  Code, and the plugin has to hold in Cowork and Codex too.
- **The server's version is the instance's.** The operations come from the platform build each
  instance runs, not from a release here. The skills read `summarize_api` and
  `search_api_operations` when a path or body is in doubt, rather than trusting a copy.

## Layout

```
.claude-plugin/plugin.json        # Claude manifest (name: aspencrm-ai)
.codex-plugin/plugin.json         # Codex manifest — skills only
agents/schema-explorer.md         # subagent wrapper for Claude hosts
skills/<name>/SKILL.md            # the eight skills above
test/                             # manifest limits, packaging, and the skills' API paths
```

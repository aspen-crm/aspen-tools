---
name: using-aspencrm-ai
description: Use when starting any task involving a customer's Aspen CRM through the instance's hosted MCP (tools summarize_api, search_api_operations, execute_read_only_api_request, execute_api_request) — opening or linking an Aspen page/URL, finding or searching contacts/accounts/opportunities/leads/cases or custom objects, asking how Aspen models objects or activity, viewing, reporting on, creating, updating, bulk-updating, deleting or cleaning up records, attaching files, or merging/removing contacts. Routes each moment to the right skill and carries the platform grammar, URL routes, search rules, identity and confirmation gates the server does not send. No metadata authoring or deployment.
---

# Using Aspen CRM (hosted MCP)

You are working a customer's live **Aspen** CRM through the instance's **hosted MCP server**.
It exposes four tools; the host puts its own prefix in front of them:

| Tool | What it gives you |
|---|---|
| `summarize_api` | Every REST operation the server will run, by tag (`CRM`, `Data`, `Describe`), each with `safe: true/false`. Start here when you need a path. |
| `search_api_operations` | The operations matching plain words (`"update records"`), best first, plus one OpenAPI document defining exactly those — their request body schemas. `tag` narrows it; `limit` is 1–10, default 3. |
| `execute_read_only_api_request` | Runs **one** `safe` operation as the signed-in user — every describe, query, count and search. It refuses anything else. |
| `execute_api_request` | Runs **one** operation of any kind as the signed-in user. The only tool that changes data. |

Everything you can see is already permission-scoped to that user. There is **no metadata
authoring, custom code/UI, deploy or promote here** — changing the model, triggers, custom pages
or layouts is the `aspen-code` plugin's lane.

## The rule

Route each moment through the right skill below **before** acting, and announce it: "Using
[skill] to [purpose]." The **instance is the single source of truth**: every object, field and
picklist value comes from a describe call, never from a guess.

## Calling the execute tools

```
execute_read_only_api_request  method="POST"  path="/api/v24.3/data/query"
                               body={"query": "SELECT id_p, name_p FROM account_p ORDER BY name_p LIMIT 10"}
```

The two take the same arguments and return the same result.

- **Read with `execute_read_only_api_request`.** Every operation `summarize_api` marks
  `safe: true` goes through it — it changes nothing, so the host can run it without asking.
  It refuses a write ("…is not safe, so execute_read_only_api_request does not run it").
- **Write with `execute_api_request`**, and only after the user's yes (below). Never send a
  read through it.
- Only operations `summarize_api` lists run; a path matching none is refused (account/auth, devtools, downloads and customer custom Web APIs are not served).
- `path` is concrete and starts at the API root. `/api/v24.3` is the root these skills use;
  if the instance refuses a path, take the root from `summarize_api` and use that.
- `body` is a JSON value for a JSON operation, a string for `text/*` or XML, and a base64 string
  for anything binary (the `files` skill). `content_type` defaults to JSON when the operation
  takes JSON; on `*/*` uploads you must name it.
- `headers` carries only header parameters the operation declares (`Aspen-Filename` on an
  upload). `query` carries query-string parameters.
- **Unsure of a body?** `search_api_operations` and read its schema. Request bodies are
  `additionalProperties: false` throughout, so an invented key is a rejection, not a no-op.

## Reading the result

The result is `{status, outcome, items, request_id, headers, body, truncated}`.

- **`outcome` is the verdict** — route on it first:
  - `succeeded` — the call did what it asked (HTTP 2xx).
  - `partial` — a batch where some items landed and some didn't (HTTP 207). `items` counts
    them (`{succeeded, failed}`); each `body.data[i]` says which. The host shows it as a
    **tool error**, though the landed items are written.
  - `failed` — nothing you asked for happened, or every item of a batch failed. Also a
    **tool error**, and the result is still all there: read `body.failures[]`, or each
    item's `failures[]` in a batch.
- **A read answers with the data itself**, no status field: `/data/query` →
  `{columns, rows, has_more}`, `/data/count` and `/data/audit/count` → `{count, has_more}`,
  `/data/activity-feed/count` → `{total, has_more, counts}`, `/crm/contact/duplicates/search` →
  `{data: {candidates}}`, and the searches, identifiers, activity feed, engaged contacts,
  instant search and audit query → `{data, has_more}`. `has_more: true` means more matched than
  came back.
- **A batch** — create, update, delete, describe, merge, unmerge, inactivate, reactivate,
  remove — answers `{status, data}`: `status` is the worst item (`SUCCESS`, `WARNING`,
  `FAILURE`), and each `body.data[i]` carries its own `status` with `failures[]` or
  `warnings[]`. HTTP is 200 only when every item is `SUCCESS`; warnings or failures make it
  207. An item that fails validation — including a customer before-trigger rule — is not written
  and the rest commit together in one transaction. A failure of the request itself (an unhandled
  or after-trigger error, a concurrent write of the same unique value, a delete past its cascade
  limits) is a 4xx `{failures}` with nothing written.
- **A refused request** is a 4xx or 5xx whose body is `{failures: [...]}`, each
  `{error_type, subtype, detail, display_detail, context}`. 400 is malformed JSON; 422 is the
  request itself (a bad query, an unknown key, a wrong value type, a batch a trigger rolled
  back); 401 the session; 403 permission on admin-gated endpoints (data CRUD permission
  refusals arrive in 207/422 failures); 404 an unknown object or record; 5xx the platform.
  `detail` usually names the fix; `context` names the clause and token for a query.
- `truncated: true` means the body was cut at 64 KB and arrives as a cut-off string, not JSON.
  **Never treat a truncated body as the whole answer** — select fewer fields, lower the
  `LIMIT`, or describe one object at a time. `outcome` and `items` are read from the whole
  response, so they stay true when the body is cut.
- `request_id` is the platform's trace id. Quote it when you report a platform-side error.

A request is capped at **256 KB** in all, body included. That bounds a batch and an upload.

## Platform grammar — the server sends none of this

- **Namespaces.** Every object and field name carries a suffix: `_p` platform (a record id is
  always **`id_p`**), `_c` this customer's own. `account_p`, never `account`; `amount_c`, never
  `amount`. A bare name fails as an unknown field.
- **Write values are JSON strings** — `"1"` not `1`, an id as its text — and a **checkbox
  takes a JSON boolean** (`true`). A JSON number is refused as a wrong value type. `null` clears a field, except a checkbox, which refuses `null`.
- **AQL literals are the other way round.** In a `WHERE` clause, checkbox, number, percentage
  and currency values are **unquoted** (`is_active_c = true`, `amount_c > 500`); everything
  else is quoted. The `query-report` skill has the grammar.
- **Reads come back as strings**, except checkbox cells, which are JSON booleans:
  `"50000.00"`, `true`. Parse before you do arithmetic.
- **A paged read's body takes `max_results`** (and `start_index` where the operation pages);
  `limit` and `offset` are unknown keys there. AQL keeps its own `LIMIT` and `OFFSET`.
- **Picklist values are item names** (`usd_p`, `closed_won_c`); show the user the item's
  **label** from the picklist describe, never a name you prettified yourself.
- **Constraints are metadata, never a value.** A field's length (`max-length`), type,
  required flag, uniqueness and picklist come from its describe — a 4-character value in a
  128-character field is not a 4-character field.
- **Polyids and currency write as a set** — `records` has the rule.

## Every write needs the user's yes — in the conversation

The server runs whatever reaches `execute_api_request` at once, as the signed-in user, with
**no approval step of its own**. The host may ask before the call, but the user may have set
the tool to always run, and a host's prompt shows raw JSON at best. **Your confirmation is
the gate.** Every operation `summarize_api` marks `safe: false` — create, update, delete,
upload, merge, unmerge, inactivate, reactivate, remove — waits for it.

- **Required:** before every `execute_api_request` call, say plainly what will change and get
  an explicit **yes in the conversation**. One record: the values, or the diff against the
  current record (including who owns it — if someone else owns the record, call that out by
  name), and any layout or API-only caveat (`records`). Several: the rule, the exact count, the
  change and a sample. A delete: that it is permanent and acts on records that reference it
  (cascade or cleared). A merge: the pair.
- **Batch queries and API-only actions also wait for confirmation.** Single-record lookups,
  targeted searches, and a single bounded query or aggregate run directly. Before running a
  **batch query** (paging across many records, scanning/exporting a large set, or fanning out a
  batch of read queries across many records/objects) — or **anything only supported by the API
  rather than a normal end-user UI action** (multi-record batch writes, writing fields absent
  from the layout or `display-as-read-only: true`, acting where a `ui_route_override_p` has
  `target: "none"` or `creation-option` prevents creation/upload, editing another user's
  record, backdating `stage_entered_p`, deleting a `contact_role_p` which clears primary
  pointers, or wide `/data/audit/query` scans) — state the scope/count/caveat plainly and wait
  for explicit confirmation first.
- **The request is not the yes.** "Update these to Closed" or "change the close date to June 1"
  asks for a change; the yes confirms what it resolved to — the record(s), current owner, diff,
  and count you showed.
- **Send exactly what was confirmed.** A changed request — another field, more rows, a
  corrected value — is a new request and needs its own yes.
- **A yes covers the request it answered**, not the next one. "Go ahead" on one record is not
  a yes for the rest of the list; a job confirmed in chunks says so up front (`bulk-data`).
- **A no is a no** — in the conversation or in the host's prompt. Don't resend it, and don't
  reshape the request to get it through. Ask what they want changed.
- **A write is not done until you read it back** with a query (`records`).
- **In Codex**, a `Required:` line is a hard stop: quote it when you pause, ask with
  `request_user_input` where the host has it, and wait for the answer.

## Opening a page in Aspen (app URLs)

The instance URL is the Aspen MCP connector's URL with `/mcp` removed:
`https://<host>/<domain>/<instance>`. (If the host does not expose the connector URL in your
context, check an open Aspen browser tab if you have a browser tool, or ask the user once for
their instance URL — never guess a host, domain or instance.)

Once you have `<instance_url>` and the object's API name from Describe (with its `_p`/`_c`
suffix), standard object and record pages follow exact paths:

| Page | URL |
|---|---|
| Object list page | `<instance_url>/ui/objects/<object_name>` |
| Record view page | `<instance_url>/ui/objects/<object_name>/<id_p>` |
| Record edit page | `<instance_url>/ui/objects/<object_name>/<id_p>/edit` |
| Record create page | `<instance_url>/ui/objects/<object_name>/create` |
| Record audit history | `<instance_url>/ui/objects/<object_name>/<id_p>/audit` |
| App home (default tab) | `<instance_url>/ui/` |

Use these URLs to open a page when you have a browser tool or to link directly to a record or
object page you touched — and always include the object's label, display value and `id_p`
alongside any link. Don't guess URLs for custom `ui_route_p` pages or saved list views (open
`/ui/objects/<object_name>` or `/ui/` and guide by tab/list-view name from Describe).

## Identity — never handle a credential

The connector signs in as the user through the instance's own OAuth. You never see, ask for
or accept a token or API key; refuse one if offered. When the instance stops accepting the
session (HTTP 401, or `error_type` `INVALID_SESSION_ID` / `INVALID_CREDENTIALS`), the user
reconnects the connector — in Claude or Cowork, **Settings → Connectors**, the Aspen
connector, **Connect**; in Claude Code, `/mcp`; in Codex, `codex mcp login <server name>`.
`AUTHORIZATION_FAILURE` is different: they are signed in but not permitted to do that.

**None of these tools in your tool list** means the connector is not added or not enabled in
this host. The setup guide is
https://github.com/aspen-crm/aspen-tools/blob/main/docs/installing-for-cowork.md — and a new
conversation is needed after adding it, because a conversation's tools are fixed at its start.
**The read tools without `execute_api_request`** means writes are switched off for this
connector here. Reads work; say that changes are off and stop — there is no other route.

**The Aspen user is not the host's user — know who "you" are.** The instance signs in its own
user (often a different email from the one the host shows). Call `GET /api/v24.3/describe/me`
once whenever ownership, "my" records, or writes come up: anything written is attributed to that
user, not to the host account. When a record's `owner_p` (or `owner_p.user_p` on `team_p`-owned
objects) matches `me.id`, address the user in the **second person ("you own this opportunity")**
— never in the third person ("Michael Mayer owns this opportunity"). When it belongs to someone
else, name that owner explicitly before proposing any change.

## Router

| Moment | Skill |
|--------|-------|
| "What objects exist? What are this object's fields, layouts, list views? A picklist's values?" | `explore` |
| Reading records (list, get one, search, related, a record's activity) or writing one + proving it | `records` |
| The same change across up to 100 records, or deleting a few | `records` (bulk) |
| A question about records: a filtered list, a count, a total or average, a group-by sum ("pipeline by stage"), a trend by month or quarter | `query-report` |
| Merging duplicate contacts, finding duplicates, unmerging, or inactivating, reactivating or removing a contact | `contact-merge` |
| Uploading or attaching a file to a record, or reading one back | `files` |
| More than 100 rows, creating many records, a delete across many, or a load from a file | `bulk-data` |
| "What does our <domain> model look like?" — a read-only sweep across objects | `schema-explorer` |

## Non-negotiables

- **Describe before you read or write**, and describe **fresh immediately before a write** —
  the model is customer-authored and changes under you.
- **Query live on follow-up questions.** CRM records change between turns (app edits,
  teammates, triggers, Miner sync). Never answer a question about a record's current fields,
  stage, close date, owner, activity or totals from an earlier turn's query result — run a fresh
  read query.
- **Take the model as given — don't critique it.** Its fields, types, triggers and oddities are
  the customer's; relay them. Judging or changing the model, triggers or custom UI is the
  `aspen-code` lane.
- **Route on `outcome`, then `error_type`, not on prose.** Read `detail` for the fix.
- **A contact's status is not a records write.** `status_p`, `merged_into_p` and
  `contact_merge_p` change only through the merge, unmerge, inactivate, reactivate and remove
  endpoints (`contact-merge`).

## Red flags — STOP

| Thought | Reality |
|---------|---------|
| "I'll guess the field name" | It carries a suffix. Describe returns the real names in one call. |
| "I already queried those opportunities two turns ago" | CRM data changes between turns. Re-query live for current state. |
| "I'll use `/data/search` or `/data/instant-search` to find a contact" | Global search skips all standard `_p` objects; instant-search takes no search term and only lists recently viewed records. Use `/data/search/contact_p` (or AQL `/data/query`). |
| "The owner is Michael Mayer, so I'll say 'Michael Mayer owns it'" | Check `describe/me`: if `owner_p` is the signed-in user, say "you", never their name in the third person. |
| "The user asked to update the close date, so I'll send it" | Read the record first (including `owner_p`). If someone else owns it, call that out explicitly, show the diff, and wait for yes. |
| "HTTP 2xx, so every row landed" | A 207 means some item warned or failed (`partial` only if some also succeeded). Read `outcome` and each `body.data[i].status`. |
| "The tool errored, so there's nothing to read" | A `failed` result still carries its `failures[]`. Read `detail`, fix, resend. |
| "I'll send `1` in the body" | `"1"`. Only a checkbox takes a bare `true`/`false`. And unquoted in a `WHERE` clause. |
| "`"limit": 10` on the search" | Request bodies take `max_results`. `limit` is refused as an unknown key. |
| "The host will ask them, so I can just send it" | The server asks nobody and the host may not either. Get the yes in the conversation first. |
| "They said yes to the first one, so this one's fine" | A yes covers the request it answered. Ask again. |
| "I'll read it through `execute_api_request`" | Reads go through `execute_read_only_api_request`. |
| "The user declined, I'll try a smaller version" | A no is a no. Ask. |
| "40 records — I'll call update 40 times" | One `PATCH` of up to 100 rows, one yes in the conversation. `records`. |
| "I'll delete it to clean up" | Hard delete, no undo; referencing records cascade or clear. Explicit yes first; prefer an update that neutralises it. Never sweep with bare `cb_p = CURRENT_USER()`, and walk derived/child rows by parent `id_p` (`bulk-data`). |
| "I'll guess a host or `/accounts/123` URL" | Take `<instance_url>` from the MCP connector URL (strip `/mcp`) and use `/ui/objects/<object_name>[/<id_p>]` with the real `_p`/`_c` name from Describe. |
| "Paste your API key and I'll fix the connection" | Never. The user reconnects the connector. |
| "`truncated: true`, but the rows I got look fine" | They're a fragment. Narrow and re-ask. |

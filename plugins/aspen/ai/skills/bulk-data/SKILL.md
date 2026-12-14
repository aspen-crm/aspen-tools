---
name: bulk-data
description: Use for a data job on an Aspen instance bigger than one request — batch queries/exports across many rows, more than 100 rows, creating many records, deleting many, a mass update or backfill, clearing or re-pointing a field across a set, cleaning up test/seed/session data (including untagged platform-derived rows), or a load/import driven from a CSV, spreadsheet or JSON file. Plans and confirms the job, sends writes through execute_api_request in chunks of up to 100 rows, and verifies it. Also the reference for paging and the type quirks that silently break a load.
---

# Bulk data

For jobs one request cannot carry. Up to 100 rows of one object is a single request — use
`records`. Come here when the job is bigger, creates at scale, deletes across a set, or is
driven from a file.

Every write goes through `execute_api_request` — create `POST`, update `PATCH`, delete
`DELETE` on `/api/v24.3/data/<object>` with `{"data": [ … ]}` — in **chunks of at most 100
rows**. The platform accepts 500 a request, but 100 keeps each request under the 256 KB cap
and small enough to review. Counts and reads go through `execute_read_only_api_request`.

## Say the cost up front

Every row you write passes through your own tool calls, and the host may ask the user to
approve each chunk. A 300-row update is 3 requests; 5,000 rows is 50. Tell the user the row
count, the number of chunks, and roughly what it involves **before** starting.

For a very large or file-driven load, offer a **script** the user runs, where the host can run
code that reaches the instance. It sends the same chunked requests to
`<instance_url>/api/v24.3/data/<object>` with `Authorization: Bearer <key>`, an instance API
key the user creates and puts in the script's environment, never in the conversation. The key
acts as the user who created it: that user creates, and by default owns, every record. The
plan and the yes below still come first.

**Contacts are the exception.** A contact's `status_p` can't be written and contacts are not
deletable (`DELETE /data/contact_p` is refused): every contact inactivate, reactivate or
removal goes through `/crm/inactivate|reactivate|remove/contact_p`, which take **one row per
request** from a signed-in user (`contact-merge`). A Merged contact must be unmerged before it
can be removed, and a Miner-linked contact is always set Inactive by `/crm/remove/contact_p`
for a user caller (never deleted). Removing 40 contacts is 40 requests: say so in the plan,
and confirm the list once for all of them.

## The loop

1. **Describe first** (`explore`) — field names, types, required and read-only flags,
   `max-length`, active picklist item names, and the layout (checking `ui_route_override_p` on
   `_c` objects; when `uses-object-types` is true, describe per record type and pass
   `object-type` + `field` for picklists). A field no layout places stores fine and is
   invisible on every record page in the load: say so **once**, in the plan.
2. **Count, then confirm before batch reading.** `ROWCOUNT FROM <object> WHERE …` on
   `/data/count` sizes the job before anything is fetched (exact up to 10,000; past that it
   says `10000` with `has_more: true` — `SELECT COUNT(*) … LIMIT 1` gives the exact number). A
   grouped count (`query-report`) profiles the set — rows per status or owner — in one call.
   Before running a multi-page **batch query** to pull a large set of records, state the filter,
   row count and number of read pages, and confirm the scope with the user. Then read the rows
   you need with `SELECT … ORDER BY id_p LIMIT n OFFSET m`, page by page, until `has_more` is
   false: `LIMIT` stops at 1000, `OFFSET` at 10,000, and the server cuts a response at 64 KB,
   so select only the fields the job needs and check `truncated`. Past 10,000 rows, slice the
   set with `WHERE` (date ranges on `ct_p`) and page each slice.
3. **Build the rows.** Updates and deletes need `id_p` on every row; deletes carry **only**
   `id_p`. An `id_p` that appears twice in one chunk fails both of its rows. For a file-driven load, read and transform the file with code where your host has
   a shell or sandbox — map its columns to API names from describe, turn picklist labels into
   item **names**, and turn every value into a **string**, except a checkbox, which takes a JSON
   `true`/`false`: map a file's `Yes`, `TRUE` or `1` to it.
   Keep the mapping where the user can see it.
4. **Plan, show, confirm once.** Counts, the mapping, a sample of rows, the number of chunks,
   and anything surprising the filter caught. For a delete: that it is permanent, and what goes
   with the records (children with `deletion-strategy: cascade`, refusals from `block`).
   **Required:** an explicit **yes** for the job, saying that it covers every chunk in the plan.
5. **Send chunk by chunk.** After each, read `outcome` and `items`, then `body.data[i].status`
   for every row (`SUCCESS`, `WARNING` or `FAILURE`; the new id is `data[i].id`), and keep a
   tally of successes and failures with each row's `failures[].detail`. A `partial` chunk
   (HTTP 207) is normal: rows that fail validation — including customer before-trigger business
   rules (`INVALID_DATA`/`UNKNOWN_DATA`, whose rule lives in Rust code, not Describe) — are
   left out and the rest are written together in one transaction. **Stop on a refused chunk** —
   `body.failures` and no `data`, HTTP 4xx (usually 422), which means an unhandled/after-trigger
   error or a concurrent write of the same unique value rolled back **every** row of it — an
   auth error, or a declined host prompt, and report where you are: which chunks landed and
   which didn't. A chunk whose every row failed reads `failed` with `items.failed` equal to its
   size: nothing landed, but the rows are each explained.
6. **Verify.** Re-query what you wrote (`WHERE id_p IN (…)` in chunks of 100, or a `ROWCOUNT`
   of the target state) and check the values landed. A `SUCCESS` status is not proof.
7. **Report:** rows written, rows refused with reasons, and what is left. Retry only refused
   rows, after fixing them, with a fresh confirmation.

## Ordering, when one job has several steps

Do the step that triggers platform or customer recalculation **first**, then re-read, then fix
what is left. Both platform triggers (setting `contact_p.owner_p` maintains `contact_owner_p`
— note `contact_rel_p` follow sync only runs on single-row requests, not bulk — setting
`primary_account_p`, `primary_contact_p`, an opportunity's customer, or `owner_p` auto-creates
blank `contact_role_p`/`team_role_p` rows, an address write repoints `account_p.location_p`,
and a stage change writes stage-history rows) and customer Rust triggers (`aspen-code` rollups,
state-machine transition guards, `after_*` cascades) maintain or validate derived state — so a
batch built from a stale snapshot or skipping intermediate states can fight them. When loading
`contact_role_p` or `team_role_p` assignments after linking records, query existing pairs first
and split them into `PATCH` (existing rows) vs `POST` (new pairs).

Create **parents before children**. A record of an object with parent fields (`subtype:
parent`, such as `note_p.what_p`) needs one of them set, or it is refused with "At least one
parent field must remain set" (`PARENT_FIELDS_REQUIRED`). Hold each child until its parent's
chunk lands, then fill in the parent's new `id`; keep a map from each source key to that `id`.

Delete **children before parents**, and break reference cycles first (clear the lookup on one
side). `deletion-strategy` on the child's reference field decides: `block` refuses the parent's
delete, `cascade` takes the child with it, `set_to_null` clears the reference. A parent or `id`
lookup can `cascade`, `block` or `set_to_null` (`cascade` is the parent default); a `polyid`
lookup takes only `block` or `set_to_null`. Customer `before_delete` triggers can also refuse
rows per-row or roll back a chunk. One delete request may delete at most 1000 records beyond
the rows it names and clear references on at most 1000 records, and may not clear a record's
last populated parent field. A row that breaks a limit or does so on its own fails as that row
(`FAILURE`, `PARENT_FIELDS_REQUIRED` is `INVALID_DATA`); when the rows only break it together,
the whole request is refused with `failures` and no `data` (`BATCH_ERROR`, subtype
`TOO_MANY_DELETES` or `TOO_MANY_SET_TO_NULL`; `PARENT_FIELDS_REQUIRED`). Size chunks of
well-connected parents smaller.

## Cleaning up test, seed, or session data

- **Never sweep with a bare `cb_p = CURRENT_USER()` ("created by me") filter** — it sweeps in
  records created in other sessions and real user work.
- **Never rely on a name-tag filter alone** (e.g., `name_p LIKE 'Test%'`): platform triggers
  auto-create **untagged derived rows** (`contact_role_p`, `team_role_p`, `contact_owner_p`,
  `contact_rel_p`, `contact_channel_p`, `account_address_p`, `contact_address_p`, stage
  history), and runs often create untagged linked contacts or child records that a tag filter
  leaves behind.
- **Track and walk by `id_p`:** keep the exact `id_p`s created in the session (or scope a
  past-run cleanup by explicit parent `id_p`s / narrow `ct_p` window confirmed by the user),
  then **query every child and derived object referencing those parent `id_p`s** (lookups,
  `included-polyids`, `contact_role_p`, `team_role_p`, `contact_owner_p`, `contact_rel_p`,
  `contact_channel_p`, addresses, tasks/activities/notes, and linked contacts) so nothing
  untagged is orphaned. Show the full inventory (parents + discovered children/derived rows)
  and confirm before deleting — and remember contacts go through `/crm/remove/contact_p`, not
  `DELETE /data/contact_p`.

## The quirks that silently break a load

| Symptom | Cause |
|---|---|
| ``invalid type: integer `5`, expected a string or a boolean`` (HTTP 422, nothing written) | **Body values are strings**: `"1"`, `"50000"`; only a checkbox takes `true`/`false`. In an AQL `WHERE` it's the opposite — checkbox, number, percentage and currency unquoted. |
| A checkbox write is refused | A checkbox never takes `null`; to clear it send `false`. Any other field clears with `null`. |
| A query is refused with `INVALID_QUERY` | A field or object name is wrong — `detail` names it. `user_p`, for one, has no `name_p` — it has `username_p`, `first_name_p`, `last_name_p`, `preferred_name_p`. |
| An unknown-field refusal on a search or feed body | Paged read bodies take `max_results`, not `limit`. |
| A page came back cut short | `truncated: true` — the response passed 64 KB. Fewer fields or a lower `LIMIT`, then page with `OFFSET` over an `ORDER BY … id_p`. |
| `OFFSET` refused past 10,000 | Slice the set with `WHERE` (a `ct_p` range) and page each slice. |
| Totals are off | Numbers are strings (`"50000.00"`). Parse first. |
| A create is refused for `otype_p` | The object uses record types. Set `otype_p` to a type's name — `/describe/identifiers/object_type_p`, or read one off an existing record. |
| A `LIKE` filter is refused | Trailing wildcard only. |
| A polyid or currency write doesn't stick | Both are sets: polyid id **and** its object-type field; currency amount **and** its code — never the converted amount. A currency with no current exchange rate is refused. |
| `ccode_p`: "A value is required for this field" | A row that sets a currency amount needs `ccode_p` (a `currency_p` id) in the row or already stored. The app fills it in on create; the API does not. Read one off an existing record. |
| "Object type '…' is not allowed for field 'whaton_p'", or "A task can relate to a person or a record, not both" | The parent is outside the polyid's `allowed-objects`. On the platform model a note attaches to an opportunity, contact or account, and a task's `what_p` takes only an opportunity. A task names a person (`who_p`) or a record (`what_p`), never both. |
| A picklist value is refused | `INVALID_PICKLIST_ITEM`: the body takes the item **name** (`closed_won_c`), not the label the spreadsheet shows, and the item must be active. |
| A contact update, or a record pointing at a contact, is refused | The contact is Inactive (reactivate it) or Merged (write to the survivor named in the message); only the system edits or accepts references to those. Check `status_p`. |
| `DUPLICATE_DATA` on `contact_role_chk_p` or `team_role_chk_p` | One row per `(contact_p, what_p)` / `(team_p, what_p)` pair; primary pointers and owners auto-create blank (`role_p` null) rows. Query existing rows and `PATCH` them instead of `POST`ing. |
| The request is refused as too large | The tool call itself is capped at 256 KB: fewer rows per chunk. Long text and wide rows reach it before 100 rows do. |

## Non-negotiables

- **Delete is a hard delete with no undo.** No recycle bin. Prefer neutralising a record with
  an update where that serves; when a delete is wanted, say it is permanent, get an explicit
  yes, and on a shared instance say that too.
- **Scope every filter to what you mean.** A bulk write is only as good as its `WHERE`. Filter
  on the owner or the exact key, and show anything the filter caught that you didn't intend.
- **Never re-send rows that landed.** A retry is only the refused rows.
- **A no stops the job** — in the conversation or the host's prompt. Report how far it got;
  don't route around it.
- **Never handle a credential.** The connector holds the session; on an auth failure the user
  reconnects it.

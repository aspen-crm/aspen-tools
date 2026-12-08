---
name: records
description: Use when reading or writing record data on an Aspen instance through the hosted MCP — list records, get one by id, search across objects, list related records or a record's activity, create or update a record and prove it, change up to 100 records of one object in one confirmed request, or delete records. Drives AQL queries and the data API (POST/PATCH/DELETE /data/{object}) — reads through execute_read_only_api_request, writes through execute_api_request. Every write waits for the user's yes; deletes are permanent.
---

# Records (read and write)

Read and write the signed-in user's records through the instance's data API. The object is
always a path segment or a `FROM` target resolved against `explore` first — a customer's `_c`
objects work exactly like the standard `_p` ones. Every record's primary key is **`id_p`**.

## Reads — AQL through `/data/query`

There is no "get record" endpoint: **every read is an AQL `SELECT`**, a `safe` operation
(`execute_read_only_api_request`).
The grammar is in `query-report`; the essentials:

```
POST /api/v24.3/data/query
{"query": "SELECT id_p, name_p, owner_p.name_p AS owner FROM account_p WHERE location_p LIKE 'Boston%' ORDER BY name_p, id_p LIMIT 25"}
→ {"columns": [{"name": "id_p"}, …], "rows": [{"id_p": "…", "name_p": "…", "owner": "…"}], "has_more": true}
```

- **Name the fields** from describe — there is no `SELECT *`. `LIMIT` is required (at most
  1000), and the tool cuts a response at 64 KB (`truncated: true`; `body` is then the cut JSON
  text, not rows), so select only what you need. `has_more: true` means more rows matched; page
  with `OFFSET` (at most 10,000) over an `ORDER BY` that ends in `id_p`.
- **Literals:** checkbox, number, percentage and currency values are unquoted (`is_latest_p = true`, `version_p > 1`);
  every other type is quoted. `LIKE` takes a trailing `%` only (`'Acme%'`). An empty text value is
  stored as null, so `= ''` never matches — use `IS NULL`.
- **One record:** `SELECT <fields> FROM <object> WHERE id_p = '<id>' LIMIT 1`.
- **Long text is cut** when selected bare. `LONGTEXT(description_p) AS description_p` returns
  it whole.
- **Labels, not names, for people:** `LABEL(stage_c) AS stage_label` gives a picklist item's
  label in the same row. `LABEL` refuses a lookup — dot-walk to the record's display field.
- **Through a lookup:** dot-walk — `primary_account_p.name_p AS account_name`. Alias every
  joined field; output names must be unique. A **polyid** needs the arrow form:
  `what_p->account_p.name_p AS what_name` (or just select its display field, `whatdn_p`).
  The same-named field can differ by object — `owner_p` is a `user_p` polyid on one object and
  a `team_p` lookup on another — so take the target from describe.
- A query the instance can't run is refused (HTTP 400 or 422, `outcome: failed`) with an
  `INVALID_QUERY` failure whose `detail` names the bad token. Empty `rows` on a `succeeded`
  call really is no match.

**Search** when you don't know which record — or which object — it is:

```
POST /api/v24.3/data/search/account_p   {"query": "Acme", "max_results": 10}
```

The per-object searches — `/data/search/account_p`, `contact_p`, `lead_p`, `opportunity_p`,
`case_p` — cover the standard objects; `search_api_operations` gives each one's row shape.
Contact search finds only **Active** contacts. `POST /api/v24.3/data/search {"query": "Acme",
"max_results": 10}` searches across objects, but only those describe shows with a
`global-search-config` — the standard objects ship without one — and answers
`{data: [{id, object, display_field}], has_more}`. **No hits is not "no such record"**: before
saying a record doesn't exist, try the object's own search or a `LIKE 'prefix%'` query on its
display field.

**Related records** — query the child, filtered on its field pointing at the parent:

- through a lookup: `SELECT id_p, name_p FROM opportunity_p WHERE customer_p = '<account id>' LIMIT 100`
  (the layout's related lists name the child and its field: `related-object`, `related-field`);
- through a polyid: `… FROM task_p WHERE what_p = '<id>' …` — the parent's `included-polyids`
  lists which objects can point at it this way;
- parent and children in one query, with an explicit join (`query-report`):
  `SELECT a.name_p, c.name_p AS contact FROM account_p a, contact_p(on primary_account_p) c WHERE a.id_p = '<id>' LIMIT 100`;
- a record's **contacts** and their roles: `SELECT contact_p.name_p AS contact, role_p FROM contact_role_p WHERE what_p = '<id>' LIMIT 100`
  (map `role_p` to labels from the picklist describe; a Merged contact's row is included even
  where the record page hides it behind its survivor's);
- a record's **activity** (emails, meetings, activities — not tasks), newest first (`direction:
  "upcoming"` reads ahead instead):
  `POST /api/v24.3/data/activity-feed {"relationship": "what_p", "record_id": "<id>", "max_results": 20}` —
  `max_results` is at most 100;
  `who_p` for a person (it includes the activity of contacts merged into them), `what_p` for a
  business record. The next page's `cursor` is built from the page you got
  (`search_api_operations` "activity feed" has the rule; get it right or it re-serves rows).
  Tasks are their own query: `… FROM task_p WHERE what_p = '<id>' …`.
- **field history** for fields describe marks `track-audit: true` —
  `POST /api/v24.3/data/audit/query {"store": "hot", "filters": {"object": "<object>", "record_id": "<id>"}, "max_results": 50}`
  — answers only for a system administrator; anyone else gets HTTP 403.

For counts, totals, averages and group-by questions use `query-report` — one aggregate query,
not a loop of reads.

## Writes — describe, show, write, read back

| Operation | Request | Body |
|---|---|---|
| create | `POST /api/v24.3/data/<object>` | `{"data": [{"name_p": "Acme", "owner_p": "<user id>"}]}` |
| update | `PATCH /api/v24.3/data/<object>` | `{"data": [{"id_p": "<id>", "stage_c": "negotiation_c"}]}` |
| delete | `DELETE /api/v24.3/data/<object>` | `{"data": [{"id_p": "<id>"}]}` |

All three are batch operations answering per row, sent through `execute_api_request` — and
the server asks nobody, so each waits for the user's yes.

1. **Describe fresh** (`explore`) immediately before writing. Confirm every field name, its
   `required` and `read-only` flags, and its `max-length`; check a picklist value against the
   picklist's active item **names**. Check the layout too — *Will they see it?* below.
2. **Show the change.** Create: the object and every value. Update: the record (display value
   + `id_p`) and a diff against its current values, which you read first. Name any field the
   layout doesn't place, before the call. **Required:** wait for the user's yes before step 3.
3. **Write.** Every value is a JSON **string** — `"1"`, an id as text — except a checkbox,
   which takes `true`/`false`; `null` clears any field but a checkbox, which refuses it, and an
   empty string stores as null. Send only the fields you change on an update.
   When `uses-object-types` is true, a create without `otype_p` takes describe's
   `default-object-type`, and is refused where there is none — set it to the record type's name
   (from `/describe/identifiers/object_type_p`, or read one off an existing record).
   Fields you leave unset take their defaults (describe's `default-value`; an opportunity's
   `owner_p` becomes the signed-in user; a checkbox you omit takes its default) — so say who will own a new record when the user
   didn't.
4. **Read the result.** `outcome: succeeded` and `body.data[0].status` `SUCCESS` (or `WARNING`,
   with `warnings[]` to relay). A create returns the new `id` in `body.data[0].id`. A refused
   row has `status: FAILURE` and `failures[]`; a refused request has `body.failures[]` and
   wrote nothing. HTTP 207 also appears when a row carries only warnings.
5. **Read it back.** `SELECT` the fields you wrote `WHERE id_p = '<id>'` and compare. Only
   then report it done. Numbers come back as strings (`"50000.00"`), checkboxes as JSON booleans;
   compare parsed values.
6. **Name it.** "Created *Acme Renewal* (`renewal_c`, `id_p` `…`)". There is no link to give.

### Will they see it? Check the layout before you propose the write

| What the layout says | What you do |
|---|---|
| The field is in a detail section's `fields`, or a custom section's declared `fields` | Normal. Say nothing about layouts. |
| Placed with `display-as-read-only: true` | Write it, and say it shows on the page but isn't editable there. |
| **On no layout of this object** | **Say so before the write**, in one sentence, and let the user decide. |
| Record types: placed on some types' layouts, not others | Name which types show it — the record's own type decides. |
| Layout identifiers `has_more`, a resolve failed, or a custom section that declares no fields | **Unknown, not missing.** Don't warn and don't claim placement. |

> `internal_notes_c` isn't on the Account layout, so the note will be stored but won't appear
> on the account page — you'd reach it from a report, a list view, or by asking me. Write it
> there anyway?

You warn; you don't block, and you don't offer to change the layout — that is the
`aspen-code` lane. A request to add related records (notes, addresses) is answered by the
layout's sections: no related list, address or attachment section for that child means the
page has nowhere to show them. Say that before creating them.

### Polyid, currency and file fields

- **Polyid:** set the id **and** the object-type field named by `related-object-field` (e.g.
  `whaton_p`) to one of `allowed-objects`. Never set the `related-display-field` — the
  instance maintains it. The id alone is ambiguous and fails validation.
- **Currency:** set the entered amount (`subtype: currency`) **and** its currency-code lookup.
  Never set the converted amount (`subtype: converted`); the instance computes it. Stay within
  `min-value`/`max-value`.
- **File** (`type: id`, `subtype: file`): the value is a **file id** from an upload — never a
  path, URL or name — and one file id can sit in only one field. The `files` skill uploads and
  sets it.

### Fields and records the platform keeps

Some values move only by the platform's own rules. Write around them, and say so when the user
asks for one directly:

| What | The rule |
|---|---|
| A contact's `status_p` and `merged_into_p` | Only the merge, unmerge, inactivate, reactivate and remove endpoints write them (`contact-merge`). A user can't edit an Inactive or Merged contact, or point a new record at one. |
| An opportunity's close | Moving to a closed stage stamps `close_date_p` (unless the write sends one) and sets `forecast_category_p` to the closed or ignored item, whatever the write sends; reopening resets the category to pipeline unless the write sends one; closing as lost needs a `lost_reason_p` in the same write. Where the object type carries `status_p`, it follows the stage (open or closed) and overwrites whatever a write sends — change the stage. |
| `stage_entered_p`, `open_date_p` | `stage_entered_p` is stamped when the stage changes; only a sysadmin's past value with a stage change is kept (anyone else's is replaced with now), and it can't be later than now or earlier than the stored one. `open_date_p` is stamped on create when you send none; it can't be in the future or cleared. |
| `opp_stage_hist_p`, `lead_stage_hist_p`, `contact_merge_p`, `process_log_p` | Written by the platform alone; read them, never write them. |

## Bulk — up to 100 records in one request

One `PATCH` (or `DELETE`) carries many rows: **one yes in the conversation, one request.**
Never loop single updates over a set you can send at once. The platform accepts
up to 500 rows a request (`BATCH_ERROR`/`TOO_MANY_RECORDS` past that); send **at most 100**, which keeps the request well under the 256 KB
cap and the confirmation reviewable. Past 100 rows, or for creates at scale, use `bulk-data`.

1. **Build the row set from a query, not from memory** — the user's filter gives you the
   `id_p`s and current values. Report anything the filter caught that they didn't intend. An
   `id_p` named on two rows fails both.
2. **Describe fresh and check once.** Picklist values, lengths, and the layout finding are the
   same for every row, so they go in the one confirmation.
3. **Required: confirm in the conversation.** Every row (display value, `id_p`, the change)
   or — past a dozen — the rule, the exact count, the change and a sample. Say "this changes N
   records". Get an explicit **yes**. Then send.
4. **Read every row.** `outcome: partial` (HTTP 207) means some rows were refused: each
   `body.data[i]` has its own `status`, and `items` counts them. Rows that fail validation are
   left out; the rest are written together.
5. **Read back** with `WHERE id_p IN ('…', '…')` (chunks of 100) and confirm the values.
6. **Report honestly:** "Updated 38 of 40. Two refused: `<id>` — <detail>; `<id>` — <detail>."
   Fix the refused rows and retry **only those**, with a fresh confirmation. Never resend rows
   that landed.

A refused request — `body.failures` and no `data`, HTTP 4xx — wrote **nothing**: a trigger
error, or a concurrent write of the same unique value (`BATCH_ERROR`/`DUPLICATE_DATA` — resend
unchanged), rolls back every row. Read it, fix, resend the whole set. A row that clashes with a
unique value already stored is refused alone, with `INVALID_DATA`/`DUPLICATE_DATA`.

## Delete — permanent, so confirm it in words

`DELETE /data/<object>` is a **hard delete: no undo, no recycle bin.** Before proposing one:

- **Check the object's `deletable`.** `false` means the instance refuses; say so. Contacts
  are not deletable — removing one goes through `contact-merge`.
- **Look for children.** A child lookup with `deletion-strategy: block` makes the parent
  refuse to go; `cascade` deletes the children with it (a polyid lookup can only block or
  clear); `set_to_null` clears their reference. The layout's related lists and the object's
  `included-polyids` name the likely children — `ROWCOUNT` them (`POST /api/v24.3/data/count`)
  and tell the user what goes with the record. One request may delete at most 1000 records
  beyond the rows it names and clear references on at most 1000 records, and may not clear a
  record's last populated parent field. A row that breaks this on its own fails alone; rows that
  only break the limits together refuse the whole request (`BATCH_ERROR`), so split the set.
- **Offer the alternative when it fits** — a status or "inactive" field the user could set
  instead keeps the history. The user decides.
- **Required: get an explicit yes** naming each record (display value + `id_p`), or for many
  the rule, count and sample, and that it **cannot be undone**. Then send.
- **Prove it:** `ROWCOUNT FROM <object> WHERE id_p IN ('…')` (`/data/count`) is 0, and report
  any row refused.

Delete children before parents, and break a reference cycle first (clear the lookup on one
side). Contacts are never "merged" by deleting one — that is `contact-merge`.

## Errors — route on `outcome`, then `error_type`, then `detail`

| What comes back | Meaning / do |
|---|---|
| `INVALID_QUERY` (HTTP 400/422) | A field or object name is wrong — usually a missing suffix — or the AQL breaks a rule. `detail` names the token. Describe; don't guess again. |
| `INVALID_DATA` on a row | The value was refused: type, length, required, read-only, picklist, a bad id. `detail` and `context.field_name` name it. Fix that field, re-describe, retry that row. |
| HTTP 422, "invalid type: integer `5`, expected a string or a boolean", or an unknown field | The body shape was wrong; nothing written. Send `"1"` (a boolean only to a checkbox); drop the key the schema doesn't have. |
| HTTP 422 with `failures` and no `data` on a write | The whole batch was rolled back (a trigger error, or a concurrent write of the same unique value). Fix and resend. |
| `TOO_MANY_RECORDS` (`BATCH_ERROR`) | The batch is over 500 rows. Split it. |
| HTTP 404 | No such object (or record). Check the name with `explore`. |
| `AUTHORIZATION_FAILURE`, HTTP 403 | The user may not do that to this object, record or field. Say so; there is nothing to retry. |
| HTTP 401, `INVALID_SESSION_ID`, `INVALID_CREDENTIALS` | The session expired. The user reconnects the connector (`using-aspencrm-ai`). |
| The host's prompt was declined | The user said no. Ask what to change; don't resend. |
| `SERVER_BUSY` or `MAINTENANCE_LOCK` (with a `Retry-After` header) | Wait that many seconds, retry. |
| HTTP 429, a 5xx, `UNEXPECTED_ERROR`, `EXCEPTION` | Wait briefly, retry once, then report it with the `request_id`. |
| A tool error that the path is not served | Wrong path or method. Check `summarize_api`. |

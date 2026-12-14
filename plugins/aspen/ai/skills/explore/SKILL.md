---
name: explore
description: Use to learn what an Aspen instance holds or how Aspen models objects, activity, relationships, record types, layouts, route overrides, list views, tabs, picklists, system currency/config, or who the signed-in user is (describe/me) before reading or writing. Drives the instance's Describe API through execute_read_only_api_request. Read-only orientation; the answer to "never guess a name".
---

# Explore (describe the model)

Answer "what exists" and "what's the shape of X" from the instance itself. Every name used
downstream — object, field, picklist item — comes from here. All of these are `safe`
operations: send them through `execute_read_only_api_request`.

Two families of Describe call, both `POST` with a JSON body:

- **`/describe/identifiers/<component>`** lists what exists. The body is
  `{"filter": {…}, "max_results": n}` (both optional; 1 to 5000, default 5000); the answer is
  `{data: [{name, label, object-type?}], has_more}`, limited to what the signed-in user can see. There are no page cursors — when
  `has_more` is true, **narrow with `filter`**.
- **`/describe/<component>`** resolves one or more components in full: send
  `{"data": [{"name": "…"}, …]}` — 1 to 500 entries, and nothing else in the body (except
  `picklist_p`'s inactive-item filter below; any other key, or an out-of-range count, refuses
  the whole request with 422). The answer is in **`body.supplemental.variants[]`**; each
  `body.data[i]` reports that entry's own `status` and its `variant-index` into `variants`. One
  entry can fail while the rest succeed (HTTP 207, `outcome: partial`).

## The catalog: what objects exist

```
POST /api/v24.3/describe/identifiers/object_p   {}
POST /api/v24.3/describe/identifiers/object_p   {"filter": {"name": ["account_p", "renewal_c"]}}
```

Rows are `{name, label}`. `has_more: true` means the catalog was capped — say so, and scope to
the objects the question is about rather than claiming the list is complete.

The navigation shell is the tab collections: `/describe/identifiers/tab_collection_p
{"filter": {"active": true}}` lists them, and `/describe/tab_collection_p` resolves one to the
tabs a user can reach.

## One object's shape

```
POST /api/v24.3/describe/object_p   {"data": [{"name": "account_p"}]}
```

The variant carries the object's `fields[]`, kebab-cased as the instance sends them:

| attribute | meaning |
|---|---|
| `name`, `label`, `description` | the API name you use, and what the user calls it |
| `type`, `subtype` | `text`/`text`, `text`/`long` (long text), `text`/`url` (also `email`, `phone`, `case_sensitive`, `increment`), `id`/`id`, `id`/`lookup`, `id`/`parent`, `id`/`file`, `picklist`/`picklist`, `checkbox`, `number` (`number` or `percentage`), `date`, `datetime`, `time`, `uuid`, `json`, `currency` (`currency` or `converted`), `polyid` (`lookup` or `parent`). A `picklist` type with subtype `object_ref`, `field_ref`, `object_type_ref` or `access_control_profile_ref` names a component, not a value list |
| `required`, `unique`, `read-only` | constraints — a write that misses a required field or touches a read-only one is refused |
| `default-type`, `default-value` | what an unset field becomes on create (`default-value: active_p`; a checkbox's is a JSON boolean) |
| `importance` | `key` (what identifies the record: its id, parents, display field), `major` or `minor` — lead with `key` and `major` fields when you present a record |
| `sortable`, `indexed` | whether AQL can `ORDER BY` it — text (except `long`/`increment`), number, percentage, date, datetime, time and picklist sort only when indexed or unique; converted currency when indexed; `increment` text only when unique; `id`, `lookup`, `parent`, `polyid` and `object_type_ref` always sort; `long` text, entered currency, checkbox, `file`, `uuid`, `json` and other ref picklists never |
| `track-audit` | changes to the field are kept in field history (`records`) |
| `max-length`, `min-length` | a text field's limits; **the** length, never inferred from a value |
| `picklist` | a picklist field's **picklist component** — not the field name (`status_c` may draw from `renewal_status_c`) |
| `relationship` | a lookup's target object |
| `deletion-strategy` | on a lookup, parent or polyid: what deleting the target does to this record — `set_to_null`, `block` or `cascade` for an `id` lookup or parent (`cascade` is the parent default); `polyid` lookups and `file` fields take only `block` or `set_to_null` |
| `allowed-objects`, `related-object-field`, `related-display-field` | a polyid's targets and its companion fields |
| `min-value`, `max-value`, `scale`, `converted-amt` | a currency or number's bounds (a number's `scale` is its decimal places); the currency's system-computed converted field |

And object-level facts: `label` and `plural-label`, `display-field` (the field that names a
record), `deletable`, `searchable` and `global-search-config` (whether global search covers it),
`uses-object-types` + `default-object-type`, `state-field` (the picklist the platform tracks
stage by stage, e.g. a lead's `stage_p`), and `included-polyids` — the `{object, field}`
polyids elsewhere that can point **at** this object (such as activities, tasks, notes,
attachments and roles). **Activity model:** Aspen models activity as **four peer objects only**
— `activity_p`, `email_p`, `meeting_p`, and `task_p` (the activity feed covers the first three;
`task_p` is queried directly). `note_p` and `attachment_p` are separate record-attached
objects, not activity objects.

Several objects resolve in one call: `"data": [{"name": "account_p"}, {"name": "contact_p"}]`.

Call it before any query (there is no `SELECT *` — you name the fields) and **fresh,
immediately before any write**.

### Record types

When `uses-object-types` is true (which customers can also enable on standard objects like
`account_p`, `case_p`, `lead_p` or `quote_p`), the object has record types (`object_type_p`):
allowed fields, per-type `required` flags, narrowed polyid `allowed-objects`, picklist filters
and layouts can all differ per type. Record types are metadata, not records: AQL refuses
`FROM object_type_p` as an unknown object. List them with
`/describe/identifiers/object_type_p {"filter": {"object": ["opportunity_p"], "active": true}}`,
and always resolve the object **for that type** before a create:
`{"data": [{"name": "opportunity_p", "object-type": "<type name>"}]}`. For an existing record,
`/describe/record/object_p {"data": [{"name": "opportunity_p", "id_p": "<id>"}]}` resolves it for
that record's own type.

## What the record page shows — layouts and route overrides

A record **stores** every field the object defines. Its **page** shows only what a layout
places — unless a customer replaced that object's page with a custom UI route override. A write
to an unplaced field succeeds, reads back, and is invisible in the app — so this is the check
`records` makes before proposing a write.

```
POST /api/v24.3/describe/identifiers/layout_p              {"filter": {"object": ["account_p"], "active": true}}
POST /api/v24.3/describe/layout_p                          {"data": [{"name": "account_p.layout_p"}]}
POST /api/v24.3/describe/record/layout_p                   {"data": [{"name": "account_p.layout_p", "id_p": "<record id>"}]}
POST /api/v24.3/describe/identifiers/ui_route_override_p   {}
POST /api/v24.3/describe/ui_route_override_p               {"data": [{"name": "<override name>"}]}
```

On a custom `_c` object, check `ui_route_override_p` first (its identifiers take no `object`
filter; list `{}` and resolve). An override for `action: "view"` with `target: "route"` means
the app renders a custom `ui_route_p` page instead of `layout_p` — field visibility on that page
is **unknown**, not determined by the layout; `target: "none"` means that UI action (`create`,
`edit` or `view`) is disabled.

The layout identifiers call names each layout and the record type (`object-type`) it serves; an
object with record types has a layout per type (`/describe/layout_p` entries also accept an
optional `object-type`). A resolved layout with `active: false` is not shown to anyone. Each
resolved layout has `sections[]`, by `section-type`:

- **`detail`** — its `fields[]` are the placements, and `render-modes` (`create`, `edit`,
  `view`; omitted/null means all three) says which modes show that section. Each `field` in a
  section whose `render-modes` includes `view` is one the user **sees** on the record page;
  `display-as-read-only: true` means visible but not editable in the app (a caveat, not an
  absence).
- **`related_list`** — `related-object` (the child object), `related-field` (the child's field
  pointing back), optional `query-filter`, and `fields[]` — **the child's columns**, never
  fields of this record. Reading them as placed fields turns "invisible" into "looks fine". If
  `query-filter` is set, only child records matching it appear in that section.
- **`custom_code`** — a custom section; its `layout-section` names an entry of the layout's
  **`layout-sections[]`**, which carries `record-modes` (`create`, `edit`, `view`) and optional
  `fields[]` (objects whose `field` names each rendered field). A field listed in a section
  covering `view` is placed. A custom section covering `view` that declares no fields could
  render anything, and one whose `layout-section` is absent from `layout-sections[]` cannot be
  checked at all.
- **`people_role`** (`rel-type`: `contact_role_p` or `team_role_p`), **`address`** (`rel-type`:
  `account_address_p` or `contact_address_p`), **`activity`** (the activity feed), and
  **`attachment_list`** (the record's attachments; `creation-option` says whether the page
  allows an upload).

"Is there a section for X?" is the related lists: one whose `related-object` is X — or, for
roles, addresses, activity and attachments, the section of that type. None (or a `query-filter`
the record won't match) means the app has nowhere to show X records from this page, though they
exist and a query reads them.

The honest answer is **unknown**, not *no*, when a `view` `ui_route_override_p` (`target:
"route"`) replaces the page, layout identifiers come back with `has_more: true` (a layout may
be missing), a resolve entry fails, or a custom section covering `view` declares no fields (or
is missing from `layout-sections[]`). Never report a field "missing from the layout" from those.

## List views and tabs

`/describe/identifiers/list_view_p {"filter": {"object": ["renewal_c"], "active": true}}` lists an
object's saved views; `/describe/list_view_p` resolves one to its columns, sort and
`query-filter` (an AQL condition). An object's `lookup-list-view` is the view its lookup picker
shows. `/describe/identifiers/tab_p` lists tabs and `/describe/tab_p` resolves one: an `object`
tab names its `default-list-view` and ordered `list-views[]`, while a `custom_route` tab names
a `ui-route` and `params[]`. A saved list view has no standalone deep-link URL (the object list
page is `<instance_url>/ui/objects/<object_name>`): to answer a user's question in terms of a
saved view, read its `query-filter` and run the equivalent query.

## A picklist's values

```
POST /api/v24.3/describe/picklist_p   {"data": [{"name": "renewal_status_c"}]}
```

The variant's `items[]` are `{name, label, active, description}`. **`name` is what you write
and filter on; `label` is what you show.** Offer only items with `active: true` (or send
`"filter_inactive": true` beside `data` to drop inactive ones); an inactive item still appears on
old records. A dependent picklist names its `parent-picklist` (or depends on an object), and its items list
the `parent-picklist-items` or `parent-objects` they pair with. Take the picklist component from the field's `picklist`
attribute. Object-type picklist filters are not flagged on the field describe, so whenever the
object has `uses-object-types: true`, **always** pass both `object-type` and `field` together:
`{"name": "opportunity_stage_p", "object-type": "<type name>", "field": "stage_p"}`.

## Who am I and system config

`GET /api/v24.3/describe/me` → `id` (the `user_p` id), `user_name`, `first_name`, `last_name`,
`access_control_profile` (the user's role, with `access_control_profile_id`), `is_admin`,
`domain_role` (`admin`, `developer` or `member`), `instance_label`; `first_name` and `last_name`
can be null. Use it to answer "my records" and to explain a permission refusal. In AQL,
`CURRENT_USER()` matches only a field that references `user_p` — `cb_p`, or an owner whose
describe targets `user_p`. Where an owner points at `team_p` instead, go through it:
`owner_p.user_p = CURRENT_USER()`.

- **System currency and config:** `POST /api/v24.3/describe/config_p {"data": [{"name": "sysconfig_p"}]}`
  returns `system_currency_p` (a `currency_code_p` picklist item name — resolve its label via
  `/describe/picklist_p`), and also resolves custom `_c` `config_p` records when named. This
  works for every user, whereas `currency_p`, `exchange_rate_p`, `join_request_p` and `user_p`
  are admin-only on Describe (HTTP 403 for non-sysadmins), as is
  `/describe/identifiers/config_var_p` (lists runtime config variable names/labels, never
  values).

## Field shapes worth knowing before you write

- **Polyid** (`type: polyid`) — a reference to a record in one of `allowed-objects`, backed by
  three fields: the id; the field named by `related-object-field` (e.g. `what_p` →
  `whaton_p`), which says which object it points at; and `related-display-field` (e.g.
  `whatdn_p`), which the instance maintains.
- **Currency** — an entered amount (`subtype: currency`) plus its currency-code lookup, and
  when configured a system-computed converted amount (`subtype: converted`, named by the
  entered field's `converted-amt`).
- **File** (`type: id`, `subtype: file`) — holds an uploaded file's id. The `file_p` record
  itself is not queryable; the `files` skill covers it.

The write rules for all three are in `records`.

## Rules

- **Read-only.** Nothing here changes the instance.
- **A `description` is loose context, not a capability.** It is customer free text and may
  describe intended or unbuilt behaviour. The fields and picklists are the truth.
- **Stored is not shown.** When you report fields to someone about to write, say whether you
  mean the object's fields or the ones a layout places.
- **Report the shape, don't judge it.** Changing the model, triggers or custom UI is the
  `aspen-code` lane.
- A resolve entry with `status: FAILURE` usually means a wrong name (a missing suffix).
  List identifiers to find the real one; don't guess twice.
- For an org-spanning "what does our <domain> model look like?" sweep, use `schema-explorer`
  so dozens of describe calls stay out of the main thread.

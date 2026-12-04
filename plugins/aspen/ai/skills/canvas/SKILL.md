---
name: canvas
description: Use when the user wants a dashboard over their Aspen CRM data saved in Aspen — "save this dashboard to Aspen", "make it a canvas", "build a pipeline dashboard my team can open", a funnel, KPI tiles or charts that should stay live — or wants a saved Aspen Canvas changed. Expresses the dashboard as a CanvasSpec (one report-shaped query plus metric, chart, note and table blocks), checks it with /crm/canvas/run, saves it with /crm/canvas/save after the user's yes, and hands back the link. Never uploads an HTML or React artifact.
---

# Canvas (save a dashboard in Aspen)

An **Aspen Canvas** is a saved, live dashboard: one report-shaped query plus blocks. Aspen
re-runs the query under each viewer's own permissions, and the user can keep editing it in
Aspen's Canvas Mode. You express the dashboard in the Canvas grammar below — **never upload
an HTML or React artifact**. Anything the grammar cannot express becomes a `note` block or is
said to the user plainly.

```
POST /api/v24.3/describe/report_p   {"data": [{"name": "lead_p.lead_cohort_p"}]}   read-only
POST /api/v24.3/crm/canvas/run      {"query": <CanvasQuery>}                         read-only
POST /api/v24.3/crm/canvas/save     {"name": "<title>", "visibility": "only_me_p", "spec": <CanvasSpec>, "description": "<optional>"}
```

`describe` and `run` are `safe` (`execute_read_only_api_request`). `save` writes
(`execute_api_request`) and waits for the user's yes. `/describe/identifiers/report_p {}` lists
the saved reports; a standard report close to the request is the best starting point — its
columns, `aql`, `intent`, metrics and charts translate almost one to one.

## The order

1. **Describe** every object and field the dashboard reads (`explore`), and each picklist whose
   values a filter, step or order names. Values are item **names** (`closed_won_p`), never
   guessed and never labels.
2. **Build the query** and **`/crm/canvas/run`** it until it answers 200 with rows. The body
   is `{aql, columns, rows, has_more_rows}`; each column has its `name` (the alias), `label`,
   `field_type`, `subtype` and `aggregate`.
3. **Build the blocks** against those aliases and their `field_type`s.
4. **Confirm.** Say the canvas name, the visibility, the object and filters, and what each
   block shows. **Required:** wait for the user's yes.
5. **`/crm/canvas/save`.** It runs the query again and checks every block; success answers
   `{id, path, row_count, has_more_rows}`.
6. **Give the link:** the instance URL (the connector's URL without `/mcp`) + `/ui/` + `path`,
   e.g. `https://acme.aspencrm.ai/ui/crm/canvas/<id>`. If you do not know the instance URL, name
   the canvas and its `id` and say it is under Canvas in Aspen.

A rejection is HTTP 422 whose `failures[].detail` names the problem. Fix that, run again, and retry. **Never save a spec you have not run.**

A 1000-row run can pass the 64 KB response cap (`truncated: true`). Check the shape with
`LIMIT 50`, then save with the full limit; `save` reports the real `row_count`.

## Rows: the 1000-row ceiling

Blocks aggregate **on the client, over the rows the query returns**, and a query reads at most
**1000 rows** (no `LIMIT` means 1000). `has_more_rows: true` means every block is missing
records. For counts and totals over more records, **aggregate in AQL**: `GROUP BY` the
dimensions the blocks need, add a `record_count` column (and `sum` columns), and have the
blocks `sum` those columns. The Lead Funnel report (`lead_p.lead_cohort_p`, below) is the
worked example. Prefer raw rows only when they fit.

## The spec

```
{"version": 1, "title": "...", "report_type": "standard", "source_report": "<report name, optional>",
 "query": {...}, "blocks": [...], "conversation": []}
```

Every object rejects unknown keys. Leave `conversation` empty. `title` is at most 120
characters; at most 24 blocks.

**Query** — `{"object": "<object>", "columns": [...], "aql": "<body>"}`. Columns use the
`report_p` column shape:

```
{"name": "amount_p",   "field": "amountcc_p"}
{"name": "owner_p",    "column-type": "relationship", "expression": "owner_p->user_p.username_p"}
{"name": "records_p",  "column-type": "record_count"}                       -- COUNT(*)
optional on field/relationship: "aggregate": "count|sum|avg|min|max",
                                "display": "label|longtext", "label": "<header>"
```

- `name` is the alias: lowercase letters, digits and underscores, unique, ending in `_p` as
  the standard reports do, never starting `record_key_`.
- `aql` is what follows `FROM <object>`: `[WHERE …] [GROUP BY …] [HAVING …] [ORDER BY …]
  [LIMIT n]`, at most 4000 characters, `LIMIT` 1 to 1000. The AQL rules are `query-report`'s.
- `ORDER BY` names column aliases. With `GROUP BY`, every non-aggregate column's field path is
  grouped, and `GROUP BY` names field paths, never aliases.

**Blocks** name query aliases. Each has an `id` unique in the spec.

```
{"type": "metric", "id": "m1", "title": "...", "column": "<alias>",
 "aggregate": "sum|avg|count|count_distinct|min|max", "weight": "<alias>",
 "filter": {"column": "<alias>", "values": ["<raw value>"]},
 "target": {"object": "<object>", "field": "<field or path>", "aggregate": "count|sum|avg|min|max", "aql": "WHERE …"}}
{"type": "chart", "id": "c1", "title": "...", "kind": "<kind>", "x": "<alias>",
 "bucket": "day|week|month|quarter|year", "y": [{"column": "<alias>", "aggregate": "…", "weight": "<alias>"}],
 "series": "<alias>", "sort": "x_asc|y_desc|y_asc", "order": ["<raw x value>"], "limit": 10,
 "span": 6, "rows": 2, "cumulative": true, "steps": [{"label": "...", "column": "<alias>", "values": ["…"]}]}
{"type": "note", "id": "n1", "text": "<one or two sentences, at most 600 characters>"}
{"type": "table", "id": "t1", "title": "...", "columns": ["<alias>"], "group_by": "<alias>", "group_order": ["…"]}
```

- `sum`/`avg` need a number or currency column; `min`/`max` a number, currency, date or
  datetime. `weight` multiplies by another numeric column first, with `sum` or `avg` only
  (weighted pipeline: amount weighted by probability).
- `filter` aggregates only rows whose column holds one of `values`; no `values` matches any
  non-empty value. `target` only when the user names the object and field the goal comes
  from; never invent one.
- A chart has 1 to 6 measures. Omit a measure's `aggregate` only when each row is already one
  point. `bucket` only on a date or datetime `x`. `span` is 3 to 12 grid columns, `rows` 1 to 3.
  `order` and `group_order` list raw values (at most 50); unlisted ones follow.

**Chart kinds:** `line`/`area` for a trend over a date (with a `bucket`); `bar` for ranked
categories (`sort: y_desc`, `limit: 10`); `column` for ordered categories; `donut` for at most
6 parts of a whole; `stacked_bar` to split by a second dimension (`series`); `stacked_percent`
for the mix (a `series` or 2+ measures); `running_total` for accumulation over a date or
numeric `x`; `scatter` for two numeric columns (numeric `x`, no aggregate); `bubble` for three
measures per category (x, y, size; no `series`); `funnel` for a progression (one measure, no
`series`; `cumulative: true` counts each step plus every later one).

**A funnel across objects** (lead → opportunity stages → won) uses `steps` in place of `x`:
2 to 12 steps, each counting the rows whose column holds one of its values (no `values`: any
non-empty value; no `column`: every row). Define each step as **"reached at least this
point"** so counts narrow — a stage step lists that stage and every later one.

**Layout:** 2 to 4 metrics first, then 2 to 4 charts, at most 2 notes, one table last. Titles
say what is measured, in sentence case. Notes state facts the rows support, with numbers.

## Worked example — the Lead Funnel as a canvas

`/describe/report_p` for `lead_p.lead_cohort_p` gives the grouped query; its metrics and
charts become blocks. (Stage values here are the standard ones; take yours from describe.)

```json
{"version": 1, "title": "Lead funnel", "report_type": "standard", "source_report": "lead_p.lead_cohort_p",
 "query": {"object": "lead_p", "columns": [
   {"name": "source_p", "field": "source_p"},
   {"name": "opportunity_stage_p", "column-type": "relationship", "expression": "opportunity_p.stage_p", "label": "Opportunity stage"},
   {"name": "opportunity_status_p", "column-type": "relationship", "expression": "opportunity_p.status_p", "label": "Opportunity status"},
   {"name": "leads_p", "column-type": "record_count", "label": "Leads"}],
  "aql": "GROUP BY source_p, opportunity_p.stage_p, opportunity_p.status_p ORDER BY leads_p DESC LIMIT 1000"},
 "blocks": [
  {"type": "metric", "id": "m1", "title": "Leads", "column": "leads_p", "aggregate": "sum"},
  {"type": "metric", "id": "m2", "title": "Converted to opportunity", "column": "leads_p", "aggregate": "sum",
   "filter": {"column": "opportunity_stage_p"}},
  {"type": "metric", "id": "m3", "title": "Closed won", "column": "leads_p", "aggregate": "sum",
   "filter": {"column": "opportunity_status_p", "values": ["closed_won_p"]}},
  {"type": "chart", "id": "c1", "title": "Lead funnel", "kind": "funnel", "y": [{"column": "leads_p", "aggregate": "sum"}],
   "steps": [{"label": "All leads"},
             {"label": "Converted", "column": "opportunity_stage_p"},
             {"label": "Proposal", "column": "opportunity_stage_p", "values": ["proposal_p", "negotiation_p"]},
             {"label": "Negotiation", "column": "opportunity_stage_p", "values": ["negotiation_p"]},
             {"label": "Closed won", "column": "opportunity_status_p", "values": ["closed_won_p"]}]},
  {"type": "chart", "id": "c2", "title": "Leads by source", "kind": "bar", "x": "source_p",
   "y": [{"column": "leads_p", "aggregate": "sum"}], "sort": "y_desc", "limit": 10},
  {"type": "table", "id": "t1", "title": "Leads by source and stage", "group_by": "source_p"}],
 "conversation": []}
```

## Visibility, and changing a saved canvas

- **Default `only_me_p`.** Ask before `team_p`: everyone on the instance sees a team canvas in
  Team Reports.
- **Keep `title`, `note` and `description` to what the dashboard needs** — no secrets, and no
  record data beyond what the blocks already show.
- **Revise** with `PATCH /api/v24.3/data/canvas_p` `{"data": [{"id_p": "<id>", "spec_p":
  "<the CanvasSpec as a JSON string>"}]}` — a `records` write: read the current `spec_p`
  first, run the changed query, show the diff, get the yes. The same validation runs, and only
  the canvas's owner may change it.

## Red flags

| Thought | Reality |
|---|---|
| "I'll upload the HTML dashboard I built" | Never. Express it as a spec; the rest is a note or a sentence to the user. |
| "`has_more_rows` is true, the chart's close enough" | Every block is missing records. Aggregate in AQL: `GROUP BY` + `record_count`, then `sum`. |
| "I'll `count` the grouped rows" | That counts groups. `sum` the `record_count` column. |
| "The stage is probably `closed_won`" | Describe the picklist; values are item names. |
| "I'll save it and see if it validates" | Run it first. Save only a spec that ran. |
| "I'll add a `subtitle` / `color` key" | Unknown keys are rejected. Only the fields above. |
| "Team visibility is more useful" | Ask first; the whole instance sees it. |
| "`GROUP BY owner_alias_p`" | `GROUP BY` takes field paths; only `ORDER BY` takes aliases. |

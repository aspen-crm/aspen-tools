---
name: query-report
description: Use for a question about an Aspen object's records — a filtered or ranked list ("top 5 open opportunities by amount"), a count ("how many leads came in this week"), a total, average or median ("total pipeline", "average deal size"), a group-by ("pipeline by stage", "cases per owner"), or a trend by week, month, quarter or fiscal period ("deals closed per month", "average days in stage"). Writes AQL — GROUP BY, HAVING, COUNT/SUM/AVG/MEDIAN/MIN/MAX, the date functions and explicit joins — and runs it through /data/query and /data/count with execute_read_only_api_request. Also the AQL reference the other skills point to. Read-only.
---

# Query & report (AQL)

The hosted server has no natural-language planner and no report tool: **you write the AQL**.
Both endpoints are `safe`: send them through `execute_read_only_api_request`.

```
POST /api/v24.3/data/query   {"query": "SELECT … FROM … LIMIT n"}   → {columns, rows, has_more}
POST /api/v24.3/data/count   {"query": "ROWCOUNT FROM … WHERE …"}   → {count, has_more}
```

**Describe first** (`explore`): every field you select, filter, group or sort on comes from the
object's describe. A wrong name is refused (HTTP 422, `INVALID_QUERY`) with a `detail` that
names it and a `context.code` (`UNKNOWN_FIELD`, …) that classifies it.

## The grammar, in one screen

```
SELECT projection, … FROM object [AS alias] [, object([outer] on field) [AS alias] …]
  [WHERE condition] [GROUP BY key, …] [HAVING aggregate-condition]
  [ORDER BY field|alias [ASC|DESC], …] LIMIT n [OFFSET m]

ROWCOUNT FROM object [AS alias] [, object([outer] on field) [AS alias] …] [WHERE condition]
```

- **`LIMIT` is required** on every `SELECT`, at most **1000**; `OFFSET` at most **10,000**, and
  it comes after `LIMIT`. Page over an `ORDER BY` that ends in `id_p`, so pages don't overlap.
  `has_more: true` means rows remain past this page.
- **The server cuts a response at 64 KB** (`truncated: true`, and `body` arrives as a cut-off
  string). That, not `LIMIT`, is what bounds a page: a few hundred narrow rows fit, far fewer
  with long text. Select only the fields you need and check `truncated` on every page.
- **Past 10,000 rows, slice with `WHERE`**, not `OFFSET` — date ranges on `ct_p`, say — and
  page each slice. `id_p` takes only `=`, `!=`, `IN`, `NOT IN` and `IS [NOT] NULL`, so it
  cannot be a range cursor.
- **Literals follow the field type.** Checkbox, number, percentage and currency values are
  unquoted (`= true`, `> 500`; no leading zeros, `+` or scientific notation); every other type
  — text, date, datetime, time, id, picklist — is single-quoted (`= 'negotiation_c'`). The
  wrong form is refused. Escape quotes as `\'` and backslashes as `\\` (`\%` and `\_` only in
  `LIKE`). An `IN (…)` list is all quoted or all unquoted.
- **Date formats are exact:** a date field takes `'2026-01-01'`, a datetime field takes UTC with
  milliseconds, `'2026-01-01T00:00:00.000Z'` — `ct_p`, `mt_p` and `stage_entered_p` are
  datetimes, so a bare date on them is refused — and a time field takes `'09:30:00'`. Years
  must be in `1700`–`4000`.
- **Operators:** `= != < <= > >=`, `IN`, `NOT IN`, `IS NULL`, `IS NOT NULL`, `LIKE`, with
  `AND`, `OR` and parentheses. By type: text takes `= != IN NOT IN LIKE` and the null tests
  (`case_sensitive`, `url` and `phone` match case-sensitively; other text subtypes
  case-insensitively); number, date, datetime, time and converted currency also take
  `< <= > >=`; id, checkbox, picklist, uuid and polyid take only `= != IN NOT IN` and the null
  tests. There is no standalone `NOT`, `BETWEEN` or `<>`, and no field-to-field comparison.
- **Filter restrictions:** an entered currency field and a `field_ref` picklist take only
  `IS [NOT] NULL` (filter a currency's converted field instead); a `json` field is `SELECT`
  only (even `IS NULL` is refused); `= ''` on text is refused (empty text is stored as null:
  `IS NULL`, or `IS NOT NULL` for `!= ''`).
- **`LIKE` takes trailing wildcards only** (`%` and `_`) — `'Bio%'` and `'Bio_'` work, `'%Bio%'`
  is refused. A substring search is a search endpoint (`records`), not `LIKE`. Escape a literal
  `%` or `_` as `\%`, `\_`.
- **Sorting:** only fields describe marks **`sortable: true`** can be `ORDER BY` keys
  (`explore` lists which types sort). An entered currency amount is not sortable — sort by its converted field
  (`amountcc_p`, the field's `converted-amt`). Nulls sort last ascending, first descending.
- **Field functions** (aliased in `SELECT`): `LABEL(field)` for a picklist item's label (also
  object-, field-, object-type- and access-control-profile-reference fields — **not a record
  lookup**; dot-walk to the lookup's display field instead), and `LONGTEXT(field)` for a
  long-text field's full content (a plain long-text projection is cut at 255 characters).
  Neither can appear in `WHERE`.
- **Now, today, me** — the only functions a `WHERE` may compare against (also allowed aliased
  in an ungrouped `SELECT`, and `TODAY`/`NOW` inside `HAVING` aggregates):
  - `TODAY('<time zone>')` against a date field. The argument is a quoted item of the
    `time_zone_p` picklist — `'gmt_p'` for UTC, `'america_new_york_p'`, … — and is required.
    Use the user's zone when you know it; otherwise say the dates are UTC.
  - `NOW()` against a datetime field.
  - `CURRENT_USER()` with `=`/`!=`, only against a lookup, parent or polyid that targets
    `user_p` (not `user_p.id_p`) — `cb_p = CURRENT_USER()`, or through a `team_p` owner,
    `owner_p.user_p = CURRENT_USER()`.
- **Joins:** dot-walk through lookups (`owner_p.user_p.username_p AS owner_user`, several hops
  deep); through a polyid use the arrow, `owner_p->user_p.username_p AS owner`. Describe tells
  you which: `type: polyid` needs the arrow, `id`/`lookup` doesn't. A joined field comes back
  under its last field name, so alias it — output names must be unique. A file field joins only
  to the file's `id_p`, `name_p`, `size_p`, `extension_p`, `content_type_p` and audit fields;
  `file_p` cannot be a `FROM` target.
- **Parent to children: an explicit join.** Each entry after the first names a field **of that
  object** that points at the entry before it: `FROM account_p a, contact_p(on primary_account_p) c`.
  `(on …)` keeps only parents with a matching child, one row per child; `(outer on …)` keeps
  every parent, with nulls where there is none. Alias each entry and qualify fields with it
  (`a.name_p`, `c.name_p AS contact`).
- **Aliases:** a function projection must be aliased (`AS` is optional); at most 63
  characters, letters, digits and `_`, not starting with a digit or `veevagen_`.
  `WHERE`, `GROUP BY` and `HAVING` cannot use a `SELECT` alias (`ALIAS_OUT_OF_SCOPE`).
  `ORDER BY` can use the alias of a field, an aggregate, or a date bucket that is also a
  `GROUP BY` key — not of `LABEL`, `LONGTEXT`, `NOW`, `TODAY`, `CURRENT_USER` or a `*_DIFF`
  (sort by the field the function reads).
- No `SELECT *`, no `DISTINCT`. Parentheses nest at most 100 deep.
- Picklist values in a `WHERE` are item **names**, not labels.

## Answering a question

1. **Pick the object and fields** from describe. If you don't know the object, search
   (`records`).
2. **Say what you will run** in plain words — the filters, grouping and sort — so the user can
   see your reading of the question. On follow-up questions about current numbers or records,
   always run a fresh query rather than reusing an earlier turn's output. If answering requires
   a **batch query** (paging across many records, exporting a large set, or running a batch of
   queries across many records/objects), size it first with `ROWCOUNT`/`COUNT(*)` and
   **confirm the scope with the user before executing the batch**.
3. **Run it**, check `outcome`, and present the rows with labels (`LABEL(...)` or the
   picklist's item labels), not raw item names. When presenting ownership, check `describe/me`
   and refer to the signed-in user as **"you"**, not in the third person.
4. **Say how complete it is.** If the answer is a bounded page ("top 5"), say so. A total,
   average or count comes from an aggregate over every matching row — never from adding up a
   page.

## Counting

`ROWCOUNT FROM lead_p WHERE ct_p >= '2026-10-01T00:00:00.000Z'` on `/data/count` answers `body.count`. It is
its own verb on its own endpoint: `/data/query` refuses `ROWCOUNT`, and `/data/count` refuses
`SELECT`. Use it to size a job before reading anything.

**`ROWCOUNT` is exact only up to 10,000.** Past that it answers `10000` with
`has_more: true` — "more than 10,000", not a count. For the exact number, or a count alongside
other numbers, use `COUNT(*)` in a `SELECT` (below).

## Totals and averages — aggregates without GROUP BY

A `SELECT` whose projections are **all aggregates** returns exactly one row computed over every
row the `WHERE` matches — no paging, whatever the table size:

```
SELECT COUNT(*) AS n, SUM(amountcc_p) AS pipeline, AVG(amountcc_p) AS avg_deal,
       MAX(close_date_p) AS latest_close
FROM opportunity_p WHERE status_p = 'open_p' LIMIT 1
```

| Aggregate | Takes | Returns |
|---|---|---|
| `COUNT(*)` | — | the number of rows |
| `COUNT(field)` | a field of any type | the rows where it is not null |
| `SUM`, `AVG` | number, percentage, **converted** currency, a `*_DIFF` call | a number |
| `MEDIAN` | number, percentage, converted currency — **indexed or unique** fields only, on at most two different fields per query | a number |
| `MIN`, `MAX` | number, percentage, converted currency, date, datetime, time, a `*_DIFF` or `*_TRUNC` call | the argument's own type |

- **An entered currency amount is refused** by every aggregate but `COUNT`
  (`AGGREGATE_ARGUMENT_TYPE`). Aggregate its converted field — the entered field's
  `converted-amt` in describe (`amount_p` → `amountcc_p`) — which is in the instance's system
  currency. Read the system currency from `POST /api/v24.3/describe/config_p {"data": [{"name": "sysconfig_p"}]}`
  (`system_currency_p`, label from `currency_code_p`) and say which currency the total is in.
- Note that a custom `opportunity_p` record type may omit `status_p` (leaving it null) or add
  `_c` stages — describe `opportunity_p` and its record types before assuming `status_p = 'open_p'`
  covers every deal.
- `MIN`/`MAX` of a text field is refused; `COUNT(field)` counts its non-null values.
- Nulls are ignored. Over no rows, `COUNT` is `0` and the others are null — report "no
  matching records", not zero.
- The argument may dot-walk through a lookup or polyid like any field. Aggregates are not
  allowed in `WHERE`; that is what `HAVING` is for.

## Group-by reports

```
SELECT stage_p, COUNT(*) AS n, SUM(amountcc_p) AS pipeline
FROM opportunity_p WHERE status_p = 'open_p'
GROUP BY stage_p ORDER BY pipeline DESC LIMIT 100
```

- **Every projection is a grouping key or an aggregate.** Anything else is refused
  (`PROJECTION_NOT_GROUPED`), and so is **`LABEL(...)`** (`GROUPED_FUNCTION_PROJECTION`).
  Select the key, then map picklist item names to labels from the picklist describe.
- **Keys** are field paths, through a lookup or a polyid arrow
  (`owner_p->user_p.username_p`), a record's display-name field (`ownerdn_p`), or a date bucket
  (below). Several keys give one row per combination. Long text and `json` can't be keys, and a
  key is listed once.
- **Rows with no value form their own group**, returned as null — call it "(none)". Text keys
  group case-insensitively (`'Acme'` and `'acme'` are one group), except `case_sensitive`,
  `url` and `phone` subtypes, which group case-sensitively.
- **`ORDER BY`** takes aggregate aliases, grouped date-bucket aliases, and grouping keys that
  are `sortable: true` (`ORDER BY n DESC` for the biggest groups). Unsortable keys and
  **picklist or object-type keys cannot be sorted** — order by an aggregate, or sort the rows
  yourself. A query of only aggregates returns one row; ordering it by a field is refused (`ORDER_BY_NOT_GROUPED`).
- **`HAVING` filters groups**, `WHERE` filters rows before grouping:
  - its left side is an aggregate call, **repeated — never its alias**: `HAVING COUNT(*) > 5`,
    not `HAVING n > 5` (`ALIAS_OUT_OF_SCOPE`);
  - its right side is a literal: unquoted for `COUNT`, `SUM`, `AVG`, `MEDIAN` and a `*_DIFF`;
    for `MIN`/`MAX`, the field's own form (`HAVING MAX(close_date_p) >= '2027-01-01'`), or a
    quoted `YYYY-MM-DD` date literal for `MIN`/`MAX` of any `*_TRUNC` (including `DATETIME_TRUNC`);
  - `= != < <= > >=`, `IN`, `NOT IN`, `IS [NOT] NULL`, `AND`, `OR`, parentheses — no `LIKE`, no
    `TODAY(…)`/`NOW()` on the right side (they may sit inside an aggregate on the left);
  - without `GROUP BY` it filters the single all-rows group: one row or none.
- Grouped rows page with `LIMIT`/`OFFSET` like any others. Totals over groups you didn't fetch
  are not totals — page until `has_more` is false, or ask for the overall number with an
  ungrouped aggregate.

## Dates — buckets, durations and fiscal periods

Weeks start on Monday. Units are `'day'`, `'week'`, `'month'`, `'quarter'`, `'year'`.

| Function | Gives | Where it may appear |
|---|---|---|
| `DATE_TRUNC('month', date)` | the first day of the unit that holds the date | `SELECT`, `GROUP BY` key, inside `MIN`/`MAX` |
| `DATETIME_TRUNC('month', datetime, '<time zone>')` | the same, for the datetime's local date in that zone | as `DATE_TRUNC` |
| `CLOSE_PERIOD_DATE_TRUNC('quarterly_p', date)` | the start of the company's close period holding the date — `annual_p`, `quarterly_p` or `monthly_p`, from `close_period_p` | as `DATE_TRUNC` |
| `DATE_DIFF('day', start, end)` | unit boundaries crossed from start to end (negative if end is earlier) | `SELECT`, inside `SUM`/`AVG`/`MIN`/`MAX` |
| `DATETIME_DIFF('day', start, end, '<time zone>')` | the same, for datetimes read in that zone | as `DATE_DIFF` |
| `CLOSE_PERIOD_DATE_DIFF('monthly_p', start, end)` | close periods crossed from start to end | as `DATE_DIFF` |

- Operands are a field, through a lookup or polyid if needed, a quoted literal, or `TODAY(…)`
  — a date field for the `DATE_*` and `CLOSE_PERIOD_*` forms, a datetime field (or `NOW()`)
  for the `DATETIME_*` forms. `ct_p` and `mt_p` are datetimes: use `DATETIME_TRUNC`.
- **Bucket by grouping on the call**, and select the same call to name it; `ORDER BY` takes
  that alias:

  ```
  SELECT DATE_TRUNC('month', close_date_p) AS month, COUNT(*) AS won, SUM(amountcc_p) AS revenue
  FROM opportunity_p WHERE stage_p = 'closed_won_p' AND close_date_p >= '2026-01-01'
  GROUP BY DATE_TRUNC('month', close_date_p) ORDER BY month LIMIT 100
  ```

- **Fiscal quarters and years** are the company's close periods: group on
  `CLOSE_PERIOD_DATE_TRUNC('quarterly_p', close_date_p)`. A date no period covers comes back
  null (as does `CLOSE_PERIOD_DATE_DIFF` when either date is held by no period). Calendar quarters are `DATE_TRUNC('quarter', …)` — say which one you used.
- **None of them filters.** A date function in `WHERE` is refused; filter on the raw field
  (`close_date_p >= '2026-01-01' AND close_date_p < '2026-04-01'`) or compare it to `TODAY(…)`.
- In a grouped query, a `*_DIFF` that reads a field must sit inside an aggregate:
  `AVG(DATE_DIFF('day', start_date_p, end_date_p))`. Both operands share one type: dates for
  `DATE_DIFF`, datetimes for `DATETIME_DIFF` — check each field's `type`, since a date and a
  datetime can't be mixed.
- **Time in stage** is kept for you: `opp_stage_hist_p` and `lead_stage_hist_p` hold one row
  per record and stage with `days_p`. A record's current open stage has `days_p` null, while
  skipped stages and closed stages have `days_p = 0` — filter `WHERE days_p > 0` (or exclude
  closed/skipped rows) when averaging active time in stage:
  `SELECT stage_p, AVG(days_p) AS avg_days FROM opp_stage_hist_p WHERE days_p > 0 GROUP BY stage_p LIMIT 100`.
- **Activity volume and engaged contacts** have dedicated endpoints (`records`):
  `POST /api/v24.3/data/activity-feed/count` counts a record's emails/meetings/activities over
  `[start, end)`, and `POST /api/v24.3/data/activity-feed/engaged-contacts` ranks an Account,
  Case or Opportunity's most active contacts over `[start, end)`.

## Numbers

Every value comes back as a **string** — amounts, counts, aggregates (`"50000.00"`, `"284"`)
— except a checkbox cell, which is a JSON boolean. Parse before you add, compare or format.
`AVG` and `MEDIAN` return many decimal places; round for display.

**Currency:** the entered amount (`amount_p`) is in the record's own currency, named by its
currency lookup (`ccode_p` → a `currency_p` record). Select `ccode_p.currency_code_p` for the
code's picklist name (`usd_p`) and show its label (`USD`) — never assume a currency. The
converted amount (`amountcc_p`) is in the instance's system currency (`sysconfig_p.system_currency_p`
from `/describe/config_p`), which is what aggregates and sorting use.

## Red flags

| Thought | Reality |
|---|---|
| "I'll page through and add up the amounts" | One `SELECT SUM(…), COUNT(*) … LIMIT 1` gives the exact total. |
| "`SUM(amount_p)`" | Refused for an entered currency. `SUM(amountcc_p)` — the converted field. |
| "`ORDER BY amount_p`" | Not sortable. `ORDER BY amountcc_p`; check `sortable` in describe. |
| "`LIMIT 5000` will fetch everything" | `LIMIT` stops at 1000, and 64 KB cuts the page first. Narrow the fields, check `truncated`. |
| "`OFFSET 20000`" | `OFFSET` stops at 10,000. Slice the set with `WHERE` and page each slice. |
| "`WHERE is_won_c = 'true'`" | Checkbox is unquoted: `= true`. |
| "`WHERE amount_c = '500'`" | Number is unquoted: `= 500`. |
| "`LIKE '%acme%'`" | Trailing wildcard only. Search for a substring (`records`). |
| "`TODAY()`" | It takes a time zone: `TODAY('gmt_p')`, or the user's zone. |
| "One query per month, then add them up" | One grouped query: `GROUP BY DATE_TRUNC('month', …)`. |
| "`WHERE DATE_TRUNC('month', close_date_p) = '2026-03-01'`" | Date functions don't filter. Use the raw range: `>= '2026-03-01' AND < '2026-04-01'`. |
| "Calendar Q1 is their Q1" | Their fiscal calendar is `close_period_p`: `CLOSE_PERIOD_DATE_TRUNC('quarterly_p', …)`. |
| "`SELECT LABEL(stage_c), COUNT(*) …`" | Refused in a grouped query. Select `stage_c` and map labels. |
| "`HAVING n > 5`" | `HAVING` can't see aliases. Repeat the aggregate: `HAVING COUNT(*) > 5`. |
| "`GROUP BY stage_c ORDER BY stage_c`" | A picklist key can't be sorted in a grouped query. Order by an aggregate. |
| "`owner_p.username_p`" | If `owner_p` is a polyid, it's `owner_p->user_p.username_p`. On some objects it points at `team_p`, not `user_p`. Describe. |
| "`LABEL(customer_p)` for the account name" | `LABEL` is for picklists. Dot-walk: `customer_p->account_p.name_p`, or the display field `customerdn_p`. |
| "A parent can't reach its children, so I'll loop" | An explicit join: `FROM account_p a, contact_p(on primary_account_p) c`. |
| "`ROWCOUNT` said 10000" | With `has_more: true` that means "more than 10,000". `COUNT(*)` gives the exact number. |
| "`ROWCOUNT` on `/data/query`" | Refused there. `ROWCOUNT` goes to `/data/count`; `/data/query` takes `SELECT` only. |
| "Count all contacts" | `contact_p` keeps inactive and merged rows too: add `status_p = 'active_p'` for live contacts. |
| "`WHERE ct_p >= '2026-10-01'`" | `ct_p` is a datetime: `'2026-10-01T00:00:00.000Z'`. |
| "`WHERE amount_p > 500`" | Entered currency can't be filtered. `amountcc_p > 500`. |
| "No rows, so the answer is zero" | Check `outcome` — a refused query is not an empty result. |

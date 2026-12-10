---
name: contact-merge
description: Use when asked to find duplicate contacts, to merge, de-duplicate, dedupe, combine, or unmerge/split contact_p records, or to inactivate, reactivate, delete or remove a contact on an Aspen instance — fold a duplicate into a survivor, reverse a merge, or change a contact's Active/Inactive/Merged status. Drives the platform's duplicate-search, merge, unmerge, inactivate, reactivate and remove endpoints (/crm/contact/duplicates/search, /crm/merge/contact_p, /crm/unmerge/contact_p, /crm/inactivate|reactivate|remove/contact_p) through execute_api_request; comparing and editing the contacts goes through records. Contacts only — there is no account merge.
---

# Contacts: merge, unmerge, status, remove

A contact's **status** — `status_p`: Active, Inactive or Merged — and its `merged_into_p`
pointer are kept by the platform's own endpoints, never by a records update. `merged_into_p`
is set exactly while the status is Merged.

```
POST /api/v24.3/crm/contact/duplicates/search   {"data": {"first_name_p": "Ana", "last_name_p": "Diaz", "work_email_p": "ana@acme.com"}}
POST /api/v24.3/crm/merge/contact_p             {"data": [{"survivor_id": "<id_p>", "merged_id": "<id_p>", "merge_reason": "why"}]}
POST /api/v24.3/crm/unmerge/contact_p           {"data": [{"merge_id": "<contact_merge_p id_p>", "unmerge_reason": "why"}]}
POST /api/v24.3/crm/inactivate/contact_p        {"data": [{"id": "<id_p>"}]}
POST /api/v24.3/crm/reactivate/contact_p        {"data": [{"id": "<id_p>"}]}
POST /api/v24.3/crm/remove/contact_p            {"data": [{"id": "<id_p>"}]}
```

Duplicate search is `safe` (`execute_read_only_api_request`). The other five go through
`execute_api_request`, each after the user's yes. A signed-in user sends **exactly one row**
per request to every one of them, and must be able to see the contacts it names.

## What the statuses mean

- **Active** — the normal state. Only Active contacts appear in contact search and duplicate
  search.
- **Inactive** — kept, but out of play: set by inactivate, or by a remove that had to keep the
  record. Only the system may edit it or point a new record at it; a records update is refused
  ("This Contact is inactive and cannot be edited"), and a new reference to it is refused
  ("Reactivate it before making changes").
- **Merged** — folded into a survivor (`merged_into_p`). Same restrictions as Inactive; the
  refusal says "Write to the surviving contact instead".

Queries still return every status. **Select `status_p` whenever the answer depends on it**, and
filter on `status_p = 'active_p'` for "our contacts" (the items are `active_p`, `inactive_p`,
`merged_p`).

## What a merge is — set the expectation first

A merge sets the duplicate's status to Merged and points it at the survivor, and writes one
append-only `contact_merge_p` event recording the pair, who did it and why. It also moves the
duplicate's **follows and ownership**:

- every team member who followed the duplicate now follows the survivor;
- an unowned survivor takes the duplicate's `owner_p`; an owned survivor keeps its owner, and
  the duplicate's owner starts following it;
- contacts already merged into the duplicate are moved onto the new survivor in the same
  transaction, each listed under `repointed` with its own new `merge_id`.

**No field data is copied**, and nothing else that points at the duplicate — opportunities,
roles, activities, notes, or custom `_c` child objects — is repointed. Both records stay. So
when the duplicate holds a better value (a mobile number, the current email, or a customer `_c`
field), **carry it over before merging** with an ordinary `records` update on the survivor.

An unmerge clears the pointer, sets the duplicate back to Active and marks the event
`unmerged_p`. It restores no field and never touches the survivor: follows and ownership the
merge moved stay where they went, and contacts the merge `repointed` stay on the survivor.

## Merge — find, pick, carry over, confirm, run, prove

1. **Find the candidates.** `duplicates/search` with what you know of the person (any of
   `first_name_p`, `last_name_p`, `work_email_p`, `personal_email_p`, `mobile_phone_p`,
   `office_phone_p`, `linkedin_profile_p`; at least one, and no `%` in a value, or it is refused
   `INVALID_INPUT`, HTTP 422) returns up to 10 ranked `data.candidates[].contact` maps (`id_p`,
   names, emails, phones, `primary_account_p` as the account's name), Active contacts only. Or
   query `contact_p` on `work_email_p`, or `last_name_p` + `first_name_p`. **"Find our
   duplicates"** with no person named is one grouped query (`query-report`) — every name held
   by more than one Active contact:
   `SELECT last_name_p, first_name_p, COUNT(*) AS n FROM contact_p WHERE status_p = 'active_p' GROUP BY last_name_p, first_name_p HAVING COUNT(*) > 1 ORDER BY n DESC LIMIT 100`
   — then `duplicates/search` each group to rank it. A shared name is a lead, not a match:
   compare email and account before calling it a duplicate. **Describe `contact_p` fresh** so
   you include any customer `_c` fields, read both contacts in full (including `status_p` and
   `is_private_p`), and show them side by side.
2. **Check both are mergeable.** Both must be Active; neither may be private (`is_private_p`).
3. **Pick the survivor with the user.** When asked to choose: the canonical work email, the
   fuller and more recent data, more related records (activity, opportunities, roles). Say
   which and why.
4. **Carry over** what the duplicate has and the survivor lacks — a normal update (`records`).
5. **Required: confirm the pair in the conversation:** survivor (`id_p`, name, email) /
   merged (`id_p`, name, email) / reason, and that the duplicate's followers and (for an
   unowned survivor) owner move over. Get an explicit **yes**, then send.
6. **Read the row:** `outcome: succeeded`, `body.data[0]` with `merge_id`, `survivor_id`,
   `merged_id` and `repointed`. **Keep the `merge_id`** — it is the only key an unmerge takes.
7. **Prove it.** Query the duplicate: `status_p` is Merged and `merged_into_p` equals the
   survivor. Report both names, their `id_p`s, the `merge_id`, and any contacts `repointed`.

**One pair per request.** For a list of pairs, confirm the whole list once as a table, then
send one request per pair, and report a table of outcomes. Stop on the first auth or
request-level failure; a row `FAILURE` is that pair's outcome, not a reason to stop the rest.

**Never send `merge_source`.** The instance attributes a user's merge to the user; a user
request that names a source is refused.

## Unmerge — find the event, confirm, run, prove

1. **Find the `merge_id`:** from your merge report, or
   `SELECT id_p, survivor_p, merged_p, unmerged_p, merge_reason_p, ct_p FROM contact_merge_p WHERE merged_p = '<duplicate id_p>' ORDER BY ct_p DESC LIMIT 10`
   and take the row with `unmerged_p` false. Its `id_p` is the `merge_id`.
2. **Required: confirm** survivor / merged / when / original reason, and that follows and
   ownership stay with the survivor; get a **yes**.
3. **Send** the unmerge with an `unmerge_reason` (free text, up to 255 characters, like
   `merge_reason`).
4. **Prove it:** the duplicate's `merged_into_p` is now empty and its `status_p` is Active.

A user's unmerge is remembered: the platform will never again merge that pair automatically
(`CANNOT_REMERGE` for a system merge), though a person can still merge it by hand. Say so when
the user splits a pair a sync created.

## Inactivate, reactivate, remove

- **Inactivate** sets an Active contact to Inactive. Inactivating a survivor leaves the contacts
  merged into it Merged.
- **Reactivate** sets an Inactive contact back to Active. A Merged contact comes back through an
  unmerge instead.
- **Remove** is how a contact goes away: it **deletes** the contact, or sets it **Inactive**
  when it must be kept — it is linked to an external sync, or other records block the delete.
  The row says which: `body.data[0].outcome` is `DELETED` or `INACTIVATED`. A delete is
  permanent.

A plain `DELETE /data/contact_p` is refused: contacts are not deletable. For each: show the
contact (name, `id_p`, status), say what will happen — for a remove, that it may delete it for
good or keep it Inactive — **Required:** get the yes, send one row, then read `status_p` (or
`ROWCOUNT` for a delete) to prove it. Re-sending an inactivate to an Inactive contact, or a
reactivate to an Active one, succeeds without writing.

## Route on the row's `status`, then the failure's `error_type`

A row's failure is `body.data[0].failures[0]` (`error_type`, optional `subtype`, `context`). One
failed row comes back as `outcome: failed`; a whole request refused has `body.failures` and no
`data`.

| What comes back | Meaning / do |
|---|---|
| `SUCCESS` | Applied — or already applied (the same pair twice returns the existing `merge_id`; an already-reversed unmerge writes nothing only if the contact has not since been merged again; an inactivate of an Inactive or a reactivate of an Active contact writes nothing). Prove it. |
| `FAILURE` · `INVALID_INPUT` | An id names no contact the user can see ("No contact exists with id …"), or the two references resolve to one contact. Re-read both; ask. |
| HTTP 422 `INVALID_DATA`, "A contact cannot be merged into itself." | Both ids are one contact. Nothing was touched; re-read the pair. |
| `FAILURE` · `ALREADY_MERGED` | The duplicate is already merged into someone else — `context.resolved_survivor_id` names whom. Show the user; re-aiming it needs an unmerge first. |
| `FAILURE` · `SURVIVOR_MERGED` | Your survivor is itself merged; `context.resolved_survivor_id` is its root. Offer to merge into the root. |
| `FAILURE` · `INVALID_STATE` (merge) | A party is Inactive. Reactivate it first if the user wants the merge. |
| `FAILURE` · `PRIVATE_CONTACT` | A party is private (`is_private_p`); a private contact can't be merged. Tell the user. |
| `FAILURE` · `CANNOT_REMERGE` | A person deliberately separated this pair (blocks system merges). Terminal — tell the user. |
| `FAILURE` · `MERGE_SUPERSEDED` (unmerge) | That merge was already reversed and the contact was later merged again; `context.live_merge_id` names the live merge (and `context.resolved_survivor_id` its survivor). Confirm with the user before unmerging the live event. |
| `FAILURE` · `INVALID_DATA` (unmerge) | No such `merge_id`, or not visible. Re-query `contact_merge_p`. |
| `FAILURE` · `INVALID_STATE` (unmerge) | The survivor has since been merged, or the pointer no longer matches the event. Show the current `merged_into_p`; ask. |
| `FAILURE` · `INVALID_STATE` (inactivate, reactivate, remove) | The contact is Merged. Unmerge it first if that is what the user wants. |
| `FAILURE` · `BATCH_ERROR` (remove) | Deleting the contact would delete or clear more than 1000 other records; it was neither deleted nor inactivated. Tell the user. |
| `body.failures`, no `data` (HTTP 400/422) | The request shape was refused (more than one row, a `merge_source`, a party named twice or not at all, an unknown field, a missing id) — nothing was touched. Fix and resend. |
| A tool error that the path is not served | This instance's build lacks that endpoint. The user does it in the app. |

## Non-negotiables

- **Contacts only.** There is no account merge on the platform — no endpoint, no pointer on
  `account_p`. Say so; don't invent one with `_c` fields.
- **Never write `status_p`, `merged_into_p` or `contact_merge_p` with a records update.** The
  instance refuses all three.
- **Both contacts must be visible to the user.** A contact they can't see reads as
  `INVALID_INPUT` (for an unmerge, as no such `merge_id`); that is the boundary, not a bug.
- **Merged and Inactive contacts still show up in queries.** Select `status_p` whenever the
  answer depends on it.
- **Never merge by deleting.** A remove destroys the record and its history; a merge keeps both.

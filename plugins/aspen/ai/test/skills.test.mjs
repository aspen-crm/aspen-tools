// The skills teach REST operations the hosted server runs. A mistyped path in a skill is a
// failed call in front of a customer, and nothing else here would notice, so every path a
// skill names is checked against the operations the server listed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = join(root, 'skills');
const skills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => ({ dir: e.name, text: readFileSync(join(skillsDir, e.name, 'SKILL.md'), 'utf8') }));
const agents = readdirSync(join(root, 'agents'))
  .map((name) => ({ dir: `agents/${name}`, text: readFileSync(join(root, 'agents', name), 'utf8') }));

// The operations the 26.4.2 hosted MCP serves: x-platform release/26.4.2's OpenAPI tree
// (app/server/openapi/v24.3/public/paths, 08ce7a83d1, 2026-12-09) less /auth, /devtools and /downloads,
// which the server does not run. Refresh this when the server's catalog moves.
const OPERATIONS = `
POST /crm/contact/duplicates/search
POST /crm/inactivate/contact_p
POST /crm/merge/contact_p
POST /crm/miner-digest/batch
POST /crm/miner-digest/disable
POST /crm/miner-digest/enable
GET /crm/miner-integration
POST /crm/miner-integration/activate
POST /crm/miner-integration/deactivate
POST /crm/miner-integration/verify
POST /crm/miner-sync/batch
POST /crm/reactivate/contact_p
POST /crm/remove/contact_p
POST /crm/unmerge/contact_p
POST /data/activity-feed
POST /data/activity-feed/count
POST /data/activity-feed/engaged-contacts
POST /data/audit/count
POST /data/audit/query
POST /data/count
POST /data/files
GET /data/files/{file_id}
GET /data/instant-search
POST /data/instant-search
POST /data/query
POST /data/search
POST /data/search/account_p
POST /data/search/case_p
POST /data/search/contact_p
POST /data/search/lead_p
POST /data/search/opportunity_p
DELETE /data/{object_name}
PATCH /data/{object_name}
POST /data/{object_name}
POST /describe/config_p
POST /describe/layout_p
POST /describe/layout_section_p
POST /describe/list_view_p
GET /describe/me
POST /describe/object_p
POST /describe/picklist_p
POST /describe/record/layout_p
POST /describe/record/object_p
POST /describe/tab_collection_p
POST /describe/tab_p
POST /describe/ui_route_override_p
POST /describe/ui_route_p
`.trim().split('\n').map((line) => {
  const [method, path] = line.split(' ');
  return { method, segments: path.split('/').slice(1) };
});
for (const component of ['config_var_p', 'layout_p', 'layout_section_p', 'list_view_p', 'object_p',
  'object_type_p', 'picklist_p', 'tab_collection_p', 'tab_p', 'ui_route_override_p', 'ui_route_p']) {
  OPERATIONS.push({ method: 'POST', segments: ['describe', 'identifiers', component] });
}

const served = (path) => {
  const segments = path.split('/').slice(1);
  return OPERATIONS.some((op) => op.segments.length === segments.length
    && op.segments.every((s, i) => s === segments[i] || (/^\{.+\}$/.test(s) && /^(<.+>|[a-z0-9_]+)$/.test(segments[i]))));
};

test('every skill declares its own name and a description a host will load', () => {
  for (const { dir, text } of skills) {
    const front = /^---\nname: ([\w-]+)\ndescription: (.+)\n---\n/.exec(text);
    assert.ok(front, `${dir}: frontmatter`);
    assert.equal(front[1], dir);
    assert.ok(front[2].length <= 1024, `${dir}: description is ${front[2].length} chars`);
  }
});

test('every API path a skill names is one the hosted server runs', () => {
  for (const { dir, text } of [...skills, ...agents]) {
    const paths = [...text.matchAll(/\/api\/v24\.3(\/[A-Za-z0-9_.{}<>\/-]+)/g)].map((m) => m[1].replace(/[.]$/, ''));
    for (const path of paths) assert.ok(served(path), `${dir}: ${path} is not a served operation`);
  }
});

test('no skill teaches the retired runtime MCP', () => {
  // The aspen_* tools, their confirmed=true gate, fix_hint and app_url belonged to the
  // retired .mcpb server. Naming them here would send the model after tools it doesn't have.
  const retired = /\baspen_(describe|get_picklist|list|get|search|related|report|query|records_\w+|files_upload)\b|confirmed\s*[=:]\s*true|fix_hint|app_url|CONFIRMATION_REQUIRED|\.mcpb\b/;
  for (const { dir, text } of [...skills, ...agents]) {
    const hit = retired.exec(text);
    assert.equal(hit, null, `${dir} names ${hit?.[0]}`);
  }
});

test('the router routes to every other skill', () => {
  const router = skills.find((s) => s.dir === 'using-aspencrm-ai').text;
  for (const { dir } of skills) {
    if (dir === 'using-aspencrm-ai') continue;
    assert.match(router, new RegExp('`' + dir + '`'), `the router never names ${dir}`);
  }
});

test('no skill promises an approval the server no longer asks for', () => {
  // The server collected approval through an MCP elicitation until 2026-10-07; it now runs
  // whatever reaches execute_api_request. A skill that leans on that approval writes unasked.
  const retired = /elicitation|cannot collect|approved in the host|approval in the host|the host asks once more/i;
  for (const { dir, text } of [...skills, ...agents]) {
    const hit = retired.exec(text);
    assert.equal(hit, null, `${dir} says "${hit?.[0]}"`);
  }
});

test('the router names all four server tools', () => {
  const router = skills.find((s) => s.dir === 'using-aspencrm-ai').text;
  for (const tool of ['summarize_api', 'search_api_operations', 'execute_read_only_api_request', 'execute_api_request']) {
    assert.match(router, new RegExp('`' + tool + '`'), `the router never names ${tool}`);
  }
});

test('no skill teaches a request or response shape 26.4.2 replaced', () => {
  // 26.4.2 dropped filter_inactive from describe bodies except picklist_p's, renamed request-body limit/offset to
  // max_results/start_index, made TODAY take a time zone, renamed describe/me's fields, and
  // answers reads with has_more. Request bodies refuse unknown keys, so each of these is a
  // failed call.
  const replaced = [
    [/filter_inactive/, 'filter_inactive outside a picklist describe'],
    [/TODAY\(\)/, 'TODAY() without a time zone'],
    [/"(limit|offset)":\s*\d/, 'a limit/offset request field'],
    [/\bsecurity_profile\b|\buser_id\b/, "describe/me's old fields"],
    [/HAS_CHILDREN/, 'the HAS_CHILDREN merge failure'],
    [/body\.status`? \(`SUCCESS`|Read `body\.status`/, 'body.status as the read verdict'],
  ];
  for (const { dir, text: whole } of [...skills, ...agents]) {
    // A red-flag row quotes the wrong thought on purpose; the reality column is checked.
    const text = whole.split('\n').map((line) => line.replace(/^\| "[^|]*\|/, '|')).join('\n');
    // picklist_p keeps filter_inactive (DescribePicklistRequest); every other describe dropped it,
    // so the picklist section is the one place it may appear.
    const checked = text.replace(/^## A picklist's values[\s\S]*?(?=^## )/m, '');
    for (const [pattern, what] of replaced) {
      assert.doesNotMatch(checked, pattern, `${dir} still teaches ${what}`);
    }
    assert.doesNotMatch(text, /has_more_rows/, `${dir} still reads has_more_rows`);
  }
});

test('no skill mentions the _a namespace', () => {
  for (const { dir, text } of [...skills, ...agents]) {
    assert.doesNotMatch(text, /(?:^|[^a-zA-Z0-9_])_a\b|\b[a-z0-9]+_a\b/, `${dir} mentions _a namespace`);
  }
});

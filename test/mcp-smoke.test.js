// Starts the real server over stdio and calls its tools like an AI client would.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const OUT = path.join(HERE, 'output');
fs.rmSync(OUT, { recursive: true, force: true });

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(ROOT, 'server.js')],
  env: { ...process.env, EGRESS_OUTPUT_DIR: OUT },
});
const client = new Client({ name: 'smoke-test', version: '1.0.0' });
await client.connect(transport);

const textOf = (r) => r.content.map((c) => c.text).join('\n');
const call = (name, args = {}) => client.callTool({ name, arguments: args });

const tools = (await client.listTools()).tools.map((t) => t.name).sort();
assert.deepEqual(tools, [
  'calculate_occupant_load', 'check_event_plan', 'compare_jurisdictions', 'generate_permit_pack',
  'get_jurisdiction_rules', 'get_plan_template', 'list_jurisdictions', 'max_capacity', 'render_floor_plan_svg',
]);
console.log('ok   9 tools listed');

const list = JSON.parse(textOf(await call('list_jurisdictions')));
assert.equal(list.loaded.length, 8);
console.log('ok   list_jurisdictions');

assert.match(textOf(await call('get_plan_template')), /"exits"/);
console.log('ok   get_plan_template');

const rules = JSON.parse(textOf(await call('get_jurisdiction_rules', { jurisdiction: 'Germany' })));
assert.equal(rules.id, 'DE-VSTAETTV');
console.log('ok   get_jurisdiction_rules');

const occ = JSON.parse(textOf(await call('calculate_occupant_load', { jurisdiction: 'AU', zones: [{ use: 'standing', area: 30 }, { use: 'dining_tables', rect: [0, 0, 10, 10] }] })));
assert.equal(occ.total, 200); // 30/0.3 + 100/1
console.log('ok   calculate_occupant_load');

const planPath = path.join(ROOT, 'examples', 'gala-dinner-metric.json');
const check = textOf(await call('check_event_plan', { plan_path: planPath }));
assert.match(check, /: FAIL/);
assert.match(check, /Max capacity for this layout: 480/);
console.log('ok   check_event_plan (plan_path)');

const plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'us-concert-imperial.json'), 'utf8'));
const cap = JSON.parse(textOf(await call('max_capacity', { plan })));
assert.equal(cap.max_capacity, 1000);
console.log('ok   max_capacity (inline plan)');

const cmp = textOf(await call('compare_jurisdictions', { plan, jurisdictions: ['US', 'UK', 'DE'] }));
assert.match(cmp, /US-IBC-2021/);
console.log('ok   compare_jurisdictions');

const svg = textOf(await call('render_floor_plan_svg', { plan }));
const svgFile = svg.split('\n')[0].replace('Saved floor plan: ', '');
assert.ok(fs.readFileSync(svgFile, 'utf8').startsWith('<svg'));
console.log('ok   render_floor_plan_svg');

for (const [p, j] of [[planPath, 'GB'], [path.join(ROOT, 'examples', 'us-concert-imperial.json'), 'US']]) {
  const pack = textOf(await call('generate_permit_pack', { plan_path: p, jurisdiction: j }));
  const file = pack.split('\n')[0].replace('Permit pack saved: ', '');
  const html = fs.readFileSync(file, 'utf8');
  assert.ok(html.includes('<svg') && html.includes('Sign-off'));
  console.log(`ok   generate_permit_pack ${j} -> ${path.basename(file)}`);
}

const bad = await call('check_event_plan', { plan: { jurisdiction: 'US', room: { width: 10, depth: 10 }, exits: [{ x: 0, y: 5 }] } });
assert.equal(bad.isError, true);
assert.match(textOf(bad), /clear width/);
console.log('ok   errors come back as readable messages');

await client.close();
console.log('\nMCP smoke test passed');

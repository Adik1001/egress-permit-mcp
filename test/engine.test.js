// Engine tests with numbers worked out by hand from the code tables.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluatePlan, maxCapacity, compareJurisdictions, PlanError, listJurisdictions } from '../src/engine.js';
import { renderHtml, renderSvg } from '../src/report.js';
import { ukExitCapacity } from '../src/rules/gb-eng-adb.js';
import { unitsOfPassage } from '../src/rules/fr-erp.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => JSON.parse(fs.readFileSync(path.join(HERE, '..', 'examples', f), 'utf8'));
const byId = (r, id) => r.checks.find((c) => c.id === id);
let passed = 0;
const t = (name, fn) => {
  try { fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); process.exitCode = 1; }
};

const gala = load('gala-dinner-metric.json');
const concert = load('us-concert-imperial.json');

t('England gala: 620 people from Table D1 (bar 40/0.5 + dance 60/0.5 + dining 420/1.0)', () => {
  const r = evaluatePlan(gala, 'GB-ENG-ADB').result;
  assert.equal(r.occupant_load.calculated, 620);
  assert.equal(r.occupant_load.used_for_checks, 620);
});

t('England gala: largest exit discounted leaves 480 < 620, so FAIL', () => {
  const r = evaluatePlan(gala, 'GB-ENG-ADB').result;
  assert.equal(byId(r, 'egress_width').status, 'fail');
  assert.match(byId(r, 'egress_width').provided, /^480 people/);
  assert.equal(byId(r, 'exit_count').status, 'pass');
  assert.equal(r.verdict, 'FAIL');
  assert.equal(maxCapacity(gala, 'GB-ENG-ADB').max_capacity, 480);
});

t('US gala: 519 people (130 + 115 + 72 + 115 + 87), 3 exits needed, passes', () => {
  const r = evaluatePlan(gala, 'US-IBC-2021').result;
  assert.equal(r.occupant_load.calculated, 519);
  assert.match(byId(r, 'exit_count').required, /^3 /);
  assert.equal(r.verdict, 'PASS');
  assert.equal(byId(r, 'main_exit').status, 'pass');
});

t('US concert (ft): net area minus desk and bar counter = 935 + 456 = 1,391 people; needs 4 exits, has 3', () => {
  const r = evaluatePlan(concert, 'US-IBC-2021').result;
  assert.equal(r.occupant_load.calculated, 1391); // (4800-128)/5 -> 935, (2400-120)/5 -> 456
  assert.equal(byId(r, 'exit_count').status, 'fail');
  assert.match(byId(r, 'exit_count').required, /^4 /);
});

t('US concert: 1,391 x 0.2 in = 278.2 in needed, 288 in given; 144 in left after losing the main door is over 50%', () => {
  const r = evaluatePlan(concert, 'US-IBC-2021').result;
  assert.equal(byId(r, 'egress_width').status, 'pass');
  assert.equal(byId(r, 'lose_one_exit').status, 'pass');
  assert.equal(byId(r, 'main_exit').status, 'pass');
  assert.equal(byId(r, 'travel_distance').status, 'pass');
  const cap = maxCapacity(concert, 'US-IBC-2021');
  assert.equal(cap.by_exits, 1000); // 3 exits allow up to 1,000 people
  assert.equal(cap.max_capacity, 1000);
});

t('England exit capacity bands (Table 2.3)', () => {
  const cases = [[0.749, 0], [0.75, 60], [0.849, 60], [0.85, 110], [1.049, 110], [1.05, 220], [1.1, 220], [1.2, 240], [2.4, 480]];
  for (const [w, c] of cases) assert.equal(ukExitCapacity(w), c, `width ${w}`);
});

t('France units of passage with 5% tolerance (CO 36, CO 44)', () => {
  const cases = [[0.84, 0], [0.86, 1], [0.9, 1], [1.32, 1], [1.33, 2], [1.4, 2], [1.71, 3], [1.8, 3], [2.4, 4]];
  for (const [w, n] of cases) assert.equal(unitsOfPassage(w), n, `width ${w}`);
});

t('France gala: 6 UP provided, 7 UP needed for 620 people; capacity 600', () => {
  const r = evaluatePlan(gala, 'FR-ERP').result;
  assert.equal(byId(r, 'egress_width').status, 'fail');
  assert.equal(maxCapacity(gala, 'FR-ERP').max_capacity, 600);
});

t('Australia gala: 2 m + 0.5 m × ceil(420/75) = 5.0 m needed, 4.8 m given; capacity 575', () => {
  const r = evaluatePlan(gala, 'AU-NCC-2025').result;
  assert.match(byId(r, 'egress_width').required, /^5\.00 m/);
  assert.equal(maxCapacity(gala, 'AU-NCC-2025').max_capacity, 575);
});

t('Germany gala: 620 visitors need 7 × 0.6 = 4.2 m, 4.8 m given', () => {
  const r = evaluatePlan(gala, 'DE-VSTAETTV').result;
  assert.equal(r.occupant_load.calculated, 620);
  assert.equal(byId(r, 'egress_width').status, 'pass');
  assert.equal(maxCapacity(gala, 'DE-VSTAETTV').by_exits, 800);
});

t('India gala: 457 people; 2.4 m door counts as 2,250 mm; doors under 2,000 mm fail', () => {
  const r = evaluatePlan(gala, 'IN-NBC-2016').result;
  assert.equal(r.occupant_load.calculated, 457);
  assert.equal(byId(r, 'door_min_width').status, 'fail');
  assert.equal(maxCapacity(gala, 'IN-NBC-2016').by_exits, 326); // 4250 mm / 13 mm
});

t('Walking distance in an empty room matches straight-line geometry (within 3%)', () => {
  const plan = { jurisdiction: 'DE', room: { width: 20, depth: 10 }, expected_attendance: 100, exits: [{ x: 0, y: 5, width: 1 }] };
  const r = evaluatePlan(plan).result;
  const d = byId(r, 'travel_distance').worst_point.distance_m;
  const exact = Math.hypot(20, 4.5);
  assert.ok(d > exact * 0.97 && d < exact * 1.03, `got ${d}, expected about ${exact.toFixed(2)}`);
});

t('Walking distance goes around a wall-like obstacle', () => {
  const plan = { jurisdiction: 'DE', room: { width: 20, depth: 10 }, expected_attendance: 100, exits: [{ x: 0, y: 5, width: 1 }], obstacles: [{ name: 'Partition', rect: [10, 0, 1, 9] }] };
  const r = evaluatePlan(plan).result;
  const d = byId(r, 'travel_distance').worst_point.distance_m;
  assert.ok(d > 22, `expected a detour longer than 22 m (straight line about 20.5 m), got ${d}`);
  assert.equal(byId(r, 'travel_distance').status, 'pass');
});

t('Room closed in by obstacles is reported', () => {
  const plan = { jurisdiction: 'GB', room: { width: 20, depth: 10 }, default_use: 'standing', exits: [{ x: 0, y: 5, width: 1.2 }, { x: 5, y: 10, width: 1.2 }], obstacles: [{ rect: [10, 0, 1, 10] }] };
  const r = evaluatePlan(plan).result;
  assert.equal(byId(r, 'unreachable_area').status, 'fail');
});

t('Russia uses declared attendance; 450 people need 2 exits of 1.2 m', () => {
  const r = evaluatePlan(gala, 'RU').result;
  assert.equal(r.occupant_load.used_for_checks, 450);
  assert.equal(byId(r, 'exit_count').status, 'pass');
  assert.equal(byId(r, 'door_min_width').status, 'pass');
  assert.equal(byId(r, 'exit_separation').status, 'pass');
  assert.equal(r.verdict, 'PASS WITH NOTES');
});

t('Russia without attendance fails clearly', () => {
  const { expected_attendance, ...noAtt } = gala;
  const r = evaluatePlan(noAtt, 'RU').result;
  assert.equal(byId(r, 'attendance').status, 'fail');
});

t('Kazakhstan is marked provisional', () => {
  const r = evaluatePlan(gala, 'Kazakhstan').result;
  assert.equal(r.jurisdiction.status, 'provisional');
  assert.notEqual(r.verdict, 'PASS');
});

t('Unknown and planned countries give a clear message', () => {
  assert.throws(() => evaluatePlan(gala, 'Brazil'), (e) => e instanceof PlanError && /planned/.test(e.message));
  assert.throws(() => evaluatePlan(gala, 'Atlantis'), (e) => e instanceof PlanError && /No rules loaded/.test(e.message));
});

t('Bad plans list every problem', () => {
  assert.throws(() => evaluatePlan({ jurisdiction: 'US', room: {}, exits: [{ x: 1 }], zones: [{ use: 'party' }] }), (e) => e.messages.length >= 4);
});

t('Compare runs all 8 codes and picks the strictest verified one', () => {
  const c = compareJurisdictions(gala);
  assert.equal(c.results.length, listJurisdictions().length);
  assert.equal(c.strictest.id, 'IN-NBC-2016');
  assert.equal(c.strictest.max_capacity, 326);
});

t('HTML pack escapes user text and carries the disclaimer', () => {
  const p = { ...gala, name: 'Gala <script>alert(1)</script>' };
  const ev = evaluatePlan(p, 'GB');
  const html = renderHtml(ev, { capacity: maxCapacity(p, 'GB') });
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('not an approval'));
  assert.ok(renderSvg(ev).startsWith('<svg'));
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);

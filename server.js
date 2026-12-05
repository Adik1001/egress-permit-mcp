#!/usr/bin/env node
// MCP server: event floor-plan egress pre-check for several countries.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  evaluatePlan, maxCapacity, compareJurisdictions, listJurisdictions, jurisdictionRules,
  normalizePlan, analyzeGeometry, occupantLoad, resolveJurisdiction, PlanError, DISCLAIMER,
} from './src/engine.js';
import { renderSvg, renderHtml } from './src/report.js';
import { USES } from './src/rules/common.js';
import { PLANNED } from './src/rules/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.resolve(process.env.EGRESS_OUTPUT_DIR || path.join(HERE, 'output'));
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;
const TEMPLATE = JSON.parse(fs.readFileSync(path.join(HERE, 'examples', 'gala-dinner-metric.json'), 'utf8'));

// ---------- input schema ----------
const USE_KEYS = Object.keys(USES);
const Point = z.array(z.number()).length(2).describe('[x, y]');
const Polygon = z.array(Point).min(3).describe('Corner points [[x, y], ...] in order around the shape');
const Rect = z.array(z.number()).length(4).describe('[x, y, width, depth]: top-left corner, then size');

const PlanSchema = z.object({
  name: z.string().optional().describe('Event name'),
  venue: z.string().optional(),
  date: z.string().optional(),
  organizer: z.string().optional(),
  jurisdiction: z.string().optional().describe('Rules to use: an id from list_jurisdictions (e.g. "US-IBC-2021", "GB-ENG-ADB") or a country name/code ("Germany", "AU")'),
  units: z.enum(['m', 'ft']).optional().describe('Units for all coordinates, sizes and areas in the plan. Default m.'),
  room: z.object({
    name: z.string().optional(),
    width: z.number().optional().describe('Rectangle room: width along x'),
    depth: z.number().optional().describe('Rectangle room: depth along y'),
    polygon: Polygon.optional().describe('Any room shape instead of width/depth'),
  }).describe('Room outline. Origin (0,0) is the top-left corner, x to the right, y downward.'),
  sprinklered: z.boolean().optional().describe('Building has automatic sprinklers'),
  voice_alarm: z.boolean().optional().describe('US: emergency voice/alarm communication system installed'),
  outdoor: z.boolean().optional().describe('Germany: outdoor venue'),
  level_change: z.boolean().optional().describe('Australia: route to the exit uses stairs or a ramp steeper than 1:12'),
  expected_attendance: z.number().optional().describe('Planned number of people (tickets + staff + performers). Required for Russia/Kazakhstan.'),
  use_declared_attendance: z.boolean().optional().describe('Check with expected_attendance even if the floor-space calculation is higher (needs authority approval)'),
  default_use: z.enum(USE_KEYS).optional().describe('Use for free floor not covered by any zone'),
  zones: z.array(z.object({
    name: z.string().optional(),
    use: z.enum(USE_KEYS).describe(Object.entries(USES).map(([k, v]) => `${k}: ${v}`).join('; ')),
    rect: Rect.optional(),
    polygon: Polygon.optional(),
    area: z.number().optional().describe('Area in plan units² if no shape is given'),
    seats: z.number().optional().describe('Number of fixed seats (use fixed_seats)'),
    occupants: z.number().optional().describe('Exact number of people in this zone (overrides the density), e.g. performers on stage'),
  })).optional().describe('Areas where people are, each with a use. Zones should not overlap.'),
  exits: z.array(z.object({
    name: z.string().optional(),
    x: z.number().describe('Door centre x on the wall'),
    y: z.number().describe('Door centre y on the wall'),
    width: z.number().optional().describe('Clear width in plan units'),
    width_mm: z.number().optional().describe('Clear width in millimetres (overrides width)'),
    width_in: z.number().optional().describe('Clear width in inches (overrides width)'),
    main: z.boolean().optional().describe('Main entrance/exit'),
  })).min(1).describe('Exit doors on the room walls. A point a little off the wall is snapped onto the nearest wall.'),
  obstacles: z.array(z.object({
    name: z.string().optional(),
    rect: Rect.optional(),
    polygon: Polygon.optional(),
  })).optional().describe('Things people cannot walk through: stage, bar counter, AV desk, booths, pillars'),
});

const PlanArg = {
  plan: PlanSchema.optional().describe('The event floor plan. Call get_plan_template for an example.'),
  plan_path: z.string().optional().describe('Instead of "plan": path to a .json file with the plan'),
};

function loadPlan({ plan, plan_path }) {
  if (plan) return plan;
  if (plan_path) {
    if (!/\.json$/i.test(plan_path)) throw new PlanError(['plan_path must point to a .json file.']);
    try {
      return JSON.parse(fs.readFileSync(path.resolve(plan_path), 'utf8'));
    } catch (e) {
      throw new PlanError([`Could not read plan_path: ${e.message}`]);
    }
  }
  throw new PlanError(['Give "plan" (the plan object) or "plan_path" (a .json file).']);
}

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const json = (o) => JSON.stringify(o, null, 2);

function guard(fn) {
  return async (args) => {
    try {
      return await fn(args);
    } catch (e) {
      const msg = e instanceof PlanError ? e.messages.map((m) => `- ${m}`).join('\n') : `${e.message}`;
      return { isError: true, content: [{ type: 'text', text: `Could not check the plan:\n${msg}` }] };
    }
  };
}

function summary(r, cap) {
  const lines = [
    `## ${r.event.name}: ${r.verdict}`,
    `Rules: ${r.jurisdiction.code} (${r.jurisdiction.country}, ${r.jurisdiction.status})`,
    `People checked: ${r.occupant_load.used_for_checks} (calculated ${r.occupant_load.calculated}${r.occupant_load.declared != null ? `, declared ${r.occupant_load.declared}` : ''})`,
  ];
  if (cap) lines.push(`Max capacity for this layout: ${cap.max_capacity} (limited by ${cap.limited_by})`);
  lines.push('', '| Status | Check | Required | This plan | Reference |', '|---|---|---|---|---|');
  for (const c of r.checks)
    lines.push(`| ${c.status.toUpperCase()} | ${c.title} | ${c.required} | ${c.provided} | ${c.reference ? `${c.reference.code} ${c.reference.section}` : ''} |`.replace(/\n/g, ' '));
  if (r.warnings.length) lines.push('', 'Plan notes:', ...r.warnings.map((w) => `- ${w}`));
  if (r.occupant_load.notes.length) lines.push(...r.occupant_load.notes.map((w) => `- ${w}`));
  if (r.jurisdiction.status !== 'verified') lines.push('', `Coverage: ${r.jurisdiction.coverage_note}`);
  lines.push('', `_${DISCLAIMER}_`);
  return lines.join('\n');
}

function safeName(s) {
  return String(s || 'event').normalize('NFKD').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'event';
}

// ---------- server ----------
const server = new McpServer({ name: 'egress-permit', version: VERSION });

server.registerTool('list_jurisdictions', {
  title: 'List supported fire codes',
  description: 'List the countries and fire/building codes this server can check event floor plans against, with their coverage status (verified, partial, provisional) and the codes planned next.',
  inputSchema: {},
}, guard(async () => text(json({ loaded: listJurisdictions(), planned: PLANNED.map((p) => ({ country: p.country, code: p.code })) }))));

server.registerTool('get_jurisdiction_rules', {
  title: 'Show the rules for one country',
  description: 'Show the occupant-load factors, main egress rules and official sources used for one jurisdiction.',
  inputSchema: { jurisdiction: z.string().describe('Jurisdiction id or country name/code') },
}, guard(async ({ jurisdiction }) => text(json(jurisdictionRules(jurisdiction)))));

server.registerTool('get_plan_template', {
  title: 'Get an example floor plan',
  description: 'Return an example event floor plan in the JSON format the other tools take, with the list of zone use types. Start here when turning a sketch, photo or description of a venue into a plan.',
  inputSchema: {},
}, guard(async () => text([
  'Coordinates: origin (0,0) at the top-left corner of the room, x to the right, y downward, in "units" (m or ft).',
  'Exits are door centres on the walls with their clear width. Obstacles are things people cannot walk through.',
  'Zone uses: ' + Object.entries(USES).map(([k, v]) => `\n- ${k}: ${v}`).join(''),
  '', 'Example:', '```json', json(TEMPLATE), '```',
].join('\n'))));

server.registerTool('calculate_occupant_load', {
  title: 'Calculate occupant load',
  description: 'Calculate how many people the zones of a plan hold under one jurisdiction\'s floor-space factors. Exits are optional for this tool.',
  inputSchema: {
    jurisdiction: z.string().describe('Jurisdiction id or country'),
    units: z.enum(['m', 'ft']).optional(),
    zones: PlanSchema.shape.zones.unwrap().min(1),
  },
}, guard(async ({ jurisdiction, units, zones }) => {
  const J = resolveJurisdiction(jurisdiction);
  const plan = normalizePlan({ units, room: { width: 1, depth: 1 }, zones, exits: [{ x: 0, y: 0.5, width: 1 }] });
  const missingArea = plan.zones.filter((z) => z.poly == null && z.area == null && z.seats == null && z.occupants == null);
  if (missingArea.length) throw new PlanError(missingArea.map((z) => `Zone "${z.name}" needs rect, polygon, area, seats or occupants.`));
  const geo = { zoneInfo: plan.zones.map((z) => ({ net: z.poly ? polyArea(z.poly) : z.area })), unzonedFree: 0, area: 0 };
  const load = occupantLoad(J, plan, geo);
  return text(json({
    jurisdiction: J.id, total: load.calculated,
    zones: load.rows.map(({ ref, ...r }) => ({ ...r, reference: ref })), notes: load.notes,
    note: 'Obstacles are not subtracted here; use check_event_plan for net areas.',
    disclaimer: DISCLAIMER,
  }));
}));

function polyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

server.registerTool('check_event_plan', {
  title: 'Check an event floor plan',
  description: 'Check an event floor plan against one jurisdiction: occupant load, number of exits, exit widths, distance between exits and walking distance to the nearest exit around obstacles. Returns pass/fail per rule with code references and the max capacity for the layout.',
  inputSchema: { ...PlanArg, jurisdiction: z.string().optional().describe('Overrides plan.jurisdiction') },
}, guard(async (args) => {
  const input = loadPlan(args);
  const plan = normalizePlan(input);
  const geo = analyzeGeometry(plan);
  const jid = args.jurisdiction || plan.jurisdiction;
  if (!jid) throw new PlanError(['Say which rules to use: set plan.jurisdiction or the "jurisdiction" argument (see list_jurisdictions).']);
  const ev = evaluatePlan(null, jid, { plan, geo });
  const cap = maxCapacity(null, jid, { plan, geo });
  return text(`${summary(ev.result, cap)}\n\n<details>\n\n\`\`\`json\n${json({ ...ev.result, max_capacity: cap })}\n\`\`\`\n</details>`);
}));

server.registerTool('max_capacity', {
  title: 'Find the maximum attendance',
  description: 'Find the largest number of people the plan can hold under one jurisdiction, limited by floor-space factors and by the number and width of exits.',
  inputSchema: { ...PlanArg, jurisdiction: z.string().optional() },
}, guard(async (args) => {
  const input = loadPlan(args);
  const jid = args.jurisdiction || input.jurisdiction;
  if (!jid) throw new PlanError(['Say which rules to use (jurisdiction).']);
  return text(json(maxCapacity(input, jid)));
}));

server.registerTool('compare_jurisdictions', {
  title: 'Compare the plan across countries',
  description: 'Run the same plan against several (default: all) loaded codes. Shows which pass, what fails, and the max capacity under each. Useful for touring events or for a cautious figure in a country not yet covered.',
  inputSchema: { ...PlanArg, jurisdictions: z.array(z.string()).optional().describe('Ids or countries; default all') },
}, guard(async (args) => {
  const out = compareJurisdictions(loadPlan(args), args.jurisdictions);
  const lines = ['| Code | Country | Status | Result | People checked | Max capacity | Fails |', '|---|---|---|---|---|---|---|'];
  for (const r of out.results) lines.push(`| ${r.id} | ${r.country} | ${r.status} | ${r.verdict} | ${r.people_checked} | ${r.max_capacity} (${r.limited_by}) | ${r.failed.join('; ') || '—'} |`);
  lines.push('', `Strictest verified code: ${out.strictest.id}, max ${out.strictest.max_capacity} people. ${out.strictest.note}`, '', `_${DISCLAIMER}_`);
  return text(lines.join('\n'));
}));

server.registerTool('render_floor_plan_svg', {
  title: 'Draw the floor plan',
  description: 'Draw the plan as an SVG: zones with people counts, obstacles, exits with widths, the farthest walking route and (optionally) a heat map of walking distance against the code limit. Saves the SVG file and returns its path.',
  inputSchema: { ...PlanArg, jurisdiction: z.string().optional(), heatmap: z.boolean().optional().describe('Colour the floor by walking distance (default true)') },
}, guard(async (args) => {
  const input = loadPlan(args);
  const jid = args.jurisdiction || input.jurisdiction;
  if (!jid) throw new PlanError(['Say which rules to use (jurisdiction).']);
  const ev = evaluatePlan(input, jid);
  const svg = renderSvg(ev, { heatmap: args.heatmap !== false });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = path.join(OUTPUT_DIR, `${safeName(ev.result.event.name)}-${ev.J.id}-plan.svg`);
  fs.writeFileSync(file, svg, 'utf8');
  return text(`Saved floor plan: ${file}\n${pathToFileURL(file).href}`);
}));

server.registerTool('generate_permit_pack', {
  title: 'Generate a permit pack',
  description: 'Check the plan and write a printable HTML permit pack: floor plan drawing, occupant-load table, every check with its code reference and source, max capacity, items usually also requested, disclaimer and sign-off boxes. Returns the file path. Open it in a browser and print to PDF.',
  inputSchema: { ...PlanArg, jurisdiction: z.string().optional() },
}, guard(async (args) => {
  const input = loadPlan(args);
  const plan = normalizePlan(input);
  const jid = args.jurisdiction || plan.jurisdiction;
  if (!jid) throw new PlanError(['Say which rules to use (jurisdiction).']);
  const geo = analyzeGeometry(plan);
  const ev = evaluatePlan(null, jid, { plan, geo });
  const cap = maxCapacity(null, jid, { plan, geo });
  const html = renderHtml(ev, { capacity: cap });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const file = path.join(OUTPUT_DIR, `${safeName(ev.result.event.name)}-${ev.J.id}-${stamp}.html`);
  fs.writeFileSync(file, html, 'utf8');
  return text([
    `Permit pack saved: ${file}`, pathToFileURL(file).href, '',
    `Result: ${ev.result.verdict} (${ev.result.counts.fail} failed, ${ev.result.counts.warn} to check). Max capacity ${cap.max_capacity} (${cap.limited_by}).`,
    ev.J.status !== 'verified' ? `Coverage: ${ev.J.coverageNote}` : '',
    DISCLAIMER,
  ].filter(Boolean).join('\n'));
}));

server.registerPrompt('event_permit_precheck', {
  title: 'Pre-check an event layout',
  description: 'Guide the assistant through turning a venue description or sketch into a plan, checking it and producing a permit pack.',
  argsSchema: {
    country: z.string().describe('Country or city of the event'),
    description: z.string().describe('Venue size, layout, doors, expected attendance, or a link/description of the floor plan'),
  },
}, ({ country, description }) => ({
  messages: [{
    role: 'user',
    content: {
      type: 'text',
      text: `I am planning an event in ${country}. Venue and layout: ${description}\n\n` +
        '1. Call list_jurisdictions and pick the rules for this country (tell me if it is not covered).\n' +
        '2. Call get_plan_template, then build the plan JSON from my description. Ask me for anything missing that matters: room size, every exit door position and clear width, stage/bar positions, how each area is used, expected attendance, sprinklers.\n' +
        '3. Call check_event_plan and explain any failures in plain words with concrete fixes (wider doors, another exit, fewer people, moving the stage).\n' +
        '4. When I am happy, call generate_permit_pack and give me the file path.\n' +
        'Remind me that this is a pre-check and the fire authority decides.',
    },
  }],
}));

await server.connect(new StdioServerTransport());

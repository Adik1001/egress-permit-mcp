// Plan normalisation, geometry analysis and rule evaluation.
import {
  FT, FT2, rectToPoly, polygonArea, pointInPolygon, bbox, maxVertexDistance, overlapArea,
  snapExitToWall, segSegDist, buildGrid, cellCenter, distanceField, tracePath, angleBetween,
} from './geometry.js';
import { USES, check, round } from './rules/common.js';
import { JURISDICTIONS, findJurisdiction, notCoveredMessage } from './rules/index.js';

export const DISCLAIMER =
  'This is an automated pre-check to help prepare a permit application. It is not an approval, a fire engineering assessment or legal advice. ' +
  'Codes are adopted and amended locally, and the fire authority having jurisdiction makes the final decision. ' +
  'Have the plan reviewed by a competent fire safety professional before you rely on it.';

export class PlanError extends Error {
  constructor(messages) {
    super(messages.join('\n'));
    this.messages = messages;
  }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : null);

// ---------------- plan input ----------------

export function normalizePlan(input) {
  const errors = [], warnings = [];
  if (!input || typeof input !== 'object') throw new PlanError(['The plan must be an object.']);
  const unitsRaw = String(input.units || 'm').toLowerCase();
  const units = ['ft', 'feet', 'foot'].includes(unitsRaw) ? 'ft' : 'm';
  if (!['m', 'meter', 'meters', 'metre', 'metres', 'ft', 'feet', 'foot'].includes(unitsRaw)) warnings.push(`Unknown units "${input.units}", using metres.`);
  const k = units === 'ft' ? FT : 1;
  const P = (pts) => pts.map(([x, y]) => [num(x) * k, num(y) * k]);

  const geom = (o, what) => {
    if (Array.isArray(o.rect) && o.rect.length === 4 && o.rect.every((v) => num(v) != null)) {
      const [x, y, w, h] = o.rect.map(num);
      if (w <= 0 || h <= 0) { errors.push(`${what}: rect width and height must be positive.`); return null; }
      return rectToPoly([x * k, y * k, w * k, h * k]);
    }
    if (Array.isArray(o.polygon) && o.polygon.length >= 3 && o.polygon.every((p) => Array.isArray(p) && p.length >= 2 && num(p[0]) != null && num(p[1]) != null))
      return P(o.polygon);
    return null;
  };

  const room = input.room || {};
  let roomPoly = null;
  if (num(room.width) > 0 && num(room.depth) > 0) roomPoly = rectToPoly([0, 0, num(room.width) * k, num(room.depth) * k]);
  else roomPoly = geom(room, 'room');
  if (!roomPoly) errors.push('room: give {"width", "depth"} for a rectangle (corner at 0,0) or {"polygon": [[x,y], ...]}.');
  else if (polygonArea(roomPoly) <= 0) errors.push('room: area is zero.');

  const obstacles = (input.obstacles || []).map((o, i) => {
    const poly = geom(o || {}, `obstacle ${i + 1}`);
    if (!poly) errors.push(`obstacles[${i}]: give "rect": [x, y, width, depth] or "polygon".`);
    return { name: o?.name || `Obstacle ${i + 1}`, poly };
  }).filter((o) => o.poly);

  const zones = (input.zones || []).map((z, i) => {
    const name = z?.name || `Zone ${i + 1}`;
    const use = z?.use;
    if (!USES[use]) errors.push(`zones[${i}] "${name}": use must be one of ${Object.keys(USES).join(', ')}.`);
    const poly = geom(z || {}, `zone "${name}"`);
    const area = num(z?.area);
    if (!poly && area == null && num(z?.occupants) == null && num(z?.seats) == null)
      errors.push(`zones[${i}] "${name}": give "rect", "polygon" or "area" (or "seats"/"occupants").`);
    return {
      name, use, poly,
      area: area != null ? area * k * k : null,
      seats: num(z?.seats), occupants: num(z?.occupants),
    };
  });

  const exits = (input.exits || []).map((e, i) => {
    const name = e?.name || `Exit ${i + 1}`;
    let width = num(e?.width_mm) != null ? num(e.width_mm) / 1000
      : num(e?.width_in) != null ? num(e.width_in) * 0.0254
      : num(e?.width) != null ? num(e.width) * k : null;
    if (width == null || width <= 0) errors.push(`exits[${i}] "${name}": give a clear width ("width" in plan units, or "width_mm" / "width_in").`);
    if (num(e?.x) == null || num(e?.y) == null) errors.push(`exits[${i}] "${name}": give "x" and "y" of the door centre on the wall.`);
    return { name, x: num(e?.x) * k, y: num(e?.y) * k, width, main: !!e?.main };
  });
  if (!exits.length) errors.push('exits: give at least one exit.');

  if (input.default_use != null && !USES[input.default_use]) errors.push(`default_use must be one of ${Object.keys(USES).join(', ')}.`);
  const declared = num(input.expected_attendance);
  if (declared != null && declared < 0) errors.push('expected_attendance must be 0 or more.');

  if (errors.length) throw new PlanError(errors);

  return {
    meta: {
      name: input.name || 'Untitled event', venue: input.venue || '', date: input.date || '',
      organizer: input.organizer || '', room_name: room.name || '',
    },
    jurisdiction: input.jurisdiction,
    units, k,
    roomPoly, obstacles, zones, exits,
    sprinklered: !!input.sprinklered, voice_alarm: !!input.voice_alarm,
    outdoor: !!input.outdoor, level_change: !!input.level_change,
    expected_attendance: declared,
    use_declared_attendance: !!input.use_declared_attendance,
    default_use: input.default_use || null,
    warnings,
  };
}

// ---------------- geometry (same for every jurisdiction) ----------------

export function analyzeGeometry(plan) {
  const warnings = [];
  const room = plan.roomPoly;
  const area = polygonArea(room);
  const [minx, miny, maxx, maxy] = bbox(room);
  const maxDim = Math.max(maxx - minx, maxy - miny);
  const h = Math.min(1, Math.max(0.15, maxDim / 250));

  const exits = plan.exits.map((e) => {
    const s = snapExitToWall(room, e.x, e.y, e.width);
    if (s.offset > 1) warnings.push(`Exit "${e.name}" is ${round(s.offset, 1)} m from the nearest wall; it was moved onto the wall.`);
    return { ...e, ...s };
  });

  const obPolys = plan.obstacles.map((o) => o.poly);
  const grid = buildGrid(room, obPolys, h);
  const fields = exits.map((e) => distanceField(grid, e.seg));
  exits.forEach((e, i) => { e.blocked = fields[i].sources === 0; });

  const n = grid.nx * grid.ny;
  const d1 = new Float64Array(n).fill(Infinity);
  const e1 = new Int16Array(n).fill(-1);
  for (let c = 0; c < n; c++) {
    if (!grid.free[c]) continue;
    for (let i = 0; i < fields.length; i++) {
      const d = fields[i].D[c];
      if (d < d1[c]) { d1[c] = d; e1[c] = i; }
    }
  }

  const exitPairs = exits.map((a) => exits.map((b) => (a === b ? 0 : segSegDist(a.seg, b.seg))));

  // zones: cells and net areas
  const obstacleArea = obPolys.reduce((s, p) => s + polygonArea(p), 0);
  const zoneCells = plan.zones.map(() => []);
  const zoneInfo = plan.zones.map((z) => {
    if (!z.poly) return { gross: z.area, net: z.area };
    const gross = polygonArea(z.poly);
    const blocked = obPolys.reduce((s, p) => s + overlapArea(z.poly, p), 0);
    if (z.poly.some(([x, y]) => !pointInPolygon(x, y, room) && !onBoundary(x, y, room)))
      warnings.push(`Zone "${z.name}" goes outside the room outline.`);
    return { gross, net: Math.max(0, gross - blocked) };
  });
  const zoneBoxes = plan.zones.map((z) => (z.poly ? bbox(z.poly) : null));
  let reachable = 0, unreachable = 0;
  for (let c = 0; c < n; c++) {
    if (!grid.free[c]) continue;
    if (d1[c] === Infinity) { unreachable++; continue; }
    reachable++;
    const [x, y] = cellCenter(grid, c);
    plan.zones.forEach((z, zi) => {
      if (!z.poly) return;
      const b = zoneBoxes[zi];
      if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return;
      if (pointInPolygon(x, y, z.poly)) zoneCells[zi].push(c);
    });
  }
  const zonedNet = zoneInfo.reduce((s, z) => s + (z.net || 0), 0);
  if (zonedNet > area - obstacleArea + 0.5) warnings.push('Zones overlap or cover more than the free floor; some people may be counted twice.');
  const unzonedFree = Math.max(0, area - obstacleArea - zonedNet);

  const worstOf = (cells) => {
    let best = null;
    for (const c of cells) if (d1[c] !== Infinity && (!best || d1[c] > best.d)) best = { d: d1[c], idx: c };
    if (!best) return null;
    const [x, y] = cellCenter(grid, best.idx);
    return { ...best, x, y, exit: exits[e1[best.idx]].name, exitIndex: e1[best.idx] };
  };
  const allCells = [];
  for (let c = 0; c < n; c++) if (grid.free[c] && d1[c] !== Infinity) allCells.push(c);
  const overall = worstOf(allCells);
  const perZone = plan.zones.map((z, i) => {
    const w = worstOf(zoneCells[i]);
    return w ? { zone: z.name, use: z.use, ...w } : { zone: z.name, use: z.use, d: null };
  });

  const centers = exits.map((e) => e.center);
  const naCache = new Map();
  const noAlternative = (deg) => {
    if (naCache.has(deg)) return naCache.get(deg);
    let count = 0, maxD = 0, where = null;
    for (const c of allCells) {
      const p = cellCenter(grid, c);
      const a = e1[c];
      let alt = false;
      for (let i = 0; i < exits.length && !alt; i++) {
        if (i === a || fields[i].D[c] === Infinity) continue;
        if (angleBetween(p, centers[a], centers[i]) >= deg) alt = true;
      }
      if (!alt) {
        count++;
        if (d1[c] > maxD) { maxD = d1[c]; where = { d: d1[c], idx: c, x: p[0], y: p[1], exit: exits[a].name, exitIndex: a }; }
      }
    }
    const r = { share: allCells.length ? count / allCells.length : 0, maxD, where };
    naCache.set(deg, r);
    return r;
  };

  return {
    warnings, area, maxDiagonal: maxVertexDistance(room), obstacleArea, unzonedFree,
    grid, fields, d1, e1, exits, exitPairs, zoneInfo,
    travel: { overall, perZone, noAlternative, unreachableArea: unreachable * h * h },
  };
}

function onBoundary(x, y, poly) {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (Math.abs(cross) < 1e-6 && x >= Math.min(a[0], b[0]) - 1e-6 && x <= Math.max(a[0], b[0]) + 1e-6 && y >= Math.min(a[1], b[1]) - 1e-6 && y <= Math.max(a[1], b[1]) + 1e-6) return true;
  }
  return false;
}

// ---------------- occupant load ----------------

export function occupantLoad(J, plan, geo) {
  const rows = [];
  const notes = [];
  plan.zones.forEach((z, i) => {
    const u = J.uses[z.use];
    const net = geo ? geo.zoneInfo[i].net : z.area;
    let load = 0, basis;
    if (z.occupants != null) { load = Math.ceil(z.occupants); basis = 'number given in the plan'; }
    else if (u.perSeat) {
      if (z.seats == null) { notes.push(`Zone "${z.name}" uses fixed seats but has no "seats" count; counted as 0.`); basis = 'seat count missing'; }
      else { load = Math.ceil(z.seats * u.perSeat - 1e-9); basis = u.label; }
    } else if (u.m2PerPerson) {
      if (net == null) basis = 'no area';
      else { load = Math.ceil(net / u.m2PerPerson - 1e-9); basis = u.label; }
    } else {
      basis = u.label;
      if (z.use !== 'excluded' && !J.needsDeclaredAttendance) notes.push(`Zone "${z.name}" (${z.use}) has no floor-space factor in ${J.shortName}; give "occupants" if people use it.`);
    }
    rows.push({
      zone: z.name, use: z.use, net_area_m2: net != null ? round(net, 1) : null,
      factor: u.m2PerPerson ? `${round(u.m2PerPerson, 3)} m²/person` : u.perSeat ? `${u.perSeat} per seat` : '—',
      load, basis, note: u.note || '', ref: u.ref || null,
    });
  });
  if (plan.default_use && geo && geo.unzonedFree > 0.5) {
    const u = J.uses[plan.default_use];
    const load = u.m2PerPerson ? Math.ceil(geo.unzonedFree / u.m2PerPerson - 1e-9) : 0;
    rows.push({
      zone: plan.zones.length ? 'Rest of the floor' : 'Whole floor', use: plan.default_use,
      net_area_m2: round(geo.unzonedFree, 1),
      factor: u.m2PerPerson ? `${round(u.m2PerPerson, 3)} m²/person` : '—', load, basis: u.label, note: u.note || '', ref: u.ref || null,
    });
  } else if (geo && geo.unzonedFree > Math.max(5, 0.1 * geo.area) && !J.needsDeclaredAttendance) {
    notes.push(`${round(geo.unzonedFree, 0)} m² of free floor is not in any zone and is not counted. Set "default_use" to count it.`);
  }
  const calculated = rows.reduce((s, r) => s + r.load, 0);
  return { rows, calculated, notes };
}

// ---------------- evaluation ----------------

export function resolveJurisdiction(id) {
  const found = findJurisdiction(id);
  if (!found.jurisdiction) throw new PlanError([notCoveredMessage(id, found)]);
  return found.jurisdiction;
}

function buildCtx(J, plan, geo) {
  const load = occupantLoad(J, plan, geo);
  const declared = plan.expected_attendance;
  let N;
  if (plan.use_declared_attendance && declared != null) N = declared;
  else N = Math.max(load.calculated, declared || 0);
  return {
    J, plan, load, N, N_calc: load.calculated, N_declared: declared,
    exits: geo.exits, geo, travel: geo.travel,
    zones: plan.zones,
  };
}

function statusRank(s) { return { fail: 0, warn: 1, not_covered: 2, info: 3, pass: 4 }[s] ?? 5; }

export function evaluatePlan(planInput, jurisdictionId, cached) {
  const plan = cached?.plan || normalizePlan(planInput);
  const J = resolveJurisdiction(jurisdictionId || plan.jurisdiction);
  const geo = cached?.geo || analyzeGeometry(plan);
  const ctx = buildCtx(J, plan, geo);
  const checks = [];

  // General occupant-load checks.
  const { N, N_calc, N_declared } = ctx;
  if (N <= 0) {
    checks.push(check({ id: 'occupant_load', title: 'Occupant load', status: 'fail', required: 'At least one person', provided: 'Zones give 0 people and no expected_attendance was given', ref: null }));
  } else {
    let text = `${N} people used for the checks`;
    if (N_declared != null && N_calc > 0) text += ` (floor-space calculation ${N_calc}, declared ${N_declared})`;
    else if (N_calc > 0) text += ' (floor-space calculation)';
    else text += ' (declared attendance)';
    checks.push(check({ id: 'occupant_load', title: 'Occupant load', status: 'info', required: 'Larger of calculated and declared', provided: text, ref: ctx.load.rows.find((r) => r.ref)?.ref || null }));
    if (N_declared != null && N_calc > 0 && N_declared > N_calc && !J.needsDeclaredAttendance) {
      checks.push(check({
        id: 'over_density', title: 'Declared attendance above the floor-space calculation', status: 'warn',
        required: `The floor-space factors give ${N_calc} people`,
        provided: `${N_declared} declared. Exits are checked for ${N}, but the authority may cap attendance at the calculated number.`,
        ref: ctx.load.rows.find((r) => r.ref)?.ref || null,
      }));
      if (J.id === 'US-IBC-2021') {
        const net = ctx.load.rows.reduce((s, r) => s + (r.net_area_m2 || 0), 0);
        const cap = Math.floor(net / (7 * FT2));
        checks.push(check({
          id: 'increased_load', title: 'Increased occupant load limit', status: N_declared <= cap ? 'warn' : 'fail',
          required: `Needs building official approval; never more than 1 person per 7 net ft² = ${cap}`,
          provided: `${N_declared} declared`,
          ref: { code: 'IBC 2021', section: '§1004.5 (increased occupant load)', url: 'https://codes.iccsafe.org/s/IBC2021P1/chapter-10-means-of-egress/IBC2021P1-Ch10-Sec1004.5', verification: 'interpretation' },
        }));
      }
    }
    if (plan.use_declared_attendance && N_declared != null && N_declared < N_calc) {
      checks.push(check({
        id: 'declared_below_calc', title: 'Using declared attendance below the calculation', status: 'warn',
        required: `Floor-space calculation gives ${N_calc}`,
        provided: `${N_declared} used because use_declared_attendance is true; most authorities must approve this and may require a posted capacity sign.`,
        ref: null,
      }));
    }
  }

  checks.push(...J.run(ctx));
  checks.sort((a, b) => statusRank(a.status) - statusRank(b.status));

  const counts = { pass: 0, fail: 0, warn: 0, info: 0, not_covered: 0 };
  for (const c of checks) counts[c.status] = (counts[c.status] || 0) + 1;
  const verdict = counts.fail ? 'FAIL' : counts.warn || counts.not_covered || J.status !== 'verified' ? 'PASS WITH NOTES' : 'PASS';

  return {
    plan, geo, J, ctx,
    result: {
      jurisdiction: jurisdictionSummary(J),
      event: { ...plan.meta, units: plan.units },
      occupant_load: {
        used_for_checks: N, calculated: N_calc, declared: N_declared,
        zones: ctx.load.rows.map(({ ref, ...r }) => r), notes: ctx.load.notes,
      },
      verdict, counts,
      checks: checks.map((c) => serializeCheck(c, plan)),
      geometry: {
        room_area_m2: round(geo.area, 1), max_diagonal_m: round(geo.maxDiagonal, 2),
        exits: geo.exits.map((e) => ({ name: e.name, width_m: round(e.width, 3), main: e.main, blocked: e.blocked })),
        grid_cell_m: round(geo.grid.h, 2),
      },
      warnings: [...plan.warnings, ...geo.warnings],
      disclaimer: DISCLAIMER,
    },
  };
}

function serializeCheck(c, plan) {
  const out = {
    id: c.id, title: c.title, status: c.status, required: c.required, provided: c.provided,
    depends_on_attendance: !!c.load_dependent,
  };
  if (c.ref) out.reference = c.ref;
  if (c.limit_m != null) out.limit_m = round(c.limit_m, 2);
  if (c.where && c.where.x != null) {
    out.worst_point = { x: round(c.where.x / plan.k, 2), y: round(c.where.y / plan.k, 2), units: plan.units, distance_m: round(c.where.d, 2), nearest_exit: c.where.exit };
    Object.defineProperty(out, '_where', { value: c.where, enumerable: false });
  }
  return out;
}

export function jurisdictionSummary(J) {
  return {
    id: J.id, country: J.country, code: J.name, short_name: J.shortName, status: J.status,
    coverage_note: J.coverageNote, sources: J.sources,
  };
}

// Largest attendance that passes every check that depends on the number of people.
export function maxCapacity(planInput, jurisdictionId, cached) {
  const ev = evaluatePlan(planInput, jurisdictionId, cached);
  const { J, ctx } = ev;
  const passes = (N) => J.run({ ...ctx, N, N_declared: N }).filter((c) => c.load_dependent).every((c) => c.status !== 'fail');
  let lo = 0, hi = 200000;
  if (passes(hi)) lo = hi;
  else {
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (passes(mid)) lo = mid; else hi = mid;
    }
  }
  if (lo > 0 && !passes(lo)) lo = 0;
  const egress = lo;
  const density = J.needsDeclaredAttendance ? null : ctx.N_calc || null;
  const limits = [];
  if (density != null) limits.push({ by: 'floor-space factors', value: density });
  limits.push({ by: 'exits (number and width)', value: egress });
  const best = limits.reduce((a, b) => (b.value < a.value ? b : a));
  const failsAtOne = egress === 0 ? J.run({ ...ctx, N: 1, N_declared: 1 }).filter((c) => c.load_dependent && c.status === 'fail').map((c) => c.title) : [];
  const fixed = ev.result.checks.filter((c) => c.status === 'fail' && !c.depends_on_attendance).map((c) => c.title);
  const out = {
    jurisdiction: jurisdictionSummary(J),
    max_capacity: best.value,
    limited_by: best.by,
    by_floor_space: density,
    by_exits: egress,
    failing_regardless_of_attendance: fixed,
    note: fixed.length
      ? 'Some checks fail whatever the attendance (for example travel distance or a narrow door). Fix those first; the capacity number assumes they are fixed.'
      : 'Capacity assumes the layout, exits and zones stay exactly as in the plan.',
    disclaimer: DISCLAIMER,
  };
  if (failsAtOne.length) out.note = `Even 1 person fails: ${failsAtOne.join(', ')}.`;
  if (J.id === 'US-IBC-2021') {
    const net = ctx.load.rows.reduce((s, r) => s + (r.net_area_m2 || 0), 0);
    out.us_max_with_official_approval = Math.min(egress, Math.floor(net / (7 * FT2)));
    out.us_note = 'A building official may approve more than the floor-space calculation, up to 1 person per 7 net ft², if exits are wide enough (IBC §1004.5).';
  }
  return out;
}

export function compareJurisdictions(planInput, ids) {
  const plan = normalizePlan(planInput);
  const geo = analyzeGeometry(plan);
  const list = (ids && ids.length ? ids.map(resolveJurisdiction) : JURISDICTIONS);
  const rows = list.map((J) => {
    const ev = evaluatePlan(null, J.id, { plan, geo });
    const cap = maxCapacity(null, J.id, { plan, geo });
    return {
      id: J.id, country: J.country, status: J.status, verdict: ev.result.verdict,
      people_checked: ev.result.occupant_load.used_for_checks,
      failed: ev.result.checks.filter((c) => c.status === 'fail').map((c) => c.title),
      warnings: ev.result.checks.filter((c) => c.status === 'warn').map((c) => c.title),
      max_capacity: cap.max_capacity, limited_by: cap.limited_by,
    };
  });
  const verified = rows.filter((r) => r.status === 'verified');
  const pool = verified.length ? verified : rows;
  const strict = pool.reduce((a, b) => (b.max_capacity < a.max_capacity ? b : a));
  return {
    results: rows,
    strictest: { id: strict.id, max_capacity: strict.max_capacity, note: 'Lowest capacity among the verified codes compared. Useful as a cautious figure for countries not yet covered, but only local rules count.' },
    disclaimer: DISCLAIMER,
  };
}

export function listJurisdictions() {
  return JURISDICTIONS.map((J) => ({
    id: J.id, country: J.country, code: J.name, status: J.status, aliases: J.aliases.slice(0, 6), coverage_note: J.coverageNote,
  }));
}

export function jurisdictionRules(id) {
  const J = resolveJurisdiction(id);
  return {
    ...jurisdictionSummary(J),
    occupant_load_factors: Object.fromEntries(Object.entries(J.uses).map(([k, u]) => [k, {
      means: USES[k], factor: u.m2PerPerson ? `${round(u.m2PerPerson, 3)} m² per person` : u.perSeat ? `${u.perSeat} per seat` : null,
      label: u.label, note: u.note, reference: u.ref || null,
    }])),
    notes: J.notes,
    disclaimer: DISCLAIMER,
  };
}

// Shared vocabulary and helpers for jurisdiction rule modules.
import { FT, INCH } from '../geometry.js';

// The use types a plan can give to a zone. Each jurisdiction maps them to its own table.
export const USES = {
  standing: 'Standing crowd (concert, reception, no seats)',
  dance_floor: 'Dance floor',
  chairs_rows: 'Loose chairs in rows (theatre style, chairs not fixed)',
  dining_tables: 'Tables and chairs (banquet, dining, cabaret, gala dinner)',
  exhibition: 'Exhibition or trade-show floor',
  bar: 'Bar area (standing)',
  stage: 'Stage or platform (performers)',
  fixed_seats: 'Fixed seating (give the seat count in "seats")',
  excluded: 'Not used by the public (storage, kitchen, closed backstage): counts 0 people',
};

// How much a rule value can be trusted.
export const VERIFICATION = {
  'official-text': 'Read from the official published text',
  'official-copy': 'Official text, read from a copy hosted by a third party',
  secondary: 'Taken from a secondary source, not the official text',
  interpretation: 'Our simplification of an official rule; a reviewer should confirm',
  unverified: 'Not yet checked against the official text',
};

export function check(o) {
  return { status: 'info', load_dependent: false, required: '', provided: '', ...o };
}

export const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
export const m = (x) => `${round(x, 2).toFixed(2)} m`;
export const mm = (x) => `${Math.round(x * 1000)} mm`;
export const ft = (x) => `${round(x / FT, 1)} ft`;
export const inch = (x) => `${round(x / INCH, 1)} in`;
export const mft = (x) => `${m(x)} (${ft(x)})`;
export const ftm = (x) => `${ft(x)} (${m(x)})`;
export const min = (a) => Math.min(...a);
export const max = (a) => Math.max(...a);
export const sum = (a) => a.reduce((s, x) => s + x, 0);

export function exitList(exits, fmt = m) {
  return exits.map((e) => `${e.name} ${fmt(e.width)}`).join(', ');
}

// Largest straight-line distance between any two exits (nearest door edges).
export function maxExitSeparation(ctx) {
  let best = { d: 0, a: null, b: null };
  const P = ctx.geo.exitPairs;
  for (let i = 0; i < P.length; i++)
    for (let j = i + 1; j < P.length; j++)
      if (P[i][j] > best.d) best = { d: P[i][j], a: ctx.exits[i].name, b: ctx.exits[j].name };
  return best;
}

export function blockedExitsCheck(ctx, ref) {
  const blocked = ctx.exits.filter((e) => e.blocked);
  if (!blocked.length) return [];
  return [check({
    id: 'blocked_exits', title: 'Exits that cannot be reached', status: 'fail',
    required: 'Every exit reachable from the floor',
    provided: blocked.map((e) => e.name).join(', ') + ' blocked by an obstacle or outside the room',
    ref,
  })];
}

export function unreachableCheck(ctx, ref) {
  const u = ctx.travel.unreachableArea;
  if (u < 0.5) return [];
  return [check({
    id: 'unreachable_area', title: 'Floor areas with no route to any exit', status: 'fail',
    required: 'A route to an exit from every point',
    provided: `${round(u, 1)} m² is closed in by obstacles`,
    ref,
  })];
}

// Per-zone travel distance check against a limit picked per zone.
export function travelByZone(ctx, limitFor, ref, title, fmt = m) {
  const out = [];
  const rows = ctx.travel.perZone.filter((z) => z.d != null);
  if (!rows.length && ctx.travel.overall) {
    const lim = limitFor(null);
    const d = ctx.travel.overall.d;
    out.push(check({
      id: 'travel_distance', title, status: d <= lim ? 'pass' : 'fail',
      required: `≤ ${fmt(lim)}`, provided: `${fmt(d)} (farthest point)`, ref, limit_m: lim,
      where: ctx.travel.overall,
    }));
    return out;
  }
  let worst = null;
  for (const z of rows) {
    const lim = limitFor(z);
    if (lim == null) continue;
    const ratio = z.d / lim;
    if (!worst || ratio > worst.ratio) worst = { ...z, lim, ratio };
  }
  if (!worst) return out;
  const failing = rows.filter((z) => limitFor(z) != null && z.d > limitFor(z));
  out.push(check({
    id: 'travel_distance', title,
    status: failing.length ? 'fail' : 'pass',
    required: `≤ ${fmt(worst.lim)}${new Set(rows.map((z) => limitFor(z))).size > 1 ? ' (limit depends on zone use)' : ''}`,
    provided: `${fmt(worst.d)} farthest point, in zone "${worst.zone}"` +
      (failing.length ? `; too far in: ${failing.map((z) => `${z.zone} ${fmt(z.d)}`).join(', ')}` : ''),
    ref, where: worst, limit_m: worst.lim,
  }));
  return out;
}

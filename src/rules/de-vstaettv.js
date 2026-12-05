import { check, m, sum, exitList, maxExitSeparation, blockedExitsCheck, unreachableCheck } from './common.js';

const BASE = 'https://www.gesetze-bayern.de/Content/Document/BayVStaettV-';
const ref = (section, page, verification = 'official-text') => ({
  code: 'VStättV (Bavaria, follows the model MVStättV)', section, url: BASE + page, verification,
});

const R = {
  scope: ref('§1(1)', '1'),
  load: ref('§1(2)', '1'),
  routes: ref('§6(2), §6(5)', '6'),
  apart: ref('§6(5) "as far apart as possible"', '6', 'interpretation'),
  travel: ref('§7(1), §7(6)', '7'),
  width: ref('§7(4)', '7'),
  expo: ref('§7(5)', '7'),
};

const per = (personsPerM2, label) => ({
  m2PerPerson: 1 / personsPerM2, basis: 'visitor area', label: `${label}: ${personsPerM2} person${personsPerM2 > 1 ? 's' : ''} per m²`, ref: R.load,
});

// Usable width counts only in 0.60 m steps (§7(4) sentence 4).
const usable = (w) => Math.floor((w + 1e-9) / 0.6) * 0.6;

export default {
  id: 'DE-VSTAETTV',
  country: 'Germany',
  countryCode: 'DE',
  aliases: ['DE', 'GERMANY', 'DEUTSCHLAND', 'VSTATTV', 'VSTAETTV', 'VSTÄTTV', 'MVSTATTV', 'MVSTAETTV'],
  name: 'Versammlungsstättenverordnung (VStättV), Bavarian text based on the model regulation MVStättV',
  shortName: 'VStättV',
  status: 'verified',
  displayUnits: 'metric',
  coverageNote:
    'Each German state (Land) has its own VStättV based on the model MVStättV; numbers are mostly the same but check your Land. The regulation applies to assembly rooms for more than 200 visitors.',
  sources: [{ label: 'BayVStättV on gesetze-bayern.de', url: BASE.replace(/-$/, '') }],
  uses: {
    standing: per(2, 'Standing areas'),
    dance_floor: per(2, 'Standing areas (dance floor)'),
    chairs_rows: per(2, 'Seats in rows'),
    dining_tables: per(1, 'Seats at tables'),
    exhibition: per(1, 'Exhibition rooms'),
    bar: per(2, 'Standing areas'),
    stage: { m2PerPerson: null, label: 'Not a visitor area (§1(2)): give performers in "occupants" if needed' },
    fixed_seats: { perSeat: 1, label: 'Fixed seats: number of seats', ref: R.load },
    excluded: { m2PerPerson: null, label: 'Not open to visitors' },
  },
  notes: [
    'Visitor count per §1(2): 1 person/m² at tables and in exhibitions, 2 persons/m² for rows of seats and standing.',
    'Escape route widths count only in 0.60 m steps, minimum 1.20 m (0.90 m for rooms with up to 200 visitor places).',
  ],

  run(ctx) {
    const { N, exits, plan } = ctx;
    const out = [];
    const outdoor = !!plan.outdoor;

    if (N <= (outdoor ? 1000 : 200)) {
      out.push(check({
        id: 'scope', title: 'Does VStättV apply?', status: 'info',
        required: outdoor ? 'Outdoor venues with stages: more than 1,000 visitors' : 'Assembly rooms for more than 200 visitors',
        provided: `${N} visitors: below the threshold, the Land building code applies. Results are shown as guidance.`,
        ref: R.scope,
      }));
    }

    out.push(check({
      id: 'exit_count', title: 'Number of independent escape routes / exits',
      status: exits.length >= 2 ? 'pass' : 'fail',
      required: '≥ 2 (every storey; every room over 100 m²), as far apart and opposite as possible',
      provided: `${exits.length}`, ref: R.routes,
    }));

    const small = N <= 200 && !outdoor;
    const minEach = small ? 0.9 : 1.2;
    const narrow = exits.filter((e) => e.width + 1e-9 < minEach);
    out.push(check({
      id: 'door_min_width', title: 'Clear width of each exit', load_dependent: true,
      status: narrow.length ? 'fail' : 'pass',
      required: `≥ ${m(minEach)}${small ? ' (room with up to 200 visitor places)' : ''}`,
      provided: narrow.length ? `too narrow: ${exitList(narrow)}` : `narrowest ${m(Math.min(...exits.map((e) => e.width)))}`,
      ref: R.width,
    }));

    if (!small) {
      const perStep = outdoor ? 300 : 100; // 1.20 m per 200 (or 600 outdoors) in 0.60 m steps
      const reqW = Math.max(1.2, Math.ceil(N / perStep) * 0.6);
      const tot = sum(exits.map((e) => usable(e.width)));
      out.push(check({
        id: 'egress_width', title: 'Total escape route width', load_dependent: true,
        status: tot + 1e-9 >= reqW ? 'pass' : 'fail',
        required: `1.20 m per ${outdoor ? 600 : 200} people in 0.60 m steps = ${m(reqW)}`,
        provided: `${m(tot)} usable (${exits.map((e) => `${e.name} ${m(e.width)} → ${m(usable(e.width))}`).join(', ')})`,
        ref: R.width,
      }));
    }

    out.push(...travelLimit(ctx, 30, R.travel));

    if (exits.length >= 2) {
      const sep = maxExitSeparation(ctx);
      const half = ctx.geo.maxDiagonal / 2;
      out.push(check({
        id: 'exit_separation', title: 'Exits far apart and on opposite sides',
        status: sep.d >= half ? 'pass' : 'warn',
        required: 'as far apart as possible (this tool flags less than half the room diagonal)',
        provided: `${m(sep.d)} between ${sep.a} and ${sep.b}; half diagonal ${m(half)}`,
        ref: R.apart,
      }));
    }

    if (ctx.zones.some((z) => z.use === 'exhibition')) {
      out.push(check({
        id: 'exhibition_aisles', title: 'Exhibition hall aisles', status: 'info',
        required: 'Stand areas ≤ 30 m deep, every point ≤ 20 m from an aisle, aisles and their exits ≥ 3 m wide, leading straight to opposite exits',
        provided: 'Not checked automatically: draw aisles as gaps between stand obstacles and check widths',
        ref: R.expo,
      }));
    }

    out.push(...blockedExitsCheck(ctx, R.travel), ...unreachableCheck(ctx, R.travel));
    return out;
  },
};

function travelLimit(ctx, lim, ref) {
  const o = ctx.travel.overall;
  if (!o) return [];
  return [check({
    id: 'travel_distance', title: 'Distance from every place to the nearest exit (walking line)',
    status: o.d <= lim ? 'pass' : 'fail',
    required: `≤ ${lim} m`, provided: `${m(o.d)} from the farthest point`, ref, where: o, limit_m: lim,
  })];
}

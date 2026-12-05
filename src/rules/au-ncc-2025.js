import { check, m, sum, exitList, blockedExitsCheck, unreachableCheck, round } from './common.js';

const URL = 'https://ncc.abcb.gov.au/editions/ncc-2025/adopted/volume-one/d-access-and-egress/part-d2-provision-escape';
const ref = (section, verification = 'official-text') => ({ code: 'NCC 2025 Volume One, Part D2', section, url: URL, verification });

const R = {
  count: ref('D2D3'),
  travel: ref('D2D5'),
  choice: ref('D2D5 (point of choice, 45° used as a proxy)', 'interpretation'),
  apart: ref('D2D6'),
  width: ref('D2D8'),
  load: ref('D2D18, Table D2D18'),
};

const f = (v, label) => ({ m2PerPerson: v, basis: 'floor area', label: `${label}: ${v} m² per person`, ref: R.load });

export default {
  id: 'AU-NCC-2025',
  country: 'Australia',
  countryCode: 'AU',
  aliases: ['AU', 'AUSTRALIA', 'NCC', 'BCA', 'NCC 2025'],
  name: 'National Construction Code 2025, Volume One, Part D2 Provision for escape (Class 9b assembly building)',
  shortName: 'NCC 2025',
  status: 'verified',
  displayUnits: 'metric',
  coverageNote:
    'Applies across Australia with state variations. NSW entertainment venues use 500 mm per 50 people above 200 (not modelled). Temporary events may also need a state or council event permit.',
  sources: [{ label: 'NCC 2025 Vol 1 Part D2 (ABCB, free with registration)', url: URL }],
  uses: {
    standing: f(0.3, 'Standing viewing area'),
    dance_floor: f(0.5, 'Dance floor'),
    chairs_rows: f(1, 'Removable seating'),
    dining_tables: f(1, 'Restaurant / cafe'),
    exhibition: f(4, 'Exhibition / art gallery'),
    bar: f(0.5, 'Bar (standing)'),
    stage: { m2PerPerson: null, label: 'Not listed: give performers in "occupants"' },
    fixed_seats: { perSeat: 1, label: 'Fixed seating: number of seats', ref: R.load },
    excluded: { m2PerPerson: null, label: 'Not used by the public' },
  },
  notes: [
    'Widths in D2D8 are for exits and paths of travel; doorways in them may be narrower within limits (not modelled).',
    'Set "level_change": true in the plan if the route to the exit uses stairs or ramps steeper than 1 in 12 (500 mm per 60 people instead of per 75).',
  ],

  run(ctx) {
    const { N, exits, plan } = ctx;
    const out = [];

    const req = N > 50 ? 2 : 1;
    out.push(check({
      id: 'exit_count', title: 'Number of exits', load_dependent: true,
      status: exits.length >= req ? 'pass' : 'fail',
      required: `${req} (${N > 50 ? 'more than 50 people' : 'up to 50 people'})`,
      provided: `${exits.length}`, ref: R.count,
    }));

    const narrow = exits.filter((e) => e.width + 1e-9 < 1);
    out.push(check({
      id: 'door_min_width', title: 'Unobstructed width of each exit',
      status: narrow.length ? 'fail' : 'pass',
      required: '≥ 1 m', provided: narrow.length ? `too narrow: ${exitList(narrow)}` : `narrowest ${m(Math.min(...exits.map((e) => e.width)))}`,
      ref: R.width,
    }));

    let reqW;
    if (N <= 100) reqW = 1;
    else if (N <= 200) reqW = 1 + 0.25 * Math.ceil((N - 100) / 25);
    else reqW = 2 + 0.5 * Math.ceil((N - 200) / (plan.level_change ? 60 : 75));
    const tot = sum(exits.map((e) => e.width));
    out.push(check({
      id: 'egress_width', title: 'Aggregate width of exits', load_dependent: true,
      status: tot + 1e-9 >= reqW ? 'pass' : 'fail',
      required: `${m(reqW)} for ${N} people`, provided: `${m(tot)} (${exitList(exits)})`, ref: R.width,
    }));

    if (exits.length >= 2) {
      const P = ctx.geo.exitPairs;
      const close = [], far = [];
      for (let i = 0; i < exits.length; i++) {
        let nearest = Infinity;
        for (let j = 0; j < exits.length; j++) {
          if (i === j) continue;
          nearest = Math.min(nearest, P[i][j]);
          if (j > i && P[i][j] < 9) close.push(`${exits[i].name}–${exits[j].name} ${m(P[i][j])}`);
        }
        if (nearest > 60) far.push(exits[i].name);
      }
      let best = 0;
      for (let i = 0; i < exits.length; i++) for (let j = i + 1; j < exits.length; j++) best = Math.max(best, P[i][j]);
      out.push(check({
        id: 'exit_separation', title: 'Distance between alternative exits',
        status: best < 9 || far.length ? 'fail' : close.length ? 'warn' : 'pass',
        required: 'alternative exits ≥ 9 m apart and ≤ 60 m apart',
        provided: best < 9 ? `no two exits are 9 m apart (max ${m(best)})`
          : far.length ? `more than 60 m from any other exit: ${far.join(', ')}`
          : close.length ? `these pairs are under 9 m and count as one alternative: ${close.join('; ')}` : 'all pairs OK',
        ref: R.apart,
      }));
    }

    const o = ctx.travel.overall;
    if (o) {
      const lim = exits.length >= 2 ? 40 : 20;
      out.push(check({
        id: 'travel_distance', title: 'Distance to an exit',
        status: o.d <= lim ? 'pass' : 'fail',
        required: exits.length >= 2 ? '≤ 40 m to one of 2 exits' : '≤ 20 m to the exit',
        provided: `${m(o.d)} from the farthest point`, ref: R.travel, where: o, limit_m: lim,
      }));
      if (exits.length >= 2) {
        const na = ctx.travel.noAlternative(45);
        if (na.share > 0.001) {
          out.push(check({
            id: 'point_of_choice', title: '20 m to an exit or to a point of choice',
            status: na.maxD <= 20 ? 'pass' : 'warn',
            required: 'every point ≤ 20 m from an exit or from a point where travel in different directions to 2 exits is available',
            provided: `${round(na.share * 100, 1)}% of the floor sees its exits less than 45° apart; worst distance there ${m(na.maxD)}`,
            ref: R.choice, where: na.where,
          }));
        }
      }
    }

    out.push(...blockedExitsCheck(ctx, R.travel), ...unreachableCheck(ctx, R.travel));
    return out;
  },
};

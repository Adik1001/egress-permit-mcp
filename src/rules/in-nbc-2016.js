import { check, m, mm, sum, exitList, maxExitSeparation, blockedExitsCheck, unreachableCheck } from './common.js';

const URL = 'https://fireandsafetyequipments.com/wp-content/uploads/2018/09/NBC2016-Part-IV.pdf';
const ref = (section, verification = 'official-copy') => ({ code: 'NBC 2016 Part 4 Fire and Life Safety', section, url: URL, verification });

const R = {
  load: ref('Table 3'),
  seats: ref('Table 3, Note 4'),
  arrange: ref('4.4.2.2'),
  count: ref('4.4.2.1, 4.4.2.2(d) (2 exits assumed)', 'interpretation'),
  unit: ref('4.4.2.3(b)'),
  width: ref('4.4.2.3(c), Table 4'),
  door: ref('4.4.2.4.1(b)'),
  travel: ref('Table 5 and Note 1'),
};

const f = (v, label) => ({ m2PerPerson: v, basis: 'gross', label: `${label}: ${v} m² per person`, ref: R.load });

// Exit width counts in 500 mm units; 250 mm counts as half a unit; less is ignored.
const effective = (w) => Math.floor((w * 1000 + 1e-6) / 250) * 0.25;

export default {
  id: 'IN-NBC-2016',
  country: 'India',
  countryCode: 'IN',
  aliases: ['IN', 'INDIA', 'NBC', 'NBC 2016', 'NBC INDIA'],
  name: 'National Building Code of India 2016, Part 4 Fire and Life Safety (Group D Assembly)',
  shortName: 'NBC 2016',
  status: 'verified',
  displayUnits: 'metric',
  coverageNote:
    'States and cities adopt NBC through their own building bye-laws and fire services rules, sometimes stricter. Temporary event structures (pandals) may need separate fire NOC conditions.',
  sources: [{ label: 'NBC 2016 Part 4 (copy of the BIS text on a third-party site)', url: URL }, { label: 'Bureau of Indian Standards: National Building Code', url: 'https://www.bis.gov.in/standards/technical-department/national-building-code/' }],
  uses: {
    standing: f(0.65, 'Assembly, concentrated use without fixed seating'),
    dance_floor: f(0.65, 'Assembly, concentrated use without fixed seating'),
    chairs_rows: f(0.65, 'Assembly, concentrated use without fixed seating'),
    dining_tables: f(1.4, 'Assembly, less concentrated use without fixed seating'),
    exhibition: f(1.4, 'Assembly, less concentrated use without fixed seating'),
    bar: f(0.65, 'Assembly, concentrated use without fixed seating'),
    stage: { m2PerPerson: null, label: 'Give performers in "occupants"' },
    fixed_seats: { perSeat: 1.2, label: 'Fixed seats × 1.2', ref: R.seats },
    excluded: { m2PerPerson: null, label: 'Not used by the public' },
  },
  notes: [
    'Assembly exit width: 13 mm per person for doors, corridors and ramps (15 mm on stairs).',
    'Exit doors in assembly buildings must be at least 2000 mm wide.',
  ],

  run(ctx) {
    const { N, exits, plan } = ctx;
    const out = [];

    out.push(check({
      id: 'exit_count', title: 'Number of exits',
      status: exits.length >= 2 ? 'pass' : 'fail',
      required: '≥ 2, as far apart as possible, giving access in separate directions',
      provided: `${exits.length}`, ref: R.count,
    }));

    const narrow = exits.filter((e) => e.width + 1e-9 < 2);
    out.push(check({
      id: 'door_min_width', title: 'Width of each exit door (assembly)',
      status: narrow.length ? 'fail' : 'pass',
      required: '≥ 2000 mm', provided: narrow.length ? `too narrow: ${exitList(narrow, mm)}` : `narrowest ${mm(Math.min(...exits.map((e) => e.width)))}`,
      ref: R.door,
    }));

    const reqW = N * 0.013;
    const tot = sum(exits.map((e) => effective(e.width)));
    out.push(check({
      id: 'egress_width', title: 'Total exit width for the occupant load', load_dependent: true,
      status: tot + 1e-9 >= reqW ? 'pass' : 'fail',
      required: `${N} people × 13 mm = ${mm(reqW)}`,
      provided: `${mm(tot)} counted in 250 mm steps (${exits.map((e) => `${e.name} ${mm(e.width)}`).join(', ')})`,
      ref: R.width,
    }));

    if (exits.length >= 2) {
      const sep = maxExitSeparation(ctx);
      const half = ctx.geo.maxDiagonal / 2;
      out.push(check({
        id: 'exit_separation', title: 'Exits as remote from each other as possible',
        status: sep.d >= half ? 'pass' : 'warn',
        required: 'as remote as possible (this tool flags less than half the room diagonal)',
        provided: `${m(sep.d)} between ${sep.a} and ${sep.b}; half diagonal ${m(half)}`,
        ref: { ...R.arrange, verification: 'interpretation' },
      }));
    }

    const o = ctx.travel.overall;
    if (o) {
      const lim = plan.sprinklered ? 45 : 30;
      out.push(check({
        id: 'travel_distance', title: 'Travel distance to an exit',
        status: o.d <= lim ? 'pass' : 'fail',
        required: `≤ ${lim} m${plan.sprinklered ? ' (30 m + 50%, fully sprinklered)' : ''}`,
        provided: `${m(o.d)} from the farthest point`, ref: R.travel, where: o, limit_m: lim,
      }));
    }

    out.push(...blockedExitsCheck(ctx, R.travel), ...unreachableCheck(ctx, R.travel));
    return out;
  },
};

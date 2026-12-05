import { FT, FT2, INCH } from '../geometry.js';
import { check, ft, inch, ftm, sum, max, exitList, maxExitSeparation, blockedExitsCheck, unreachableCheck, travelByZone } from './common.js';

const BASE = 'https://codes.iccsafe.org/s/IBC2021P1/chapter-10-means-of-egress/';
const ref = (section, anchor, verification = 'official-text') => ({
  code: 'IBC 2021', section, url: BASE + anchor, verification,
});

const R = {
  load: ref('§1004.5, Table 1004.5', 'IBC2021P1-Ch10-Sec1004.5'),
  width: ref('§1005.3.2', 'IBC2021P1-Ch10-Sec1005.3.2'),
  loseOne: ref('§1005.5', 'IBC2021P1-Ch10-Sec1005.5'),
  single: ref('§1006.2.1, Table 1006.2.1', 'IBC2021P1-Ch10-Sec1006.2.1'),
  count: ref('§1006.2.1.1', 'IBC2021P1-Ch10-Sec1006.2.1.1'),
  separation: ref('§1007.1.1', 'IBC2021P1-Ch10-Sec1007.1.1'),
  door: ref('§1010.1.1', 'IBC2021P1-Ch10-Sec1010.1.1'),
  travel: ref('§1017.2, Table 1017.2', 'IBC2021P1-Ch10-Sec1017.2'),
  mainExit: ref('§1030.2', 'IBC2021P1-Ch10-Sec1030.2'),
  commonPath: ref('§1006.2.1, Table 1006.2.1 (common path)', 'IBC2021P1-Ch10-Sec1006.2.1', 'interpretation'),
};

const net = (sqft, label) => ({ m2PerPerson: sqft * FT2, basis: 'net', label: `${label}: ${sqft} net ft² per person`, ref: R.load });

export default {
  id: 'US-IBC-2021',
  country: 'United States',
  countryCode: 'US',
  aliases: ['US', 'USA', 'UNITED STATES', 'AMERICA', 'IBC', 'IFC', 'IBC 2021', 'IFC 2021'],
  name: 'International Building Code 2021, Chapter 10 Means of Egress (same text as International Fire Code 2021, Chapter 10)',
  shortName: 'IBC 2021',
  status: 'verified',
  displayUnits: 'imperial',
  coverageNote:
    'Adopted, often with local amendments, by most US states and cities. Some places use other editions (2018, 2024) or NFPA 101 instead. Check which edition your fire marshal enforces.',
  sources: [
    { label: 'IBC 2021 Chapter 10 (ICC Digital Codes, free read-only)', url: BASE.replace(/\/$/, '') },
  ],
  uses: {
    standing: net(5, 'Standing space'),
    dance_floor: { ...net(5, 'Standing space (nearest listed use for a dance floor)'), note: 'Dance floors are not listed in Table 1004.5; the building official picks the nearest listed use (§1004.5).' },
    chairs_rows: net(7, 'Concentrated (chairs only, not fixed)'),
    dining_tables: net(15, 'Unconcentrated (tables and chairs)'),
    exhibition: net(30, 'Exhibit gallery and museum'),
    bar: { ...net(5, 'Standing space'), note: 'A bar with tables and chairs would be 15 net ft².' },
    stage: net(15, 'Stages and platforms'),
    fixed_seats: { perSeat: 1, label: 'Fixed seats: number of seats (§1004.6)', ref: ref('§1004.6', 'IBC2021P1-Ch10-Sec1004.6', 'unverified') },
    excluded: { m2PerPerson: null, label: 'Not occupied by the public' },
  },
  notes: [
    'Occupant load is the larger of the calculated load and the declared attendance. A building official may approve a higher load, but never more than one person per 7 net ft² (§1004.5).',
    'Stairs need 0.3 in per person (§1005.3.1). This tool checks flat floors and doors only.',
  ],

  run(ctx) {
    const { N, exits, plan } = ctx;
    const sprk = !!plan.sprinklered;
    const out = [];

    // Number of exits
    let req = N <= 49 ? 1 : N <= 500 ? 2 : N <= 1000 ? 3 : 4;
    let why = N <= 49 ? 'up to 49 people may use 1 exit' : N <= 500 ? '50–500 people' : N <= 1000 ? '501–1,000 people' : 'more than 1,000 people';
    const overall = ctx.travel.overall;
    if (req === 1 && overall && overall.d > 75 * FT) {
      req = 2;
      why = 'one exit is only allowed if the common path is 75 ft or less';
    }
    out.push(check({
      id: 'exit_count', title: 'Number of exits', load_dependent: true,
      status: exits.length >= req ? 'pass' : 'fail',
      required: `${req} (${why})`, provided: `${exits.length}`,
      ref: req >= 3 ? R.count : R.single,
    }));

    // Door clear width
    const narrow = exits.filter((e) => e.width < 32 * INCH - 1e-6);
    out.push(check({
      id: 'door_min_width', title: 'Clear width of each exit door',
      status: narrow.length ? 'fail' : 'pass',
      required: '≥ 32 in (813 mm) clear',
      provided: narrow.length ? `too narrow: ${exitList(narrow, inch)}` : `narrowest ${inch(Math.min(...exits.map((e) => e.width)))}`,
      ref: R.door,
    }));

    // Egress capacity
    const perPerson = sprk && plan.voice_alarm ? 0.15 : 0.2;
    const reqW = N * perPerson * INCH;
    const totW = sum(exits.map((e) => e.width));
    out.push(check({
      id: 'egress_width', title: 'Total exit width for the occupant load', load_dependent: true,
      status: totW + 1e-9 >= reqW ? 'pass' : 'fail',
      required: `${N} people × ${perPerson} in = ${inch(reqW)}${perPerson === 0.15 ? ' (sprinklers + voice alarm)' : ''}`,
      provided: `${inch(totW)} total (${exitList(exits, inch)})`,
      ref: R.width,
    }));

    // Loss of one exit
    if (exits.length >= 2 && req >= 2) {
      const rest = totW - max(exits.map((e) => e.width));
      out.push(check({
        id: 'lose_one_exit', title: 'Width left if the widest exit is lost', load_dependent: true,
        status: rest + 1e-9 >= 0.5 * reqW ? 'pass' : 'fail',
        required: `≥ 50% of required width = ${inch(0.5 * reqW)}`,
        provided: `${inch(rest)} without the widest exit`,
        ref: R.loseOne,
      }));
    }

    // Main exit
    if (N > 300) {
      const main = exits.filter((e) => e.main);
      if (main.length) {
        const mw = sum(main.map((e) => e.width));
        const need = 0.5 * N * perPerson * INCH;
        out.push(check({
          id: 'main_exit', title: 'Main exit capacity (assembly over 300 people)', load_dependent: true,
          status: mw + 1e-9 >= need ? 'pass' : 'fail',
          required: `main exit takes ≥ half the occupants: ${inch(need)}`,
          provided: `${main.map((e) => e.name).join(', ')}: ${inch(mw)}`,
          ref: R.mainExit,
        }));
      } else {
        out.push(check({
          id: 'main_exit', title: 'Main exit capacity (assembly over 300 people)', load_dependent: true, status: 'warn',
          required: 'If the venue has a main entrance, it must take at least half the occupants. With no clear main exit, exits must be spread around the room with 100% total capacity.',
          provided: 'No exit marked "main" in the plan',
          ref: R.mainExit,
        }));
      }
    }

    // Exit separation
    if (exits.length >= 2) {
      const sep = maxExitSeparation(ctx);
      const need = ctx.geo.maxDiagonal * (sprk ? 1 / 3 : 1 / 2);
      out.push(check({
        id: 'exit_separation', title: 'Distance between exits',
        status: sep.d + 1e-9 >= need ? 'pass' : 'fail',
        required: `≥ ${sprk ? '1/3' : '1/2'} of the room diagonal (${ft(ctx.geo.maxDiagonal)}) = ${ft(need)}`,
        provided: `${ft(sep.d)} between ${sep.a} and ${sep.b} (nearest door edges)`,
        ref: R.separation,
      }));
    }

    // Travel distance
    const lim = (sprk ? 250 : 200) * FT;
    out.push(...travelByZone(ctx, () => lim, R.travel, `Exit access travel distance (${sprk ? 'sprinklered' : 'not sprinklered'})`, ftm));

    // Common path
    if (exits.length === 1 && overall) {
      out.push(check({
        id: 'common_path', title: 'Common path of egress travel (single exit)',
        status: overall.d <= 75 * FT ? 'pass' : 'fail',
        required: '≤ 75 ft', provided: ftm(overall.d), ref: R.single,
      }));
    } else {
      out.push(check({
        id: 'common_path', title: 'Common path of egress travel', status: 'info',
        required: '≤ 75 ft from any point before two separate routes to two exits are available',
        provided: 'Not measured automatically when there are 2 or more exits. Check corners behind the stage or bar.',
        ref: R.commonPath,
      }));
    }

    out.push(...blockedExitsCheck(ctx, R.travel), ...unreachableCheck(ctx, R.travel));
    return out;
  },
};

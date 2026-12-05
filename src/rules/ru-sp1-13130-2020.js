import { check, m, sum, max, exitList, maxExitSeparation, blockedExitsCheck, unreachableCheck } from './common.js';

const URL = 'https://www.consultant.ru/document/cons_doc_LAW_351940/fb41af21ee5160adb0f0158d298622a82c4634f8/';

const noDensity = (label) => ({ m2PerPerson: null, label });

// Russian-style rules (also used, unverified, for Kazakhstan).
export function ruStyleRun(R) {
  return function run(ctx) {
    const { N, exits } = ctx;
    const out = [];

    if (!ctx.N_declared) {
      out.push(check({
        id: 'attendance', title: 'Design number of people', status: 'fail',
        required: 'The number of people must be given ("expected_attendance"); these rules have no floor-area density',
        provided: 'missing', ref: R.count,
      }));
    }

    const o = ctx.travel.overall;
    let req = N >= 50 ? 2 : o && o.d > 25 ? 2 : 1;
    if (N > 1000) req = 4;
    else if (N > 500) req = 3;
    out.push(check({
      id: 'exit_count', title: 'Number of exits', load_dependent: true,
      status: exits.length >= req ? 'pass' : 'fail',
      required: `${req} (${N > 1000 ? 'more than 1,000 people' : N > 500 ? '501–1,000 people' : N >= 50 ? '50 or more people' : o && o.d > 25 ? 'farthest place more than 25 m from the exit' : 'under 50 people'})`,
      provided: `${exits.length}`, ref: R.count,
    }));

    const minEach = N >= 50 ? 1.2 : 0.8;
    const narrow = exits.filter((e) => e.width + 1e-9 < minEach);
    out.push(check({
      id: 'door_min_width', title: 'Width of each exit', load_dependent: true,
      status: narrow.length ? 'fail' : 'pass',
      required: `≥ ${m(minEach)}${N >= 50 ? ' (50 or more people)' : ''}`,
      provided: narrow.length ? `too narrow: ${exitList(narrow)}` : `narrowest ${m(Math.min(...exits.map((e) => e.width)))}`,
      ref: R.width,
    }));

    if (exits.length >= 2) {
      const sep = maxExitSeparation(ctx);
      const need = ctx.geo.maxDiagonal / 2;
      out.push(check({
        id: 'exit_separation', title: 'Distance between the most remote exits',
        status: sep.d + 1e-9 >= need ? 'pass' : 'fail',
        required: `≥ half the room diagonal (${m(ctx.geo.maxDiagonal)}) = ${m(need)}, between nearest door edges`,
        provided: `${m(sep.d)} between ${sep.a} and ${sep.b}`,
        ref: R.separation,
      }));
      const rest = sum(exits.map((e) => e.width)) - max(exits.map((e) => e.width));
      out.push(check({
        id: 'egress_width', title: 'Total exit width without one exit', status: 'not_covered',
        required: 'The required total width must still be met with any one exit lost. The width per person for halls comes from the evacuation-time calculation and is not loaded.',
        provided: `${m(rest)} remains if the widest exit is lost`,
        ref: R.loseOne,
      }));
    }

    out.push(check({
      id: 'travel_distance', title: 'Distance from the farthest place to an exit', status: 'not_covered',
      required: 'Limits for halls depend on hall volume, fire resistance and the evacuation-time calculation; not loaded',
      provided: o ? `${m(o.d)} measured, for information` : '',
      ref: R.travel, where: o || undefined,
    }));

    out.push(...blockedExitsCheck(ctx, R.count), ...unreachableCheck(ctx, R.count));
    return out;
  };
}

const ref = (section, verification = 'official-text') => ({ code: 'СП 1.13130.2020', section, url: URL, verification });
const R = {
  count: ref('п. 4.2.7'),
  width: ref('п. 4.2.19'),
  separation: ref('п. 4.2.7 (½ max diagonal)'),
  loseOne: ref('п. 4.2 (total width without each one exit)'),
  travel: ref('разд. 7–9 and Table limits', 'unverified'),
};

export default {
  id: 'RU-SP1-13130-2020',
  country: 'Russia',
  countryCode: 'RU',
  aliases: ['RU', 'RUSSIA', 'РОССИЯ', 'RUSSIAN FEDERATION', 'СП 1.13130', 'SP 1.13130', 'SP1.13130'],
  name: 'СП 1.13130.2020 «Системы противопожарной защиты. Эвакуационные пути и выходы», section 4.2',
  shortName: 'СП 1.13130.2020',
  status: 'partial',
  displayUnits: 'metric',
  coverageNote:
    'Exit count, exit width and exit spacing (section 4.2) are loaded. Russian rules use the declared number of people, not a floor-area density, and size halls by an evacuation-time calculation that is not modelled here.',
  sources: [{ label: 'СП 1.13130.2020 section 4.2 (КонсультантПлюс)', url: URL }],
  uses: {
    standing: noDensity('No floor-area density: give expected_attendance'),
    dance_floor: noDensity('No floor-area density: give expected_attendance'),
    chairs_rows: noDensity('No floor-area density: give expected_attendance'),
    dining_tables: noDensity('No floor-area density: give expected_attendance'),
    exhibition: noDensity('No floor-area density: give expected_attendance'),
    bar: noDensity('No floor-area density: give expected_attendance'),
    stage: noDensity('Give performers in "occupants"'),
    fixed_seats: { perSeat: 1, label: 'Fixed seats: number of seats', ref: R.count },
    excluded: noDensity('Not used by the public'),
  },
  needsDeclaredAttendance: true,
  notes: [
    'At least 2 exits for rooms with 50 or more people, or fewer people but more than 25 m to the exit; 3 exits for 501–1,000 people; 4 for more than 1,000.',
    'Exits at least 0.8 m wide; at least 1.2 m when 50 or more people use them.',
  ],
  run: ruStyleRun(R),
};

import { check, m, sum, blockedExitsCheck, unreachableCheck } from './common.js';

const URL = 'https://www.legifrance.gouv.fr/loda/id/JORFTEXT000000290033';
const ref = (section, verification = 'official-text', url = URL) => ({
  code: 'Règlement de sécurité ERP (Arrêté du 25 juin 1980)', section, url, verification,
});

const R = {
  up: ref('Art. CO 36'),
  count: ref('Art. CO 38'),
  travel: ref('Art. CO 43 §2'),
  merge: ref('Art. CO 43 §3'),
  tol: ref('Art. CO 44 §1'),
  typeN: ref('Art. N 2 (restaurants, bars)'),
  typeL: ref('Art. L 1 §2 (salles polyvalentes, réunions)', 'secondary', 'https://www.sitesecurite.com/contenu/erp/erpl1.php'),
  accessory: ref('Dégagement accessoire ≥ 0.60 m', 'unverified'),
};

const per = (personsPerM2, label, r, extra = {}) => ({
  m2PerPerson: 1 / personsPerM2, basis: 'effectif', label: `${label}: ${personsPerM2} pers./m²`, ref: r, ...extra,
});

// Nominal widths of 1, 2, n unités de passage, with the 5% tolerance of CO 44.
const nominal = (n) => (n === 1 ? 0.9 : n === 2 ? 1.4 : 0.6 * n);
export function unitsOfPassage(w) {
  let n = 0;
  while (0.95 * nominal(n + 1) <= w + 1e-9) n++;
  return n;
}
const isAccessory = (w) => w + 1e-9 >= 0.6 * 0.95;

// CO 43 §3: doors closer than 5 m count as a single exit with the sum of their units.
function mergeExits(ctx) {
  const n = ctx.exits.length;
  const parent = [...Array(n).keys()];
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) if (ctx.geo.exitPairs[i][j] < 5) parent[find(i)] = find(j);
  const groups = new Map();
  ctx.exits.forEach((e, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(e);
  });
  return [...groups.values()].map((g) => ({
    name: g.map((e) => e.name).join(' + '),
    up: sum(g.map((e) => unitsOfPassage(e.width))),
    accessory: g.some((e) => isAccessory(e.width)),
    doors: g,
  }));
}

export default {
  id: 'FR-ERP',
  country: 'France',
  countryCode: 'FR',
  aliases: ['FR', 'FRANCE', 'ERP', 'REGLEMENT ERP', 'RÈGLEMENT ERP'],
  name: 'Règlement de sécurité contre les risques d’incendie et de panique dans les ERP (Arrêté du 25 juin 1980), dispositions générales CO',
  shortName: 'ERP (CO)',
  status: 'partial',
  displayUnits: 'metric',
  coverageNote:
    'General CO articles are loaded (exits, units of passage, distances). Densities for type N (restaurants, bars) are from the official text; type L (meeting rooms) is from a secondary source; types P (dance halls) and T (exhibitions) are not loaded yet. The commission de sécurité decides the effectif.',
  sources: [
    { label: 'Arrêté du 25 juin 1980 on Légifrance', url: URL },
    { label: 'Type L summary (secondary)', url: 'https://www.sitesecurite.com/contenu/erp/erpl1.php' },
  ],
  uses: {
    standing: per(2, 'Standing (type N, restaurants/bars debout)', R.typeN),
    dance_floor: per(2, 'Standing density used for dancing', R.typeN, { note: 'Type P (salles de danse) is not loaded; the higher standing density is used.' }),
    chairs_rows: per(1, 'Salle polyvalente / réunion (type L)', R.typeL, { note: 'If the seat count is known, give it as expected_attendance.' }),
    dining_tables: per(1, 'Restaurant assis (type N)', R.typeN),
    exhibition: per(1, 'Exhibition (type T not loaded; 1 pers./m² used)', { ...R.typeL, verification: 'unverified' }),
    bar: per(2, 'Bar debout (type N)', R.typeN),
    stage: { m2PerPerson: null, label: 'Give performers in "occupants"' },
    fixed_seats: { perSeat: 1, label: 'Fixed seats: number of seats', ref: R.typeL },
    excluded: { m2PerPerson: null, label: 'Not open to the public' },
  },
  notes: [
    '1 unité de passage (UP) = 0.60 m, but 1 UP is built 0.90 m wide and 2 UP 1.40 m wide (CO 36). Doors may be 5% narrower (CO 44).',
    'Doors less than 5 m apart count as one exit (CO 43 §3).',
  ],

  run(ctx) {
    const { N } = ctx;
    const out = [];
    const groups = mergeExits(ctx);
    const normal = groups.filter((g) => g.up >= 1);
    const totalUP = sum(groups.map((g) => g.up));

    if (groups.length < ctx.exits.length) {
      out.push(check({
        id: 'merged_exits', title: 'Doors less than 5 m apart count as one exit', status: 'info',
        required: 'Doors closer than 5 m are one exit with their units added',
        provided: groups.filter((g) => g.doors.length > 1).map((g) => g.name).join('; '),
        ref: R.merge,
      }));
    }

    let ok, required;
    if (N <= 19) {
      ok = normal.length >= 1;
      required = '1 exit of 1 UP (0.90 m)';
    } else if (N <= 50) {
      ok = normal.length >= 1 && groups.length >= 2 && groups.filter((g) => g.up >= 1 || g.accessory).length >= 2;
      required = '2 exits: one of 1 UP + one accessory exit';
    } else if (N <= 100) {
      const twoOne = normal.length >= 2;
      const oneTwo = groups.some((g) => g.up >= 2) && groups.length >= 2 && groups.filter((g) => g.up >= 1 || g.accessory).length >= 2;
      ok = twoOne || oneTwo;
      required = '2 exits of 1 UP each, or 1 exit of 2 UP + one accessory exit';
    } else {
      const exitsNeeded = N <= 500 ? 2 : 2 + Math.ceil((N - 500) / 500);
      ok = normal.length >= exitsNeeded;
      required = `${exitsNeeded} exits (2 up to 500 people, +1 per 500 above)`;
    }
    out.push(check({
      id: 'exit_count', title: 'Number of exits (dégagements)', load_dependent: true,
      status: ok ? 'pass' : 'fail', required,
      provided: `${groups.length} exit${groups.length === 1 ? '' : 's'} after merging: ${groups.map((g) => `${g.name} ${g.up} UP`).join(', ')}`,
      ref: R.count,
    }));

    if (N > 100) {
      const needUP = Math.ceil(N / 100) + (N <= 500 ? 1 : 0);
      out.push(check({
        id: 'egress_width', title: 'Total units of passage (UP)', load_dependent: true,
        status: totalUP >= needUP ? 'pass' : 'fail',
        required: `1 UP per 100 people${N <= 500 ? ' + 1 (under 501 people)' : ''} = ${needUP} UP`,
        provided: `${totalUP} UP (${ctx.exits.map((e) => `${e.name} ${m(e.width)} → ${unitsOfPassage(e.width)} UP`).join(', ')})`,
        ref: R.count,
      }));
    }

    if (N > 200) {
      const small = groups.filter((g) => g.up === 1);
      out.push(check({
        id: 'door_min_width', title: 'Each normal exit at least 2 UP (over 200 people)', load_dependent: true,
        status: small.length ? 'warn' : 'pass',
        required: '≥ 2 UP (1.40 m) each; 1-UP exits are only allowed case by case',
        provided: small.length ? `1-UP exits: ${small.map((g) => g.name).join(', ')}` : 'all exits ≥ 2 UP',
        ref: R.up,
      }));
    }

    const o = ctx.travel.overall;
    if (o) {
      const choice = groups.filter((g) => g.up >= 1).length >= 2;
      const lim = choice ? 50 : 30;
      out.push(check({
        id: 'travel_distance', title: 'Distance to an exit (ground floor)',
        status: o.d <= lim ? 'pass' : 'fail',
        required: `≤ ${lim} m (${choice ? 'choice of exits' : 'no choice of exits'})`,
        provided: `${m(o.d)} from the farthest point`, ref: R.travel, where: o, limit_m: lim,
      }));
    }

    out.push(...blockedExitsCheck(ctx, R.travel), ...unreachableCheck(ctx, R.travel));
    return out;
  },
};

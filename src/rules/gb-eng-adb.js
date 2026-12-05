import { check, m, mm, sum, max, exitList, blockedExitsCheck, unreachableCheck, round } from './common.js';

const URL = 'https://assets.publishing.service.gov.uk/media/6aa3bb7492e72b8ac437f145/AD_B2_2026.pdf';
const ref = (section, verification = 'official-text') => ({ code: 'Approved Document B Vol 2 (England)', section, url: URL, verification });

const R = {
  load: ref('Appendix D, Table D1'),
  count: ref('Table 2.2'),
  width: ref('Table 2.3'),
  discount: ref('Paras 2.21–2.22'),
  travel: ref('Table 2.1 (purpose group 5, assembly)'),
  alt: ref('Para 2.10 (alternative routes 45° apart)', 'interpretation'),
  single: ref('Para 2.6'),
};

const f = (v, label) => ({ m2PerPerson: v, basis: 'floor space factor', label: `${label}: ${v} m² per person`, ref: R.load });

// Exit capacity from Table 2.3 (no interpolation below 1050 mm, 5 mm per person above 220 people).
export function ukExitCapacity(widthM) {
  const w = Math.round(widthM * 1000);
  if (w < 750) return 0;
  if (w < 850) return 60;
  if (w < 1050) return 110;
  return Math.max(220, Math.floor(w / 5));
}

const SEATED = new Set(['chairs_rows', 'fixed_seats']);

export default {
  id: 'GB-ENG-ADB',
  country: 'United Kingdom (England)',
  countryCode: 'GB',
  aliases: ['GB', 'UK', 'ENGLAND', 'UNITED KINGDOM', 'BRITAIN', 'GREAT BRITAIN', 'ADB', 'APPROVED DOCUMENT B'],
  name: 'Approved Document B (Fire safety) Volume 2: Buildings other than dwellings, 2019 edition incorporating 2020 and 2022 amendments',
  shortName: 'ADB Vol 2',
  status: 'verified',
  displayUnits: 'metric',
  coverageNote:
    'England only. Wales has its own Approved Document B; Scotland uses the Technical Handbooks; Northern Ireland uses Technical Booklet E. Event licensing in England also uses the fire risk assessment under the Regulatory Reform (Fire Safety) Order 2005.',
  sources: [{ label: 'Approved Document B Vol 2 PDF, GOV.UK', url: URL }, { label: 'Approved Document B collection, GOV.UK', url: 'https://www.gov.uk/government/publications/fire-safety-approved-document-b' }],
  uses: {
    standing: { ...f(0.5, 'Assembly hall / concert venue without fixed seating'), note: 'Standing spectator areas (e.g. terraces) use 0.3 m².' },
    dance_floor: f(0.5, 'Dance floor or hall'),
    chairs_rows: { ...f(0.5, 'Assembly hall without fixed seating'), note: 'With fixed seats, the seat count is used instead.' },
    dining_tables: f(1.0, 'Dining room / restaurant / conference room'),
    exhibition: f(1.5, 'Exhibition hall'),
    bar: { ...f(0.5, 'Bar without fixed seating'), note: 'The area within 2 m of the serving counter uses 0.3 m².' },
    stage: { m2PerPerson: null, label: 'Not listed in Table D1: give the number of performers in "occupants"' },
    fixed_seats: { perSeat: 1, label: 'Fixed seating: number of seats', ref: R.load },
    excluded: { m2PerPerson: null, label: 'Not occupied by the public' },
  },
  notes: [
    'Floor space factors from Table D1. The number of people can be based on known data for similar venues if the authority agrees.',
    'Table 2.1 note: where the internal layout is not known, the direct (straight-line) distance should be 2/3 of the travel distance. This tool measures the real walking route around obstacles instead.',
  ],

  run(ctx) {
    const { N, exits } = ctx;
    const out = [];

    const req = N <= 60 ? 1 : N <= 600 ? 2 : 3;
    out.push(check({
      id: 'exit_count', title: 'Number of escape routes / exits', load_dependent: true,
      status: exits.length >= req ? 'pass' : 'fail',
      required: `${req} (${N <= 60 ? 'up to 60 people' : N <= 600 ? 'up to 600 people' : 'more than 600 people'})`,
      provided: `${exits.length}`, ref: R.count,
    }));

    const caps = exits.map((e) => ({ ...e, cap: ukExitCapacity(e.width) }));
    const total = sum(caps.map((e) => e.cap));
    const discounted = exits.length >= 2 ? total - max(caps.map((e) => e.cap)) : total;
    out.push(check({
      id: 'egress_width', title: 'Exit capacity with the largest exit discounted', load_dependent: true,
      status: discounted >= N ? 'pass' : 'fail',
      required: `capacity for ${N} people after removing the largest exit`,
      provided: `${discounted} people (${caps.map((e) => `${e.name} ${mm(e.width)} → ${e.cap}`).join(', ')})`,
      ref: exits.length >= 2 ? R.discount : R.width,
    }));

    const tooNarrow = exits.filter((e) => e.width < 0.75);
    if (tooNarrow.length) {
      out.push(check({
        id: 'door_min_width', title: 'Exits too narrow to count', status: 'warn',
        required: '≥ 750 mm to count for any people', provided: exitList(tooNarrow, mm), ref: R.width,
      }));
    }

    // Travel distance: limits depend on whether there is a choice of route and on seating.
    const multi = exits.length >= 2;
    const limit = (z) => {
      const seated = z && SEATED.has(z.use);
      return multi ? (seated ? 32 : 45) : seated ? 15 : 18;
    };
    const rows = ctx.travel.perZone.filter((z) => z.d != null);
    const list = rows.length ? rows : ctx.travel.overall ? [{ zone: 'whole room', use: null, ...ctx.travel.overall }] : [];
    const failing = list.filter((z) => z.d > limit(z));
    const worst = list.reduce((w, z) => (!w || z.d / limit(z) > w.d / limit(w) ? z : w), null);
    if (worst) {
      out.push(check({
        id: 'travel_distance',
        title: `Travel distance (${multi ? 'more than one direction' : 'one direction only'})`,
        status: failing.length ? 'fail' : 'pass',
        required: multi ? '≤ 45 m (≤ 32 m in seating areas)' : '≤ 18 m (≤ 15 m in seating areas)',
        provided: `${m(worst.d)} in "${worst.zone}"` + (failing.length ? `; too far in: ${failing.map((z) => `${z.zone} ${m(z.d)}`).join(', ')}` : ''),
        ref: R.travel, where: worst, limit_m: limit(worst),
      }));
    }

    // Points where the routes to the two nearest exits are less than 45 degrees apart.
    if (multi) {
      const na = ctx.travel.noAlternative(45);
      if (na.share > 0.001) {
        const oneDir = list.some((z) => SEATED.has(z.use)) ? 15 : 18;
        out.push(check({
          id: 'alternative_routes', title: 'Alternative routes at least 45° apart',
          status: na.maxD <= oneDir ? 'pass' : 'warn',
          required: `Where exits are less than 45° apart, travel counts as one direction until the routes split (≤ ${oneDir} m)`,
          provided: `${round(na.share * 100, 1)}% of the floor has no exit at 45° or more from the nearest one; worst walking distance there ${m(na.maxD)}`,
          ref: R.alt, where: na.where,
        }));
      }
    }

    out.push(...blockedExitsCheck(ctx, R.travel), ...unreachableCheck(ctx, R.travel));
    return out;
  },
};

// SVG floor plan and HTML permit pack.
import { bbox, cellCenter, tracePath, FT, INCH } from './geometry.js';
import { round } from './rules/common.js';
import { DISCLAIMER } from './engine.js';
import { VERIFICATION, USES } from './rules/common.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const USE_COLORS = {
  standing: '#7aa6ff', dance_floor: '#c38cff', chairs_rows: '#6fd3c2', dining_tables: '#ffcf70',
  exhibition: '#9bd67a', bar: '#ff9f7a', stage: '#b0b0b0', fixed_seats: '#5fc0e8', excluded: '#d8d8d8',
};

function heatColor(r) {
  if (r <= 0.5) return '#dff3e3';
  if (r <= 0.8) return '#fff1bf';
  if (r <= 1) return '#ffd9a8';
  return '#ff9b90';
}

export function renderSvg(ev, { heatmap = true } = {}) {
  const { plan, geo, result } = ev;
  const imperial = ev.J.displayUnits === 'imperial';
  const room = plan.roomPoly;
  const [minx, miny, maxx, maxy] = bbox(room);
  const W = maxx - minx, H = maxy - miny;
  const pad = 46;
  const s = Math.min(880 / W, 600 / H);
  const vw = Math.round(W * s + pad * 2), vh = Math.round(H * s + pad * 2 + 34);
  const X = (x) => round(pad + (x - minx) * s, 1), Y = (y) => round(pad + (y - miny) * s, 1);
  const pts = (poly) => poly.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ');
  const len = (mVal) => (imperial ? `${round(mVal / FT, 1)} ft` : `${round(mVal, 1)} m`);
  const wid = (mVal) => (imperial ? `${round(mVal / INCH, 0)} in` : `${round(mVal, 2)} m`);
  const parts = [];

  parts.push(`<rect x="0" y="0" width="${vw}" height="${vh}" fill="#ffffff"/>`);
  parts.push(`<polygon points="${pts(room)}" fill="#fafafa" stroke="none"/>`);

  // Heat map of walking distance to the nearest exit, relative to the code limit.
  const travel = result.checks.find((c) => c.id === 'travel_distance');
  const limit = travel?.limit_m || null;
  if (heatmap && limit) {
    const g = geo.grid;
    const block = Math.max(1, Math.ceil(g.nx / 110));
    const bh = g.h * block;
    for (let bj = 0; bj < Math.ceil(g.ny / block); bj++) {
      let run = null;
      const flush = () => {
        if (run) parts.push(`<rect x="${X(run.x0)}" y="${Y(run.y)}" width="${round((run.x1 - run.x0) * s + 0.6, 1)}" height="${round(bh * s + 0.6, 1)}" fill="${run.c}"/>`);
        run = null;
      };
      for (let bi = 0; bi < Math.ceil(g.nx / block); bi++) {
        let sum = 0, cnt = 0;
        for (let j = bj * block; j < Math.min(g.ny, (bj + 1) * block); j++)
          for (let i = bi * block; i < Math.min(g.nx, (bi + 1) * block); i++) {
            const c = j * g.nx + i;
            if (g.free[c] && geo.d1[c] !== Infinity) { sum += geo.d1[c]; cnt++; }
          }
        const x0 = g.minx + bi * bh, y0 = g.miny + bj * bh;
        if (!cnt) { flush(); continue; }
        const col = heatColor(sum / cnt / limit);
        if (run && run.c === col && Math.abs(run.x1 - x0) < 1e-9) run.x1 = x0 + bh;
        else { flush(); run = { x0, x1: x0 + bh, y: y0, c: col }; }
      }
      flush();
    }
  }

  // Zones
  const loads = new Map(result.occupant_load.zones.map((z) => [z.zone, z.load]));
  plan.zones.forEach((z) => {
    if (!z.poly) return;
    const col = USE_COLORS[z.use] || '#cccccc';
    parts.push(`<polygon points="${pts(z.poly)}" fill="${col}" fill-opacity="${heatmap && limit ? 0.18 : 0.35}" stroke="${col}" stroke-width="1.5" stroke-dasharray="5 3"/>`);
    const [zx0, zy0, zx1, zy1] = bbox(z.poly);
    const cx = X((zx0 + zx1) / 2), cy = Y((zy0 + zy1) / 2);
    const n = loads.get(z.name);
    parts.push(`<text x="${cx}" y="${cy - 2}" text-anchor="middle" class="zl">${esc(z.name)}</text>`);
    parts.push(`<text x="${cx}" y="${cy + 12}" text-anchor="middle" class="zs">${esc(USES[z.use]?.split(' (')[0] || z.use)}${n != null ? ` · ${n} people` : ''}</text>`);
  });

  // Obstacles
  plan.obstacles.forEach((o) => {
    parts.push(`<polygon points="${pts(o.poly)}" fill="url(#hatch)" stroke="#555" stroke-width="1.2"/>`);
    const [ox0, oy0, ox1, oy1] = bbox(o.poly);
    parts.push(`<text x="${X((ox0 + ox1) / 2)}" y="${Y((oy0 + oy1) / 2) + 4}" text-anchor="middle" class="ol">${esc(o.name)}</text>`);
  });

  parts.push(`<polygon points="${pts(room)}" fill="none" stroke="#1f1f1f" stroke-width="3" stroke-linejoin="round"/>`);

  // Farthest walk
  if (travel && travel._where && travel._where.idx != null) {
    const w = travel._where;
    const ex = geo.exits[w.exitIndex];
    const path = tracePath(geo.grid, geo.fields[w.exitIndex].D, w.idx, ex.seg);
    const col = travel.status === 'fail' ? '#d32f2f' : '#1565c0';
    parts.push(`<polyline points="${path.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="2.5" stroke-dasharray="7 4"/>`);
    const [sx, sy] = cellCenter(geo.grid, w.idx);
    parts.push(`<circle cx="${X(sx)}" cy="${Y(sy)}" r="5" fill="${col}"/>`);
    parts.push(`<text x="${X(sx) + 8}" y="${Y(sy) - 8}" class="wl" fill="${col}">farthest walk ${len(w.d)}</text>`);
  }

  // Exits
  geo.exits.forEach((e, i) => {
    const col = e.blocked ? '#d32f2f' : '#138a36';
    const [[ax, ay], [bx, by]] = e.seg;
    parts.push(`<line x1="${X(ax)}" y1="${Y(ay)}" x2="${X(bx)}" y2="${Y(by)}" stroke="${col}" stroke-width="8" stroke-linecap="butt"/>`);
    const [nx, ny] = e.normal;
    const side = Math.abs(nx) > 0.5;
    // Side walls: label inside the room. Top/bottom walls: label outside, centred.
    const off = side ? 12 : -16;
    const lx = X(e.center[0]) + nx * off, ly = Y(e.center[1]) + ny * off;
    const anchor = side ? (nx > 0 ? 'start' : 'end') : 'middle';
    const dy = side ? -6 : ny < -0.5 ? 10 : -2;
    parts.push(`<text x="${round(lx, 1)}" y="${round(ly + dy, 1)}" text-anchor="${anchor}" class="el" fill="${col}" paint-order="stroke" stroke="#fff" stroke-width="3">E${i + 1} ${esc(e.name)}${e.main ? ' (main)' : ''} · ${wid(e.width)}</text>`);
  });

  // Scale bar
  const target = W / 5;
  const steps = imperial ? [5, 10, 20, 25, 50, 100, 200].map((v) => v * FT) : [1, 2, 5, 10, 20, 25, 50, 100];
  const sb = steps.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
  const sy0 = vh - 22;
  parts.push(`<line x1="${pad}" y1="${sy0}" x2="${round(pad + sb * s, 1)}" y2="${sy0}" stroke="#222" stroke-width="3"/>`);
  parts.push(`<text x="${pad}" y="${sy0 + 15}" class="zs">${imperial ? `${round(sb / FT, 0)} ft` : `${sb} m`}</text>`);
  if (heatmap && limit) {
    const legend = [['#dff3e3', '≤ 50%'], ['#fff1bf', '≤ 80%'], ['#ffd9a8', '≤ 100%'], ['#ff9b90', 'over limit']];
    let lx = pad + sb * s + 30;
    parts.push(`<text x="${round(lx, 1)}" y="${sy0 + 4}" class="zs">Walk to nearest exit vs limit ${len(limit)}:</text>`);
    lx += 235;
    for (const [c, t] of legend) {
      parts.push(`<rect x="${round(lx, 1)}" y="${sy0 - 7}" width="14" height="12" fill="${c}" stroke="#999" stroke-width="0.5"/><text x="${round(lx + 18, 1)}" y="${sy0 + 4}" class="zs">${t}</text>`);
      lx += 80;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}" font-family="Segoe UI, Arial, sans-serif">
<defs><pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#c9c9c9"/><line x1="0" y1="0" x2="0" y2="7" stroke="#8a8a8a" stroke-width="2"/></pattern>
<style>.zl{font-size:12px;font-weight:600;fill:#222}.zs{font-size:11px;fill:#444}.ol{font-size:12px;font-weight:600;fill:#222}.el{font-size:11.5px;font-weight:700}.wl{font-size:12px;font-weight:700}</style></defs>
${parts.join('\n')}
</svg>`;
}

const STATUS = {
  pass: ['PASS', '#138a36', '#e6f4ea'], fail: ['FAIL', '#c62828', '#fdecea'], warn: ['CHECK', '#a15c00', '#fff4e0'],
  info: ['INFO', '#37474f', '#eceff1'], not_covered: ['NOT COVERED', '#5e35b1', '#ede7f6'],
};

const ALSO_NEEDED = [
  'Exit signs and emergency lighting over every exit and along routes',
  'Doors open without a key, in the direction of travel where required, and are not locked or chained during the event',
  'Aisle widths between tables and seat rows',
  'Stairs, ramps, mezzanines and outdoor routes to a safe place',
  'Fire alarm, extinguishers and staff fire wardens or crowd stewards',
  'Flame-retardant certificates for drapes, decorations and temporary structures',
  'Routes and spaces for wheelchair users and an evacuation plan for people who need help',
  'Smoking, pyrotechnics, open flames, cooking and generator arrangements',
];

export function renderHtml(ev, opts = {}) {
  const { result, plan, J } = ev;
  const imperial = J.displayUnits === 'imperial';
  const svg = renderSvg(ev, opts);
  const cap = opts.capacity;
  const st = (s) => STATUS[s] || STATUS.info;
  const badge = (s) => `<span class="b" style="color:${st(s)[1]};background:${st(s)[2]}">${st(s)[0]}</span>`;
  const verdictColor = result.verdict === 'FAIL' ? STATUS.fail : result.verdict === 'PASS' ? STATUS.pass : STATUS.warn;
  const refCell = (r) => (r ? `<a href="${esc(r.url)}">${esc(r.code)} ${esc(r.section)}</a><div class="v">${esc(VERIFICATION[r.verification] || r.verification)}</div>` : '');
  const w = (mVal) => (imperial ? `${round(mVal / INCH, 1)} in (${round(mVal, 2)} m)` : `${round(mVal, 2)} m`);
  const travel = result.checks.find((c) => c.id === 'travel_distance');
  const totalWidth = plan.exits.reduce((s, e) => s + e.width, 0);
  const generated = opts.generatedAt || new Date().toISOString().slice(0, 16).replace('T', ' ');

  const banner = J.status === 'verified' ? '' : `<div class="warnbox"><b>${J.status === 'provisional' ? 'Provisional rules' : 'Partial coverage'}.</b> ${esc(J.coverageNote)}</div>`;

  const checksRows = result.checks.map((c) => `<tr><td>${badge(c.status)}</td><td><b>${esc(c.title)}</b></td><td>${esc(c.required)}</td><td>${esc(c.provided)}</td><td class="ref">${refCell(c.reference)}</td></tr>`).join('\n');
  const loadRows = result.occupant_load.zones.map((z) => `<tr><td>${esc(z.zone)}</td><td>${esc(USES[z.use]?.split(' (')[0] || z.use)}</td><td class="n">${z.net_area_m2 ?? '—'}${z.net_area_m2 != null && imperial ? ` <span class="v">(${round(z.net_area_m2 / (FT * FT), 0)} ft²)</span>` : ''}</td><td>${esc(z.basis)}${z.note ? `<div class="v">${esc(z.note)}</div>` : ''}</td><td class="n"><b>${z.load}</b></td></tr>`).join('\n');
  const exitRows = ev.geo.exits.map((e, i) => `<tr><td>E${i + 1}</td><td>${esc(e.name)}${e.main ? ' (main)' : ''}</td><td class="n">${w(e.width)}</td><td class="n">${round(e.x / plan.k, 2)}, ${round(e.y / plan.k, 2)} ${plan.units}</td><td>${e.blocked ? badge('fail') + ' blocked' : 'reachable'}</td></tr>`).join('\n');
  const notes = [...result.warnings, ...result.occupant_load.notes];

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(result.event.name)} — egress pre-check (${esc(J.shortName)})</title>
<style>
body{font-family:"Segoe UI",Arial,sans-serif;color:#1d1d1d;margin:0;background:#f3f4f6}
.page{max-width:1000px;margin:24px auto;background:#fff;padding:32px 40px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 10px;border-bottom:2px solid #e3e3e3;padding-bottom:4px}
.meta{color:#555;font-size:13.5px;line-height:1.6}.verdict{display:inline-block;font-weight:800;font-size:15px;padding:6px 14px;border-radius:6px;margin-top:10px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:16px}.card{border:1px solid #e3e3e3;border-radius:8px;padding:10px 12px}
.card .k{font-size:12px;color:#666}.card .val{font-size:20px;font-weight:700;margin-top:2px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid #ececec;padding:7px 6px;text-align:left;vertical-align:top}
th{background:#fafafa;font-weight:600;color:#444}.n{text-align:right;white-space:nowrap}.ref{font-size:12px;min-width:150px}.ref a{color:#0b57d0;text-decoration:none}
.v{font-size:11px;color:#777;margin-top:2px}.b{display:inline-block;font-weight:700;font-size:11px;padding:2px 7px;border-radius:4px;white-space:nowrap}
.plan{border:1px solid #e3e3e3;border-radius:8px;overflow:auto;padding:6px}.plan svg{max-width:100%;height:auto}
.warnbox{background:#fff4e0;border:1px solid #f0c27a;border-radius:8px;padding:10px 14px;margin:14px 0;font-size:13.5px}
.disc{background:#f6f7f9;border-left:4px solid #8a8f98;padding:10px 14px;font-size:12.5px;color:#333;margin-top:18px}
ul{margin:6px 0 0 18px;padding:0;font-size:13px;line-height:1.55}
.sign{display:grid;grid-template-columns:1fr 1fr 1fr;gap:18px;margin-top:14px;font-size:12.5px}.sign div{border-top:1px solid #999;padding-top:6px;min-height:56px}
@media print{body{background:#fff}.page{box-shadow:none;margin:0;max-width:none;padding:12mm}h2{break-after:avoid}table,svg{break-inside:avoid}}
</style></head><body><div class="page">
<h1>Event egress &amp; occupancy pre-check</h1>
<div class="meta"><b>${esc(result.event.name)}</b>${result.event.venue ? ` · ${esc(result.event.venue)}` : ''}${result.event.room_name ? ` · ${esc(result.event.room_name)}` : ''}${result.event.date ? ` · ${esc(result.event.date)}` : ''}<br>
${result.event.organizer ? `Organiser: ${esc(result.event.organizer)}<br>` : ''}Rules: ${esc(J.name)} (${esc(J.country)})<br>
Generated ${esc(generated)} by egress-permit-mcp · Sprinklers: ${plan.sprinklered ? 'yes' : 'no'}${plan.voice_alarm ? ' · Voice alarm: yes' : ''}${plan.outdoor ? ' · Outdoor' : ''}</div>
<div class="verdict" style="color:${verdictColor[1]};background:${verdictColor[2]}">Result: ${esc(result.verdict)} — ${result.counts.fail} failed, ${result.counts.warn} to check, ${result.counts.pass} passed${result.counts.not_covered ? `, ${result.counts.not_covered} not covered` : ''}</div>
${banner}
<div class="cards">
<div class="card"><div class="k">People checked</div><div class="val">${result.occupant_load.used_for_checks}</div><div class="v">calculated ${result.occupant_load.calculated}${result.occupant_load.declared != null ? `, declared ${result.occupant_load.declared}` : ''}</div></div>
<div class="card"><div class="k">Max capacity (this layout)</div><div class="val">${cap ? cap.max_capacity : '—'}</div><div class="v">${cap ? esc(cap.limited_by) : ''}</div></div>
<div class="card"><div class="k">Exits / total width</div><div class="val">${plan.exits.length} / ${imperial ? `${round(totalWidth / INCH, 0)} in` : `${round(totalWidth, 2)} m`}</div></div>
<div class="card"><div class="k">Farthest walk to an exit</div><div class="val">${travel && travel._where ? (imperial ? `${round(travel._where.d / FT, 0)} ft` : `${round(travel._where.d, 1)} m`) : '—'}</div><div class="v">${travel?.limit_m ? `limit ${imperial ? `${round(travel.limit_m / FT, 0)} ft` : `${travel.limit_m} m`}` : ''}</div></div>
</div>

<h2>Floor plan</h2>
<div class="plan">${svg}</div>
<div class="v">Walking distances go around obstacles on a ${round(ev.geo.grid.h, 2)} m grid. Coordinates: origin at the top-left corner, x to the right, y down.</div>

<h2>Checks</h2>
<table><thead><tr><th>Status</th><th>Check</th><th>Required</th><th>This plan</th><th>Code reference</th></tr></thead><tbody>
${checksRows}
</tbody></table>

<h2>Occupant load</h2>
<table><thead><tr><th>Zone</th><th>Use</th><th class="n">Net area m²</th><th>Basis</th><th class="n">People</th></tr></thead><tbody>
${loadRows}
<tr><td colspan="4"><b>Total calculated</b></td><td class="n"><b>${result.occupant_load.calculated}</b></td></tr>
</tbody></table>

<h2>Exits</h2>
<table><thead><tr><th>#</th><th>Exit</th><th class="n">Clear width</th><th class="n">Position</th><th>Status</th></tr></thead><tbody>
${exitRows}
</tbody></table>

${notes.length ? `<h2>Notes on the plan</h2><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}

<h2>Usually also requested, not checked here</h2>
<ul>${ALSO_NEEDED.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>

<h2>Sources</h2>
<ul>${J.sources.map((s) => `<li><a href="${esc(s.url)}">${esc(s.label)}</a></li>`).join('')}</ul>
<div class="v">${esc(J.coverageNote)}</div>

<div class="disc"><b>Important.</b> ${esc(DISCLAIMER)}</div>

<h2>Sign-off</h2>
<div class="sign"><div>Prepared by (organiser)<br><br>Name / date</div><div>Reviewed by (competent fire safety person)<br><br>Name / qualification / date</div><div>Authority comments / approval<br><br>&nbsp;</div></div>
</div></body></html>`;
}

import us from './us-ibc-2021.js';
import gb from './gb-eng-adb.js';
import de from './de-vstaettv.js';
import fr from './fr-erp.js';
import au from './au-ncc-2025.js';
import inNbc from './in-nbc-2016.js';
import ru from './ru-sp1-13130-2020.js';
import kz from './kz-partial.js';

export const JURISDICTIONS = [us, gb, de, fr, au, inNbc, ru, kz];

// Codes we plan to add. Asking for one returns a clear "not covered yet" answer.
export const PLANNED = [
  { country: 'United States (NFPA 101 states)', code: 'NFPA 101 Life Safety Code', aliases: ['NFPA', 'NFPA 101'] },
  { country: 'Canada', code: 'National Building Code of Canada 2020 / National Fire Code', aliases: ['CA', 'CANADA'] },
  { country: 'Ireland', code: 'Technical Guidance Document B', aliases: ['IE', 'IRELAND'] },
  { country: 'United Kingdom (Scotland)', code: 'Scottish Building Standards Technical Handbook (non-domestic)', aliases: ['SCOTLAND'] },
  { country: 'United Kingdom (Wales)', code: 'Approved Document B (Wales)', aliases: ['WALES'] },
  { country: 'United Arab Emirates', code: 'UAE Fire & Life Safety Code of Practice', aliases: ['AE', 'UAE', 'DUBAI', 'ABU DHABI'] },
  { country: 'Saudi Arabia', code: 'Saudi Fire Protection Code SBC 801', aliases: ['SA', 'SAUDI ARABIA', 'KSA'] },
  { country: 'Singapore', code: 'SCDF Fire Code 2023', aliases: ['SG', 'SINGAPORE'] },
  { country: 'New Zealand', code: 'Acceptable Solution C/AS2', aliases: ['NZ', 'NEW ZEALAND'] },
  { country: 'Spain', code: 'CTE DB-SI', aliases: ['ES', 'SPAIN', 'ESPAÑA'] },
  { country: 'Italy', code: 'Codice di prevenzione incendi (DM 3 agosto 2015)', aliases: ['IT', 'ITALY', 'ITALIA'] },
  { country: 'Netherlands', code: 'Besluit bouwwerken leefomgeving (Bbl)', aliases: ['NL', 'NETHERLANDS'] },
  { country: 'Poland', code: 'Warunki techniczne (WT 2002)', aliases: ['PL', 'POLAND'] },
  { country: 'Turkey', code: 'Binaların Yangından Korunması Hakkında Yönetmelik', aliases: ['TR', 'TURKEY', 'TÜRKIYE'] },
  { country: 'Uzbekistan', code: 'ШНК 2.01.02', aliases: ['UZ', 'UZBEKISTAN'] },
  { country: 'Japan', code: 'Building Standard Act / Fire Service Act', aliases: ['JP', 'JAPAN'] },
  { country: 'Brazil', code: 'State fire department technical instructions (e.g. São Paulo IT 11)', aliases: ['BR', 'BRAZIL', 'BRASIL'] },
  { country: 'South Africa', code: 'SANS 10400-T', aliases: ['ZA', 'SOUTH AFRICA'] },
];

const norm = (s) => String(s || '').trim().toUpperCase().replace(/[_]/g, ' ').replace(/\s+/g, ' ');

export function findJurisdiction(query) {
  const q = norm(query);
  for (const j of JURISDICTIONS) {
    if (norm(j.id) === q || norm(j.id).replace(/-/g, ' ') === q.replace(/-/g, ' ')) return { jurisdiction: j };
    if (j.aliases.some((a) => norm(a) === q)) return { jurisdiction: j };
    if (norm(j.country) === q) return { jurisdiction: j };
  }
  for (const p of PLANNED) {
    if (p.aliases.some((a) => norm(a) === q) || norm(p.country) === q) return { planned: p };
  }
  return { unknown: true };
}

export function notCoveredMessage(query, found) {
  const list = JURISDICTIONS.map((j) => `${j.id} (${j.country})`).join(', ');
  if (found && found.planned)
    return `"${query}" is not covered yet (${found.planned.code} is planned). Loaded codes: ${list}. You can run compare_jurisdictions to see how the plan does against all loaded codes, but the local fire authority's rules decide.`;
  return `No rules loaded for "${query}". Loaded codes: ${list}. Use list_jurisdictions to see ids and aliases.`;
}

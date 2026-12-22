// Agencies write names in their own ways: LESLIE ST / GREEN LANE, "53 S Kennedy To Cooksville Go", "Finch GO Bus Terminal - MO".
// tidy() runs once, when the schedules are built. headsign() splits what is left when it is shown.
import { agencyOf, ownId } from './regions.ts';

const KEEP = new Set('GO YRT TTC HSR DRT UTM SS HS CS PS ES YMCA YMHA CF CN CP CNE NYGH LCBO CAMH CIBC OPP LRT BRT MAX SAIT RBG FCCC MRU UofC II III IV NB SB EB WB NW NE SW SE N S E W UOIT RCMP IKEA VIA P+R UP'.split(' ')), SMALL = new Set('at and of the via to from in on for by opposite'.split(' '));
/** Capitals become ordinary writing. Text that already mixes cases keeps its own, apart from GO and Züm. */
export function tidy(text: string): string {
  let s = text.replace(/\s+/g, ' ').trim();
  // Judged without the short words, because Hamilton writes "MACNAB at BOLD" and "MEADOWLANDS TERMINAL via WILSON"
  if (!/[a-z]/.test(s.replace(/\b(at|and|of|the|via|to|from|in|on|for|by|opposite|c)\b/gi, '').replace(/\b\d+[a-z]\b|(?<=[A-Z]{2})s\b/g, ''))) s = s.replace(/[\p{L}\p{N}'’+]+/gu, (w, i: number) => {
    if (i && SMALL.has(w.toLowerCase())) return w.toLowerCase();
    if (KEEP.has(w)) return w;
    if (/^\d+(ST|ND|RD|TH)$/.test(w)) return w.toLowerCase();
    if (/\d/.test(w)) return w;
    return w[0] + w.slice(1).toLowerCase().replace(/^(['’])(\p{L})(?=\p{L}{2})/u, (_, q, l) => q + l.toUpperCase());
  }).replace(/\bMc(\p{Ll})/gu, (_, l) => 'Mc' + l.toUpperCase());
  // A loud word or two among ordinary ones
  else s = s.replace(/\bVIA\b(?! Rail)/g, 'via').replace(/\b[A-Z]{4,}\b/g, (w) => (KEEP.has(w) ? w : w[0] + w.slice(1).toLowerCase())).replace(/(?<=[a-z\d] )AVE\b/g, 'Ave');
  return s.replace(/\bGo\b(?=$| (Station|Bus|Terminal|Centre|Rail|Train|via|\())/g, 'GO').replace(/\bUtm\b/g, 'UTM').replace(/\b(Zum|ZUM)\b/g, 'Züm').replace(/\bSmartvmc\b/gi, 'SmartVMC');
}

const BOUND: Record<string, string> = { NB: 'northbound', SB: 'southbound', EB: 'eastbound', WB: 'westbound' }, SIDE: Record<string, string> = { N: 'north', S: 'south', E: 'east', W: 'west' };
/** A stop's name, for the agencies that lead with the direction: "NB Centre ST N @ 40 AV N" → "Centre St N at 40 Av N, northbound". */
export function tidyStop(text: string): string {
  let s = tidy(text).replace(/ Stop # ?(\d+)$/i, ', stop $1').replace(/\s*@\s*| At (?=\S)/g, ' at ').replace(/ at (?:at )+/gi, ' at ').replace(/ ([nsew])\/of /g, (_, w) => `, ${SIDE[w.toUpperCase()]} of `).replace(/ C?LRT Station| CTrain Station/, ' Station').replace(/ at ([NSEW])\. of /, (_, w) => `, ${SIDE[w]} of `).replace(/\b([NSEW])\. of /g, (_, w) => SIDE[w] + ' of ')
    // Street types left in capitals next to ordinary words: DR, AV, BV
    .replace(/(?<=[a-z\d] )(?!(?:NE|NW|SE|SW|NB|SB|EB|WB|GO)\b)[A-Z]{2}\b/g, (w) => w[0] + w[1].toLowerCase()), m;
  if ((m = /^([NSEW]B) (?=\S)/.exec(s))) s = `${s.slice(3)}, ${BOUND[m[1]]}`; else if ((m = / (?:([NSEW]B)|\(([NSEW]B)\))$/.exec(s))) s = `${s.slice(0, m.index).replace(/\s+-$/, '')}, ${BOUND[m[1] ?? m[2]]}`;
  return s.trim().replace(/^at /, '').replace(/(?<=\w) - (?=\w+ Station)/, '–');
}

export interface Headsign { heading: string; branch: string; towards: string }
const WAY: Record<string, string> = { N: 'North', S: 'South', E: 'East', W: 'West' };
/** "South - 63A Ossington towards Liberty Village" → South, 63A, Liberty Village. The route tells a branch from a street number. Calgary never writes its numbers here, and its 1 goes past "1 St SW". */
export function headsign(text: string, route = ''): Headsign {
  const agency = agencyOf(route), t = text.trim();
  if (agency === 'ttc') {
    const m = /^(?:(\w+)\s+-\s+)?(.*?)(?:\s+(?:towards|to)\s+(.*))?$/i.exec(t);
    return { heading: m?.[1] ?? '', branch: /^(\d+[A-Z]?)\b/.exec(m?.[2] ?? '')?.[1] ?? '', towards: (m?.[3] ?? m?.[2] ?? t).replace(/ Station$/i, ' Station') };
  }
  if (agency === 'up') return { heading: '', branch: '', towards: t.replace(/^UP Express /, '') };
  const own = ownId(route).replace(/^0+(?=\w)/, ''), lead = own && agency !== 'cal' && new RegExp(`^0*(${own.replace(/\W/g, '\\$&')}[A-Z]{0,2})\\b\\s*(?:-\\s*)?`, 'i').exec(t);
  let s = lead && lead[0].length < t.length ? t.slice(lead[0].length) : t, branch = lead && s !== t ? lead[1].toUpperCase() : '', heading = '', m;
  if (!branch && (m = /^([A-Z])\s+-\s+(?=\S)/.exec(s))) { branch = own + m[1]; s = s.slice(m[0].length); }
  if (branch && (m = /^([NSEW])\s+(?=\S)/.exec(s))) { heading = WAY[m[1]]; s = s.slice(m[0].length); }
  if ((m = /\s+-\s+(?:([NSEW])B|MO|AF)$/.exec(s))) { heading = m[1] ? WAY[m[1]] : heading; s = s.slice(0, m.index); }
  if ((m = /^(?:(North|South|East|West)\s+)?to\s+(?=\S)/i.exec(s))) { heading = m[1] ? WAY[m[1][0].toUpperCase()] : heading; s = s.slice(m[0].length); }
  // Only Mississauga names the street first: "Kennedy To Cooksville GO"
  if (agency === 'miway' && (m = /\sTo\s+(?=\S)/.exec(s))) s = s.slice(m.index + m[0].length);
  return { heading, branch, towards: s };
}
/** 096 → 96, purple → Purple */
export const shortName = (short: string) => short.replace(/^0+(?=\w)/, '').replace(/^[a-z]/, (c) => c.toUpperCase());

import { expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { contrast, inkOn } from '../src/lib/ink.ts';
import { AGENCIES, agencyOf } from '../src/lib/regions.ts';

it('keeps the TTC pairing when it is readable', () => { expect(inkOn('008000', 'FFFFFF')).toBe('FFFFFF'); expect(inkOn('D5C82B', '000000')).toBe('000000'); });
it('replaces white on the orange and grey lines', () => { for (const c of ['FF8000', '808080']) { expect(contrast(c, 'FFFFFF')).toBeLessThan(4.5); expect(contrast(c, inkOn(c, 'FFFFFF'))).toBeGreaterThanOrEqual(4.5); } });
// Every route of every agency, with its own colour and with its agency's: a badge falls back to that one
for (const region of ['gta', 'calgary']) {
  const file = `public/data/${region}/routes.json`;
  it.runIf(existsSync(file))(`every route of ${region} gets a readable number`, () => {
    const list = JSON.parse(readFileSync(file, 'utf8')) as { id: string; color: string; text: string }[], hex = /^[0-9a-f]{6}$/i;
    expect(list.length).toBeGreaterThan(100);
    for (const r of list) for (const c of [r.color, AGENCIES[agencyOf(r.id)].color.slice(1)]) if (hex.test(c)) expect(contrast(c, inkOn(c, hex.test(r.text) ? r.text : 'ffffff')), `${r.id} on ${c}`).toBeGreaterThanOrEqual(4.5);
  });
}

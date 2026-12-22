import { expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { contrast, inkOn } from '../src/lib/ink.ts';

it('keeps the TTC pairing when it is readable', () => { expect(inkOn('008000', 'FFFFFF')).toBe('FFFFFF'); expect(inkOn('D5C82B', '000000')).toBe('000000'); });
it('replaces white on the orange and grey lines', () => { for (const c of ['FF8000', '808080']) { expect(contrast(c, 'FFFFFF')).toBeLessThan(4.5); expect(contrast(c, inkOn(c, 'FFFFFF'))).toBeGreaterThanOrEqual(4.5); } });
it.runIf(existsSync('public/data/routes.json'))('every subway and light rail line gets a readable number', () => {
  const list = JSON.parse(readFileSync('public/data/routes.json', 'utf8')) as { id: string; color: string; text: string }[];
  for (const r of Object.values(list)) if (['1', '2', '4', '5', '6'].includes(r.id)) expect(contrast(r.color, inkOn(r.color, r.text)), r.id).toBeGreaterThanOrEqual(4.5);
});

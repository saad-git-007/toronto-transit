import { describe, expect, it } from 'vitest';
import { readAlert } from '../src/lib/alerts.ts';
import type { Alert } from '../src/lib/gtfsrt.ts';

const make = (o: Partial<Alert>): Alert => ({ id: 'x', periods: [], routes: [], stops: [], trips: [], entities: [], cause: 1, effect: 8, header: '', description: '', url: '', ...o });
describe('alerts in one shape', () => {
  it('reads Calgary: HTML, no header, the effect hidden in a tag', () => {
    const a = readAlert(make({ description: '<div data-effect="STOP_MOVED"></div>\n<p>On Tuesday, December 22 from 9 a.m. - 3 p.m., the southbound layby on Elbow Drive S.W. at 49 Avenue S.W. will be closed. Route 3 will be affected.\n<p>The following stop will be temporarily closed:<ul>\n  <li>SB Elbow DR @ 49 AV SW (#8730)\n</ul>\n<p>Lost &amp; found' }));
    expect(a.effect).toBe(9); expect(a.header).toBe('On Tuesday, December 22 from 9 a.m. - 3 p.m., the southbound layby on Elbow Drive S.W. at 49 Avenue S.W. will be closed.');
    expect(a.description).toBe('Route 3 will be affected.\nThe following stop will be temporarily closed:\n• SB Elbow DR @ 49 AV SW (#8730)\nLost & found');
  });
  it('leaves no tags behind', () => { expect(readAlert(make({ description: '<p>One<script>alert(1)</script> two <b>three</b>.' })).header).not.toMatch(/[<>]/); });
  it('uses Mississauga’s message, not only the route name', () => {
    const a = readAlert(make({ effect: 9, header: '103 Hurontario Express', description: '103 North - Stop 1950 on Hurontario St at Bristol Rd is relocated 50 metres south for construction.' }));
    expect(a.header).toBe('103 North - Stop 1950 on Hurontario St at Bristol Rd is relocated 50 metres south for construction.'); expect(a.description).toBe('');
  });
  it('uses it for a detour too', () => {
    const a = readAlert(make({ effect: 4, header: '6 Credit Woodlands', description: "DETOUR 6 East/West - 10:30 pm Dec 31 to 12:30 am Jan 1 for New Year's Eve Celebrations. City Centre area road and stop closures will be reopened as soon as possible." }));
    expect(a.header).toBe("6 East/West - 10:30 pm Dec 31 to 12:30 am Jan 1 for New Year's Eve Celebrations."); expect(a.description).toMatch(/^City Centre/);
  });
  it.each([['Detour - High Street Construction', 'High Street Construction'], ['Detour on Route 18 Southbound', 'Route 18 Southbound'], ['168 Symington: Detour via Dupont St', '168 Symington: Detour via Dupont St'], ['Detour', 'Detour'], ['Detour between Route 22 West at Finch', 'Between Route 22 West at Finch']])('does not say the effect twice: %s', (h, x) => { expect(readAlert(make({ effect: 4, header: h, description: 'More.' })).header).toBe(x); });
});

// Shown when the phone gives no location and only its settings can change that. A short message would be gone before you
// have read the steps, and on an iPhone the setting is outside the browser.
import { askAgain, noPlace } from '../data.ts';
import { stepsFor } from '../lib/position.ts';
import { Icon } from './icons.tsx';

export function WhereHelp() {
  const why = noPlace.value; if (!why) return null;
  const { app, phone, steps, also } = stepsFor(navigator.userAgent, navigator.maxTouchPoints > 1);
  return <section class="where" role="alert" aria-labelledby="where-h">
    <div class="where-top"><Icon n="here" size={20} /><h2 id="where-h">{why === 'blocked' ? `${app} is not allowed to use your location` : `Your ${phone} has not shared a location`}</h2><button type="button" class="icon-btn" aria-label="Close" onClick={() => { noPlace.value = null; }}><Icon n="close" size={18} /></button></div>
    {why === 'silent' && <p>If it is asking you, tap Allow. If you see no question:</p>}
    <ol>{steps.map((s) => <li>{s}</li>)}</ol>
    {also && <p class="where-also">{also}</p>}
    <button type="button" class="btn btn-primary btn-wide" onClick={askAgain}>Try again</button>
  </section>;
}

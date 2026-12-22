// Which city? The first thing a new visitor sees, and a screen of its own for changing it later.
import { useEffect } from 'preact/hooks';
import { chooseCity, cityChosen, region } from '../data.ts';
import { REGIONS, type Mode } from '../lib/regions.ts';
import { emptyScene, scene } from '../scene.ts';
import { Icon } from './icons.tsx';

const RUNS: Record<string, Mode[]> = { gta: ['subway', 'streetcar', 'lrt', 'bus', 'train'], calgary: ['lrt', 'bus'] };
export function CityScreen() {
  useEffect(() => { scene.value = emptyScene; }, []);
  const first = !cityChosen.value;
  return <div class="cities"><h1>{first ? 'Where are you riding?' : 'Choose your city'}</h1><p class="lead">{first ? 'You can change this at any time.' : 'Favourites are kept for each city.'}</p>
    <div class="city-list">{REGIONS.map((r) => { const on = !first && r.id === region.id; return <button type="button" class="card city" aria-pressed={first ? undefined : on} onClick={() => chooseCity(r.id)} key={r.id}>
      <span class="city-name"><b>{r.name}</b>{on && <span class="label"><Icon n="check" size={13} />Chosen</span>}</span><small>{r.about}</small><span class="city-runs" aria-hidden="true">{RUNS[r.id].map((m) => <Icon n={m} size={22} />)}</span>
    </button>; })}</div></div>;
}

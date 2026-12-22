import { signal } from '@preact/signals';
import type { Mode } from './lib/regions.ts';
export interface SceneLine { coords: [number, number][]; color: string; kind: 'ride' | 'walk' | /** From the next vehicle to your stop */ 'way'; faded?: boolean }
export interface SceneStop { lat: number; lon: number; name: string; kind: 'end' | 'board' | 'alight' | 'via' | 'stop'; id?: string; /** A place, such as a trip's start, that is not a stop */ place?: boolean; /** Which sign it wears. A bus unless it says otherwise */ sign?: Mode }
export interface SceneVehicle { id: string; lat: number; lon: number; bearing: number | null; label: string; tone: 'mine' | 'next'; age: number; estimated: boolean; mode: Mode; title: string; /** Who runs it. Picks the logo on its marker */ agency: string; bunched?: boolean; color?: string; ink?: string; /** Time to the stop you chose, such as "5 min" */ eta?: string; /** The next one to reach your stop. Its marker pulses */ due?: boolean; /** Tapped, so its path to your stop is the one shown */ picked?: boolean }
export interface Scene { key: string; lines: SceneLine[]; stops: SceneStop[]; vehicles: SceneVehicle[]; fit?: [number, number][]; onVehicle?: (id: string) => void }
export const emptyScene: Scene = { key: 'none', lines: [], stops: [], vehicles: [] };
/** What the one map behind every screen should show. */
export const scene = signal<Scene>(emptyScene);
/** Set while choosing a place on the map. */
export const picking = signal<((p: { lat: number; lon: number }) => void) | null>(null);
/** Raised to ask the map to frame the scene again. */
export const refit = signal(0);

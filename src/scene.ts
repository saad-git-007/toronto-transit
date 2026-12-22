import { signal } from '@preact/signals';
export interface SceneLine { coords: [number, number][]; color: string; kind: 'ride' | 'walk'; faded?: boolean }
export interface SceneStop { lat: number; lon: number; name: string; kind: 'end' | 'board' | 'alight' | 'via' | 'stop'; id?: string }
export interface SceneVehicle { id: string; lat: number; lon: number; bearing: number | null; label: string; tone: 'mine' | 'next' | 'other'; age: number; estimated: boolean; rail: boolean; title: string; bunched?: boolean; color?: string; ink?: string; /** Time to the stop you chose, such as "5 min" */ eta?: string; /** The next one to reach your stop. Its marker pulses */ due?: boolean }
export interface Scene { key: string; lines: SceneLine[]; stops: SceneStop[]; vehicles: SceneVehicle[]; fit?: [number, number][]; onVehicle?: (id: string) => void }
export const emptyScene: Scene = { key: 'none', lines: [], stops: [], vehicles: [] };
/** What the one map behind every screen should show. */
export const scene = signal<Scene>(emptyScene);
/** Set while choosing a place on the map. */
export const picking = signal<((p: { lat: number; lon: number }) => void) | null>(null);
/** Raised to ask the map to frame the scene again. */
export const refit = signal(0);

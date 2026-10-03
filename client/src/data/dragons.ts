// Dragon designs shared by the 3D swimmer (fishing/Serpent.ts) and the journal art
// (ui/fishArt.ts), so the serpent you see coiling through the water is the one in your journal.
// Long, sinuous eastern dragons in the manner of Haku: a maned head with antlers and whiskers on
// a body that goes on far longer than seems reasonable.

export interface DragonLook {
  id: string;
  name: string;
  length: number; // metres, nose to tail tip
  girth: number; // body radius multiplier
  body: string;
  belly: string;
  scale: string; // darker scale / dorsal stripe colour
  mane: [string, string]; // root -> tip
  horn: string;
  eye: string;
  whisker: string;
  whiskerLen: number;
  /** Bioluminescent flank spots (abyssal dragon). */
  glow?: string;
  /** Relative odds of being the one that surfaces on a given visit (0 = never circles the base). */
  weight: number;
}

export const DRAGON_LOOKS: Record<string, DragonLook> = {
  reefdragon: {
    id: 'reefdragon', name: 'Coral Wyrm', length: 16, girth: 1.0,
    body: '#e2705d', belly: '#ffd5a5', scale: '#b8443f', mane: ['#ff8f5a', '#ffe28a'],
    horn: '#fff0d0', eye: '#fff3a0', whisker: '#ffcf8a', whiskerLen: 2.2, weight: 4,
  },
  stormdragon: {
    id: 'stormdragon', name: 'Storm Serpent', length: 22, girth: 1.1,
    body: '#4f78bf', belly: '#dbe8ff', scale: '#33539b', mane: ['#dff0ff', '#8ec8ff'],
    horn: '#e8f1ff', eye: '#ffe86a', whisker: '#e6f4ff', whiskerLen: 2.8, weight: 3,
  },
  abyssdragon: {
    id: 'abyssdragon', name: 'Abyssal Leviathan', length: 28, girth: 1.25,
    body: '#3a3466', belly: '#5c5490', scale: '#241f4a', mane: ['#6b3fc8', '#3af5d8'],
    horn: '#b9aef0', eye: '#3af5d8', whisker: '#7fefe0', whiskerLen: 3.2, glow: '#3af5d8', weight: 2,
  },
  tidedragon: {
    id: 'tidedragon', name: 'Tide Emperor', length: 34, girth: 1.4,
    body: '#e2f0e6', belly: '#fff3c9', scale: '#9dc2ae', mane: ['#22b39a', '#b0ffec'],
    horn: '#f2c14e', eye: '#ff9a2e', whisker: '#f6e7a0', whiskerLen: 3.8, weight: 1,
  },
  // an ocean legend rather than a shrine dragon: it only surfaces far out at sea (world/SeaLife.ts)
  worldserpent: {
    id: 'worldserpent', name: 'World Serpent', length: 40, girth: 1.5,
    body: '#2f6b5a', belly: '#c9d9a0', scale: '#1d4a3d', mane: ['#1f8f7a', '#e0f27a'],
    horn: '#e8e2c8', eye: '#ff5a3a', whisker: '#c9d9a0', whiskerLen: 4.2, glow: '#e0f27a', weight: 0,
  },
};

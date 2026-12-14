// Things to stand round the Aquarium hall besides tanks: benches and plants anyone can have, and
// landmarks that unlock as you play (a fountain once you've grown a crop, a dragon statue once
// you've landed a dragon, and so on). Unlocked items are free to place; each landmark can stand in
// the hall once, benches and plants several times. They are placed and moved like tanks
// (Arrange in the hall), and where each stands is saved with the tanks (SaveData.tankPos, 'i:' keys).

import type { SaveData } from '../state/Store';
import { SPECIES_BY_ID } from './content';

export interface HallItemDef {
  id: string;
  name: string;
  info: string;
  /** Floor cells it takes, across and deep. */
  cw: number;
  ch: number;
  /** How many may stand in the hall at once. */
  max: number;
  /** How to unlock it (shown while locked). */
  how?: string;
  unlocked: (d: SaveData) => boolean;
}

const caught = (d: SaveData, test: (kind: string, rarity: string) => boolean) =>
  Object.keys(d.journal).some((id) => SPECIES_BY_ID[id] && test(SPECIES_BY_ID[id].kind, SPECIES_BY_ID[id].rarity));
const built = (d: SaveData, type: string) => d.structs.some((s) => s.type === type);
const always = () => true;

export const HALL_ITEMS: HallItemDef[] = [
  { id: 'bench', name: 'Bench', info: 'Somewhere to sit and watch the fish', cw: 1, ch: 1, max: 6, unlocked: always },
  { id: 'palm', name: 'Potted palm', info: 'A splash of green', cw: 1, ch: 1, max: 6, unlocked: always },
  { id: 'fountain', name: 'Fountain', info: 'A stone fountain with a fish spout', cw: 1, ch: 1, max: 1, how: 'Harvest your first crop', unlocked: (d) => Object.values(d.harvests).some((n) => n > 0) },
  { id: 'kelp', name: 'Kelp column', info: 'A tall glass tube of swaying kelp', cw: 1, ch: 1, max: 1, how: 'Discover 10 species', unlocked: (d) => Object.keys(d.journal).length >= 10 },
  { id: 'lighthouse', name: 'Lighthouse model', info: 'A little lighthouse with a working lamp', cw: 1, ch: 1, max: 1, how: 'Build a Lighthouse', unlocked: (d) => built(d, 'lighthouse') },
  { id: 'ship', name: 'Ship model', info: 'Your ship in miniature, under full sail', cw: 1, ch: 1, max: 1, how: 'Chart your first island', unlocked: (d) => d.sea.charted.length >= 1 },
  { id: 'treasure', name: 'Treasure pile', info: 'Gold coins and an open chest', cw: 1, ch: 1, max: 1, how: 'Find an island treasure', unlocked: (d) => Object.values(d.foundLog).some((n) => n > 0) },
  { id: 'anchor', name: 'Golden anchor', info: 'A gilded anchor on a plinth', cw: 1, ch: 1, max: 1, how: 'Earn 100,000 coins in total', unlocked: (d) => d.earned >= 100_000 },
  { id: 'trophy', name: 'Trophy case', info: 'A glass case with a golden fish trophy', cw: 1, ch: 1, max: 1, how: 'Land a legendary catch', unlocked: (d) => caught(d, (_k, r) => r === 'legendary' || r === 'mythic') },
  { id: 'whale', name: 'Whale skeleton', info: 'A great whale skeleton on stands', cw: 2, ch: 1, max: 1, how: 'Land an ocean legend out at sea', unlocked: (d) => caught(d, (k) => k === 'myth') },
  { id: 'dragon', name: 'Dragon statue', info: 'A coiled sea dragon in bronze', cw: 1, ch: 1, max: 1, how: 'Land a sea dragon', unlocked: (d) => caught(d, (k) => k === 'dragon') },
  { id: 'lanterns', name: 'Shrine lanterns', info: 'A torii gate hung with glowing lanterns', cw: 1, ch: 1, max: 1, how: 'Build the Dragon Shrine', unlocked: (d) => built(d, 'shrine') },
];

export const HALL_ITEM_BY_ID: Record<string, HallItemDef> = Object.fromEntries(HALL_ITEMS.map((x) => [x.id, x]));

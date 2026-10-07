// The people of the base. Every building brings a resident who moves in when it is built and
// wanders the base: minding their building, fishing off the dock, stopping to chat. You can play as
// any of them; each carries one always-on perk while you do. The Wanderer is who you start as.

import type { StructType } from './content';

export type HairStyle = 'wild' | 'short' | 'long' | 'bun' | 'none' | 'ponytail' | 'braids' | 'curly' | 'topknot' | 'fringe';
/** Body shape: height, girth, shoulders, belly and head size (see FRAMES in player/Avatar.ts). */
export type BodyType = 'lean' | 'stocky' | 'elder' | 'broad' | 'slight' | 'wiry' | 'small' | 'heavy' | 'athletic';
/** What they wear on top. The jinbei is the Wanderer's; the rest change the silhouette. */
export type Outfit = 'jinbei' | 'coat' | 'labcoat' | 'vest' | 'kimono' | 'sailor' | 'overalls';
export type Legwear = 'shorts' | 'trousers' | 'rolled' | 'hakama' | 'skirt';
export type Footwear = 'geta' | 'boots' | 'sandals' | 'shoes' | 'barefoot';
export type Beard = 'full' | 'mustache' | 'stubble';
export type Prop = 'sword' | 'apron' | 'satchel' | 'basket' | 'radio' | 'tank' | 'rake' | 'oar' | 'lantern' | 'none';
export type Face = 'scowl' | 'smile' | 'calm';

/** How a character is dressed (fed to the procedural avatar). */
export interface Look {
  skin: string;
  top: string; // jinbei / shirt colour
  trim: string;
  bottoms: string;
  sash: string;
  hair: string;
  hairStyle: HairStyle;
  face: Face;
  prop: Prop;
  /** A hat model id from data/hats.ts, worn as part of the outfit (none for bare heads). */
  headwear?: string;
  /** How far the top opens at the front: 1 the Wanderer's open jinbei, 0 a closed collar. */
  open: number;
  /** Ink bands on the wrists and ankles. */
  ink?: boolean;
  body?: BodyType;
  outfit?: Outfit;
  legwear?: Legwear;
  feet?: Footwear;
  beard?: Beard;
  glasses?: boolean;
  freckles?: boolean;
  /** Iris colour (default warm brown). */
  eyes?: string;
}

export type PerkKind = 'sell' | 'lure' | 'strike' | 'names' | 'rare' | 'water' | 'cure' | 'ship' | 'mythic';

export interface ResidentDef {
  id: string;
  name: string;
  title: string;
  /** The building that brings them (none for the Wanderer). */
  building?: StructType;
  look: Look;
  perk?: { kind: PerkKind; value: number; text: string };
  blurb: string;
}

export const WANDERER: ResidentDef = {
  id: 'wanderer', name: 'The Wanderer', title: 'Swordsman at rest',
  look: { skin: '#d9a47c', top: '#b8322a', trim: '#efe3c8', bottoms: '#26324d', sash: '#3a6aa0', hair: '#1c1718', hairStyle: 'wild', face: 'scowl', prop: 'sword', open: 1, ink: true },
  blurb: 'Washed up with a sword and a hat. Good at everything, best at nothing.',
};

export const RESIDENTS: ResidentDef[] = [
  WANDERER,
  {
    id: 'fishmonger', name: 'Marisol', title: 'Fishmonger', building: 'market',
    look: { skin: '#c98d68', top: '#3f7f93', trim: '#f2efe6', bottoms: '#3b3f4a', sash: '#e6c35c', hair: '#5a2e1c', hairStyle: 'bun', face: 'smile', prop: 'apron', headwear: 'chef', open: 0.2, body: 'stocky', legwear: 'skirt', feet: 'sandals', eyes: '#3a5a2a' },
    perk: { kind: 'sell', value: 0.2, text: 'Everything sells for 20% more' },
    blurb: 'Knows every buyer on the coast by name, and what they will pay.',
  },
  {
    id: 'baitkeeper', name: 'Old Tuck', title: 'Bait Keeper', building: 'bait',
    look: { skin: '#e0b48c', top: '#6e8f5a', trim: '#e8dcc0', bottoms: '#5a4632', sash: '#8a5a3c', hair: '#d8d4cc', hairStyle: 'fringe', face: 'calm', prop: 'basket', open: 0.1, body: 'elder', outfit: 'vest', legwear: 'rolled', feet: 'boots', beard: 'full', eyes: '#6a7f8f' },
    perk: { kind: 'lure', value: 3, text: 'Shadows come for your bait from 3 m further' },
    blurb: 'His secret worm mix brings fish in from the far side of the reef.',
  },
  {
    id: 'angler', name: 'Captain Ren', title: 'Old Angler', building: 'tackle',
    look: { skin: '#b97a55', top: '#2f4f6f', trim: '#d9c9a0', bottoms: '#2b2b30', sash: '#c24b3c', hair: '#5a4a40', hairStyle: 'short', face: 'calm', prop: 'satchel', headwear: 'captain', open: 0.3, body: 'broad', outfit: 'coat', legwear: 'trousers', feet: 'boots', beard: 'mustache' },
    perk: { kind: 'strike', value: 0.5, text: 'Longer strike window, line snaps less' },
    blurb: 'Forty years on the water and has never lost a fish he wanted.',
  },
  {
    id: 'biologist', name: 'Dr. Ayla', title: 'Marine Biologist', building: 'aquarium',
    look: { skin: '#a8714e', top: '#f2efe6', trim: '#3fa0a8', bottoms: '#2e5a6a', sash: '#3fa0a8', hair: '#151012', hairStyle: 'ponytail', face: 'smile', prop: 'tank', open: 0.1, body: 'slight', outfit: 'labcoat', legwear: 'trousers', feet: 'shoes', glasses: true, eyes: '#2a1a12' },
    perk: { kind: 'names', value: 1, text: 'Sees what every nearby shadow is' },
    blurb: 'Can name a fish from the way its shadow turns.',
  },
  {
    id: 'radio', name: 'Sparks', title: 'Radio Operator', building: 'lighthouse',
    look: { skin: '#e8c09a', top: '#d9a03a', trim: '#2b3033', bottoms: '#3d4a3a', sash: '#2b3033', hair: '#c4622d', hairStyle: 'curly', face: 'smile', prop: 'radio', open: 0.1, body: 'wiry', outfit: 'vest', legwear: 'shorts', feet: 'shoes', freckles: true, eyes: '#3f8f5a' },
    perk: { kind: 'rare', value: 1, text: 'Rare shadows are marked in the water' },
    blurb: 'Picks up fishing boats’ chatter about where the big ones are.',
  },
  {
    id: 'gardener', name: 'Pip', title: 'Gardener', building: 'garden',
    look: { skin: '#d6a07a', top: '#7cc36e', trim: '#f2e8c8', bottoms: '#6b4f33', sash: '#e4574b', hair: '#8a5a2b', hairStyle: 'braids', face: 'smile', prop: 'rake', headwear: 'bamboo', open: 0.1, body: 'small', outfit: 'overalls', legwear: 'rolled', feet: 'boots', freckles: true, eyes: '#4a7f9a' },
    perk: { kind: 'water', value: 2, text: 'One watering soaks every bed within 2 tiles' },
    blurb: 'Talks to the tomatoes. They seem to like it.',
  },
  {
    id: 'smoker', name: 'Bram', title: 'Smokehouse Keeper', building: 'smoke',
    look: { skin: '#c48a64', top: '#8a3b2a', trim: '#e8d8b8', bottoms: '#3a2e26', sash: '#2b2420', hair: '#2a1e18', hairStyle: 'none', face: 'calm', prop: 'apron', open: 0.1, body: 'heavy', legwear: 'trousers', feet: 'boots', beard: 'full' },
    perk: { kind: 'cure', value: 0.5, text: 'The smokehouse cures 50% faster' },
    blurb: 'Smells permanently of oak smoke and does not mind at all.',
  },
  {
    id: 'sailor', name: 'Nami', title: 'Sailor', building: 'boathouse',
    look: { skin: '#b5835e', top: '#f2efe6', trim: '#2f5f9e', bottoms: '#2f5f9e', sash: '#e4574b', hair: '#1f1a2e', hairStyle: 'ponytail', face: 'scowl', prop: 'oar', open: 0, body: 'athletic', outfit: 'sailor', legwear: 'shorts', feet: 'barefoot' },
    perk: { kind: 'ship', value: 0.25, text: 'Your ship and salvage boats run 25% faster' },
    blurb: 'Reads the wind like other people read the paper.',
  },
  {
    id: 'shrinekeeper', name: 'Kaede', title: 'Shrine Keeper', building: 'shrine',
    look: { skin: '#e3b894', top: '#f4f1ea', trim: '#c0392b', bottoms: '#c0392b', sash: '#c0392b', hair: '#121014', hairStyle: 'long', face: 'calm', prop: 'lantern', open: 0, body: 'slight', outfit: 'kimono', legwear: 'hakama', feet: 'geta' },
    perk: { kind: 'mythic', value: 1, text: 'Mythic creatures are far likelier to bite' },
    blurb: 'Keeps the old rites. The deep seems to listen.',
  },
];

export const RESIDENT_BY_ID: Record<string, ResidentDef> = Object.fromEntries(RESIDENTS.map((r) => [r.id, r]));

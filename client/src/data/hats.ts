// Hat catalogue. Hats are bought with coins, unlocked for free by catching a species, or bought
// in the web version's shop (GRAM, or $TONFISH for less).
// Ids are saved, so keep them stable. The 3D models live in player/Hats.ts.

import type { Cost } from './content';

export interface HatDef {
  id: string;
  name: string;
  info: string;
  /** Swatch colour for the list. */
  color: string;
  /** Bought at the hat shop (absent for free / catch-unlocked hats). */
  cost?: Cost;
  /** Unlocked the first time you land any of these species. */
  unlock?: string[];
  /** Shown in the list while locked, e.g. "Catch a Rock Crab". */
  hint?: string;
  /** Sold in the GRAM shop under this externalProductId (data/gram.ts), never for coins. */
  gram?: string;
}

export const HATS: HatDef[] = [
  { id: 'bamboo', name: 'Bamboo Hat', info: 'Your trusty woven sun hat', color: '#d9cd9f' },
  // ---- bought
  { id: 'frog', name: 'Frog Hood', info: 'Ribbit. Googly eyes on top', color: '#6fbf5a', cost: { coins: 5000 } },
  { id: 'chef', name: 'Chef Hat', info: 'Fresh catch of the day', color: '#f4f1ea', cost: { coins: 8000 } },
  { id: 'cat', name: 'Cat Hood', info: 'Pointy ears, curious whiskers', color: '#f0a04b', cost: { coins: 12000 } },
  { id: 'panda', name: 'Panda Hood', info: 'Black ears, bamboo-fed', color: '#f4f1ea', cost: { coins: 20000 } },
  { id: 'bunny', name: 'Bunny Hood', info: 'Long floppy ears', color: '#f6dde4', cost: { coins: 30000 } },
  { id: 'captain', name: 'Captain Cap', info: 'Anchor badge, steady hands', color: '#e8eef5', cost: { coins: 40000 } },
  { id: 'fox', name: 'Fox Hood', info: 'Sly, quick and snow-tipped', color: '#e2742f', cost: { coins: 60000 } },
  { id: 'pirate', name: 'Pirate Hat', info: 'Yarr. Mind the skull', color: '#2a2a33', cost: { coins: 90000 } },
  { id: 'wizard', name: 'Wizard Hat', info: 'Starry and slightly pointy', color: '#5b3fa0', cost: { coins: 140000 } },
  { id: 'viking', name: 'Viking Helm', info: 'Horns for the long voyage', color: '#9aa3ab', cost: { coins: 200000 } },
  { id: 'crown', name: 'Golden Crown', info: 'For the king of the pier', color: '#f2c14e', cost: { coins: 500000, pearl: 10 } },
  // ---- unlocked by catching
  { id: 'crab', name: 'Crab Hat', info: 'Waving claws and eyestalks', color: '#cf5a3f', unlock: ['crab', 'kingcrab'], hint: 'Catch a Rock Crab' },
  { id: 'jelly', name: 'Jelly Cap', info: 'Wobbly dome with trailing tentacles', color: '#cdb0e2', unlock: ['jelly'], hint: 'Catch a Moon Jelly' },
  { id: 'puffer', name: 'Puffer Hat', info: 'Puffed up and prickly', color: '#e3cf6b', unlock: ['puffer'], hint: 'Catch a Pufferfish' },
  { id: 'octopus', name: 'Octopus Hood', info: 'Eight arms draped down', color: '#b0617a', unlock: ['octopus'], hint: 'Catch an Octopus' },
  { id: 'shark', name: 'Shark Hood', info: 'Dorsal fin and a toothy grin', color: '#7d8c93', unlock: ['hammerhead', 'whiteshark', 'megalodon'], hint: 'Catch a Hammerhead' },
  { id: 'swordfish', name: 'Swordfish Cap', info: 'A very long, very pointy bill', color: '#4a6f8f', unlock: ['swordfish', 'marlin'], hint: 'Catch a Swordfish' },
  { id: 'koi', name: 'Koi Crown', info: 'Two golden koi, forever circling', color: '#f2b43c', unlock: ['koi'], hint: 'Catch a Golden Koi' },
  { id: 'dragon', name: 'Dragon Helm', info: 'Horned, scaled, unreasonable', color: '#c0442f', unlock: ['reefdragon', 'stormdragon', 'abyssdragon', 'tidedragon'], hint: 'Catch a sea dragon' },
  // ---- GRAM shop (web version)
  { id: 'kitsune', name: 'Kitsune Kasa', info: 'Red-lacquered straw hat with a fox charm', color: '#c8323a', gram: 'kitsune_kasa', hint: 'Sold in the GRAM shop' },
  { id: 'tonfish', name: 'Tonfish Beanie', info: 'TON-blue knit with a plush tonfish on top', color: '#0098ea', gram: 'tonfish_beanie', hint: 'Sold in the GRAM shop' },
  { id: 'angler', name: 'Anglerfish Hood', info: 'Needle teeth and a lure that glows', color: '#2c3550', gram: 'angler_hood', hint: 'Sold in the GRAM shop' },
  { id: 'coral', name: 'Coral Crown', info: 'Reef coral grown into a crown, pearl in front', color: '#f07a8a', gram: 'coral_crown', hint: 'Sold in the GRAM shop' },
  { id: 'kabuto', name: 'Samurai Kabuto', info: 'Lacquered helmet with a golden crescent', color: '#3b3f4a', gram: 'samurai_kabuto', hint: 'Sold in the GRAM shop' },
];

export const HAT_BY_ID: Record<string, HatDef> = Object.fromEntries(HATS.map((h) => [h.id, h]));

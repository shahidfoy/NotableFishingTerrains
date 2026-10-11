// Achievements: milestones read straight off the save, so they also count everything a player did
// before achievements existed. Store.checkAchievements awards them; inside Telegram the game reports
// them to the server (state/AchievementSync.ts) and the bot messages the player.
//
// The server has the same list with the bot's wording (server/src/bot/achievements.js) and only
// accepts ids it knows: keep id, icon and name identical in both. server/test/bot.test.js checks.

import type { SaveData } from '../state/Store';
import { RODS, SPECIES, SPECIES_BY_ID, Species } from './content';
import { HULLS } from './ships';

export interface Achievement {
  id: string;
  icon: string;
  name: string;
  info: string;
  done: (d: SaveData) => boolean;
}

const caught = (d: SaveData, test: (s: Species) => boolean) => Object.keys(d.journal).some((id) => SPECIES_BY_ID[id] && test(SPECIES_BY_ID[id]));
const species = (d: SaveData) => SPECIES.filter((s) => d.journal[s.id]).length;
const builtAny = (d: SaveData, type: string) => d.structs.some((s) => s.type === type);
const RANK = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4, mythic: 5 } as const;
const DRAGONS = SPECIES.filter((s) => s.kind === 'dragon');

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first_catch', icon: '🎣', name: 'First Bite', info: 'Land your first catch', done: (d) => species(d) >= 1 },
  { id: 'species_10', icon: '📖', name: 'Field Notes', info: 'Discover 10 species', done: (d) => species(d) >= 10 },
  { id: 'species_30', icon: '📚', name: 'Naturalist', info: 'Discover 30 species', done: (d) => species(d) >= 30 },
  { id: 'species_all', icon: '🏛️', name: 'Living Encyclopedia', info: `Discover all ${SPECIES.length} species`, done: (d) => species(d) >= SPECIES.length },
  { id: 'rare_catch', icon: '💙', name: 'Something Rare', info: 'Land a rare catch', done: (d) => caught(d, (s) => RANK[s.rarity] >= RANK.rare) },
  { id: 'epic_catch', icon: '💜', name: 'Epic Pull', info: 'Land an epic catch', done: (d) => caught(d, (s) => RANK[s.rarity] >= RANK.epic) },
  { id: 'legendary_catch', icon: '🧡', name: 'Legend on the Line', info: 'Land a legendary catch', done: (d) => caught(d, (s) => RANK[s.rarity] >= RANK.legendary) },
  { id: 'ocean_legend', icon: '🌊', name: 'Ocean Legend', info: 'Land an ocean legend out at sea', done: (d) => caught(d, (s) => s.kind === 'myth') },
  { id: 'night_legend', icon: '🌙', name: 'Night Shift', info: 'Land a creature that only glows after dark', done: (d) => caught(d, (s) => !!s.night) },
  { id: 'dragon', icon: '🐉', name: 'Dragon Tamer', info: 'Land a sea dragon', done: (d) => caught(d, (s) => s.kind === 'dragon') },
  { id: 'all_dragons', icon: '👑', name: 'Dragon Lord', info: `Land all ${DRAGONS.length} sea dragons`, done: (d) => DRAGONS.every((s) => d.journal[s.id]) },
  { id: 'first_harvest', icon: '🥕', name: 'Green Thumb', info: 'Harvest your first crop', done: (d) => Object.values(d.harvests).some((n) => n > 0) },
  { id: 'first_boat', icon: '🚤', name: 'Fleet Owner', info: 'Send out your first salvage boat', done: (d) => d.boats.length > 0 },
  { id: 'shrine', icon: '⛩️', name: 'Shrine Keeper', info: 'Build the Dragon Shrine', done: (d) => builtAny(d, 'shrine') },
  { id: 'first_island', icon: '🧭', name: 'Set Sail', info: 'Chart your first island', done: (d) => d.sea.charted.length >= 1 },
  { id: 'islands_10', icon: '🗺️', name: 'Cartographer', info: 'Chart 10 islands', done: (d) => d.sea.charted.length >= 10 },
  { id: 'first_treasure', icon: '💎', name: 'Beachcomber', info: 'Find an island treasure', done: (d) => Object.values(d.foundLog).some((n) => n > 0) },
  { id: 'galleon', icon: '🏴‍☠️', name: 'Leviathan Captain', info: `Command the ${HULLS[HULLS.length - 1].name}`, done: (d) => d.ship.hull >= HULLS.length },
  { id: 'max_rod', icon: '🎋', name: 'Master Angler', info: `Own the ${RODS[RODS.length - 1].name}`, done: (d) => d.rod >= RODS.length },
  { id: 'big_base', icon: '🏗️', name: 'Sprawling Base', info: 'Grow your base to 49 platform tiles', done: (d) => d.tiles.length >= 49 },
  { id: 'coins_10k', icon: '🪙', name: 'Pocket Change', info: 'Earn 10,000 coins in total', done: (d) => d.earned >= 10_000 },
  { id: 'coins_100k', icon: '💰', name: 'Harbour Tycoon', info: 'Earn 100,000 coins in total', done: (d) => d.earned >= 100_000 },
  { id: 'coins_1m', icon: '🏦', name: 'Sea Baron', info: 'Earn 1,000,000 coins in total', done: (d) => d.earned >= 1_000_000 },
];

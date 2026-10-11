/**
 * What the bot says about each achievement. The game decides when one is earned
 * (client/src/data/achievements.ts holds the rules); the server only accepts ids listed here, so a
 * report can never make the bot say something it was not written to say. The ids, icons and names
 * must match the client's list: test/bot.test.js checks that.
 */
export const ACHIEVEMENTS = [
  { id: 'first_catch', icon: '🎣', name: 'First Bite', cheer: 'Your first catch is in the cooler. The sea has plenty more where that came from.' },
  { id: 'species_10', icon: '📖', name: 'Field Notes', cheer: 'Ten species in your journal. You are starting to know these waters.' },
  { id: 'species_30', icon: '📚', name: 'Naturalist', cheer: 'Thirty species logged. The aquarium crowd is getting jealous.' },
  { id: 'species_all', icon: '🏛️', name: 'Living Encyclopedia', cheer: 'Every species in the sea is in your journal. Nobody has seen more.' },
  { id: 'rare_catch', icon: '💙', name: 'Something Rare', cheer: 'You landed a rare fish. Keep that line wet.' },
  { id: 'epic_catch', icon: '💜', name: 'Epic Pull', cheer: 'An epic catch! Your arms will remember that fight.' },
  { id: 'legendary_catch', icon: '🧡', name: 'Legend on the Line', cheer: 'A legendary catch. The harbour will be talking about this one for weeks.' },
  { id: 'ocean_legend', icon: '🌊', name: 'Ocean Legend', cheer: 'You hauled up one of the ocean legends out on the open sea.' },
  { id: 'night_legend', icon: '🌙', name: 'Night Shift', cheer: 'You caught something that only glows after dark.' },
  { id: 'dragon', icon: '🐉', name: 'Dragon Tamer', cheer: 'You landed a sea dragon. Few anglers ever do.' },
  { id: 'all_dragons', icon: '👑', name: 'Dragon Lord', cheer: 'Every sea dragon has been on the end of your line. Bow, sailor.' },
  { id: 'first_harvest', icon: '🥕', name: 'Green Thumb', cheer: 'Your first harvest from the sea garden. Fresh produce, salty air.' },
  { id: 'first_boat', icon: '🚤', name: 'Fleet Owner', cheer: 'Your first boat is out bringing back salvage.' },
  { id: 'shrine', icon: '⛩️', name: 'Shrine Keeper', cheer: 'The Dragon Shrine stands on your base. Something deep has noticed.' },
  { id: 'first_island', icon: '🧭', name: 'Set Sail', cheer: 'You charted your first island. The open sea is yours to explore.' },
  { id: 'islands_10', icon: '🗺️', name: 'Cartographer', cheer: 'Ten islands charted. Your map is filling in nicely.' },
  { id: 'first_treasure', icon: '💎', name: 'Beachcomber', cheer: 'You dug up your first island treasure.' },
  { id: 'galleon', icon: '🏴‍☠️', name: 'Leviathan Captain', cheer: 'You command the Leviathan Galleon, the finest ship on the sea.' },
  { id: 'max_rod', icon: '🎋', name: 'Master Angler', cheer: 'You own the best rod there is. Nothing in the sea can out-pull it now.' },
  { id: 'big_base', icon: '🏗️', name: 'Sprawling Base', cheer: 'Your base has grown to 49 tiles. That is a proper sea town.' },
  { id: 'coins_10k', icon: '🪙', name: 'Pocket Change', cheer: 'You have earned 10,000 coins in total.' },
  { id: 'coins_100k', icon: '💰', name: 'Harbour Tycoon', cheer: 'You have earned 100,000 coins in total. The market knows your name.' },
  { id: 'coins_1m', icon: '🏦', name: 'Sea Baron', cheer: 'A million coins earned. You basically own the ocean now.' },
];

export const ACHIEVEMENT_BY_ID = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));
export const isAchievement = (id) => typeof id === 'string' && Object.hasOwn(ACHIEVEMENT_BY_ID, id);

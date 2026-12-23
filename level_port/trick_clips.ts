// NOT ORIGINAL - (round T3TUT3) the source skater's clips a ported level's brought tricks play in free skate.
//
// A trick of the source game's handed on by name in a level's scripts (THPS3's tutorials: `SpawnSkaterScript
// Remap_Trickslot Params={Slot=SpAir_L_R_Circle Trick=Trick_ChristAir}`) is the source's trick (script_port
// TranslatorOptions.trickClip): it plays the source skater's animations on THUG2's skater. A converter names each clip
// trickClipName(game, clip) and lists the source's names in the level's entry (TRICK_CLIPS_KEY); the content pipeline
// retargets those clips onto THUG2's skater (menu_level/career_anims.ts buildAnims, with the set trickClipSet(game)) and
// writes the load script trickClipLoad(game), which the level's load_level_anims runs. The career's own clips are
// other names (its skater is on its game's own skeleton), so neither ever stands in for the other.

// The level entry's field: the source skater's clip names (sorted).
export const TRICK_CLIPS_KEY = "trick_clips";
// The pipeline's clip set of the game (its animName / animFolder / loadScript id).
export const trickClipSet = (game: string): string => `${game.toLowerCase()}_freeskate`;
// The name a clip is loaded under (career_anims.ts animName(trickClipSet(game), clip)).
export const trickClipName = (game: string, clip: string): string => `${trickClipSet(game)}_${clip}`;
// The load script (career_anims.ts loadScript(trickClipSet(game))).
export const trickClipLoad = (game: string): string => `animload_${trickClipSet(game)}_tricks`;

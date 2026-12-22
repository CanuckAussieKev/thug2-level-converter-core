// NOT ORIGINAL - a source game's particle textures under names of their own (round REACH-T4NODES2, port decision D-151).
//
// THUG2's particle texture dictionary keys a texture by its file's name (texture_dict.cpp filename_key: the checksum of
// what follows the last slash), and LoadParticleTexture loads nothing over a texture of that name already there
// (texture_cfuncs.cpp cfunc_load_particle_texture). A particle system finds its texture by that checksum
// (CreateParticleSystem texture=<name>, a ParticleObject's Texture). So a source game's picture of a name THUG2 has
// loaded already (THUG2's start-up's, another level's) would be drawn as THUG2's: THPS4's particle_test02, blood_01
// and skidtrail were.
//
// The rule, the same for every source game whose own particle pictures a port brings: the picture is written and
// loaded under `<game>_<name>` (the game's id in lower case: thps3_, thps4_ - as a career's own fonts are,
// fonts\<game>_<name>), and every reference the port makes to it - the source's scripts' `texture=<name>`, a node's
// Texture - names it so. Nothing else of THUG2's or another game's is called that, so each game's statements draw its
// own picture, and THUG2's own effects keep THUG2's.

// The name a source game's own particle texture `name` (its file name, without folder or extension) is loaded and
// referenced by.
export function ownParticleTexture(game: string, name: string): string {
    return `${game.toLowerCase()}_${name}`;
}

// The translator's renames (script_port TranslatorOptions.renames) for a game's own particle textures: each source name
// -> ownParticleTexture. A script's name token naming one of them (`texture=water_spray`) is the game's own texture.
export function ownParticleTextureRenames(game: string, names: Iterable<string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const name of names) out[name] = ownParticleTexture(game, name);
    return out;
}

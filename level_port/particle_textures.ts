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

import { checksum, Name, type QbValue, Struct } from "./qb.ts";
import { unswizzleOrder } from "./tex.ts";

// The name a source game's own particle texture `name` (its file name, without folder or extension) is loaded and
// referenced by.
export function ownParticleTexture(game: string, name: string): string {
    return `${game.toLowerCase()}_${name}`;
}

// (round ENGINEPARTICLES, D-155) The key a renames record (ownParticleTextureRenames) carries its particle textures under:
// [source name, own name] pairs - a symbol, not enumerable: the record's entries stay the renames (Object.entries, JSON,
// a comparison see only them), and a copy of the record (a spread) is a plain renames record; a registered one
// (Symbol.for), so two copies of this module - a converter's and the pipeline's - agree on it. The translator given the
// record makes these renames in strings too (particleTextureStrings).
export const PARTICLE_TEXTURE_RENAMES: unique symbol = Symbol.for("thug2-level-converter-core.particleTextureRenames");

// The translator's renames (script_port TranslatorOptions.renames) for a game's own particle textures: each source name
// -> ownParticleTexture. A script's name token naming one of them (`texture=water_spray`) is the game's own texture; so
// is a string given as one (`TextureSplat name="blood_01"` - particleTextureStrings).
export function ownParticleTextureRenames(game: string, names: Iterable<string>): Record<string, string> {
    const out: Record<string, string> = {};
    const pairs: [string, string][] = [];
    for (const name of names) {
        out[name] = ownParticleTexture(game, name);
        pairs.push([name, ownParticleTexture(game, name)]);
    }
    Object.defineProperty(out, PARTICLE_TEXTURE_RENAMES, { value: pairs });
    return out;
}

// The string renames a renames record holds (its PARTICLE_TEXTURE_RENAMES pairs): the source name in lower case (THUG2's
// particle dictionary finds a texture by its name's checksum, which ignores case) -> the own name. Empty for any other.
export function particleTextureStrings(renames: object | null | undefined): Map<string, string> {
    const pairs = (renames as { [PARTICLE_TEXTURE_RENAMES]?: readonly [string, string][] } | null | undefined)?.[
        PARTICLE_TEXTURE_RENAMES
    ];
    return new Map((pairs ?? []).map(([from, to]) => [from.toLowerCase(), to]));
}

// Whether a value given to the parameter `key` (a checksum) names a particle texture when it is a string: `texture` (a
// particle system's, a structure's Texture) and `name` (TextureSplat's: THUG2.exe's BoneRigModule::texture_splat reads
// name= or texture= as the texture's name - THPS4's and THUG1's bails give `name="blood_01"`, their groundtricks
// `Name="skidtrail"`).
export const TEXTURE_STRING_KEYS: ReadonlySet<number> = new Set([checksum("texture"), checksum("name")]);

// Whether a string may be a texture's name: printable ASCII (a file name - not a screen text in another alphabet).
export function textureName(text: string): boolean {
    return /^[\x20-\x7e]+$/.test(text);
}

// A string given as a texture renamed (`strings`: particleTextureStrings), or null when it isn't one of them.
export function renamedTextureString(text: string, strings: ReadonlyMap<string, string>): string | null {
    return strings.get(text.toLowerCase()) ?? null;
}

// --- the textures THUG2's engine draws by a fixed name (round ENGINEPARTICLES, D-155) ---------------------------------
//
// THUG2's engine looks two particle textures up by name itself, no script naming them: the weather's (render_pc/
// pc_weather.cpp, THUG2.exe 0x004CD1A0 - splash 0x45C7EB0F, snow 0xC97C5A4C). THUG1's (THUG1.exe 0x004AC9D0: 0x004ACF3E
// splash, 0x004ACF63 snow) and THAW's (0x0052716D splash, 0x00527187 snow) engines did the same with their own; THPS4's
// drew none so (its splat function 0x0044C060 compares a texture with skidtrail's checksum at 0x0044C40F - a trail's
// behaviour, the picture its scripts name), THPS3's are its career's engine particles (thps3_<name>). Each such name a
// port's source loads is written and loaded as the source's own, `<game>_<name>`, like a texture its scripts name - but
// not renamed in its scripts (nothing there names it; `snow` is a Create-a-Skater part's desc_id and a rain mode in
// THUG1's): the engine itself draws `<game>_<name>` in a level of that game (the level structure's source_game -
// ported_levels.ts levelsQbText; engine/gfx/texture_dict.h engine_particle_texture). The engine's list and this one are
// the same (tools/engine_particle_textures.test.ts in the decomp).
export const ENGINE_PARTICLE_TEXTURES: readonly string[] = ["snow", "splash"];

// --- what a source game loads and what names a texture (round OWNPARTICLES, D-153) ---------------------------------
//
// A game whose scripts load their own particle textures (THUG1, THAW, Project 8: LoadParticleTexture "<path>" - its
// start-up's permanent list, each level's LoadAllParticleTextures) and name them as a `texture` value (a script's
// `CreateParticleSystem texture=<name>`, a particle structure's Texture, a ParticleObject node's Texture). Its own
// textures are the ones it loads that something names so (particleTextureRenames): a loaded picture nothing names - the
// weather's snow and splash, drawn by the engine (ENGINE_PARTICLE_TEXTURES) - has no reference to rename, and its name
// may well mean something else in the scripts (THUG1's `snow` is a Create-a-Skater part's desc_id and a rain mode).
// (round ENGINEPARTICLES) A string given as a texture names one too (TEXTURE_STRING_KEYS): THPS4's and THUG1's blood
// splats and skid trails (`TextureSplat name="blood_01"`, `Name="skidtrail"`), which round OWNPARTICLES counted as
// named by nothing - their pictures were THUG2's.

// A source file as the converters read it (script_port Source, THAW's ThawSource): its scripts' tokens, its globals.
export interface ParticleSource {
    readonly scripts: ReadonlyMap<number, readonly { t: number; p: Uint8Array }[]>;
    readonly globals: ReadonlyMap<number, QbValue>;
}

const NAME = 0x16;
const EQUALS = 0x07;
const STRING = 0x1b;
const LOCAL_STRING = 0x1c;
const EOL = new Set([0x01, 0x02]);
const LOAD = checksum("LoadParticleTexture");
const TEXTURE = checksum("texture");

const u32 = (p: Uint8Array): number => (p[0]! | (p[1]! << 8) | (p[2]! << 16) | (p[3]! << 24)) >>> 0;
const text = (p: Uint8Array): string => Buffer.from(p).toString("latin1").replace(/\0.*$/s, "");

// The paths every LoadParticleTexture of the scripts loads (its string: under images\, without extension - "particles\
// dt_flametest01", "bits\particle_test02"), once each, in order (every branch of an `if`: what is loaded and named is
// what counts - particleTextureRenames).
export function particleTextureLoads(scripts: Iterable<readonly { t: number; p: Uint8Array }[]>): string[] {
    const out = new Set<string>();
    for (const body of scripts)
        body.forEach(({ t, p }, k) => {
            if (t !== NAME || u32(p) !== LOAD) return;
            for (let j = k + 1; j < body.length && !EOL.has(body[j]!.t); j++)
                if (body[j]!.t === STRING) {
                    out.add(text(body[j]!.p));
                    break;
                }
        });
    return [...out];
}

// A load's texture name (the path's last part).
export const loadName = (load: string): string => load.split(/[\\/]/).at(-1)!;

// How often each name is given as a `texture` value, and how often it appears otherwise, in the sources: their scripts'
// `texture = <name>` (a statement's parameter, an inline structure's entry) and their globals' (structures, node arrays)
// Texture entries. `other` counts every other appearance of a name in `wanted` (null: none counted).
export interface TextureReferences {
    textures: Map<number, number>;
    other: Map<number, number>;
}
export function particleTextureReferences(
    sources: Iterable<ParticleSource>,
    wanted: ReadonlySet<number> | null = null,
): TextureReferences {
    const textures = new Map<number, number>();
    const other = new Map<number, number>();
    const add = (m: Map<number, number>, k: number): void => {
        m.set(k, (m.get(k) ?? 0) + 1);
    };
    const walk = (v: QbValue, key: number | null): void => {
        if (v instanceof Name) {
            if (key === TEXTURE) add(textures, v.value);
            else if (wanted?.has(v.value)) add(other, v.value);
        } else if (typeof v === "string") {
            // (round ENGINEPARTICLES: a string given as a texture - TEXTURE_STRING_KEYS)
            if (key !== null && TEXTURE_STRING_KEYS.has(key) && textureName(v)) add(textures, checksum(loadName(v)));
        } else if (v instanceof Struct) for (const [k, x] of v.entries) walk(x, k?.value ?? null);
        else if (Array.isArray(v)) for (const x of v) walk(x, key);
    };
    for (const s of sources) {
        for (const v of s.globals.values()) walk(v, null);
        for (const body of s.scripts.values())
            body.forEach(({ t, p }, k) => {
                const before = body[k - 1];
                const key = body[k - 2];
                const given = before?.t === EQUALS && key?.t === NAME ? u32(key.p) : null;
                if (t === STRING || t === LOCAL_STRING) {
                    const named = text(p);
                    if (given !== null && TEXTURE_STRING_KEYS.has(given) && textureName(named))
                        add(textures, checksum(loadName(named)));
                    return;
                }
                if (t !== NAME || p.length < 4) return;
                if (given === TEXTURE) add(textures, u32(p));
                else if (wanted?.has(u32(p))) add(other, u32(p));
            });
    }
    return { textures, other };
}

// A game's own particle textures: of the names it loads (`loads`: particleTextureLoads' paths), those its sources give
// as a texture (particleTextureReferences) - by name as it loads it, lower case kept from the load.
export function ownParticleTextureNames(loads: Iterable<string>, sources: Iterable<ParticleSource>): string[] {
    const named = particleTextureReferences(sources).textures;
    const out = new Map<number, string>();
    for (const load of loads) {
        const name = loadName(load);
        if (named.has(checksum(name)) && !out.has(checksum(name))) out.set(checksum(name), name);
    }
    return [...out.values()];
}

// (round ENGINEPARTICLES, D-155) The textures a port of a game writes and loads as the game's own: its own textures
// (`own`: ownParticleTextureNames - renamed in its scripts) and, of the names it loads, those THUG2's engine draws by
// name (ENGINE_PARTICLE_TEXTURES - not renamed: the engine draws them as the level's game's own).
export function ownParticleTextureFiles(loads: Iterable<string>, own: Iterable<string>): string[] {
    const out = new Map<number, string>();
    for (const name of own) out.set(checksum(name), name);
    const engine = new Set(ENGINE_PARTICLE_TEXTURES.map((n) => checksum(n)));
    for (const load of loads) {
        const name = loadName(load);
        if (engine.has(checksum(name)) && !out.has(checksum(name))) out.set(checksum(name), name);
    }
    return [...out.values()];
}

// THUG2's picture file (<name>.img.xbx) of a texture's texels (`bgra`: width x height rows): THUG2's own particle
// pictures' header (u32 2, u32 8, width, height, format 0 = 32-bit, u32 0, u16 width, u16 height, u32 0 palette), the
// rows in the order THUG2's pictures store them (`flip` turns them over first: a texture whose rows run the other way -
// THPS3's RenderWare rasters, as thug2-thps3-level-converter thps3_particles.ts particleImage writes them; THAW's DXT
// levels run as THUG2's - its apm_spray_01 matches THUG2's so, 1 in 255 against 8 flipped), swizzled when both sides are
// powers of two (unswizzleOrder - the game's loader: render_pc/texture_file.cpp read_texture_file).
export function particlePicture(width: number, height: number, bgra: Uint8Array, flip = false): Buffer {
    if (bgra.length < width * height * 4) throw new RangeError(`a ${width}x${height} picture of ${bgra.length} bytes`);
    const head = Buffer.alloc(32);
    head.writeUInt32LE(2, 0);
    head.writeUInt32LE(8, 4);
    head.writeUInt32LE(width, 8);
    head.writeUInt32LE(height, 12);
    head.writeUInt16LE(width, 24);
    head.writeUInt16LE(height, 26);
    const texels = Buffer.from(bgra.buffer, bgra.byteOffset, width * height * 4);
    const rows = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++)
        texels.copy(rows, (flip ? height - 1 - y : y) * width * 4, y * width * 4, (y + 1) * width * 4);
    const pow2 = (v: number): boolean => v > 0 && (v & (v - 1)) === 0;
    if (!pow2(width) || !pow2(height)) return Buffer.concat([head, rows]);
    const stored = Buffer.alloc(rows.length);
    unswizzleOrder(width, height).forEach((at, k) => {
        rows.copy(stored, at * 4, k * 4, k * 4 + 4);
    });
    return Buffer.concat([head, stored]);
}

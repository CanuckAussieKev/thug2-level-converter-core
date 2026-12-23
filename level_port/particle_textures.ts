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

// The translator's renames (script_port TranslatorOptions.renames) for a game's own particle textures: each source name
// -> ownParticleTexture. A script's name token naming one of them (`texture=water_spray`) is the game's own texture.
export function ownParticleTextureRenames(game: string, names: Iterable<string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const name of names) out[name] = ownParticleTexture(game, name);
    return out;
}

// --- what a source game loads and what names a texture (round OWNPARTICLES, D-153) ---------------------------------
//
// A game whose scripts load their own particle textures (THUG1, THAW, Project 8: LoadParticleTexture "<path>" - its
// start-up's permanent list, each level's LoadAllParticleTextures) and name them as a `texture` value (a script's
// `CreateParticleSystem texture=<name>`, a particle structure's Texture, a ParticleObject node's Texture). Its own
// textures are the ones it loads that something names so (particleTextureRenames): a loaded picture nothing names - the
// weather's snow and splash, the skid trails, drawn by the engine - has no reference to rename, and its name may well
// mean something else in the scripts (THUG1's `snow` is a Create-a-Skater part's desc_id and a rain mode).

// A source file as the converters read it (script_port Source, THAW's ThawSource): its scripts' tokens, its globals.
export interface ParticleSource {
    readonly scripts: ReadonlyMap<number, readonly { t: number; p: Uint8Array }[]>;
    readonly globals: ReadonlyMap<number, QbValue>;
}

const NAME = 0x16;
const EQUALS = 0x07;
const STRING = 0x1b;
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
        } else if (v instanceof Struct) for (const [k, x] of v.entries) walk(x, k?.value ?? null);
        else if (Array.isArray(v)) for (const x of v) walk(x, key);
    };
    for (const s of sources) {
        for (const v of s.globals.values()) walk(v, null);
        for (const body of s.scripts.values())
            body.forEach(({ t, p }, k) => {
                if (t !== NAME || p.length < 4) return;
                const before = body[k - 1];
                const key = body[k - 2];
                if (before?.t === EQUALS && key?.t === NAME && u32(key.p) === TEXTURE) add(textures, u32(p));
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

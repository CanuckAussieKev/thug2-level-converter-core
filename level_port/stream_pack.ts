// NOT ORIGINAL - a converter's stream pack: the streams (sound files THUG2 plays by name - PlayStream, Obj_PlayStream)
// a ported level brings from its own game, in THUG2's stream format: a pcm.wad of the files one after another and a
// pcm.dat indexing it (u32 count, then per stream u32 checksum, u32 offset, u32 size - THUG2's own Data\streams\pcm
// pair has that form). THUG2's PC streams are Bink audio files ("BIKi"), as THPS4's PC .dee streams are, so a stream is
// taken as its game has it. The converter writes the pack into <staging>\streams\<game>\; make_menu_level installs it
// into the data overlay (ported_levels.installFiles), and the decomp's engine adds its streams to the game's index.

import * as fs from "node:fs";
import * as path from "node:path";
import { findCaseless } from "../lib/install.ts";
import { FormatError } from "./binio.ts";
import { checksum, tokens } from "./qb.ts";
import { u32 } from "./script_port.ts";

export const WAD = "pcm.wad";
export const INDEX = "pcm.dat";
const BINK_AUDIO = Buffer.from("BIKi", "latin1");

export interface Stream {
    checksum: number; // the stream's name's checksum (qb.checksum)
    data: Buffer; // the Bink audio file
}

// The wad and its index for `streams` (sorted by checksum; a checksum twice, or a file that isn't Bink audio: an error).
// The files back to back, as THUG2's own pcm.wad has them (its entries' offsets follow on from each other's ends).
export function packStreams(streams: readonly Stream[]): { wad: Buffer; index: Buffer } {
    const sorted = [...streams].sort((a, b) => a.checksum - b.checksum);
    const parts: Buffer[] = [];
    const index = Buffer.alloc(4 + 12 * sorted.length);
    index.writeUInt32LE(sorted.length, 0);
    let offset = 0;
    sorted.forEach((s, k) => {
        if (k > 0 && sorted[k - 1]!.checksum === s.checksum)
            throw new FormatError(`stream ${s.checksum.toString(16).padStart(8, "0")} twice`);
        if (!s.data.subarray(0, 4).equals(BINK_AUDIO))
            throw new FormatError(`stream ${s.checksum.toString(16).padStart(8, "0")} is not Bink audio`);
        index.writeUInt32LE(s.checksum >>> 0, 4 + 12 * k);
        index.writeUInt32LE(offset, 8 + 12 * k);
        index.writeUInt32LE(s.data.length, 12 + 12 * k);
        parts.push(s.data);
        offset += s.data.length;
    });
    return { wad: Buffer.concat(parts), index };
}

// The streams of a pack's folder (none without one).
export function readStreamPack(folder: string): Stream[] {
    const file = path.join(folder, INDEX);
    if (!fs.existsSync(file)) return [];
    const index = fs.readFileSync(file);
    const wad = fs.readFileSync(path.join(folder, WAD));
    return Array.from({ length: index.readUInt32LE(0) }, (_, k) => {
        const [sum, offset, size] = [4, 8, 12].map((at) => index.readUInt32LE(at + 12 * k)) as [number, number, number];
        return { checksum: sum, data: wad.subarray(offset, offset + size) };
    });
}

// Two conversions' packs of one game made one: every stream of either (one name with other sound: an error).
export function mergeStreams(a: readonly Stream[], b: readonly Stream[]): Stream[] {
    const out = new Map(a.map((s) => [s.checksum, s]));
    for (const s of b) {
        const there = out.get(s.checksum);
        if (there !== undefined && !there.data.equals(s.data))
            throw new FormatError(`stream ${s.checksum.toString(16).padStart(8, "0")}: other sound in the two packs`);
        out.set(s.checksum, s);
    }
    return [...out.values()];
}

// The pack written into <staging>\streams\<game>\ (nothing - and an old pack removed - when there are no streams).
// Returns the folder written, or null.
export function writeStreamPack(staging: string, game: string, streams: readonly Stream[]): string | null {
    const folder = path.join(staging, "streams", game);
    if (!streams.length) {
        fs.rmSync(folder, { recursive: true, force: true });
        return null;
    }
    const { wad, index } = packStreams(streams);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, WAD), wad);
    fs.writeFileSync(path.join(folder, INDEX), index);
    return folder;
}

// (round NODROP; every expression since round T3CHEATS3) The streams compiled code (THUG2 tokens - script_port's
// output, or whole compiled .qb files: their node arrays and structures too) can play: what a converter's stream pack
// has to hold. A stream command's (Obj_PlayStream / PlayStream) stream is its first value that isn't a `key = value`
// parameter, whatever that value is:
//   - a name: that stream;
//   - a random (`PlayStream Random(@a @b)`): every branch's value, each by this same rule;
//   - a parameter (`Obj_PlayStream <impvo_bailover01>`, THPS3's peds: the stream named on the node, or passed by the
//     caller): every value `<param> = <value>` is given in any of `codes` - script calls' arguments, node arrays,
//     structures -, each by this same rule (a parameter given another parameter: that one's values too).
// (Only the name after the command was taken before: 194 of the 215 THPS3 stream names played but not packed were a
// random's choices - Foun_Booth_*, can_laugh* - and the peds' node-given voices weren't read at all.)
const PLAY_STREAM: ReadonlySet<number> = new Set(["Obj_PlayStream", "PlayStream"].map(checksum));
const RANDOM_TOKENS: ReadonlySet<number> = new Set([0x2f, 0x37, 0x40, 0x41]);
const LINE_ENDS: ReadonlySet<number> = new Set([0x01, 0x02, 0x00]);

interface Code {
    toks: [number, number, Buffer][]; // [offset, token, payload] (qb.tokens, THUG2's random weights)
    at: Map<number, number>; // offset -> index in toks
}

// What the value at `k` is: names, parameters (whose values are looked up), each random branch's value in turn.
function valueAt(code: Code, k: number, names: Set<number>, params: Set<number>, seen = new Set<number>()): void {
    if (seen.has(k)) return;
    seen.add(k);
    const tok = code.toks[k];
    if (tok === undefined) return;
    const [offset, t, p] = tok;
    if (t === 0x16) names.add(u32(p));
    else if (t === 0x2d && code.toks[k + 1]?.[1] === 0x16) params.add(u32(code.toks[k + 1]![2]));
    else if (RANDOM_TOKENS.has(t)) {
        // (THUG2's random: u32 count, count x u16 weight, count x u32 offset from the end of that offset)
        const n = u32(p);
        const base = 4 + 2 * n;
        for (let m = 0; m < n; m++) {
            const target = code.at.get(offset + 1 + base + 4 * m + 4 + u32(p, base + 4 * m));
            if (target !== undefined) valueAt(code, target, names, params, seen);
        }
    }
}

// The index just past the value at `k` (a random: past its first branch's closing jump's target).
function pastValue(code: Code, k: number): number {
    const t = code.toks[k]?.[1];
    if (t === 0x2d) return k + 2;
    if (t === undefined || !RANDOM_TOKENS.has(t)) return k + 1;
    for (let j = k + 1; j < code.toks.length; j++) {
        const [offset, tj, pj] = code.toks[j]!;
        if (tj === 0x2e) return code.at.get(offset + 5 + pj.readInt32LE(0)) ?? j + 1;
        if (LINE_ENDS.has(tj)) return j;
    }
    return code.toks.length;
}

export function streamsPlayed(codes: Iterable<Uint8Array>): Set<number> {
    const names = new Set<number>(); // played by name
    const wanted = new Set<number>(); // parameters played
    const given = new Map<number, { names: Set<number>; params: Set<number> }>(); // parameter -> its values
    for (const bytes of codes) {
        const toks = [...tokens(Buffer.concat([bytes, Buffer.from([0])]), true)];
        const code: Code = { toks, at: new Map(toks.map(([offset], k) => [offset, k])) };
        toks.forEach(([, t, p], k) => {
            if (t !== 0x16) return;
            if (code.toks[k + 1]?.[1] === 0x07) {
                // (`key = value`: a value the key's parameter can have)
                const entry = given.get(u32(p)) ?? { names: new Set<number>(), params: new Set<number>() };
                given.set(u32(p), entry);
                valueAt(code, k + 2, entry.names, entry.params);
                return;
            }
            if (!PLAY_STREAM.has(u32(p)) || (k > 0 && code.toks[k - 1]![1] === 0x07)) return;
            // (the first value of the statement that isn't a `key = value` parameter)
            for (let j = k + 1; j < toks.length && !LINE_ENDS.has(toks[j]![1]); ) {
                const tj = toks[j]![1];
                if (tj === 0x16 && toks[j + 1]?.[1] === 0x07) {
                    j = pastValue(code, j + 2);
                    continue;
                }
                if (tj === 0x16 || tj === 0x2d || RANDOM_TOKENS.has(tj)) {
                    valueAt(code, j, names, wanted);
                    break;
                }
                j += 1;
            }
        });
    }
    // (a parameter's values, and those of the parameters it is given, to the end)
    const done = new Set<number>();
    const todo = [...wanted];
    while (todo.length) {
        const param = todo.pop()!;
        if (done.has(param)) continue;
        done.add(param);
        const entry = given.get(param);
        if (entry === undefined) continue;
        for (const n of entry.names) names.add(n);
        todo.push(...entry.params);
    }
    return names;
}

// The checksums of THUG2's own streams (its Data\streams\pcm\pcm.dat), none when it isn't there - a converter's pack
// leaves those out (THUG2's plays). (Moved here from thug2-thps4-level-converter, round NODROP: THPS3's pack too.)
export function thug2Streams(thug2Dir: string): Set<number> {
    const file = findCaseless(thug2Dir, "Data", "streams", "pcm", INDEX);
    const out = new Set<number>();
    if (file === null) return out;
    const index = fs.readFileSync(file);
    const count = index.readUInt32LE(0);
    for (let k = 0; k < count && 16 + k * 12 <= index.length; k++) out.add(index.readUInt32LE(4 + k * 12));
    return out;
}

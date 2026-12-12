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
import { checksum } from "./qb.ts";
import { plainTokens, u32 } from "./script_port.ts";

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

// (round NODROP) The streams compiled scripts (THUG2 tokens - script_port's output) play by name: the first name after
// Obj_PlayStream / PlayStream - what a converter's stream pack has to hold.
const PLAY_STREAM: ReadonlySet<number> = new Set(["Obj_PlayStream", "PlayStream"].map(checksum));
export function streamsPlayed(codes: Iterable<Uint8Array>): Set<number> {
    const out = new Set<number>();
    for (const code of codes) {
        const toks = [...plainTokens(code)];
        toks.forEach(([t, p], k) => {
            const next = toks[k + 1];
            if (t === 0x16 && PLAY_STREAM.has(u32(p)) && next !== undefined && next[0] === 0x16) out.add(u32(next[1]));
        });
    }
    return out;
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

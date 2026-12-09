// NOT ORIGINAL - a converter's stream pack: the streams (sound files THUG2 plays by name - PlayStream, Obj_PlayStream)
// a ported level brings from its own game, in THUG2's stream format: a pcm.wad of the files one after another and a
// pcm.dat indexing it (u32 count, then per stream u32 checksum, u32 offset, u32 size - THUG2's own Data\streams\pcm
// pair has that form). THUG2's PC streams are Bink audio files ("BIKi"), as THPS4's PC .dee streams are, so a stream is
// taken as its game has it. The converter writes the pack into <staging>\streams\<game>\; make_menu_level installs it
// into the data overlay (ported_levels.installFiles), and the decomp's engine adds its streams to the game's index.

import * as fs from "node:fs";
import * as path from "node:path";
import { FormatError } from "./binio.ts";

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

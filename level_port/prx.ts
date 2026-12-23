// The games' file archives: THUG2's .prx and THUG1's .pre are the same format (version 0xABCD0003).
//   i32 total size, u32 version, i32 file count, then per file {i32 size, i32 compressed size (0: stored),
//   i16 name size, u16 use count, u32 checksum}, its name, and its data (LZSS when compressed) padded to 4 bytes
//   (src/game/file/pip.cpp NextRawEntry; the LZSS: src/game/util/lzss.cpp).

import * as fs from "node:fs";
import { unpackNumbers } from "../lib/struct.ts";
import { decodeAsciiReplace } from "../lib/text.ts";
import { looseEntriesAt } from "./archive_files.ts";
import { checksum } from "./qb.ts";

export function lzssDecode(data: Uint8Array, size: number): Buffer {
    // A 4096-byte window filled with spaces, writing from 4096 - 18 (as thug2-content-pipeline/menu_level/make_menu_level.ts's).
    const window = Buffer.alloc(4096, 0x20);
    let r = 4096 - 18;
    const out = Buffer.alloc(Math.max(0, size) + 18);
    let length = 0;
    let i = 0;
    let flags = 0;
    const n = data.length;
    while (length < size && i < n) {
        flags >>= 1;
        if (!(flags & 0x100)) {
            flags = data[i]! | 0xff00;
            i += 1;
        }
        if (flags & 1) {
            if (i >= n) break;
            const c = data[i]!;
            i += 1;
            out[length++] = c;
            window[r] = c;
            r = (r + 1) & 4095;
        } else {
            if (i + 1 >= n) break;
            const position = data[i]! | ((data[i + 1]! & 0xf0) << 4);
            const last = (data[i + 1]! & 0x0f) + 2;
            i += 2;
            for (let k = 0; k < last + 1; k++) {
                const c = window[(position + k) & 4095]!;
                out[length++] = c;
                window[r] = c;
                r = (r + 1) & 4095;
            }
        }
    }
    return Buffer.from(out.subarray(0, length));
}

// [name, data] for each file of the archive (or only those for which wanted(name) is true: the others aren't
// decompressed).
//
// `path` is read either way the archive is there (archive_files): the file, or - soft-deleted by an unpack - its
// files loose in Data by the list it left in its place.
export function* entries(path: string, wanted?: (name: string) => boolean): Generator<[string, Buffer]> {
    if (!(fs.existsSync(path) && fs.statSync(path).isFile())) {
        const loose = looseEntriesAt(path, wanted);
        if (loose !== null) {
            yield* loose;
            return;
        }
    }
    const data = fs.readFileSync(path);
    const count = unpackNumbers("<iii", data, 0)[2]!;
    let offset = 12;
    for (let k = 0; k < count; k++) {
        const [size, compressed, nameSize] = unpackNumbers("<iihHI", data, offset) as [number, number, number];
        const stored = compressed || size;
        const body = offset + 16 + nameSize;
        const rawName = data.subarray(offset + 16, body);
        const nul = rawName.indexOf(0);
        const name = decodeAsciiReplace(nul >= 0 ? rawName.subarray(0, nul) : rawName);
        if (wanted === undefined || wanted(name)) {
            const raw = data.subarray(body, body + stored);
            yield [name, compressed ? lzssDecode(raw, size) : Buffer.from(raw)];
        }
        offset = body + ((stored + 3) & ~3);
    }
}

// One file of an archive by its name (any case, either slash), or null.
export function find(path: string, name: string): Buffer | null {
    const key = name.toLowerCase().replaceAll("/", "\\");
    for (const [, data] of entries(path, (n) => n.toLowerCase().replaceAll("/", "\\") === key)) return data;
    return null;
}

// --- writing archives -------------------------------------------------------------------------------------------

// The archives' version word (THUG2's and THUG1's).
export const PRX_VERSION = 0xabcd0003;

// LZSS as the game packs (Haruhiko Okumura's public-domain encoder of 1989 - the game's own packer is the same
// algorithm, src/engine/util/lzss.cpp): a 4096-byte window filled with spaces, written from 4096 - 18, matches of 3-18
// bytes found with a binary search tree; a flag byte before each 8 items, a set bit a literal byte, a clear one a
// reference {position low 8 bits; position high 4 bits << 4 | length - 3}. lzssDecode reads it back.
export function lzssEncode(input: Uint8Array): Buffer {
    const N = 4096;
    const F = 18;
    const THRESHOLD = 2;
    const NIL = N;
    const text = new Uint8Array(N + F - 1);
    const lson = new Int32Array(N + 1);
    const rson = new Int32Array(N + 257);
    const dad = new Int32Array(N + 1);
    let matchPosition = 0;
    let matchLength = 0;
    for (let i = N + 1; i <= N + 256; i++) rson[i] = NIL;
    for (let i = 0; i < N; i++) dad[i] = NIL;

    const insertNode = (r: number): void => {
        let cmp = 1;
        let p = N + 1 + text[r]!;
        rson[r] = NIL;
        lson[r] = NIL;
        matchLength = 0;
        for (;;) {
            if (cmp >= 0) {
                if (rson[p] !== NIL) p = rson[p]!;
                else {
                    rson[p] = r;
                    dad[r] = p;
                    return;
                }
            } else if (lson[p] !== NIL) p = lson[p]!;
            else {
                lson[p] = r;
                dad[r] = p;
                return;
            }
            let i = 1;
            for (; i < F; i++) {
                cmp = text[r + i]! - text[p + i]!;
                if (cmp !== 0) break;
            }
            if (i > matchLength) {
                matchPosition = p;
                matchLength = i;
                if (matchLength >= F) break;
            }
        }
        // a full-length match: r takes p's place in the tree
        dad[r] = dad[p]!;
        lson[r] = lson[p]!;
        rson[r] = rson[p]!;
        dad[lson[p]!] = r;
        dad[rson[p]!] = r;
        if (rson[dad[p]!] === p) rson[dad[p]!] = r;
        else lson[dad[p]!] = r;
        dad[p] = NIL;
    };
    const deleteNode = (p: number): void => {
        if (dad[p] === NIL) return;
        let q: number;
        if (rson[p] === NIL) q = lson[p]!;
        else if (lson[p] === NIL) q = rson[p]!;
        else {
            q = lson[p]!;
            if (rson[q] !== NIL) {
                do q = rson[q]!;
                while (rson[q] !== NIL);
                rson[dad[q]!] = lson[q]!;
                dad[lson[q]!] = dad[q]!;
                lson[q] = lson[p]!;
                dad[lson[p]!] = q;
            }
            rson[q] = rson[p]!;
            dad[rson[p]!] = q;
        }
        dad[q] = dad[p]!;
        if (rson[dad[p]!] === p) rson[dad[p]!] = q;
        else lson[dad[p]!] = q;
        dad[p] = NIL;
    };

    const out = Buffer.alloc(input.length + (input.length >> 3) + 16);
    let outLength = 0;
    const code = new Uint8Array(17);
    let codePtr = 1;
    let mask = 1;
    let s = 0;
    let r = N - F;
    text.fill(0x20, 0, r);
    let at = 0;
    let len = 0;
    for (; len < F && at < input.length; len++) text[r + len] = input[at++]!;
    if (len === 0) return Buffer.alloc(0);
    for (let i = 1; i <= F; i++) insertNode(r - i);
    insertNode(r);
    do {
        if (matchLength > len) matchLength = len;
        if (matchLength <= THRESHOLD) {
            matchLength = 1;
            code[0]! |= mask;
            code[codePtr++] = text[r]!;
        } else {
            code[codePtr++] = matchPosition & 0xff;
            code[codePtr++] = ((matchPosition >> 4) & 0xf0) | (matchLength - (THRESHOLD + 1));
        }
        mask = (mask << 1) & 0xff;
        if (mask === 0) {
            out.set(code.subarray(0, codePtr), outLength);
            outLength += codePtr;
            code[0] = 0;
            codePtr = 1;
            mask = 1;
        }
        const lastMatchLength = matchLength;
        let i = 0;
        for (; i < lastMatchLength && at < input.length; i++) {
            const c = input[at++]!;
            deleteNode(s);
            text[s] = c;
            if (s < F - 1) text[s + N] = c;
            s = (s + 1) & (N - 1);
            r = (r + 1) & (N - 1);
            insertNode(r);
        }
        while (i++ < lastMatchLength) {
            deleteNode(s);
            s = (s + 1) & (N - 1);
            r = (r + 1) & (N - 1);
            if (--len) insertNode(r);
        }
    } while (len > 0);
    if (codePtr > 1) {
        out.set(code.subarray(0, codePtr), outLength);
        outLength += codePtr;
    }
    return Buffer.from(out.subarray(0, outLength));
}

// One file of an archive as stored: its header's fields, its name field (nameSize bytes: the name, a zero and the
// padding - which the game's own archives don't always zero) and its stored data with the padding after it (to 4
// bytes; not always zeros either). Kept as they are, an archive read and written again is the same bytes.
export interface ArchiveEntry {
    name: string;
    size: number; // unpacked
    compressedSize: number; // 0: stored as it is
    useCount: number; // (0 in every archive on disk: the loaded archive's count)
    checksum: number; // of the name (qb.checksum)
    nameField: Buffer;
    stored: Buffer; // compressedSize bytes if compressed, else size
    padding: Buffer; // 0-3 bytes after the stored data
}

export interface Archive {
    version: number;
    entries: ArchiveEntry[];
}

// An archive's files, every byte kept (writeArchive writes them back the same). Throws on a damaged archive.
export function readArchive(data: Uint8Array): Archive {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (bytes.length < 12) throw new Error("archive: shorter than its header");
    const version = bytes.readUInt32LE(4);
    const count = bytes.readInt32LE(8);
    if (count < 0) throw new Error("archive: negative file count");
    const list: ArchiveEntry[] = [];
    let offset = 12;
    for (let k = 0; k < count; k++) {
        if (offset + 16 > bytes.length) throw new Error(`archive: file ${k} of ${count} past the end`);
        const size = bytes.readInt32LE(offset);
        const compressedSize = bytes.readInt32LE(offset + 4);
        const nameSize = bytes.readUInt16LE(offset + 8);
        const useCount = bytes.readUInt16LE(offset + 10);
        const fileChecksum = bytes.readUInt32LE(offset + 12);
        const body = offset + 16 + nameSize;
        const storedSize = compressedSize || size;
        const end = body + ((storedSize + 3) & ~3);
        if (size < 0 || compressedSize < 0 || end > bytes.length) throw new Error(`archive: file ${k} damaged`);
        const nameField = Buffer.from(bytes.subarray(offset + 16, body));
        const nul = nameField.indexOf(0);
        if (nul < 0) throw new Error(`archive: file ${k}'s name has no terminator`);
        list.push({
            name: decodeAsciiReplace(nameField.subarray(0, nul)),
            size,
            compressedSize,
            useCount,
            checksum: fileChecksum,
            nameField,
            stored: Buffer.from(bytes.subarray(body, body + storedSize)),
            padding: Buffer.from(bytes.subarray(body + storedSize, end)),
        });
        offset = end;
    }
    if (offset !== bytes.length) throw new Error(`archive: ${bytes.length - offset} bytes after its last file`);
    return { version, entries: list };
}

// The archive's bytes: the header (its total size - the file's own, as every shipped archive has it -, the version,
// the count), then each file as ArchiveEntry keeps it.
export function writeArchive(archive: Archive): Buffer {
    const parts: Buffer[] = [Buffer.alloc(12)];
    let total = 12;
    for (const e of archive.entries) {
        const storedSize = e.compressedSize || e.size;
        if (e.stored.length !== storedSize) throw new Error(`archive: ${e.name}'s data isn't its stored size`);
        if (e.padding.length !== ((storedSize + 3) & ~3) - storedSize) throw new Error(`archive: ${e.name}'s padding`);
        if (e.nameField.length > 0xffff || e.nameField.indexOf(0) < 0)
            throw new Error(`archive: ${e.name}'s name field`);
        const header = Buffer.alloc(16);
        header.writeInt32LE(e.size, 0);
        header.writeInt32LE(e.compressedSize, 4);
        header.writeUInt16LE(e.nameField.length, 8);
        header.writeUInt16LE(e.useCount, 10);
        header.writeUInt32LE(e.checksum >>> 0, 12);
        parts.push(header, e.nameField, e.stored, e.padding);
        total += 16 + e.nameField.length + e.stored.length + e.padding.length;
    }
    parts[0]!.writeUInt32LE(total, 0);
    parts[0]!.writeUInt32LE(archive.version >>> 0, 4);
    parts[0]!.writeInt32LE(archive.entries.length, 8);
    return Buffer.concat(parts, total);
}

// A file's data, unpacked.
export function entryData(entry: ArchiveEntry): Buffer {
    return entry.compressedSize ? lzssDecode(entry.stored, entry.size) : Buffer.from(entry.stored);
}

// A new file for an archive: its name (as the game names it, "levels\\x\\x.scn.xbx"; the checksum counts "/" as "\")
// in a field of the name, a zero and zeros to 4 bytes (THUG2's archives' name sizes); its data LZSS-packed when that is
// smaller (`compress`, the default - as THUG2's archives store most files), else stored; zeros after it to 4 bytes.
export function makeEntry(name: string, data: Uint8Array, compress = true): ArchiveEntry {
    const nameBytes = Buffer.from(name, "latin1");
    const nameField = Buffer.alloc((nameBytes.length + 4) & ~3);
    nameBytes.copy(nameField);
    const packed = compress && data.length ? lzssEncode(data) : null;
    const usePacked = packed !== null && packed.length < data.length;
    const stored = usePacked ? packed : Buffer.from(data);
    return {
        name,
        size: data.length,
        compressedSize: usePacked ? stored.length : 0,
        useCount: 0,
        checksum: checksum(name),
        nameField,
        stored,
        padding: Buffer.alloc(((stored.length + 3) & ~3) - stored.length),
    };
}

// The index of the file `name` (any case, either slash) in `archive`, or -1.
export function entryIndex(archive: Archive, name: string): number {
    const key = checksum(name);
    const lower = name.toLowerCase().replaceAll("/", "\\");
    return archive.entries.findIndex((e) => e.checksum === key || e.name.toLowerCase().replaceAll("/", "\\") === lower);
}

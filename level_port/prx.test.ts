// NOT ORIGINAL - tests of level_port/prx.ts's writing side: LZSS packed as the game packs (lzssDecode reads every
// packing back), archives read and written back byte for byte, new files as THUG2's archives store them.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
    entryData,
    entryIndex,
    lzssDecode,
    lzssEncode,
    makeEntry,
    PRX_VERSION,
    readArchive,
    writeArchive,
} from "./prx.ts";
import { checksum } from "./qb.ts";

// A fixed pseudo-random sequence (no Math.random: the same bytes each run).
function noise(length: number, seed = 1): Buffer {
    const out = Buffer.alloc(length);
    let x = seed;
    for (let i = 0; i < length; i++) {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        out[i] = x >>> 24;
    }
    return out;
}

test("LZSS: every kind of input packs and unpacks to itself", () => {
    const inputs: Buffer[] = [
        Buffer.alloc(0),
        Buffer.from("a"),
        Buffer.from("abcabcabcabcabcabcabcabc"),
        Buffer.alloc(10000, 0x20), // (the window's own spaces: matches from the start)
        Buffer.alloc(70000, 7),
        noise(5000),
        Buffer.concat([noise(3000, 2), noise(3000, 2), Buffer.from("script x {\n}\n".repeat(400))]),
    ];
    for (const input of inputs) {
        const packed = lzssEncode(input);
        assert.deepEqual(lzssDecode(packed, input.length), input, `length ${input.length}`);
    }
    // (repetition packs small; noise costs a flag byte per 8 bytes at most)
    assert.ok(lzssEncode(Buffer.alloc(70000, 7)).length < 9000);
    const random = noise(8000, 3);
    assert.ok(lzssEncode(random).length <= random.length + Math.ceil(random.length / 8));
});

test("LZSS: the classic packing of a short run", () => {
    // four literals (flag bits 0-3), then the window's copy of them (position 0xFEE, 4 bytes)
    const packed = lzssEncode(Buffer.from([2, 0, 0, 0, 2, 0, 0, 0]));
    assert.equal(packed.toString("hex"), "0f02000000eef1");
});

test("an archive is written back byte for byte, its padding and name fields as they were", () => {
    const a = makeEntry("levels\\x\\x.qb", Buffer.from("hello hello hello hello hello"));
    const b = makeEntry("models/y/y.mdl", noise(37)); // (stored: noise doesn't pack smaller)
    // the game's own archives leave whatever was in the buffer in the padding: keep it
    a.nameField[a.nameField.length - 1] = 0x55;
    b.padding = Buffer.from([0xaa, 0xbb, 0xcc]);
    const bytes = writeArchive({ version: PRX_VERSION, entries: [a, b] });
    assert.equal(bytes.readUInt32LE(0), bytes.length);
    assert.equal(bytes.readUInt32LE(4), PRX_VERSION);
    assert.equal(bytes.readInt32LE(8), 2);
    const archive = readArchive(bytes);
    assert.deepEqual(writeArchive(archive), bytes);
    assert.deepEqual(entryData(archive.entries[0]!), Buffer.from("hello hello hello hello hello"));
    assert.deepEqual(entryData(archive.entries[1]!), noise(37));
    assert.equal(archive.entries[1]!.compressedSize, 0);
    assert.equal(entryIndex(archive, "MODELS\\Y\\Y.MDL"), 1);
    assert.equal(entryIndex(archive, "levels/x/x.qb"), 0);
    assert.equal(entryIndex(archive, "nothing"), -1);
});

test("a new file: the name zero-terminated to 4 bytes, the checksum with / as \\", () => {
    for (const [name, field] of [
        ["abc", 4],
        ["abcd", 8],
        ["a\\b\\c.qb", 12],
    ] as const) {
        const e = makeEntry(name, Buffer.from("x"));
        assert.equal(e.nameField.length, field, name);
        assert.equal(
            e.nameField.subarray(name.length).every((c) => c === 0),
            true,
        );
    }
    assert.equal(makeEntry("a/b.qb", Buffer.alloc(0)).checksum, checksum("A\\B.QB"));
    assert.equal(makeEntry("x", Buffer.alloc(100), false).compressedSize, 0);
    assert.ok(makeEntry("x", Buffer.alloc(100)).compressedSize > 0);
});

test("a damaged archive is refused", () => {
    const bytes = writeArchive({ version: PRX_VERSION, entries: [makeEntry("a", Buffer.from("data"))] });
    assert.throws(() => readArchive(bytes.subarray(0, bytes.length - 2)));
    assert.throws(() => readArchive(Buffer.concat([bytes, Buffer.alloc(4)])));
});

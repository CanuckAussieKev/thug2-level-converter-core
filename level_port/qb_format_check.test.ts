import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum, RANDOM_WEIGHTS } from "./qb.ts";
import { randomFit } from "./qb_format_check.ts";
import { Source, scriptsDefinedIn } from "./script_port.ts";

const u32 = (v: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    return b;
};
const name = (text: string): Buffer => Buffer.concat([Buffer.from([0x16]), u32(checksum(text))]);

// `script menu` with `Random(@ a @ b)`, then `script after`: the random's offsets (from the end of each offset) to its
// two branches - with or without THUG2's u16 weight per branch before the offsets.
function file(weights: boolean): Buffer {
    const branches = [
        Buffer.concat([name("Clap"), Buffer.from([0x01])]),
        Buffer.concat([name("Cheer"), Buffer.from([0x01])]),
    ];
    const head = 4 + (weights ? 4 : 0); // count, the weights
    const offsets: Buffer[] = [];
    // branch m starts after the offsets and the branches before it; its offset counts from the end of offset m
    let skip = 0;
    for (let m = 0; m < 2; m++) {
        offsets.push(u32(4 * (2 - m - 1) + skip));
        skip += branches[m]!.length;
    }
    const random = Buffer.concat([
        Buffer.from([0x2f]),
        u32(2),
        ...(weights ? [Buffer.from([1, 0, 1, 0])] : []),
        ...offsets,
    ]);
    assert.equal(random.length, 1 + head + 8);
    return Buffer.concat([
        Buffer.from([0x23]),
        name("menu"),
        Buffer.from([0x01]),
        random,
        ...branches,
        Buffer.from([0x24, 0x01, 0x23]),
        name("after"),
        Buffer.from([0x01, 0x24, 0x01, 0x00]),
    ]);
}

test("randomFit: a file fits the layout it was written in, not the other", () => {
    assert.deepEqual(randomFit(file(true), true), { fits: true, randoms: 1 });
    assert.equal(randomFit(file(true), false).fits, false);
    assert.deepEqual(randomFit(file(false), false), { fits: true, randoms: 1 });
    assert.equal(randomFit(file(false), true).fits, false);
});

test("scriptsDefinedIn reads each game's layout: THPS3 / THPS4 past a Random (round RNDTOK), THUG1's weighted", () => {
    const both = [checksum("menu"), checksum("after")];
    assert.equal(RANDOM_WEIGHTS.thps3, false);
    assert.equal(RANDOM_WEIGHTS.thps4, false);
    assert.deepEqual(scriptsDefinedIn(file(false), "thps4"), both);
    assert.deepEqual(scriptsDefinedIn(file(false), "thps3"), both);
    assert.deepEqual(scriptsDefinedIn(file(true), "thug1"), both);
    assert.deepEqual(scriptsDefinedIn(file(true), "thug2"), both);
});

test("scriptsDefinedIn, Source: a script held in a structure (a Create-a-Skater part's disqualify_script) is not the file's", () => {
    const data = Buffer.concat([
        name("parts"),
        Buffer.from([0x07, 0x05, 0x01, 0x03, 0x01, 0x23]),
        name("disqualify_script"),
        Buffer.from([0x01]),
        name("SetPart"),
        Buffer.from([0x01, 0x24, 0x01, 0x04, 0x01, 0x06, 0x01, 0x23]),
        name("menu"),
        Buffer.from([0x01, 0x24, 0x01, 0x00]),
    ]);
    for (const game of ["thps4", "thug2"] as const) assert.deepEqual(scriptsDefinedIn(data, game), [checksum("menu")]);
    assert.deepEqual([...new Source(data, "parts.qb").scripts.keys()], [checksum("menu")]);
});

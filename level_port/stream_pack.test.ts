// NOT ORIGINAL - tests of a converter's stream pack (level_port/stream_pack.ts): THUG2's pcm.wad / pcm.dat form.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { checksum } from "./qb.ts";
import { packStreams, streamsPlayed, writeStreamPack } from "./stream_pack.ts";

const bink = (n: number): Buffer => Buffer.concat([Buffer.from("BIKi", "latin1"), Buffer.alloc(n, 7)]);

test("packStreams: sorted by checksum, back to back, indexed as THUG2's pcm.dat", () => {
    const { wad, index } = packStreams([
        { checksum: 0x9905b2a1, data: bink(10) },
        { checksum: 0x00000010, data: bink(3) },
    ]);
    assert.equal(index.readUInt32LE(0), 2);
    assert.deepEqual(
        [0, 1].map((k) => [4, 8, 12].map((at) => index.readUInt32LE(at + 12 * k))),
        [
            [0x10, 0, 7],
            [0x9905b2a1, 7, 14],
        ],
    );
    assert.equal(wad.length, 21);
    assert.equal(wad.subarray(7, 11).toString("latin1"), "BIKi");
});

test("packStreams: a checksum twice, or a file that isn't Bink audio, is refused", () => {
    assert.throws(() =>
        packStreams([
            { checksum: 1, data: bink(1) },
            { checksum: 1, data: bink(2) },
        ]),
    );
    assert.throws(() => packStreams([{ checksum: 1, data: Buffer.from("RIFF0000") }]));
});

test("writeStreamPack: <staging>/streams/<game>/pcm.wad + pcm.dat; none: the old pack removed", () => {
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), "streams"));
    try {
        const folder = writeStreamPack(staging, "thps4", [{ checksum: 5, data: bink(2) }]);
        assert.equal(folder, path.join(staging, "streams", "thps4"));
        assert.ok(fs.existsSync(path.join(folder!, "pcm.wad")) && fs.existsSync(path.join(folder!, "pcm.dat")));
        assert.equal(writeStreamPack(staging, "thps4", []), null);
        assert.ok(!fs.existsSync(folder!));
    } finally {
        fs.rmSync(staging, { recursive: true, force: true });
    }
});

test("streamsPlayed: the stream names after Obj_PlayStream / PlayStream in compiled scripts (round NODROP)", () => {
    const word = (w: string): Buffer => {
        const b = Buffer.alloc(5);
        b[0] = 0x16;
        b.writeUInt32LE(checksum(w), 1);
        return b;
    };
    const code = Buffer.concat([
        word("Obj_PlayStream"),
        word("ParadeMusic"),
        Buffer.from([0x01]),
        word("PlayStream"),
        word("Announcer01"),
        word("vol"),
        Buffer.from([0x07, 0x01]),
        word("StopStream"),
        word("Other"),
        Buffer.from([0x01]),
    ]);
    assert.deepEqual([...streamsPlayed([code])].sort(), [checksum("ParadeMusic"), checksum("Announcer01")].sort());
});

// (round T3CHEATS3) THUG2-format code: names, `=`, line ends, a parameter, a random (weights, offsets, closing jumps)
const name = (w: string): Buffer => {
    const b = Buffer.alloc(5);
    b[0] = 0x16;
    b.writeUInt32LE(checksum(w), 1);
    return b;
};
const param = (w: string): Buffer => Buffer.concat([Buffer.from([0x2d]), name(w)]);
const EQ = Buffer.from([0x07]);
const EOL = Buffer.from([0x01]);
function random(branches: Buffer[]): Buffer {
    const n = branches.length;
    const head = Buffer.alloc(1 + 4 + 6 * n);
    head[0] = 0x2f;
    head.writeUInt32LE(n, 1);
    // (each branch + its closing jump 0x2E i32 - to past the last branch)
    const sizes = branches.map((b, k) => b.length + (k < n - 1 ? 5 : 0));
    let at = head.length; // a branch's start, from the random's start
    const parts: Buffer[] = [head];
    branches.forEach((_b, k) => {
        head.writeUInt16LE(1, 5 + 2 * k);
        const end = 5 + 2 * n + 4 * k + 4; // (the end of this offset word)
        head.writeInt32LE(at - end, 5 + 2 * n + 4 * k);
        at += sizes[k]!;
    });
    let pos = head.length;
    branches.forEach((b, k) => {
        parts.push(b);
        pos += b.length;
        if (k < n - 1) {
            const jump = Buffer.alloc(5);
            jump[0] = 0x2e;
            jump.writeInt32LE(at - (pos + 5), 1);
            parts.push(jump);
            pos += 5;
        }
    });
    return Buffer.concat(parts);
}

test("streamsPlayed: every random choice of a stream command (round T3CHEATS3)", () => {
    const code = Buffer.concat([
        name("PlayStream"),
        random([name("Foun_Booth_09"), name("Foun_Booth_11"), random([name("Inner_a"), name("Inner_b")])]),
        name("vol"),
        EQ,
        Buffer.from([0x17, 100, 0, 0, 0]),
        EOL,
        name("Obj_PlayStream"),
        name("Plain"),
        EOL,
    ]);
    assert.deepEqual(
        [...streamsPlayed([code])].sort(),
        ["Foun_Booth_09", "Foun_Booth_11", "Inner_a", "Inner_b", "Plain"].map(checksum).sort(),
    );
});

test("streamsPlayed: a parameter played - every value it is given, in calls and node arrays (round T3CHEATS3)", () => {
    // script: Obj_PlayStream <impvo> vol = 100 ; PlayStream <relay>
    const played = Buffer.concat([
        name("Obj_PlayStream"),
        param("impvo"),
        name("vol"),
        EQ,
        Buffer.from([0x17, 100, 0, 0, 0]),
        EOL,
        name("PlayStream"),
        param("relay"),
        EOL,
    ]);
    // a call: SomeScript impvo = Random(@ped_a @ped_b) relay = <other> ; a node: { impvo = ped_c other = ped_d }
    const call = Buffer.concat([
        name("SomeScript"),
        name("impvo"),
        EQ,
        random([name("ped_a"), name("ped_b")]),
        name("relay"),
        EQ,
        param("other"),
        EOL,
    ]);
    const node = Buffer.concat([
        Buffer.from([0x03]),
        name("impvo"),
        EQ,
        name("ped_c"),
        name("other"),
        EQ,
        name("ped_d"),
        Buffer.from([0x04]),
    ]);
    // (a key before the stream, `vol = 100` after it - parameters, not streams; nothing given an unplayed key)
    const keyed = Buffer.concat([name("PlayStream"), name("vol"), EQ, name("Loud"), name("Keyed"), EOL]);
    assert.deepEqual(
        [...streamsPlayed([played, call, node, keyed])].sort(),
        ["ped_a", "ped_b", "ped_c", "ped_d", "Keyed"].map(checksum).sort(),
    );
});

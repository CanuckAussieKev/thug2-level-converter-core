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

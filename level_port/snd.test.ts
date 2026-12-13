// NOT ORIGINAL - snd.ts: THUG2's .snd (4-bit IMA ADPCM in a RIFF WAVE) and the source games' wavs (round BATCH11: the
// tests of the four copies it replaces - THPS3's and THPS4's sounds, THAW's bouncy sounds, the THAW BMX's).

import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, encode, readSnd, readWav, writeSnd } from "./snd.ts";

function wav(
    samples: number[],
    opts: { channels?: number; rate?: number; loop?: boolean; bits?: 8 | 16 } = {},
): Buffer {
    const channels = opts.channels ?? 1;
    const bits = opts.bits ?? 16;
    const data = Buffer.alloc((samples.length * bits) >> 3);
    for (const [i, s] of samples.entries()) {
        if (bits === 16) data.writeInt16LE(s, i * 2);
        else data[i] = s;
    }
    const fmt = Buffer.alloc(16);
    fmt.writeUInt16LE(1, 0);
    fmt.writeUInt16LE(channels, 2);
    fmt.writeUInt32LE(opts.rate ?? 22050, 4);
    fmt.writeUInt32LE(((opts.rate ?? 22050) * bits * channels) >> 3, 8);
    fmt.writeUInt16LE((bits * channels) >> 3, 12);
    fmt.writeUInt16LE(bits, 14);
    const chunk = (id: string, body: Buffer): Buffer => {
        const head = Buffer.alloc(8);
        head.write(id, 0, "latin1");
        head.writeUInt32LE(body.length, 4);
        return Buffer.concat([head, body, Buffer.alloc(body.length & 1)]);
    };
    const parts = [chunk("fmt ", fmt), chunk("data", data)];
    if (opts.loop) {
        const smpl = Buffer.alloc(60);
        smpl.writeUInt32LE(1, 28);
        parts.push(chunk("smpl", smpl));
    }
    const body = Buffer.concat([Buffer.from("WAVE"), ...parts]);
    const head = Buffer.alloc(8);
    head.write("RIFF", 0, "latin1");
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
}

test("encode / decode: each nibble the nearest THUG2's decoder can give; a smooth signal is tracked", () => {
    const samples = Int16Array.from({ length: 4000 }, (_, i) => Math.round(8000 * Math.sin(i / 20)));
    const data = encode(samples);
    assert.equal(data.length, 2000);
    const back = decode(data, samples.length);
    // (the encoder follows the decoder's state: once the step size has grown from the decoder's start - 0 at step 0 -
    // it tracks the signal)
    let worst = 0;
    for (let i = 100; i < samples.length; i++) worst = Math.max(worst, Math.abs(back[i]! - samples[i]!));
    assert.ok(worst < 1500, `worst error ${worst}`);
    // an odd count: the last byte's high nibble unused
    assert.equal(encode(Int16Array.from([1, 2, 3])).length, 2);
});

test("the ADPCM is THUG2's decoder's: IMA tables, low nibble first, from 0 at step 0", () => {
    // (THUG2's decoder - the decomp's src/platform/platform_system.cpp decode_adpcm - written out here independently)
    const index = [-1, -1, -1, -1, 2, 4, 6, 8];
    const steps = [
        7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97,
        107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796,
        876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871,
        5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623,
        27086, 29794, 32767,
    ];
    const data = Buffer.from([0x17, 0xf3, 0x88, 0x7f, 0x00, 0x9c]);
    const count = data.length * 2;
    const ours = decode(data, count);
    let sample = 0;
    let step = 0;
    for (let i = 0; i < count; i++) {
        const nibble = i & 1 ? data[i >> 1]! >> 4 : data[i >> 1]! & 15;
        step = Math.min(88, Math.max(0, step + index[nibble & 7]!));
        const change = ((steps[step]! * (nibble & 7)) >> 2) + (steps[step]! >> 3);
        sample = Math.min(32767, Math.max(-32768, sample + (nibble >> 3 ? -change : change)));
        assert.equal(ours[i], sample, `sample ${i}`);
    }
});

test("writeSnd / readSnd: the RIFF as THUG2's loader reads it - rate, the decoded size, the loop, the ADPCM", () => {
    const samples = Int16Array.from({ length: 1001 }, (_, i) => (i * 37) % 2000);
    const snd = writeSnd(samples, 22050, true);
    assert.equal(snd.toString("latin1", 0, 4), "RIFF");
    assert.equal(snd.readUInt32LE(4), snd.length - 8);
    assert.equal(snd.readUInt32LE(28), samples.length * 2); // the decoded size where the bytes per second go
    const read = readSnd(snd);
    assert.equal(read.rate, 22050);
    assert.equal(read.decodedBytes, samples.length * 2);
    assert.ok(read.looping);
    assert.deepEqual(read.data, encode(samples));
    assert.ok(!readSnd(writeSnd(samples, 44100, false)).looping);
    assert.throws(() => readSnd(Buffer.from("nope, not a wave")), /not a RIFF/);
});

test("readWav: PCM 16 or 8 bits, channels mixed to one, the loop; anything else refused", () => {
    const w = readWav(wav([100, 300, -200, -400], { channels: 2, rate: 11025, loop: true }));
    assert.equal(w.rate, 11025);
    assert.deepEqual([...w.samples], [200, -300]);
    assert.ok(w.looping);
    const eight = readWav(wav([128, 255, 0], { bits: 8 }));
    assert.deepEqual([...eight.samples], [0, 127 << 8, -128 << 8]);
    assert.ok(!eight.looping);
    assert.throws(() => readWav(Buffer.from("nope")), /not a RIFF/);
    const adpcm = wav([1, 2]);
    adpcm.writeUInt16LE(2, 20); // (the fmt's format: not PCM)
    assert.throws(() => readWav(adpcm, "x"), /x: format 2/);
});

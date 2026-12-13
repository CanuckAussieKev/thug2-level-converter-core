// NOT ORIGINAL - THUG2's sound effect file (.snd) for the converters that bring another game's sounds (THPS3's and
// THPS4's LoadSound files, THAW's bouncy sounds, the content pipeline's THAW BMX). One copy for all of them (round
// BATCH11: it was in four places).
//
// THUG2 PC's sounds are data\sounds\<path>.snd: a RIFF WAVE whose "fmt " says PCM 16-bit mono at the sound's rate, with
// the decoded size in bytes where the bytes per second go, whose "data" is 4-bit IMA ADPCM (one channel, low nibble
// first, from 0 at step 0 - THUG2's decoder, the decomp's src/platform/platform_system.cpp decode_adpcm), and a "smpl"
// chunk with one loop over the whole sound for a looping one (src/engine/sound/sfx_voices.cpp read_in). A source
// game's wav (uncompressed PCM, any channels) is read with readWav: THUG2 reads one channel, a stereo file is mixed down.

// IMA ADPCM's tables, as THUG2's decoder has them.
const INDEX_STEPS = [-1, -1, -1, -1, 2, 4, 6, 8];
const STEPS = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107,
    118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
    1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
    6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
    32767,
];

// One step of THUG2's decoder: the next sample and step index after `nibble`.
function step(sample: number, index: number, nibble: number): [number, number] {
    const magnitude = nibble & 7;
    const next = Math.min(88, Math.max(0, index + INDEX_STEPS[magnitude]!));
    const size = STEPS[next]!;
    let change = ((size * magnitude) >> 2) + (size >> 3);
    if (nibble >> 3) change = -change;
    return [Math.min(32767, Math.max(-32768, sample + change)), next];
}

// THUG2's decoder: `count` samples of 4-bit ADPCM.
export function decode(data: Uint8Array, count: number): Int16Array {
    const out = new Int16Array(count);
    let sample = 0;
    let index = 0;
    for (let i = 0; i < count; i++) {
        const byte = data[i >> 1] ?? 0;
        [sample, index] = step(sample, index, i & 1 ? byte >> 4 : byte & 0xf);
        out[i] = sample;
    }
    return out;
}

// The samples as THUG2's 4-bit ADPCM: each nibble the one of the 16 whose decoded sample is nearest (the decoder's
// state followed exactly, so decode() gives back what was chosen).
export function encode(samples: Int16Array): Buffer {
    const out = Buffer.alloc((samples.length + 1) >> 1);
    let sample = 0;
    let index = 0;
    for (let i = 0; i < samples.length; i++) {
        let best = 0;
        let bestError = Infinity;
        let bestState: [number, number] = [0, 0];
        for (let nibble = 0; nibble < 16; nibble++) {
            const state = step(sample, index, nibble);
            const error = Math.abs(state[0] - samples[i]!);
            if (error < bestError) {
                bestError = error;
                best = nibble;
                bestState = state;
            }
        }
        [sample, index] = bestState;
        out[i >> 1] = (out[i >> 1] ?? 0) | (i & 1 ? best << 4 : best);
    }
    return out;
}

function chunk(id: string, data: Buffer): Buffer {
    const head = Buffer.alloc(8);
    head.write(id, 0, "latin1");
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]);
}

// A THUG2 .snd of the samples (one channel) at `rate`; `looping`: a "smpl" chunk with one loop over the whole sound.
export function writeSnd(samples: Int16Array, rate: number, looping: boolean): Buffer {
    const fmt = Buffer.alloc(16);
    fmt.writeUInt16LE(1, 0);
    fmt.writeUInt16LE(1, 2);
    fmt.writeUInt32LE(rate, 4);
    fmt.writeUInt32LE(samples.length * 2, 8);
    fmt.writeUInt16LE(2, 12);
    fmt.writeUInt16LE(16, 14);
    const chunks: Buffer[] = [chunk("fmt ", fmt), chunk("data", encode(samples))];
    if (looping) {
        const smpl = Buffer.alloc(36 + 24);
        smpl.writeUInt32LE(Math.round(1e9 / rate), 8); // sample period (ns)
        smpl.writeUInt32LE(60, 12); // MIDI unity note
        smpl.writeUInt32LE(1, 28); // one loop
        smpl.writeUInt32LE(0, 36 + 8); // its start
        smpl.writeUInt32LE(Math.max(0, samples.length - 1), 36 + 12); // its end
        chunks.push(chunk("smpl", smpl));
    }
    const body = Buffer.concat([Buffer.from("WAVE", "latin1"), ...chunks]);
    const head = Buffer.alloc(8);
    head.write("RIFF", 0, "latin1");
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
}

// What THUG2's loader reads of a .snd: its fmt's rate and decoded size, whether it loops, the ADPCM bytes.
export function readSnd(d: Buffer): { rate: number; decodedBytes: number; looping: boolean; data: Buffer } {
    if (d.toString("latin1", 0, 4) !== "RIFF" || d.toString("latin1", 8, 12) !== "WAVE")
        throw new Error("not a RIFF WAVE");
    let rate = 0;
    let decodedBytes = 0;
    let looping = false;
    let data = Buffer.alloc(0);
    for (let at = 12; at + 8 <= d.length; ) {
        const id = d.toString("latin1", at, at + 4);
        const size = d.readUInt32LE(at + 4);
        const body = d.subarray(at + 8, at + 8 + size);
        if (id === "fmt ") {
            rate = body.readUInt32LE(4);
            decodedBytes = body.readUInt32LE(8);
        } else if (id === "data") data = Buffer.from(body);
        else if (id === "smpl") looping = body.readUInt32LE(28) > 0;
        at += 8 + size + (size & 1);
    }
    return { rate, decodedBytes, looping, data };
}

export interface Wav {
    rate: number;
    samples: Int16Array; // one channel
    looping: boolean;
}

// A RIFF WAVE of uncompressed PCM (8 or 16 bits, any channels - mixed to one) read; anything else throws.
export function readWav(file: Buffer, name = "sound"): Wav {
    if (file.length < 12 || file.toString("latin1", 0, 4) !== "RIFF" || file.toString("latin1", 8, 12) !== "WAVE")
        throw new Error(`${name}: not a RIFF WAVE`);
    let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
    let data: Buffer | null = null;
    let looping = false;
    for (let at = 12; at + 8 <= file.length; ) {
        const id = file.toString("latin1", at, at + 4);
        const size = file.readUInt32LE(at + 4);
        const body = file.subarray(at + 8, Math.min(file.length, at + 8 + size));
        if (id === "fmt " && body.length >= 16)
            fmt = {
                format: body.readUInt16LE(0),
                channels: body.readUInt16LE(2),
                rate: body.readUInt32LE(4),
                bits: body.readUInt16LE(14),
            };
        else if (id === "data") data = body;
        else if (id === "smpl" && body.length >= 36) looping = body.readUInt32LE(28) > 0;
        at += 8 + size + (size & 1);
    }
    if (fmt === null || data === null) throw new Error(`${name}: no format or data`);
    if (fmt.format !== 1 || (fmt.bits !== 16 && fmt.bits !== 8) || fmt.channels < 1)
        throw new Error(`${name}: format ${fmt.format}, ${fmt.channels} channels, ${fmt.bits} bits`);
    const width = fmt.bits >> 3;
    const frames = Math.floor(data.length / (width * fmt.channels));
    const samples = new Int16Array(frames);
    for (let f = 0; f < frames; f++) {
        let sum = 0;
        for (let c = 0; c < fmt.channels; c++) {
            const at = (f * fmt.channels + c) * width;
            sum += width === 2 ? data.readInt16LE(at) : (data[at]! - 128) << 8;
        }
        samples[f] = Math.round(sum / fmt.channels);
    }
    return { rate: fmt.rate, samples, looping };
}

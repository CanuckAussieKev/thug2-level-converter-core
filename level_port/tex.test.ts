// NOT ORIGINAL - tex.ts: paletted textures made 32-bit (depalettise); swizzled 32-bit ones as rows (toThug2Textures, round CORE75).

import assert from "node:assert/strict";
import { test } from "node:test";
import { FormatError } from "./binio.ts";
import { depalettise, type TexFile, type Texture, toThug2Textures, unswizzleOrder } from "./tex.ts";

const paletted = (colours: number, indices: number[]): TexFile => {
    const palette = Buffer.alloc(colours * 4);
    for (let c = 0; c < colours; c++) palette.writeUInt32LE(0xff000000 + c, c * 4);
    return {
        version: 1,
        textures: [
            {
                checksum: 1,
                width: 2,
                height: 2,
                texelDepth: 8,
                paletteDepth: 32,
                dxt: 0,
                palette,
                levels: [Buffer.from(indices)],
            },
        ],
    };
};

test("a 256-colour palette and a 16-colour one both become 32-bit texels", () => {
    for (const colours of [256, 16]) {
        const tex = paletted(colours, [3, 0, 15, 7]);
        assert.equal(depalettise(tex), 1);
        const t = tex.textures[0]!;
        assert.equal(t.texelDepth, 32);
        assert.equal(t.palette.length, 0);
        const order = unswizzleOrder(2, 2);
        const want = order.map((i) => 0xff000000 + [3, 0, 15, 7][i]!);
        assert.deepEqual(
            [0, 1, 2, 3].map((k) => t.levels[0]!.readUInt32LE(k * 4)),
            want,
        );
    }
});

test("an index past a short palette, or a palette that isn't whole colours, is refused", () => {
    assert.throws(() => depalettise(paletted(16, [16, 0, 0, 0])), FormatError);
    const odd = paletted(16, [0, 0, 0, 0]);
    odd.textures[0]!.palette = Buffer.alloc(62);
    assert.throws(() => depalettise(odd), FormatError);
});

// A 4x2 texture's level whose texel at row y, column x holds the value 10 * y + x in every channel.
const rows = (w: number, h: number): number[] => {
    const out: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push(10 * y + x);
    return out;
};
const texels = (values: readonly number[], bytes: number): Buffer =>
    Buffer.from(values.flatMap((v) => Array<number>(bytes).fill(v)));

const texture = (over: Partial<Texture>): Texture => ({
    checksum: 0x1234,
    width: 4,
    height: 2,
    texelDepth: 32,
    paletteDepth: 32,
    dxt: 0,
    palette: Buffer.alloc(0),
    levels: [],
    ...over,
});

test("a 32-bit texture's swizzled levels become rows; DXT ones are kept", () => {
    // swizzled 4x2: x0 y0 x1 (y has one bit, x two) - stored index i holds texel (x, y) with i = x0 | y0 << 1 | x1 << 2
    const stored = [0, 1, 10, 11, 2, 3, 12, 13];
    const raw = texture({ levels: [texels(stored, 4), texels([0, 10], 4)] });
    const level1 = Buffer.from(raw.levels[1]!);
    const dxt = texture({ dxt: 1, levels: [Buffer.alloc(8)] });
    const file: TexFile = { version: 1, textures: [raw, dxt] };
    assert.deepEqual(toThug2Textures(file), [0, 1]);
    assert.deepEqual(raw.levels[0], texels(rows(4, 2), 4));
    // level 1 is 2x1: its two texels stay in order
    assert.deepEqual(raw.levels[1], level1);
    assert.deepEqual(dxt.levels[0], Buffer.alloc(8));
});

test("a paletted texture is unswizzled once (by depalettise), not twice", () => {
    const palette = Buffer.from(rows(4, 2).flatMap((v) => [v, v, v, 255]));
    // index n is palette colour n = the value of row-order texel n; stored swizzled
    const order = [0, 1, 4, 5, 2, 3, 6, 7];
    const paletted = texture({ texelDepth: 8, palette, levels: [Buffer.from(order)] });
    const file: TexFile = { version: 1, textures: [paletted] };
    assert.deepEqual(toThug2Textures(file), [1, 0]);
    assert.deepEqual(paletted.levels[0], Buffer.from(rows(4, 2).flatMap((v) => [v, v, v, 255])));
});

test("an uncompressed texture that isn't 32-bit (THPS4's loader takes none) is an error", () => {
    const file: TexFile = { version: 1, textures: [texture({ texelDepth: 16, levels: [Buffer.alloc(16)] })] };
    assert.throws(() => toThug2Textures(file), /16-bit/);
});

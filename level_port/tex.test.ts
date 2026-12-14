// NOT ORIGINAL - tex.ts: paletted textures made 32-bit (depalettise).

import assert from "node:assert/strict";
import { test } from "node:test";
import { FormatError } from "./binio.ts";
import { depalettise, type TexFile, unswizzleOrder } from "./tex.ts";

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

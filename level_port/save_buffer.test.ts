// NOT ORIGINAL (round SAVEIMPORT, moved to core in BATCH10) - the struct buffer the source games' saves are written in.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum as C } from "./qb.ts";
import { readStruct, SaveFormatError, type SaveStruct, type SaveValue, writeStruct } from "./save_buffer.ts";

const int = (v: number): SaveValue => ({ t: "int", v });
const name = (v: string): SaveValue => ({ t: "name", v: C(v) });
const struct = (s: SaveStruct): SaveValue => ({ t: "struct", v: s });

test("the struct buffer: written and read back, short names through the list", () => {
    const s: SaveStruct = [
        [C("a"), int(-5)],
        [C("b"), { t: "string", v: "text" }],
        [C("c"), struct([[0, name("Trick_Kickflip")]])],
        [C("d"), { t: "array", kind: 10, v: [struct([[C("x"), { t: "float", v: 1.5 }]])] }],
    ];
    const names = [C("b"), C("c")];
    const bytes = writeStruct(s, names);
    assert.equal(bytes[5]! & 0x80, 0x80, "a listed name is its index");
    assert.deepEqual(readStruct(bytes, names), s);
    assert.throws(() => readStruct(bytes, [C("b")]), SaveFormatError, "an index past the list");
    assert.throws(() => readStruct(bytes.subarray(0, bytes.length - 3), names), SaveFormatError, "cut short");
});

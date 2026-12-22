import assert from "node:assert/strict";
import { test } from "node:test";
import { pack } from "../lib/struct.ts";
import { checksum } from "./qb.ts";
import { strandedEquals, strandedIn } from "./qb_arguments.ts";

const N = 0x16; // name
const EQ = 0x07;
const INT = 0x17;
const EOL = 0x01;

test("strandedEquals: a `=` after a value (THPS4's emitter scripts' empty fields), not a key's", () => {
    // CreateParticleSystem name = X max = emitscript = texture = T
    assert.deepEqual(strandedEquals([N, N, EQ, N, N, EQ, N, EQ, N, EQ, N]), [7]);
    // ... fix = params = (the first is the one the parser sticks at)
    assert.deepEqual(strandedEquals([N, N, EQ, N, EQ, N, EQ]), [4]);
    // key = = value
    assert.deepEqual(strandedEquals([N, N, EQ, EQ, INT]), [3]);
    // fine: keys with values, flags, a trailing `key =` (nothing after: the key gets nothing), a comparison in parens
    assert.deepEqual(strandedEquals([N, N, EQ, INT, N, N, EQ, N]), []);
    assert.deepEqual(strandedEquals([N, N, EQ]), []);
    assert.deepEqual(strandedEquals([N, 0x0e, N, EQ, INT, 0x0f]), []);
    // `list[i] = value` (an element set) is the interpreter's
    assert.deepEqual(strandedEquals([N, 0x05, 0x2d, N, 0x06, EQ, 0x2d, N]), []);
    // in a structure: key / `=` / value across line ends is one argument (parse_structure skips them)...
    assert.deepEqual(strandedEquals([N, 0x03, N, EOL, EQ, INT, 0x04]), []);
    // ...and a `=` after a value is stranded there too
    assert.deepEqual(strandedEquals([N, 0x03, N, EQ, N, EQ, INT, 0x04]), [5]);
});

test("strandedIn: the statements of a .qb's scripts and data", () => {
    const nm = (w: string): Buffer => Buffer.concat([Buffer.from([N]), pack("<I", checksum(w))]);
    const data = Buffer.concat([
        Buffer.from([0x23]),
        nm("emitter_script"),
        Buffer.from([EOL]),
        nm("CreateParticleSystem"),
        nm("max"),
        Buffer.from([EQ]),
        nm("emitscript"),
        Buffer.from([EQ]),
        nm("texture"),
        Buffer.from([EQ]),
        nm("particle_test01"),
        Buffer.from([EOL]),
        nm("Wait"),
        Buffer.from([INT]),
        pack("<i", 1),
        Buffer.from([EOL, 0x24, EOL, 0x00]),
    ]);
    const found = strandedIn("x.qb", data, false);
    assert.equal(found.length, 1);
    assert.match(found[0]!.text, /= #[0-9a-f]+ =/);
});

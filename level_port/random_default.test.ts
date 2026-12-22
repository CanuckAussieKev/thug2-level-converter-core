// NOT ORIGINAL - (round SRCDEFS) a random in a script's default-parameters line is written in THUG2's layout (its
// weights), as a random anywhere else: THPS4's skutils ShatterAndDie has `... = Random(...)` there, and the
// translated script kept THPS4's unweighted token - THUG2's reader (and NeverScript) misread the rest of the script.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum, tokens } from "./qb.ts";
import { NONE, Source, Thug2, Translator } from "./script_port.ts";

const u32 = (v: number): Buffer => Buffer.from(Uint32Array.of(v >>> 0).buffer);
const name = (s: string): Buffer => Buffer.concat([Buffer.from([0x16]), u32(checksum(s))]);
const int = (v: number): Buffer => Buffer.concat([Buffer.from([0x17]), u32(v)]);

test("a default value's Random is re-encoded with THUG2's weights", () => {
    // script s <x>=Random(@1 @2) - THPS4's layout: 2F <count> <offsets> (no weights)
    const random = Buffer.concat([Buffer.from([0x2f]), u32(2), u32(4), u32(5)]);
    const code = Buffer.concat([
        Buffer.from([0x23]),
        name("s"),
        name("x"),
        Buffer.from([0x07]),
        random,
        int(1),
        int(2),
        Buffer.from([0x01, 0x24, 0x00]),
    ]);
    const source = new Source(code, "skutils.qb");
    const stub = {
        scripts: new Set<number>(),
        cfuncs: new Map(),
        members: new Map(),
        globals: new Map(),
        anims: new Set<number>(),
        scriptBody: () => undefined,
        scriptName: () => undefined,
        skatingStates: () => new Set<number>(),
        startScripts: new Set<number>(),
        startGlobals: new Set<number>(),
        startUpDefines: Thug2.prototype.startUpDefines,
    } as unknown as Thug2;
    const out = new Translator([source], stub, () => true, [], [], new Map(), { full: true }).run([
        [checksum("s"), NONE],
    ]);
    const bytes = out.get(checksum("s"));
    assert.ok(bytes !== undefined);
    // (read in THUG2's layout: the random, its two weights of 1, then the two choices)
    const toks = [...tokens(bytes, true)];
    const r = toks.find(([, t]) => t === 0x2f);
    assert.ok(r !== undefined);
    assert.equal(r[2].readUInt32LE(0), 2);
    assert.deepEqual([r[2].readUInt16LE(4), r[2].readUInt16LE(6)], [1, 1]);
    assert.deepEqual(
        toks.filter(([, t]) => t === 0x17).map(([, , p]) => p.readInt32LE(0)),
        [1, 2],
    );
});

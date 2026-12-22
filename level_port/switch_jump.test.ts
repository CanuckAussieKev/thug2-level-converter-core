// NOT ORIGINAL - (round WHOLEWORLD) a THUG2-format switch's case jumps keep their landing when the token they land on
// is left out. THPG's WORLD z_fdr_door_wait_move: the last case's only statement was left out - with its line end,
// the byte the case's jump lands on - and the jump, landing ON the next kept item (the endswitch), went one past it:
// the .qb's switch had a last case jumping past its endswitch, which the TypeScript translation refused.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum, tokens } from "./qb.ts";
import { NONE, Source, Thug2, Tok, Translator } from "./script_port.ts";

const u32 = (v: number): Buffer => Buffer.from(Uint32Array.of(v >>> 0).buffer);
const none = Buffer.alloc(0);
const name = (s: string, i: number): Tok => new Tok(0x16, u32(checksum(s)), i);
const int = (v: number, i: number): Tok => new Tok(0x17, u32(v), i);
const eol = (i: number): Tok => new Tok(0x01, none, i);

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

// The script as the converters hand it over (the source's own jumps: a case's jump one byte before the next case -
// adjust 1; the exits and the last case's jump, which lands on the one-byte line end before the endswitch - adjust 0).
function translated(kept: boolean): Buffer {
    const body: Tok[] = [
        eol(0),
        new Tok(0x3c, none, 1),
        new Tok(0x2d, none, 2),
        name("x", 3),
        eol(4),
        new Tok(0x3e, none, 5),
        new Tok(0x49, none, 6, [12], null, 1),
        int(1, 7),
        eol(8),
        name("Wait", 9),
        int(1, 10),
        eol(11),
        new Tok(0x3e, none, 12),
        new Tok(0x49, none, 13, [17], null, 0),
        int(2, 14),
        eol(15),
        // (a local's assignment stays; a command THUG2 lacks is left out, its line end with it)
        ...(kept
            ? [name("y", 16), new Tok(0x07, none, 16.1), int(0, 16.2), eol(17)]
            : [name("Kill_Everything_THUG2_Lacks", 16), eol(17)]),
        new Tok(0x3d, none, 18),
        eol(19),
    ];
    // (case 1 ends with its exit - to the endswitch)
    body.splice(12, 0, new Tok(0x49, none, 11.5, [18], null, 0));
    const source = new Source(Buffer.alloc(0), "s.qb");
    source.scripts.set(checksum("s"), body);
    const out = new Translator([source], stub, () => true, [], [], new Map(), { full: true }).run([
        [checksum("s"), NONE],
    ]);
    const bytes = out.get(checksum("s"));
    assert.ok(bytes !== undefined);
    return bytes;
}

// Where the last case's jump goes, and where the endswitch is (reader's convention: from the jump's field).
function lastCase(bytes: Buffer): { lands: number; endswitch: number } {
    const toks = [...tokens(bytes, true)];
    const cases = toks.filter(([, t]) => t === 0x3e);
    assert.equal(cases.length, 2);
    const [at] = cases[1]!;
    const field = at + 2;
    const end = toks.find(([, t]) => t === 0x3d);
    assert.ok(end !== undefined);
    return { lands: field + bytes.readUInt16LE(field), endswitch: end[0] };
}

test("the last case's jump lands on the endswitch with its statement kept", () => {
    const { lands, endswitch } = lastCase(translated(true));
    assert.equal(lands, endswitch);
});

test("... and with its statement - and the line end the jump lands on - left out", () => {
    const { lands, endswitch } = lastCase(translated(false));
    assert.equal(lands, endswitch);
});

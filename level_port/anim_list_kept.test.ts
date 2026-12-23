// NOT ORIGINAL - (round TWIN7, D-50) a `key=<the source game's anim list>` parameter: dropped by default (no port knows
// who runs the statement), kept where the port's animListKept says every runner plays the list's animations.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum } from "./qb.ts";
import { Source, Thug2, Tok, Translator } from "./script_port.ts";

const u32 = (v: number): Buffer => Buffer.from(Uint32Array.of(v >>> 0).buffer);
const nameTok = (s: string): Tok => new Tok(0x16, u32(checksum(s)), 0);
const equals = (): Tok => new Tok(0x07, Buffer.alloc(0), 0);

function translator(kept: boolean): Translator {
    const code = Buffer.concat([Buffer.from([0x23, 0x16]), u32(checksum("s")), Buffer.from([0x01, 0x24, 0x00])]);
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
    class Port extends Translator {
        override animListKept(): boolean {
            return kept;
        }
    }
    const tr = new Port([new Source(code, "level.qb")], stub, () => true, [], [], new Map(), { animCheck: true });
    tr.names.set(checksum("standing_anims"), "standing_anims"); // (the key is read by its text: "anim" in it)
    tr.globals.set(checksum("Tombstone_goal_wait"), []); // (the source game's list: THUG2 hasn't it)
    return tr;
}

test("a source anim list: dropped unless the port keeps it", () => {
    const statement = (): Tok[] => [
        nameTok("Ped_InitAI"),
        nameTok("standing_anims"),
        equals(),
        nameTok("Tombstone_goal_wait"),
        nameTok("Fall"),
    ];
    const names = (toks: Tok[]): (number | null)[] => toks.map((t) => t.name());
    assert.deepEqual(
        names(translator(false).checkedAnims(statement())),
        names([nameTok("Ped_InitAI"), nameTok("Fall")]),
    );
    assert.deepEqual(names(translator(true).checkedAnims(statement())), names(statement()));
});

// NOT ORIGINAL - (round PORTGAP) a call of a script the source game defines in a file the translator wasn't given is
// told apart from a THUG2 gap: "source script not read", not "not in THUG2" - so a converter whose sources miss a file
// (THAW's script port read four of its game's files) shows it in its report and the drop audit.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum } from "./qb.ts";
import { gameScriptFile, knowGameScripts, NONE, Source, Thug2, Translator } from "./script_port.ts";

const u32 = (v: number): Buffer => Buffer.from(Uint32Array.of(v >>> 0).buffer);
const name = (s: string): Buffer => Buffer.concat([Buffer.from([0x16]), u32(checksum(s))]);

test("a source script the translator wasn't given is 'source script not read'", () => {
    // script s: elsewhere_script / nowhere_command
    const code = Buffer.concat([
        Buffer.from([0x23]),
        name("s"),
        Buffer.from([0x01]),
        name("elsewhere_script"),
        Buffer.from([0x01]),
        name("nowhere_command"),
        Buffer.from([0x01, 0x24, 0x00]),
    ]);
    const source = new Source(code, "level");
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
    // (the game defines s and elsewhere_script - the latter in a file not given)
    knowGameScripts([checksum("s"), checksum("elsewhere_script")]);
    const names = new Map(["elsewhere_script", "nowhere_command"].map((n) => [checksum(n), n] as const));
    const tr = new Translator([source], stub, () => true, [], [], names, { full: true });
    tr.run([[checksum("s"), NONE]]);
    assert.equal(tr.leftOut.get("source script not read: elsewhere_script"), 1);
    assert.equal(tr.leftOut.get("not in THUG2: nowhere_command"), 1);
});

test("decidedIfsEmpty: a script whose decided ifs have nothing in either branch", async () => {
    const { decidedIfsEmpty, NEVER } = await import("./script_port.ts");
    const never = checksum(NEVER);
    const jump = Buffer.from([0x47, 0, 0]);
    const els = Buffer.from([0x48, 0, 0]);
    const marker = Buffer.concat([Buffer.from([0x39]), name("GotParam"), name(NEVER)]);
    const empty = Buffer.concat([jump, marker, Buffer.from([0x01]), els, Buffer.from([0x01, 0x28, 0x01])]);
    assert.equal(decidedIfsEmpty(empty, never), true);
    const kept = Buffer.concat([jump, marker, Buffer.from([0x01]), name("Wait"), Buffer.from([0x01, 0x28, 0x01])]);
    assert.equal(decidedIfsEmpty(kept, never), false);
    assert.equal(decidedIfsEmpty(Buffer.concat([name("Wait"), Buffer.from([0x01])]), never), false);
});

test("gameScriptFile: a level's translation brings from every file of the game's scripts but the skater's", () => {
    // level script s calls menu_script (gamemenu.qb) and trick_script (tricks.qb, a skater file)
    const level = new Source(
        Buffer.concat([
            Buffer.from([0x23]),
            name("s"),
            Buffer.from([0x01]),
            name("menu_script"),
            Buffer.from([0x01, 0x24, 0x00]),
        ]),
        "level",
    );
    const script = (n: string): Buffer =>
        Buffer.concat([
            Buffer.from([0x23]),
            name(n),
            Buffer.from([0x01]),
            name("Wait"),
            Buffer.from([0x01, 0x24, 0x00]),
        ]);
    const menu = new Source(script("menu_script"), "gamemenu.qb");
    const tricks = new Source(script("trick_script"), "tricks.qb");
    const stub = {
        scripts: new Set<number>(),
        cfuncs: new Map([[checksum("Wait"), "Wait"]]),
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
    const names = new Map(["s", "menu_script", "trick_script", "Wait"].map((n) => [checksum(n), n] as const));
    const tr = new Translator([level, menu, tricks], stub, gameScriptFile, [], [], names, { full: true });
    assert.equal(tr.canBring(checksum("menu_script")), true);
    assert.equal(tr.canBring(checksum("trick_script")), false);
    const out = tr.run([[checksum("s"), NONE]]);
    assert.ok(out.has(checksum("menu_script")));
    assert.equal([...tr.leftOut.keys()].filter((k) => k.includes("not brought")).length, 0);
});

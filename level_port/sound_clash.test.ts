// NOT ORIGINAL (round GLOBALSFX2) - sound_clash.ts: a source game's sound of a name THUG2 loads at start-up.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { checksum, QbFile } from "./qb.ts";
import {
    fileWords,
    renameCode,
    renameOutput,
    scriptsOf,
    soundParams,
    soundRefs,
    startupNames,
    type Word,
} from "./sound_clash.ts";

const num = (v: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    return b;
};
const n = (s: string): Word => ({ t: 0x16, p: num(checksum(s)) });
const op = (t: number): Word => ({ t, p: Buffer.alloc(0) });
const EQ = op(0x07);
const EOL = op(0x01);
const PARAM = op(0x2d);
const int = (v: number): Word => ({ t: 0x17, p: num(v) });
const str = (s: string): Word => ({ t: 0x1b, p: Buffer.from(`${s}\0`, "latin1") });
// `<name>`
const ref = (s: string): Word[] => [PARAM, n(s)];
const sc = (name: string, ...body: (Word | Word[])[]): [number, readonly Word[]] => [checksum(name), body.flat()];

test("startupNames: the names a start-up script loads, through the scripts it calls", () => {
    const bodies = new Map<number, readonly Word[]>([
        [checksum("Start"), [n("LoadSound"), str("Skater\\bail04"), EOL, n("More"), EOL]],
        [checksum("More"), [n("LoadSound"), str("Shared\\Goals\\GoalDone"), n("vol"), EQ, int(50), EOL]],
    ]);
    const names = startupNames((s) => bodies.get(s), "Start");
    assert.deepEqual([...names].sort(), [checksum("bail04"), checksum("GoalDone")].sort());
});

test("soundRefs: a sound command's names, a RANDOM's names, not <parameters> or keys' values", () => {
    const words: Word[] = [
        n("PlaySound"),
        n("GoalDone"),
        n("vol"),
        EQ,
        int(80),
        EOL,
        n("Obj_PlaySound"),
        op(0x2f),
        n("clap01"),
        op(0x2e),
        n("clap02"),
        EOL,
        n("PlaySound"),
        ...ref("Sound"),
        n("id"),
        EQ,
        n("Cash"),
        EOL,
        n("GotParam"),
        n("GoalDone"),
        EOL,
    ];
    const refs = soundRefs(words, new Map(), new Set());
    assert.deepEqual(
        refs.map((i) => words[i]!.p.readUInt32LE(0)),
        [checksum("GoalDone"), checksum("clap01"), checksum("clap02")],
    );
});

test("soundParams: a callee's own parameter - handed to a sound command, on to another script, set from another", () => {
    const scripts = [
        sc("Play", n("Obj_PlaySound"), ...ref("Sound"), EOL),
        sc("Pass", n("Play"), n("Sound"), EQ, ...ref("Name"), EOL), // Name is Pass's sound
        sc("Fwd", n("Spawn"), n("Play"), n("params"), EQ, op(0x2c), EOL), // everything Play takes
        sc("Set", n("Sound"), EQ, ...ref("Other"), EOL, n("Obj_PlaySound"), ...ref("Sound"), EOL), // Other too
    ];
    const params = soundParams(scripts);
    assert.ok(params.get(checksum("Play"))!.has(checksum("Sound")));
    assert.ok(params.get(checksum("Pass"))!.has(checksum("Name")));
    assert.ok(params.get(checksum("Fwd"))!.has(checksum("Sound")));
    assert.ok(params.get(checksum("Set"))!.has(checksum("Other")));
    assert.equal(params.get(checksum("Play"))!.has(checksum("id")), false);
});

test("soundRefs: a value given to the callee's sound parameter - in a statement or a struct - and no other", () => {
    const scripts = [sc("Play", n("Obj_PlaySound"), ...ref("Sound"), EOL)];
    const params = soundParams(scripts);
    const known = new Set(scripts.map(([k]) => k));
    const words: Word[] = [
        n("Play"),
        n("Sound"),
        EQ,
        n("GoalDone"),
        n("id"),
        EQ,
        n("GoalFail"),
        EOL,
        n("SpawnScript"),
        n("Play"),
        n("params"),
        EQ,
        op(0x03),
        n("Sound"),
        EQ,
        n("bail04"),
        EOL,
        op(0x04),
        EOL,
        n("create_panel_block"),
        n("id"),
        EQ,
        n("GoalDone"),
        EOL, // `id` of a script that plays nothing
    ];
    const refs = soundRefs(words, params, known).map((i) => words[i]!.p.readUInt32LE(0));
    assert.deepEqual(refs, [checksum("GoalDone"), checksum("bail04")]);
});

test("scriptsOf reads a file's scripts", () => {
    const words: Word[] = [op(0x23), n("A"), EOL, n("x"), EOL, op(0x24), op(0x23), n("B"), n("y"), op(0x24)];
    const found = scriptsOf(words);
    assert.deepEqual([...found.keys()], [checksum("A"), checksum("B")]);
    assert.equal(found.get(checksum("B"))!.length, 1);
});

// A .qb of one script: its tokens, a name entry per name, the closing 0x00.
function qbOf(script: string, body: Word[], names: string[]): Buffer {
    const out: Buffer[] = [Buffer.from([0x23]), num(checksum(script))];
    out.splice(1, 0, Buffer.from([0x16]));
    for (const w of body) out.push(Buffer.from([w.t]), w.p);
    out.push(Buffer.from([0x24]));
    for (const s of names) out.push(Buffer.from([0x2b]), num(checksum(s)), Buffer.from(`${s}\0`, "latin1"));
    out.push(Buffer.from([0x00]));
    return Buffer.concat(out);
}

test("renameOutput: a sound's name in a script is the new name, the file's size kept but for the name entry", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clash-"));
    try {
        const file = path.join(dir, "a.qb");
        const body = [n("PlaySound"), n("GoalDone"), EOL, n("GotParam"), n("GoalDone"), EOL];
        fs.writeFileSync(file, qbOf("S", body, ["PlaySound", "GoalDone", "S"]));
        const done = renameOutput([dir], new Map([[checksum("GoalDone"), "thps4_GoalDone"]]));
        assert.equal(done.refs, 1);
        const read = new QbFile(fs.readFileSync(file), file, true);
        assert.equal(read.names.get(checksum("thps4_GoalDone")), "thps4_GoalDone");
        const words = fileWords(fs.readFileSync(file))
            .words.filter((w) => w.t === 0x16)
            .map((w) => w.p.readUInt32LE(0));
        // the script's name, PlaySound <renamed>, GotParam <kept>
        assert.deepEqual(words, [
            checksum("S"),
            checksum("PlaySound"),
            checksum("thps4_GoalDone"),
            checksum("GotParam"),
            checksum("GoalDone"),
        ]);
        // again: nothing left to rename
        assert.equal(renameOutput([dir], new Map([[checksum("GoalDone"), "thps4_GoalDone"]])).refs, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// a script's code as THUG2 token bytes (what the pipeline holds a translated script as)
function code(words: Word[]): Buffer {
    return Buffer.concat(words.map((w) => Buffer.concat([Buffer.from([w.t]), w.p])));
}

test("renameCode: a script's code has its sound names rewritten in place and tells what it plays (round GLOBALSFX3)", () => {
    const body = code([n("PlaySound"), n("foleymove01"), EOL, n("Wait"), int(3), EOL, n("PlaySound"), n("Other"), EOL]);
    const got = renameCode(body, new Map([[checksum("foleymove01"), "thps4_foleymove01"]]), new Map(), new Set());
    assert.equal(got.refs, 1);
    assert.equal(got.code.length, body.length);
    assert.deepEqual([...got.played].sort(), [checksum("foleymove01"), checksum("Other")].sort());
    const again = renameCode(got.code, new Map(), new Map(), new Set());
    assert.deepEqual([...again.played].sort(), [checksum("thps4_foleymove01"), checksum("Other")].sort());
    assert.equal(renameCode(body, new Map(), new Map(), new Set()).refs, 0);
});

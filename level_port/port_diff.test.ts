import assert from "node:assert/strict";
import { test } from "node:test";
import { pack } from "../lib/struct.ts";
import * as portDiff from "./port_diff.ts";
import { checksum } from "./qb.ts";
import * as sp from "./script_port.ts";

const EOL = new sp.Tok(0x01, Buffer.alloc(0), 0);
const tok = (t: number): sp.Tok => new sp.Tok(t, Buffer.alloc(0), 0);
const name = (n: string): sp.Tok => sp.nameTok(checksum(n), 0);
const int = (v: number): sp.Tok => new sp.Tok(0x17, pack("<i", v), 0);
const WORDS = new Map(
    [
        "Wait",
        "frames",
        "Obj_SetException",
        "Ex",
        "SkaterInRadius",
        "Obj_SetObjectException",
        "ObjectInRadius",
        "Foo",
        "a",
        "b",
        "Playstream",
        "vol",
    ].map((w) => [checksum(w), w.toLowerCase()]),
);
const word = (n: number): string => WORDS.get(n) ?? n.toString(16);

test("statements: a structure over several lines, a random's choices one per line, a case's jump - one statement", () => {
    const body = [
        name("Foo"),
        tok(0x03),
        EOL,
        name("a"),
        tok(0x07),
        int(1),
        EOL,
        tok(0x04),
        EOL,
        name("Playstream"),
        tok(0x2f),
        EOL,
        name("a"),
        EOL,
        tok(0x2e),
        name("b"),
        EOL,
        tok(0x3e),
        tok(0x49),
        name("a"),
        EOL,
    ];
    assert.deepEqual(portDiff.statements(body, word), [
        ["foo", "{", "a", "=", "1", "}"],
        ["playstream", "random", "a", "jump", "b"],
        ["case", "a"],
    ]);
});

test("diff: a statement left out, one added, one written another way - each by its pattern", () => {
    assert.deepEqual(portDiff.diff([["foo"], ["wait", "2", "frames"]], [["wait", "2", "frames"]])[0]!.patterns, [
        "- foo",
    ]);
    assert.deepEqual(portDiff.diff([["wait", "2", "frames"]], [["a"], ["wait", "2", "frames"]])[0]!.patterns, ["+ a"]);
    // (a literal by its kind: the change, not the place's value)
    assert.deepEqual(
        portDiff.diff([["wait", "2", "frames"]], [["wait", "2", "frames", "vol", "=", "3"]])[0]!.patterns,
        ["~ wait:  => vol = <numbers>"],
    );
    assert.deepEqual(
        portDiff.diff(
            [["obj_setexception", "ex", "=", "skaterinradius"]],
            [["obj_setobjectexception", "ex", "=", "objectinradius"]],
        )[0]!.patterns,
        [
            "~ obj_setexception: obj_setexception => obj_setobjectexception",
            "~ obj_setexception: skaterinradius => objectinradius",
        ],
    );
});

const words = (...ws: string[]): sp.Tok[] => ws.map((w) => sp.nameTok(checksum(w), 0));

test("liveScripts: what the goals and the objects there at the start run, and what those make", () => {
    const start = new sp.Tok(0x1b, Buffer.from("TRG_Made\0", "latin1"), 0);
    const scripts = new Map<number, sp.Tok[]>([
        [checksum("Lvl_Goals"), words("Goal_Start")],
        [checksum("Goal_Start"), [start]],
        [checksum("MadeScript"), words("Deep")],
        [checksum("Deep"), []],
        [checksum("NeverAdded"), []],
        [checksum("WorldScript"), []],
    ]);
    const node = (
        name: string,
        script: string,
        atStart: boolean,
    ): Parameters<typeof portDiff.liveScripts>[2][number] => ({
        name,
        script: checksum(script),
        atStart,
    });
    const nodes = [
        node("trg_made01", "MadeScript", false),
        node("world", "WorldScript", true),
        node("cut", "NeverAdded", false),
    ];
    const live = portDiff.liveScripts([checksum("Lvl_Goals")], scripts, nodes);
    assert.deepEqual(
        [...scripts.keys()].filter((k) => !live.has(k)),
        [checksum("NeverAdded")],
    );
});

// NOT ORIGINAL - tests of proxim_cull.ts (no game data): scripts made of THUG2 tokens by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { isDrawnNode, type NodeView, readProxim, verdict } from "./proxim_cull.ts";
import * as qb from "./qb.ts";

const EOL = [0x01];
const name = (text: string): number[] => {
    const b = Buffer.alloc(5);
    b[0] = 0x16;
    b.writeUInt32LE(qb.checksum(text), 1);
    return [...b];
};
const IF = [0x47, 0, 0];
const ELSE = [0x48, 0, 0];
const ENDIF = [0x28];
// `<command> name=<target>`
const on = (command: string, target: string): number[] => [
    ...name(command),
    ...name("name"),
    0x07,
    ...name(target),
    ...EOL,
];
const script = (...lines: number[][]): Uint8Array => Uint8Array.from([...EOL, ...lines.flat()]);

const drawn = ["Bird01", "Bird02", "Static01", "Steps01", "Floor01"];
const view: NodeView = {
    byName: new Map<number, { drawn: boolean }>([
        ...drawn.map((n): [number, { drawn: boolean }] => [qb.checksum(n), { drawn: true }]),
        [qb.checksum("Sound01"), { drawn: false }],
    ]),
    names: [...drawn, "Sound01"].map(qb.checksum),
    text: (v) => [...drawn, "Sound01"].find((n) => qb.checksum(n) === v) ?? "",
};
const read = (code: Uint8Array, extra: [string, Uint8Array][] = []) =>
    verdict(
        readProxim(
            qb.checksum("Node"),
            new Map([[qb.checksum("Node"), code], ...extra.map(([k, v]) => [qb.checksum(k), v] as const)]),
            view,
            [],
        ),
    );

test("a node that creates its birds inside and kills them outside culls: shown inside", () => {
    const code = script(
        IF,
        name("Inside"),
        EOL,
        on("thps3_create_once", "Bird01"),
        ELSE,
        EOL,
        on("Kill", "Bird01"),
        ENDIF,
        EOL,
    );
    assert.deepEqual(read(code), { cull: "inside" });
});

test("a THPS4 framerate fighter (GotParam Inside hides the floor): shown outside", () => {
    const code = script(
        IF,
        name("GotParam"),
        name("Inside"),
        EOL,
        on("Invisible", "Floor01"),
        ELSE,
        EOL,
        on("Visible", "Floor01"),
        ENDIF,
        EOL,
    );
    assert.deepEqual(read(code), { cull: "outside" });
});

test("a swap (static escalator outside, moving steps inside) is kept", () => {
    const code = script(
        IF,
        name("Inside"),
        EOL,
        on("Kill", "Static01"),
        on("Create", "Steps01"),
        ELSE,
        EOL,
        on("Create", "Static01"),
        on("Kill", "Steps01"),
        ENDIF,
        EOL,
    );
    assert.deepEqual(read(code), { kept: "swap" });
});

test("sounds only (a ghost without a model) are kept: nothing drawn is taken away", () => {
    const code = script(IF, name("Inside"), EOL, on("Create", "Sound01"), ELSE, EOL, on("Kill", "Sound01"), ENDIF, EOL);
    assert.deepEqual(read(code), { kept: "nothing taken away" });
});

test("a side that does more (a sound played) is kept", () => {
    const code = script(
        IF,
        name("Inside"),
        EOL,
        on("Create", "Bird01"),
        name("PlaySound"),
        name("Bird01"),
        EOL,
        ELSE,
        EOL,
        on("Kill", "Bird01"),
        ENDIF,
        EOL,
    );
    assert.deepEqual(read(code), { kept: "does more" });
});

test("a ped told to go outside (its own script kills it) culls; the side test followed into a called script", () => {
    const called = script(
        IF,
        name("Inside"),
        EOL,
        on("Create", "Bird02"),
        ELSE,
        EOL,
        on("SendException", "Bird02"),
        ENDIF,
        EOL,
    );
    const code = script(name("Called"), EOL);
    assert.deepEqual(read(code, [["Called", called]]), { cull: "inside" });
});

test("no camera branch: kept", () => {
    assert.deepEqual(read(script(on("Kill", "Bird01"))), { kept: "no camera branch" });
});

test("isDrawnNode: a ghost game object is not drawn, a ped and level geometry are", () => {
    const names = new Map<number, string>(
        ["Class", "Type", "GameObject", "Ghost", "Pedestrian", "LevelGeometry", "model"].map((t) => [
            qb.checksum(t),
            t,
        ]),
    );
    const node = (...entries: qb.Entry[]) => new qb.Struct(entries);
    const k = (t: string) => new qb.Name(qb.checksum(t));
    assert.equal(
        isDrawnNode(node([k("Class"), k("GameObject")], [k("Type"), k("Ghost")], [k("model"), "none"]), names),
        false,
    );
    assert.equal(isDrawnNode(node([k("Class"), k("Pedestrian")]), names), true);
    assert.equal(isDrawnNode(node([k("Class"), k("LevelGeometry")]), names), true);
});

test("isDrawnNode: a ghost that runs a script is a host (round NOHIDESND), a ghost that is only a model is drawn", () => {
    const names = new Map<number, string>(
        ["Class", "Type", "GameObject", "Ghost", "TriggerScript", "model", "Soundscript"].map((t) => [
            qb.checksum(t),
            t,
        ]),
    );
    const node = (...entries: qb.Entry[]) => new qb.Struct(entries);
    const k = (t: string) => new qb.Name(qb.checksum(t));
    const marker = "thps4\\stat_point\\thps4_stat_point.mdl";
    const host = node(
        [k("Class"), k("GameObject")],
        [k("Type"), k("Ghost")],
        [k("model"), marker],
        [k("TriggerScript"), k("Soundscript")],
    );
    assert.equal(isDrawnNode(host, names), false);
    assert.equal(
        isDrawnNode(node([k("Class"), k("GameObject")], [k("Type"), k("Ghost")], [k("model"), marker]), names),
        true,
    );
    // (not a ghost: a game object with a model and a script is drawn)
    assert.equal(
        isDrawnNode(
            node([k("Class"), k("GameObject")], [k("model"), marker], [k("TriggerScript"), k("Soundscript")]),
            names,
        ),
        true,
    );
});

test("a multiplayer branch is read as one player's game takes it (Airport's baggage)", () => {
    const code = script(
        IF,
        name("Inside"),
        EOL,
        IF,
        name("InMultiplayerGame"),
        EOL,
        on("Kill", "Static01"),
        ELSE,
        EOL,
        on("Create", "Steps01"),
        ENDIF,
        EOL,
        ELSE,
        EOL,
        IF,
        name("InMultiplayerGame"),
        EOL,
        on("Kill", "Static01"),
        ELSE,
        EOL,
        on("Kill", "Steps01"),
        ENDIF,
        EOL,
        ENDIF,
        EOL,
    );
    assert.deepEqual(read(code), { cull: "inside" });
});

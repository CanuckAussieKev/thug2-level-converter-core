// NOT ORIGINAL - tests for anim_audit.ts (node --test).

import assert from "node:assert/strict";
import { test } from "node:test";
import { clipsOf, lostClips, notInSet, notLoaded, startable } from "./anim_audit.ts";
import { checksum, Name, type QbValue, Struct } from "./qb.ts";
import { Source, Tok } from "./script_port.ts";

const names = new Map<number, string>();
const id = (text: string): number => {
    names.set(checksum(text), text);
    return checksum(text);
};
const nm = (text: string): Name => new Name(id(text));
const NAME = 0x16;
const EQUALS = 0x07;
// A script body: names, "=" and "\n"; "<x>" a parameter.
const body = (text: string): Tok[] =>
    text
        .split(/ +/)
        .flatMap((w) => (w.startsWith("<") ? ["<", w.slice(1, -1)] : [w]))
        .map((w, i) => {
            if (w === "\n") return new Tok(0x01, Buffer.alloc(0), i);
            if (w === "=") return new Tok(EQUALS, Buffer.alloc(0), i);
            if (w === "<") return new Tok(0x2d, Buffer.alloc(0), i);
            const p = Buffer.alloc(4);
            p.writeUInt32LE(id(w));
            return new Tok(NAME, p, i);
        });
const file = (label: string, scripts: Record<string, string>, nodes: Struct[] = []): Source => {
    const s = new Source(Buffer.from([0x00]), label);
    for (const [k, v] of Object.entries(scripts)) s.scripts.set(id(k), body(v));
    if (nodes.length) s.globals.set(id("NodeArray"), nodes);
    for (const [k, v] of names) s.names.set(k, v);
    return s;
};
const node = (cls: string, name: string, script: string, ...flags: string[]): Struct =>
    new Struct([
        [nm("Class"), nm(cls)],
        [nm("Name"), nm(name)],
        [nm("TriggerScript"), nm(script)],
        ...flags.map((f): [null, QbValue] => [null, nm(f)]),
    ]);

test("clipsOf: each animation command's clips, a parameter's as <name>, other commands' Anim not", () => {
    const clips = clipsOf(
        body("Obj_PlayAnim Anim = Walk cycle \n Obj_CycleAnim Anim = <Idle> \n Other Anim = No"),
        (n) => names.get(n)!,
    );
    assert.deepEqual(
        [...clips],
        [
            ["walk", 1],
            ["<idle>", 1],
        ],
    );
});

test("lostClips: a clip the port's script plays less; a career's script counts whether or not a file starts it", () => {
    const source = [file("lev.qb", { Ped_Walk: "Obj_PlayAnim Anim = Walk \n Obj_PlayAnim Anim = Sit" })];
    const nodes = [node("Pedestrian", "Ped1", "Ped_Walk", "CreatedAtStart")];
    const port = file("lev.qb", { Ped_Walk: "Obj_PlayAnim Anim = Walk" }, nodes);
    assert.deepEqual(
        lostClips(source, [], [port]).map((f) => [f.kind, f.script, f.clip]),
        [["lost clip", "Ped_Walk", "sit"]],
    );
    const unstarted = file("lev_career.qb", { Ped_Walk: "Obj_PlayAnim Anim = Walk" });
    assert.equal(lostClips(source, [], [unstarted]).length, 0); // (free skate: nothing makes it run)
    assert.equal(lostClips(source, [], [unstarted], [], new Set([port])).length, 1);
});

test("startable: an object no script makes starts nothing; one a started script creates does", () => {
    const nodes = [node("Pedestrian", "Ped1", "A"), node("Pedestrian", "Ped2", "B", "CreatedAtStart")];
    const apart = startable([file("a.qb", { A: "Wait", B: "Wait" }, nodes)]);
    assert.deepEqual([apart.has(id("A")), apart.has(id("B"))], [false, true]);
    assert.equal(startable([file("a.qb", { A: "Wait", B: "Create name = Ped1" }, nodes)]).has(id("A")), true);
});

test("notLoaded: a clip no animation set loads", () => {
    const nodes = [node("Pedestrian", "Ped1", "A", "CreatedAtStart")];
    const port = file("a.qb", { A: "Obj_PlayAnim Anim = Lie", set: "LoadAnim descChecksum = Walk" }, nodes);
    assert.deepEqual(
        notLoaded([port], new Set()).map((f) => f.clip),
        ["lie"],
    );
    assert.equal(notLoaded([port], new Set([id("Lie")])).length, 0);
});

test("notInSet: a clip another set loads, in a script THUG2 kept, for the object that calls it", () => {
    const ped = node("Pedestrian", "Ped1", "A", "CreatedAtStart");
    ped.entries.push([nm("AnimName"), nm("men")]);
    const port = file(
        "a.qb",
        { A: "Shared_Idle", men: "LoadAnim descChecksum = Walk", women: "LoadAnim descChecksum = Lie" },
        [ped],
    );
    const shared = body("Obj_PlayAnim Anim = Walk \n Obj_PlayAnim Anim = Lie");
    const thug2 = {
        scriptBody: (n: number) => (n === id("Shared_Idle") ? shared : undefined),
        scriptName: (n: number) => names.get(n),
        animLoads: new Map<number, Set<number>>(),
    };
    assert.deepEqual(
        notInSet([port], thug2).map((f) => [f.script, f.clip, f.detail]),
        [["Shared_Idle", "lie", "Ped1"]],
    );
});

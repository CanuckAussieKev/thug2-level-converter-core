// NOT ORIGINAL - tests of THPS3's BouncyObj_Go as THUG2's rigid body velocity (bouncy_object.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { pack } from "../lib/struct.ts";
import { bouncyGo, rewriteBouncyObjects } from "./bouncy_object.ts";
import { checksum } from "./qb.ts";
import { type Source, Tok } from "./script_port.ts";

const name = (n: string): Tok => new Tok(0x16, pack("<I", checksum(n)), 0);
const vector = (x: number, y: number, z: number): Tok => new Tok(0x1e, pack("<fff", x, y, z), 0);
const floats = (t: Tok): number[] => [t.p.readFloatLE(0), t.p.readFloatLE(4), t.p.readFloatLE(8)];

test("BouncyObj_Go <vector>: RigidBody_SetVelocities vel=<vector>", () => {
    const out = bouncyGo([name("BouncyObj_Go"), vector(5, -10, 20), new Tok(0x01, Buffer.alloc(0), 0)])!;
    assert.equal(out[0]!.name(), checksum("RigidBody_SetVelocities"));
    assert.equal(out[1]!.name(), checksum("vel"));
    assert.equal(out[2]!.t, 0x07);
    assert.deepEqual(floats(out[3]!), [5, -10, 20]);
    assert.equal(out[4]!.t, 0x01);
});

test("BouncyObj_Go with FLAG_MAX_COORDS: the vector from Max's axes (THPS3.exe 0x0040FD30: -x, -z, y)", () => {
    const out = bouncyGo([name("BouncyObj_Go"), vector(1, 2, 3), name("FLAG_MAX_COORDS")])!;
    assert.deepEqual(floats(out[3]!), [-1, -3, 2]);
});

test("BouncyObj_Go with a parameter THPS3's Go doesn't read: not rewritten", () => {
    assert.equal(bouncyGo([name("BouncyObj_Go"), vector(1, 2, 3), name("Something")]), null);
});

test("rewriteBouncyObjects: a command asked of an object, and the player's collision with one (round GOALSWEEP)", () => {
    const eol = new Tok(0x01, Buffer.alloc(0), 0);
    const body = [
        ...[name("Hat"), new Tok(0x42, Buffer.alloc(0), 0), name("BouncyObj_Go"), vector(1, 2, 3), eol],
        ...[name("BouncyObj_PlayerCollisionOff"), eol],
    ];
    const source = { names: new Map(), scripts: new Map([[1, body]]), globals: new Map() } as unknown as Source;
    const [out, count] = rewriteBouncyObjects([source]);
    assert.equal(count, 2);
    const names = out[0]!.scripts.get(1)!.flatMap((t) => t.name() ?? []);
    assert.deepEqual(
        names,
        ["Hat", "RigidBody_SetVelocities", "vel", "RigidBody_DisablePlayerCollision"].map(checksum),
    );
});

// The bouncy objects' own script commands of THPS3 and THPS4 in THUG2's terms (a statement rewrite of the source's
// scripts before script_port's Translator reads them: it checks a statement by the command it was given).
//
// Both engines' bouncy object (THPS3.exe 0x00483230, THPS4.exe 0x00496D90) has three member functions:
//   BouncyObj_Go <vector> [FLAG_MAX_COORDS]   the object sets off: the unnamed vector (default (0,0,0); with
//       FLAG_MAX_COORDS turned from 3ds Max's axes: x = -x, y = -z, z = y - THPS3.exe 0x0040FD30, THPS4.exe 0x00405320)
//       is its velocity, world space, inches per second (its update takes gravity off the vertical one), with a bounce
//       sound by its speed, the state "bouncing" and its `Bounce` exception (0x7DC30BA6). Its spin it picks at random
//       on the first frame of a bounce.
//   BouncyObj_PlayerCollisionOff / BouncyObj_PlayerCollisionOn   the skater passes through it / hits it again (a flag
//       bit of the object).
//
// The converters make the games' bouncy objects THUG2 rigid bodies (a LevelObject with the Bouncy flag), which have the
// same three: RigidBody_SetVelocities (0x0042DEB0: the body's velocity, world space, per second; wakes it),
// RigidBody_DisablePlayerCollision and RigidBody_EnablePlayerCollision. THUG2's body takes its spin from its contacts
// (the rigid body replaces the bouncy object: the random spin, bounce sound and Bounce exception are the rigid body's
// own - docs/level-port-compromises.md).
// (round TWINTH27: the THPS3 converter no longer rewrites them - the decomp's engine has THPS3's bouncy object,
// src/game/world/bouncy_object.h, and its three members: added_members.ts. THPS4's still come here.)
// THPS3: 194 statements, all Go - the debris of Suburbia's fence, pumpkins and flying boards, Canada's snowballs and totem
// head, Rio's fence, Cruise Ship's props, cakes, pillars and archway. THPS4 (round GOALSWEEP: they were left out): 5 Go -
// the bobbies' hats in London, Alcatraz's and the Junkyard's cans - and the Junkyard's 14 stacked cans' PlayerCollisionOff.

import { pack } from "../lib/struct.ts";
import { checksum } from "./qb.ts";
import type * as scriptPort from "./script_port.ts";
import { Tok } from "./script_port.ts";
import { rewriteSources } from "./source_rewrites.ts";

const BOUNCY_GO = checksum("BouncyObj_Go");
const SET_VELOCITIES = checksum("RigidBody_SetVelocities");
const VEL = checksum("vel");
const FLAG_MAX_COORDS = checksum("FLAG_MAX_COORDS");
const VECTOR = 0x1e;
const EOL = [0x01, 0x02];

// THUG2's statement for `BouncyObj_Go ...` (its tokens); null (left out) when it has no plain vector.
export function bouncyGo(toks: Tok[]): Tok[] | null {
    const head = toks[0]!;
    const at = head.i;
    let vector: [number, number, number] = [0, 0, 0];
    let max = false;
    const tail: Tok[] = [];
    for (const t of toks.slice(1)) {
        if (t.t === VECTOR && t.p.length >= 12) vector = [t.p.readFloatLE(0), t.p.readFloatLE(4), t.p.readFloatLE(8)];
        else if (t.t === 0x16 && t.name() === FLAG_MAX_COORDS) max = true;
        else if (EOL.includes(t.t)) tail.push(t);
        else return null; // (anything else - a parameter Go doesn't read: no script of theirs passes one)
    }
    const [x, y, z] = vector;
    const vel = max ? [-x, -z, y] : [x, y, z];
    return [
        new Tok(0x16, pack("<I", SET_VELOCITIES), at),
        new Tok(0x16, pack("<I", VEL), at),
        new Tok(0x07, Buffer.alloc(0), at),
        new Tok(VECTOR, pack("<fff", vel[0]! + 0, vel[1]! + 0, vel[2]! + 0), at),
        ...tail,
    ];
}

const BODY_COMMANDS = [
    "RigidBody_SetVelocities",
    "RigidBody_DisablePlayerCollision",
    "RigidBody_EnablePlayerCollision",
    "vel",
];
const PLAYER_COLLISION = new Map([
    [checksum("BouncyObj_PlayerCollisionOff"), checksum("RigidBody_DisablePlayerCollision")],
    [checksum("BouncyObj_PlayerCollisionOn"), checksum("RigidBody_EnablePlayerCollision")],
]);

function renamed(toks: Tok[]): Tok[] {
    const head = toks[0]!;
    return [new Tok(0x16, pack("<I", PLAYER_COLLISION.get(head.name()!)!), head.i), ...toks.slice(1)];
}

// `sources` with every bouncy object's command rewritten - before translation, so the translator checks THUG2's command
// (its rigid-body members: run only by the converted bouncy objects, BOUNCY context). Returns the sources and the count
// rewritten.
export function rewriteBouncyObjects(sources: readonly scriptPort.Source[]): [scriptPort.Source[], number] {
    const [out, counts] = rewriteSources(
        sources,
        new Map([[BOUNCY_GO, bouncyGo], ...[...PLAYER_COLLISION.keys()].map((k) => [k, renamed] as const)]),
    );
    for (const s of out) if (!sources.includes(s)) for (const n of BODY_COMMANDS) s.names.set(checksum(n), n);
    return [out, [...counts.values()].reduce((a, b) => a + b, 0)];
}

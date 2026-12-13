// NOT ORIGINAL (round BATCH10) - script_effects.ts: scripts that change only what is seen and heard.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum, type QbFile, type Statement } from "./qb.ts";
import { nonPhysicalScripts } from "./script_effects.ts";

const nm = (text: string): [number, Buffer] => [0x16, Buffer.from(Uint32Array.of(checksum(text)).buffer)];
const file = (scripts: Record<string, Statement[]>): QbFile =>
    ({ scripts: new Map(Object.entries(scripts).map(([k, v]) => [checksum(k), v])) }) as unknown as QbFile;

test("nonPhysicalScripts: sounds, particles and drawing only - through calls; any other command is physical", () => {
    const q = file({
        hide_particles: [
            [nm("SetParticleSysVisibility"), nm("name"), [0x07, Buffer.alloc(0)], nm("Steam")],
            [nm("hide_more")],
        ],
        hide_more: [[nm("Invisible"), nm("name"), [0x07, Buffer.alloc(0)], nm("Flash")]],
        crowd: [
            [nm("Obj_SetException"), nm("Ex"), [0x07, Buffer.alloc(0)], nm("cheer")],
            [nm("wait"), nm("seconds")],
        ],
        cheer: [[nm("Obj_PlaySound"), nm("Cheer")]],
        press: [
            [nm("Obj_MoveToNode"), nm("Down")],
            [nm("Obj_PlaySound"), nm("Clank")],
        ],
        calls_press: [[nm("SpawnScript"), nm("press")]],
        unknown: [[nm("SomethingNew")]],
    });
    const out = nonPhysicalScripts([q]);
    for (const s of ["hide_particles", "hide_more", "crowd", "cheer"]) assert.ok(out.has(checksum(s)), s);
    for (const s of ["press", "calls_press", "unknown"]) assert.ok(!out.has(checksum(s)), s);
});

// NOT ORIGINAL (round BATCH10) - which scripts change only what is seen and heard: no collision, no object a skater
// meets, no skater, no goal or game state. A script is one when every command it runs is in NON_PHYSICAL_COMMANDS and
// every script it names (a call, a SpawnScript / Goto / exception's script) is one too; any other command - one not
// known here included - makes it physical. Visible / Invisible are THUG2's: drawn or not, the collision stays (the ports
// run on THUG2's engine). Used to judge what an edit to a node changes (a node made at the start runs its
// TriggerScript): Skater Island's SI_ParticlesOff, whose script hides the level's particle systems, changes nothing a
// skater can touch; Foundry's presses, which move, do.

import { checksum, type QbFile, type Statement } from "./qb.ts";

// The commands that change only what is drawn or heard, or only the running script's own flow and waits.
export const NON_PHYSICAL_COMMANDS: ReadonlySet<number> = new Set(
    [
        // drawn or not, particles
        "Visible",
        "Invisible",
        "SetParticleSysVisibility",
        // sounds and streams
        "PlaySound",
        "Obj_PlaySound",
        "StopSound",
        "Obj_StopSound",
        "SetSoundParams",
        "PlayStream",
        "Obj_PlayStream",
        "StopStream",
        "Obj_StopStream",
        // waits, the script's own exceptions, radii and flags (what it reacts to: the scripts they name are judged)
        "wait",
        "WaitOneGameFrame",
        "Obj_SetException",
        "Obj_ClearException",
        "Obj_ClearExceptions",
        "Obj_SetInnerRadius",
        "Obj_SetOuterRadius",
        "Obj_SetFlag",
        "Obj_ClearFlag",
        // going to another script (judged by its own commands)
        "Goto",
        "GotoPreserveParams",
        "JumpToScript",
        "SpawnScript",
        "printf",
    ].map(checksum),
);

const nameOf = (payload: Buffer): number => payload.readUInt32LE(0);

// The scripts of `qbs` (the first of a name) that change only what is seen and heard.
export function nonPhysicalScripts(qbs: readonly QbFile[]): Set<number> {
    const scripts = new Map<number, Statement[]>();
    for (const q of qbs) for (const [k, v] of q.scripts) if (!scripts.has(k)) scripts.set(k, v);
    const physical = new Set<number>();
    const calls = new Map<number, Set<number>>(); // script -> the scripts it names
    for (const [name, lines] of scripts) {
        const named = new Set<number>();
        for (const line of lines) {
            for (const [t, p] of line) if (t === 0x16 && p.length === 4 && scripts.has(nameOf(p))) named.add(nameOf(p));
            const [t0, p0] = line[0] ?? [0, Buffer.alloc(0)];
            if (line[1]?.[0] === 0x07) continue; // (`key = value`: a parameter line, not a command)
            if (t0 === 0x2d) physical.add(name); // (`<script>`: run by a parameter - not known here)
            if (t0 !== 0x16) continue; // (flow: if / else / begin / repeat / return... - their commands are queries)
            const head = nameOf(p0);
            if (!scripts.has(head) && !NON_PHYSICAL_COMMANDS.has(head)) physical.add(name);
        }
        calls.set(name, named);
    }
    for (let changed = true; changed; ) {
        changed = false;
        for (const [name, named] of calls) {
            if (physical.has(name)) continue;
            if ([...named].some((n) => physical.has(n))) {
                physical.add(name);
                changed = true;
            }
        }
    }
    return new Set([...scripts.keys()].filter((n) => !physical.has(n)));
}

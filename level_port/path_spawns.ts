// NOT ORIGINAL - the scripts a path's waypoints spawn on the objects that arrive at them (round FIX2, R5).
//
// THUG2's engine: when an object that follows a path reaches a node, KinematicsModule::arrive_at_node (0x00424020,
// src/engine/objects/motion_update.cpp:253-270) reads the node's `SpawnObjScript` (and its `params` structure) and
// spawns that script on the object; `SwitchObjScript` replaces the running script instead. The converters used to leave
// both keys off the waypoints they made (a script THUG2 hasn't would spawn nothing). Here a waypoint keeps them when the
// script exists for the objects that walk the path: THUG2's own (Car_Accel01 is in game\misc\SK4_Scripts.ns), or one
// the script port brings along (the level's own scripts), checked per kind of walker (script_port's `usable`: the
// components the script's commands need, a THUG2 script's, are the walker's). A script nothing can run is taken off
// again together with its `params`.
//
//   pathContexts   which kinds of object (script_port contexts) follow each waypoint: the objects whose Links reach it
//                  (an object a script starts along a path has no Links to it: OBJECT, the made objects' common
//                  context)
//   pathScript     the script a waypoint runs on what arrives at it, whichever of the two keys names it (round SEALEND:
//                  THPS3's, THPS4's and THUG2's engines read them alike - SpawnObjScript, else SwitchObjScript, each with
//                  the node's params; every reader of a waypoint's script asks here, so no key is forgotten again)
//   pathRunners    [object, script] for each object whose path leads through a waypoint with a path script
//   planSpawns     per waypoint with a path script: the (script, context) pairs the translator must bring along and
//                  the waypoints whose keys go (nothing is changed - a converter that runs the translator twice plans
//                  each pass)
//   dropSpawns     the keys taken off the waypoints of the plan

import * as nodes from "./nodes.ts";
import { checksum, Name, type QbValue, Struct } from "./qb.ts";
import { BOUNCY, type Context, OBJECT, PED, VEHICLE } from "./script_port.ts";

export const SPAWN_SCRIPT = "SpawnObjScript";
export const SWITCH_SCRIPT = "SwitchObjScript";
export const SPAWN_PARAMS = "params";
// (in the order the engines read them: the first one a node has is its path script)
export const PATH_SCRIPT_KEYS: readonly string[] = [SPAWN_SCRIPT, SWITCH_SCRIPT];
const PATH_ENTRY_KEYS: ReadonlySet<number> = new Set([...PATH_SCRIPT_KEYS, SPAWN_PARAMS].map(checksum));

/** The script a waypoint runs on an object arriving at it (spawned on it, or replacing its own), else null. */
export function pathScript(node: Struct): Name | null {
    for (const key of PATH_SCRIPT_KEYS) {
        const script = node.get(key);
        if (script instanceof Name) return script;
    }
    return null;
}

/** Whether a node's entry is part of its path script: one of the keys naming it, or its params. */
export const isPathScriptKey = (key: Name | null): boolean => key !== null && PATH_ENTRY_KEYS.has(key.value);

const isInt = (v: QbValue): v is number => typeof v === "number" && Number.isInteger(v);

/** The context of an object that follows a path (a vehicle, a ped, a game object, a LevelObject), else null. */
export function walkerContext(node: Struct, names: ReadonlyMap<number, string>): Context | null {
    switch (nodes.classOf(node, names)) {
        case "vehicle":
            return VEHICLE;
        case "pedestrian":
            return PED;
        case "gameobject":
            return OBJECT;
        case "levelobject":
            return node.hasFlag("Bouncy") ? BOUNCY : OBJECT;
        default:
            return null;
    }
}

const waypointLinks = (node: Struct, array: readonly QbValue[], names: ReadonlyMap<number, string>): number[] => {
    const links = node.get("Links");
    if (!Array.isArray(links)) return [];
    return links.filter(
        (v): v is number =>
            isInt(v) &&
            v >= 0 &&
            v < array.length &&
            array[v] instanceof Struct &&
            nodes.classOf(array[v] as Struct, names) === "waypoint",
    );
};

/** The kinds of walker that reach each waypoint (name checksum -> contexts), by the walkers' Links (indices into `array`). */
export function pathContexts(array: readonly QbValue[], names: ReadonlyMap<number, string>): Map<number, Set<Context>> {
    const out = new Map<number, Set<Context>>();
    for (const node of array) {
        if (!(node instanceof Struct)) continue;
        const context = walkerContext(node, names);
        if (context === null) continue;
        const seen = new Set<number>();
        const todo = waypointLinks(node, array, names);
        while (todo.length) {
            const i = todo.pop()!;
            if (seen.has(i)) continue;
            seen.add(i);
            const waypoint = array[i] as Struct;
            const name = waypoint.get("Name");
            if (name instanceof Name) {
                const set = out.get(name.value) ?? new Set<Context>();
                set.add(context);
                out.set(name.value, set);
            }
            todo.push(...waypointLinks(waypoint, array, names));
        }
    }
    return out;
}

export interface SpawnPlan {
    roots: [number, Context][]; // the scripts to bring along, with who runs them
    drop: Set<Struct>; // the waypoints whose path script / params go
    kept: number;
}

// [object, script]: each waypoint's path script (SpawnObjScript, SwitchObjScript) with the objects (not waypoints)
// whose Links lead along a path through it.
export function pathRunners(array: readonly QbValue[], names: ReadonlyMap<number, string>): [number, number][] {
    const out: [number, number][] = [];
    const linksOf = (n: Struct): number[] => {
        const links = n.get("Links");
        return Array.isArray(links) ? links.filter((v): v is number => typeof v === "number") : [];
    };
    const isWaypoint = (i: number): boolean => {
        const n = array[i];
        return n instanceof Struct && nodes.classOf(n, names) === "waypoint";
    };
    for (const n of array) {
        if (!(n instanceof Struct) || nodes.classOf(n, names) === "waypoint") continue;
        const object = n.get("Name");
        if (!(object instanceof Name)) continue;
        const seen = new Set<number>();
        const todo = linksOf(n).filter(isWaypoint);
        while (todo.length) {
            const i = todo.pop()!;
            if (seen.has(i)) continue;
            seen.add(i);
            const waypoint = array[i] as Struct;
            const script = pathScript(waypoint);
            if (script !== null) out.push([object.value, script.value]);
            todo.push(...linksOf(waypoint).filter(isWaypoint));
        }
    }
    return out;
}

/**
 * The plan for `array` (a node array whose Links are indices into it). `usable(script, context)`: the script can run
 * on such an object (script_port: THUG2's with the components its commands need, or one the port brings along).
 * `contexts`: the walkers reaching each waypoint - from this array's own nodes by default.
 */
export function planSpawns(
    array: readonly QbValue[],
    names: ReadonlyMap<number, string>,
    usable: (script: number, context: Context) => boolean,
    contexts: ReadonlyMap<number, ReadonlySet<Context>> = pathContexts(array, names),
): SpawnPlan {
    const plan: SpawnPlan = { roots: [], drop: new Set(), kept: 0 };
    const walkers = (node: Struct): ReadonlySet<Context> | undefined => {
        const name = node.get("Name");
        const who = name instanceof Name ? contexts.get(name.value) : undefined;
        return who?.size ? who : undefined;
    };
    // (round ANIMAUDIT) who runs each path script at the waypoints whose walkers are known
    const runners = new Map<number, Set<Context>>();
    for (const node of array) {
        if (!(node instanceof Struct) || nodes.classOf(node, names) !== "waypoint") continue;
        const script = pathScript(node);
        if (script === null) continue;
        for (const c of walkers(node) ?? [])
            runners.set(script.value, (runners.get(script.value) ?? new Set<Context>()).add(c));
    }
    for (const node of array) {
        if (!(node instanceof Struct) || nodes.classOf(node, names) !== "waypoint") continue;
        const script = pathScript(node);
        if (script === null) continue;
        // (no walker with a Link to it: a script sends an object there - the kinds that run the waypoint's script
        // elsewhere, else an object of the made kind. Taken for the made kind always, Cruise Ship's unlinked loungers
        // made every script its people share one an object without animations runs too)
        const list: Context[] = [...(walkers(node) ?? runners.get(script.value) ?? [OBJECT])];
        // (round ANIMAUDIT: kept when one of them can run it, for those - script_port's anyRunner)
        const able = list.filter((c) => usable(script.value, c));
        if (able.length) {
            for (const c of able) plan.roots.push([script.value, c]);
            plan.kept += 1;
        } else {
            plan.drop.add(node);
        }
    }
    return plan;
}

/** The keys taken off the planned waypoints; the count. */
export function dropSpawns(plan: SpawnPlan): number {
    for (const node of plan.drop) {
        for (const key of [...PATH_SCRIPT_KEYS, SPAWN_PARAMS]) node.remove(key);
    }
    return plan.drop.size;
}

/** The waypoint's path script entries as the source has them (SpawnObjScript / SwitchObjScript, params): for the converters that build a new node. */
export function spawnEntries(node: Struct): [Name, QbValue][] {
    const out: [Name, QbValue][] = [];
    if (pathScript(node) === null) return out;
    for (const [key, value] of node.entries) {
        if (key !== null && isPathScriptKey(key)) out.push([key, value]);
    }
    return out;
}

// (round REACH-T1SCRIPTS) The other node keys THUG2's engine reads a script from and runs it on an object - each key
// with who runs it:
//   RunScriptName   a ped waypoint flagged launch_script: spawned on the ped arriving at it (PedestrianBrainModule,
//                   src/game/world/ped_logic_path.cpp kNodeScriptKey)
//   CollideScript / BounceScript / SettleScript / StuckScript
//                   a rigid body's callbacks, run by the body itself (RigidBodyModule init,
//                   src/engine/objects/rigidbody_component.cpp)
// THUG1's skater peds' paths (RunScriptName=SkaterPed_ZeroAccel, RU_G_GS2_breakA...), its snowmen (CollideScript=
// RU_snowmanbody) and the hockey puck (stuckscript=VC_hockey_puckstuck) named scripts the port never brought.
export const OBJECT_SCRIPT_KEYS: ReadonlyMap<string, Context> = new Map<string, Context>([
    ["RunScriptName", PED],
    ["CollideScript", BOUNCY],
    ["BounceScript", BOUNCY],
    ["SettleScript", BOUNCY],
    ["StuckScript", BOUNCY],
]);
const OBJECT_SCRIPT_CHECKSUMS: ReadonlyMap<number, [string, Context]> = new Map(
    [...OBJECT_SCRIPT_KEYS].map(([k, c]) => [checksum(k), [k, c]]),
);

/** [script, who runs it, the key] for each of the nodes' OBJECT_SCRIPT_KEYS entries (any spelling of the key). */
export function objectScriptRoots(nodeList: readonly QbValue[]): [number, Context, string][] {
    const out: [number, Context, string][] = [];
    for (const node of nodeList) {
        if (!(node instanceof Struct)) continue;
        for (const [key, value] of node.entries) {
            const known = key === null ? undefined : OBJECT_SCRIPT_CHECKSUMS.get(key.value);
            if (known !== undefined && value instanceof Name) out.push([value.value, known[1], known[0]]);
        }
    }
    return out;
}

/** The OBJECT_SCRIPT_KEYS entries naming a script `available` says no is there taken off the nodes; how many. */
export function dropObjectScripts(nodeList: readonly QbValue[], available: (script: number) => boolean): number {
    let dropped = 0;
    for (const node of nodeList) {
        if (!(node instanceof Struct)) continue;
        for (const [key, value] of [...node.entries]) {
            if (key === null || !OBJECT_SCRIPT_CHECKSUMS.has(key.value) || !(value instanceof Name)) continue;
            if (available(value.value)) continue;
            node.remove(OBJECT_SCRIPT_CHECKSUMS.get(key.value)![0]);
            dropped += 1;
        }
    }
    return dropped;
}

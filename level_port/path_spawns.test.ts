// NOT ORIGINAL - tests of path_spawns.ts with values read by hand from the node arrays below (round FIX2, R5).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
    dropObjectScripts,
    dropSpawns,
    objectScriptRoots,
    pathContexts,
    pathRunners,
    pathScript,
    planSpawns,
    spawnEntries,
    walkerContext,
} from "./path_spawns.ts";
import { checksum, Name, type QbValue, Struct } from "./qb.ts";
import { BOUNCY, OBJECT, PED, VEHICLE } from "./script_port.ts";

const names = new Map<number, string>();
const nm = (text: string): Name => {
    names.set(checksum(text), text);
    return new Name(checksum(text));
};
const node = (cls: string, name: string, links: number[], more: [string, QbValue][] = []): Struct =>
    new Struct([
        [nm("Class"), nm(cls)],
        [nm("Name"), nm(name)],
        ...(links.length ? ([[nm("Links"), links]] as [Name, QbValue][]) : []),
        ...more.map(([k, v]): [Name, QbValue] => [nm(k), v]),
    ]);

// 0 a car -> 1 W1 (spawns Car_Accel01 with params) -> 2 W2 (spawns Nothing_Here) ;  3 a ped -> 2 ;  4 W3 (spawns
// Car_Accel01, no walker links to it); 5 W4 (no script)
const array: QbValue[] = [
    node("Vehicle", "Car1", [1]),
    node(
        "Waypoint",
        "W1",
        [2],
        [
            ["SpawnObjScript", nm("Car_Accel01")],
            ["params", new Struct([[nm("speed"), 30]])],
        ],
    ),
    node("Waypoint", "W2", [], [["SpawnObjScript", nm("Nothing_Here")]]),
    node("Pedestrian", "Ped1", [2]),
    node("Waypoint", "W3", [], [["SpawnObjScript", nm("Car_Accel01")]]),
    node("Waypoint", "W4", []),
];
const accel = checksum("Car_Accel01");

test("a walker's context: vehicle, ped, game object, bouncy level object", () => {
    assert.equal(walkerContext(array[0] as Struct, names), VEHICLE);
    assert.equal(walkerContext(array[3] as Struct, names), PED);
    assert.equal(walkerContext(node("GameObject", "G", []), names), OBJECT);
    assert.equal(walkerContext(array[1] as Struct, names), null);
});

test("pathContexts: the kinds of walker whose Links reach a waypoint", () => {
    const c = pathContexts(array, names);
    assert.deepEqual([...c.get(checksum("W1"))!], [VEHICLE]); // (the car links to W1)
    assert.deepEqual([...c.get(checksum("W2"))!].sort(), [PED, VEHICLE]); // (the car along W1, the ped directly)
    assert.equal(c.has(checksum("W3")), false);
});

test("planSpawns / dropSpawns: a script a walker can run is kept with its params, the others go", () => {
    // Car_Accel01 runs on cars only; nothing else exists
    const usable = (script: number, context: string): boolean => script === accel && context === VEHICLE;
    const plan = planSpawns(array, names, usable);
    // W1: walked by the car only -> kept; W2: Nothing_Here -> dropped; W3: no walker links -> who runs its script at W1
    assert.equal(plan.kept, 2);
    assert.deepEqual(plan.roots, [
        [accel, VEHICLE],
        [accel, VEHICLE],
    ]);
    assert.deepEqual([...plan.drop].map((n) => (n.get("Name") as Name).value).sort(), [checksum("W2")]);
    // the plan changed nothing
    assert.ok((array[2] as Struct).get("SpawnObjScript") instanceof Name);
    assert.equal(dropSpawns(plan), 1);
    assert.equal((array[2] as Struct).get("SpawnObjScript"), undefined);
    assert.equal((array[2] as Struct).get("Name") instanceof Name, true);
    assert.ok((array[1] as Struct).get("params") instanceof Struct); // (W1 keeps both)
});

test("spawnEntries: the script and its params, only when there is a script", () => {
    const entries = spawnEntries(array[1] as Struct);
    assert.deepEqual(
        entries.map(([k]) => names.get(k.value)),
        ["SpawnObjScript", "params"],
    );
    assert.deepEqual(spawnEntries(array[5] as Struct), []);
    assert.deepEqual(spawnEntries(node("Waypoint", "P", [], [["params", new Struct([])]])), []);
});

test("a SwitchObjScript is a path script like a SpawnObjScript: brought, kept with its params, dropped", () => {
    const params = new Struct([[nm("speed"), 10]]);
    const path: QbValue[] = [
        node("Pedestrian", "Ped2", [1]),
        node(
            "Waypoint",
            "S1",
            [2],
            [
                ["SwitchObjScript", nm("Slow_Down")],
                ["params", params],
            ],
        ),
        node(
            "Waypoint",
            "S2",
            [],
            [
                ["SwitchObjScript", nm("Nothing_Here")],
                ["params", params],
            ],
        ),
    ];
    const s1 = path[1] as Struct;
    assert.deepEqual(
        spawnEntries(s1).map(([k]) => names.get(k.value)),
        ["SwitchObjScript", "params"],
    );
    const plan = planSpawns(path, names, (script) => script === checksum("Slow_Down"));
    assert.deepEqual(plan.roots, [[checksum("Slow_Down"), PED]]);
    assert.equal(dropSpawns(plan), 1);
    assert.ok(s1.get("SwitchObjScript") instanceof Name);
    assert.equal((path[2] as Struct).get("SwitchObjScript"), undefined);
    assert.equal((path[2] as Struct).get("params"), undefined);
});

test("pathScript: SpawnObjScript before SwitchObjScript, as the engines read them", () => {
    const both = node(
        "Waypoint",
        "B",
        [],
        [
            ["SwitchObjScript", nm("Second")],
            ["SpawnObjScript", nm("First")],
        ],
    );
    assert.equal(pathScript(both)?.value, checksum("First"));
    assert.equal(pathScript(array[5] as Struct), null);
});

test("planSpawns: a waypoint no walker links to is run by who runs its script elsewhere", () => {
    const sits: [string, QbValue][] = [["SwitchObjScript", nm("Ped_Sits")]];
    const path: QbValue[] = [
        node("Pedestrian", "Ped3", [1]),
        node("Waypoint", "L1", [], sits),
        node("Waypoint", "L2", [], sits),
        node("Waypoint", "L3", [], [["SwitchObjScript", nm("Other")]]),
    ];
    const plan = planSpawns(path, names, () => true);
    assert.deepEqual(plan.roots, [
        [checksum("Ped_Sits"), PED],
        [checksum("Ped_Sits"), PED],
        [checksum("Other"), OBJECT],
    ]);
});

test("pathRunners: each object with every path script its links lead through", () => {
    const sits: [string, QbValue][] = [["SwitchObjScript", nm("Ped_Sits")]];
    const path: QbValue[] = [
        node("Pedestrian", "Ped3", [1]),
        node("Waypoint", "L1", [2]),
        node("Waypoint", "L2", [1], sits),
    ];
    assert.deepEqual(pathRunners(path, names), [[checksum("Ped3"), checksum("Ped_Sits")]]);
});

// (round REACH-T1SCRIPTS) the other node keys THUG2's engine runs a script from: a ped waypoint's RunScriptName (the ped),
// a rigid body's CollideScript / StuckScript... (the body); taken off when the script isn't there
test("objectScriptRoots / dropObjectScripts: RunScriptName, CollideScript, StuckScript", () => {
    const list: QbValue[] = [
        node("Waypoint", "SkaterWay01", [], [["RunScriptName", nm("SkaterPed_ZeroAccel")]]),
        node("GameObject", "Snowman01", [], [["CollideScript", nm("Snowman_Hit")]]),
        node("GameObject", "Puck", [], [["stuckscript", nm("Puck_Stuck")]]),
        node("Waypoint", "Plain", []),
    ];
    assert.deepEqual(objectScriptRoots(list), [
        [checksum("SkaterPed_ZeroAccel"), PED, "RunScriptName"],
        [checksum("Snowman_Hit"), BOUNCY, "CollideScript"],
        [checksum("Puck_Stuck"), BOUNCY, "StuckScript"],
    ]);
    assert.equal(
        dropObjectScripts(list, (s) => s !== checksum("Puck_Stuck")),
        1,
    );
    assert.equal((list[2] as Struct).get("StuckScript"), undefined);
    assert.ok((list[1] as Struct).get("CollideScript") instanceof Name);
});

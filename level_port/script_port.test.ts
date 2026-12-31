// NOT ORIGINAL - tests of the script translator's knowledge of THUG2 (level_port/script_port.ts): the member
// table (thug2_members.ts), TriggerType's translation, and which commands a THUG2 script needs of its object.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import { pack } from "../lib/struct.ts";
import * as qb from "./qb.ts";
import { checksum } from "./qb.ts";
import * as sp from "./script_port.ts";
import { CFUNC_NAMES } from "./thug2_cfuncs.ts";

test("member table: the members THUG2 handles by name, and its tables", () => {
    const [members, table] = sp.Thug2.memberTable();
    const who = (name: string): readonly string[] | undefined => members.get(checksum(name));
    assert.deepEqual(who("TriggerType"), ["trigger"]);
    for (const name of ["StartGap", "EndGap", "DuplicateTrigger", "StartGapTrick", "CheckGapTricks", "ClearGapTricks"])
        assert.deepEqual(who(name), ["skatergap"], name);
    assert.deepEqual(who("Obj_LockToObject"), ["lockobj"]);
    assert.deepEqual(who("Obj_AdjustSound"), ["sound"]);
    assert.deepEqual(who("Obj_StopSound"), ["sound"]);
    assert.deepEqual(who("Obj_ObjectInRadius"), [sp.BASE]);
    assert.deepEqual(who("Obj_AllowSkitching"), ["skitch"]);
    assert.deepEqual(who("SparksOff"), ["skater"]);
    assert.deepEqual([...(who("Obj_MoveToNode") ?? [])].sort(), ["motion", "skatercorephysics"]);
    assert.ok(who("Die")?.includes("object"));
    // (a table member: Obj_PlaySound, the sound component's)
    assert.deepEqual(who("Obj_PlaySound"), ["sound"]);
    assert.ok(table.has(checksum("Obj_PlaySound")) && !table.has(checksum("TriggerType")));
    assert.equal(table.size, 483);
    assert.equal(members.get(checksum("AnimLoaded"))?.length, 0); // (registered; no converted object's)
});

test("contexts: the skater has its whole set, every name a THUG2 component's", () => {
    // (and the screen elements' class, whose members "any object" has - round T1GAP6)
    const known = new Set([...sp.COMPONENT_NAMES, "skater", "object class 00649FF4"]);
    for (const [context, set] of Object.entries(sp.SAFE_COMPONENTS))
        for (const c of set) assert.ok(known.has(c), `${context}: ${c}`);
    for (const c of ["trigger", "skatergap", "skaterscore", "trick", "sound", "lockobj", "animblender", "skater"])
        assert.ok(sp.SAFE_COMPONENTS[sp.SKATER].has(c), c);
    for (const c of ["lockobj", sp.BASE]) assert.ok(sp.SAFE_COMPONENTS[sp.OBJECT].has(c), c);
});

const tok = (t: number, p: Buffer = Buffer.alloc(0)): sp.Tok => new sp.Tok(t, p, 0);
const name = (n: string): sp.Tok => sp.nameTok(checksum(n), 0);
// A Thug2 with nothing read (the tests set what they need): the overlay's start-up names empty.
const fakeThug2 = (): sp.Thug2 =>
    Object.assign(Object.create(sp.Thug2.prototype) as sp.Thug2, {
        startScripts: new Set<number>(),
        startGlobals: new Set<number>(),
    });
const ints = (toks: readonly sp.Tok[]): (number | string)[] =>
    toks.slice(1).map((t) => (t.t === 0x17 ? t.p.readInt32LE(0) : t.t === 0x05 ? "[" : t.t === 0x06 ? "]" : "?"));

test("triggerType: the TRIGGER_* names, THAW's flags, a parameter", () => {
    // THPS3 / THPS4 / THUG1
    const one = sp.triggerType([name("TriggerType"), name("TRIGGER_LIP_ON")]);
    assert.ok(Array.isArray(one));
    assert.deepEqual(ints(one), ["[", "[", 7, 3, "]", "]"]);
    const list = sp.triggerType([
        name("TriggerType"),
        tok(0x05),
        name("TRIGGER_JUMP_OFF"),
        name("TRIGGER_SKATE_OFF_EDGE"),
        tok(0x06),
    ]);
    assert.ok(Array.isArray(list));
    assert.deepEqual(ints(list), ["[", "[", 2, 4, "]", "[", 5, "]", "]"]);
    // (round T4GOALS) THPS4's rail events too: landed onto a rail / its next segment / off it without a jump - its
    // TRIGGER_SKATE_OFF (round T4GOALS2: TRIGGER_SKATE_OFF_EDGE never fired on a rail)
    const rails = sp.triggerType([name("TriggerType"), name("TRIGGER_LAND_ON")], true);
    assert.ok(Array.isArray(rails));
    assert.deepEqual(ints(rails), ["[", "[", 8, "]", "[", 13, 15, "]", "]"]);
    const railList = sp.triggerType(
        [
            name("TriggerType"),
            tok(0x05),
            name("TRIGGER_SKATE_ONTO"),
            name("TRIGGER_SKATE_OFF"),
            name("TRIGGER_SKATE_OFF_EDGE"),
            tok(0x06),
        ],
        true,
    );
    assert.ok(Array.isArray(railList));
    // biome-ignore format: one list per trigger type, as written
    assert.deepEqual(ints(railList), [
        "[", "[", 1, 3, "]", "[", 13, 16, "]", "[", 1, 4, "]", "[", 13, 17, "]", "[", 5, "]", "]",
    ]);
    // THAW: GetTriggerArray's order and three numbers
    const flags = sp.triggerType([name("TriggerType"), name("land"), name("onto")]);
    assert.ok(Array.isArray(flags));
    assert.deepEqual(ints(flags), ["[", 3, 8, -1, "]"]);
    assert.deepEqual(sp.triggerFlags(["Lip", "On"]), [3, 7, -1]);
    assert.deepEqual(sp.triggerFlags(["through"]), [-1, -1, -1]);
    assert.deepEqual(sp.triggerFlags(["walk", "skate", "jump", "onto"]), [14, 1, 2]);
    assert.equal(
        sp.triggerType([name("TriggerType"), name("Smack"), name("onto")]),
        "TriggerType: no THUG2 trigger event: Smack",
    );
    // <trigger_array>: kept
    const param = [name("TriggerType"), tok(0x2d), name("trigger_array")];
    assert.deepEqual(sp.triggerType(param), param);
    // anything else (THUG2's TriggerType reads through a null without an array)
    assert.equal(sp.triggerType([name("TriggerType")]), "TriggerType: form");
    assert.equal(sp.triggerType([name("TriggerType"), name("Something")]), "TriggerType: form");
});

// A THUG2 script body as [token, payload] pairs.
const t2 = (...items: (string | number)[]): [number, Buffer][] =>
    items.map((x) =>
        typeof x === "string"
            ? [0x16, pack("<I", checksum(x))]
            : x === 0x47 || x === 0x48
              ? [x, pack("<H", 0)]
              : [x, Buffer.alloc(0)],
    );
const EOL = 0x01;

test("scriptNeeds: commands only, GotParam branches only when passed", () => {
    const thug2 = fakeThug2();
    const [members] = sp.Thug2.memberTable();
    Object.assign(thug2, {
        members,
        scripts: new Set([checksum("Breaks"), checksum("Helper")]),
        uses: new Map(),
        needs: new Map(),
    });
    // script Breaks { Kill name=<name>  skate=1  if GotParam Vibrate  Vibrate ... endif  if NOT GotParam Quiet
    //   Obj_PlaySound glass  endif  Helper <...> }
    thug2.uses.set(
        checksum("Breaks"),
        sp.Thug2.commandsOf(
            t2(
                ...["Kill", "name", 0x07, 0x2d, "name", EOL],
                ...["skate", 0x07, 0x17, EOL],
                ...[0x47, "GotParam", "Vibrate", EOL, "Vibrate", "actuator", EOL, 0x28, EOL],
                ...[0x47, 0x39, "GotParam", "Quiet", EOL, "Obj_PlaySound", "glass", EOL, 0x28, EOL],
                ...["Helper", 0x2c, EOL],
            ),
        ),
    );
    // script Helper { if GotParam Lock  Obj_LockToObject ... endif  Skater:SparksOff }
    thug2.uses.set(
        checksum("Helper"),
        sp.Thug2.commandsOf(
            t2(
                ...[0x47, "GotParam", "Lock", EOL, "Obj_LockToObject", EOL, 0x28, EOL],
                ...["Skater", 0x42, "SparksOff", EOL],
            ),
        ),
    );
    const needs = (passed: string[] | null): string[] =>
        [...thug2.scriptNeeds(checksum("Breaks"), passed === null ? null : passed.map(checksum))].sort();
    // (`skate` is a parameter, Kill a C function, SparksOff another object's; vibration only with Vibrate)
    assert.deepEqual(needs([]), ["sound"]);
    assert.deepEqual(needs(["Vibrate"]), ["sound", "vibration"]);
    // (<...> hands the caller's parameters on: Helper's Lock branch with Lock)
    assert.deepEqual(needs(["Lock"]), ["lockobj", "sound"]);
    // (not known: every branch counts)
    assert.deepEqual(needs(null), ["lockobj", "sound", "vibration"]);
    // (round PORTGAP 3: `if NOT GotParam Quiet` runs only without Quiet)
    assert.deepEqual(needs(["Quiet"]), []);
});

test("scriptNeeds: an `if NOT GotParam X` branch only without X, its else only with it (round PORTGAP 3)", () => {
    const thug2 = fakeThug2();
    const [members] = sp.Thug2.memberTable();
    Object.assign(thug2, { members, scripts: new Set([checksum("Make")]), uses: new Map(), needs: new Map() });
    // script Make { if NOT GotParam objId  Obj_GetId  else  Obj_LockToObject  endif }
    thug2.uses.set(
        checksum("Make"),
        sp.Thug2.commandsOf(
            t2(
                ...[
                    0x47,
                    0x39,
                    "GotParam",
                    "objId",
                    EOL,
                    "Obj_GetId",
                    EOL,
                    0x48,
                    EOL,
                    "Obj_LockToObject",
                    EOL,
                    0x28,
                    EOL,
                ],
            ),
        ),
    );
    const needs = (passed: string[]): string[] => [...thug2.scriptNeeds(checksum("Make"), passed.map(checksum))].sort();
    assert.deepEqual(needs(["objId"]), ["lockobj"]);
    assert.ok(!needs([]).includes("lockobj"));
    assert.ok(needs([]).length > 0); // (Obj_GetId: the object's own)
});

test("hidesShown: Invisible / Kill prefix= of a set kept shown, not name= or other sets", () => {
    const names = new Map<number, string>([
        [checksum("prefix"), "prefix"],
        [checksum("name"), "name"],
    ]);
    const tr = Object.create(sp.Translator.prototype) as sp.Translator;
    Object.assign(tr, { names, shownPrefixes: ["skware_light"], leftOut: new Map() });
    const str = (s: string): sp.Tok => new sp.Tok(0x1b, Buffer.from(s + "\0", "latin1"), 0);
    const prefix = (s: string): sp.Arg[] => [[checksum("prefix"), str(s)]];
    assert.equal(tr.hidesShown(prefix("SkWare_Light")), true);
    assert.equal(tr.hidesShown(prefix("SkWare_Light_Wall")), true); // (a part of the set)
    assert.equal(tr.hidesShown(prefix("SkWare")), true); // (covers the set)
    assert.equal(tr.hidesShown(prefix("SkWare_Dark")), false);
    const pane = new sp.Tok(0x16, Buffer.from(pack("<I", checksum("SkWare_Light_Glass01"))), 0);
    assert.equal(tr.hidesShown([[checksum("name"), pane]]), false); // (a glass pane's Kill before its Shatter)
    assert.equal(tr.leftOut.get("hides sectors kept shown: skware_light"), 3);
    Object.assign(tr, { shownPrefixes: [] });
    assert.equal(tr.hidesShown(prefix("SkWare_Light")), false);
});

test("(round REACH6) Visible / Invisible / Create / Kill / Shatter of geometry without a scene sector kept as written", () => {
    // (the engine looks the sector up checked - game/commands/node_object_cfuncs.cpp checked_scene_sector - and does
    // nothing for a missing one, as THUG2's own Create; a prefix= over such nodes is passed as it is, never split)
    const [members, tableMembers] = sp.Thug2.memberTable();
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        cfuncs: new Set(CFUNC_NAMES.map(checksum)),
        members,
        tableMembers,
        scripts: new Set(),
        globals: new Set(),
        uses: new Map(),
        needs: new Map(),
    });
    const words = [
        "prefix",
        "name",
        "Kill",
        "Create",
        "Visible",
        "Invisible",
        "Shatter",
        "Wall_A",
        "Wall_B",
        "Wall_Drawn",
    ];
    const names = new Map<number, string>(words.map((w) => [checksum(w), w]));
    const nodes = ["Wall_A", "Wall_B", "Wall_Drawn"].map(checksum);
    const tr = new sp.Translator([], thug2, () => true, nodes, nodes, names, {
        undrawn: new Set(["Wall_A", "Wall_B"].map(checksum)),
        collisionOnly: new Set([checksum("Wall_A")]),
    });
    const str = (s: string): sp.Tok => new sp.Tok(0x1b, Buffer.from(`${s}\0`, "latin1"), 0);
    const text = (toks: sp.Tok[] | null): string | null =>
        toks === null
            ? null
            : toks
                  .map((t) =>
                      t.t === 0x16
                          ? tr.text(t.name()!)
                          : t.t === 0x1b
                            ? t.p.toString("latin1").replace(/\0$/, "")
                            : "=",
                  )
                  .join(" ");
    for (const command of ["Visible", "Invisible", "Create", "Kill", "Shatter"]) {
        const byName = [name(command), name("name"), tok(0x07), name("Wall_B")];
        assert.equal(text(tr.command(byName, new Set([sp.NONE]), false)), `${command} name = Wall_B`, command);
        const byPrefix = [name(command), name("prefix"), tok(0x07), str("Wall_")];
        assert.equal(text(tr.command(byPrefix, new Set([sp.NONE]), false)), `${command} prefix = Wall_`, command);
    }
});

test("guardCondition: a node's object by IsAlive name=, a handed object (<ObjID>:) by ObjectExists id=", () => {
    const names = new Map<number, string>(
        ["IsAlive", "ObjectExists", "name", "id", "TRG_Car01", "ObjID"].map((w) => [checksum(w), w]),
    );
    const tr = Object.create(sp.Translator.prototype) as sp.Translator;
    Object.assign(tr, { names });
    const text = (toks: sp.Tok[]): string =>
        toks.map((t) => (t.t === 0x16 ? tr.text(t.name()!) : t.t === 0x07 ? "=" : t.t === 0x2d ? "<" : "?")).join(" ");
    assert.equal(text(sp.Translator.guardCondition([name("TRG_Car01")], 0)), "IsAlive name = TRG_Car01");
    // (IsAlive looks the id up as a node and asserts: the skater's id 0 crashed THAW's Hollywood)
    assert.equal(text(sp.Translator.guardCondition([tok(0x2d), name("ObjID")], 0)), "ObjectExists id = < ObjID");
});

test("guardCondition: an object made at run time (root_window:) by ObjectExists id= too", () => {
    const names = new Map<number, string>(["ObjectExists", "id", "root_window"].map((w) => [checksum(w), w]));
    const tr = Object.create(sp.Translator.prototype) as sp.Translator;
    Object.assign(tr, { names });
    const words = sp.Translator.guardCondition([name("root_window")], 0, true).map((t) =>
        t.t === 0x16 ? tr.text(t.name()!) : "=",
    );
    assert.deepEqual(words, ["ObjectExists", "id", "=", "root_window"]);
});

// A Translator over no scripts, objects-mode (THPS4's), with THUG2's member table and `scripts` as THUG2's scripts.
function memberTranslator(scripts: string[] = []): sp.Translator {
    const [members, tableMembers] = sp.Thug2.memberTable();
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        cfuncs: new Set(CFUNC_NAMES.map(checksum)),
        members,
        tableMembers,
        scripts: new Set(scripts.map(checksum)),
        globals: new Set(),
        uses: new Map(),
        needs: new Map(),
    });
    const words = [
        "OldSkool_Icon",
        "ObjId",
        "skaterId",
        "GetSkaterId",
        "Obj_GetID",
        "OnGround",
        "IsInBail",
        "GetTags",
        "root_window",
    ];
    const names = new Map<number, string>(words.map((w) => [checksum(w), w]));
    const ped = checksum("TRG_Ped01");
    return new sp.Translator([], thug2, () => true, [ped], [ped], names, {
        objects: new Map<number, sp.ObjectContext>([
            [checksum("Skater"), [sp.SKATER, true]],
            [ped, [sp.OBJECT, true]],
        ]),
        full: true,
    });
}

test("skaterIdLocals: GetSkaterId's ObjId and its copies, along ifs and loops, until something may set them", () => {
    const tr = memberTranslator(["SomeScript"]);
    const L = (n: string): sp.Tok[] => [tok(0x2d), name(n)];
    const stmts: sp.Tok[][] = [
        [tok(EOL)], // 0 (the default parameters)
        [name("GetSkaterId"), tok(EOL)], // 1
        [...L("skaterId"), tok(0x07), ...L("ObjId"), tok(EOL)], // 2
        [tok(0x25), ...L("skaterId"), tok(0x42), name("OnGround"), tok(EOL)], // 3 if
        [name("Obj_GetID"), tok(EOL)], // 4 (ObjId: the running object's)
        [tok(0x26), tok(EOL)], // 5 else
        [name("SomeScript"), tok(EOL)], // 6 (a script: anything may come back)
        [tok(0x28), tok(EOL)], // 7 endif
        [name("GetSkaterId"), name("skater"), tok(0x07), tok(0x17, pack("<i", 1)), tok(EOL)], // 8 (a skater's or as was)
        [name("GetSkaterId"), tok(EOL)], // 9
        [tok(0x20), tok(EOL)], // 10 while
        [...L("ObjId"), tok(0x42), name("IsInBail"), tok(EOL)], // 11
        [name("SomeScript"), tok(EOL)], // 12
        [tok(0x21), tok(EOL)], // 13 repeat
        [name("GetSkaterId"), tok(EOL)], // 14
        [name("skaterId"), tok(0x07), tok(0x17, pack("<i", 0)), tok(EOL)], // 15 (skaterId = 0)
        [tok(EOL)], // 16
    ];
    const states = tr.skaterIdLocals(stmts).map((s) => [...s].map((n) => tr.text(n)).sort());
    assert.deepEqual(states[3], ["ObjId", "skaterId"]);
    assert.deepEqual(states[4], ["ObjId", "skaterId"]);
    assert.deepEqual(states[5], ["skaterId"]); // (the then side's end)
    assert.deepEqual(states[6], ["ObjId", "skaterId"]); // (the else side starts from before the if)
    assert.deepEqual(states[8], []); // (the else side's script call)
    assert.deepEqual(states[9], []); // (GetSkaterId skater=1: as it was)
    assert.deepEqual(states[11], []); // (the loop's way back passes the script)
    assert.deepEqual(states[15], ["ObjId"]);
    assert.deepEqual(states[16], ["ObjId"]);
});

test("<param>:command - the skater's id as the skater's (unguarded), another as an object's; root_window: as any object's", () => {
    const tr = memberTranslator();
    const L = (n: string): sp.Tok[] => [tok(0x2d), name(n)];
    // (OnGround: the skater's core physics - no game object has it)
    tr.skaterIds = new Set([checksum("skaterId")]);
    tr.guard = null;
    assert.notEqual(tr.command([...L("skaterId"), tok(0x42), name("OnGround")], new Set([sp.NONE]), false), null);
    assert.equal(tr.guard, null);
    assert.deepEqual(
        tr.condition([...L("skaterId"), tok(0x42), name("IsInBail")], new Set([sp.NONE]), false).map((t) => t.t),
        [0x2d, 0x16, 0x42, 0x16],
    );
    // (an id handed in: a game object's members - the skater's too (round T1BRING2: GetSkaterId's ObjId passed on with
    // <...>) - run while it's there; a member no kind of object has: left out, as a condition false)
    tr.skaterIds = new Set();
    tr.guard = null;
    assert.notEqual(tr.command([...L("skaterId"), tok(0x42), name("OnGround")], new Set([sp.NONE]), false), null);
    assert.equal(tr.guardById, true);
    assert.equal(
        tr.command([...L("skaterId"), tok(0x42), name("NotAMemberAnywhere")], new Set([sp.NONE]), false),
        null,
    );
    const never = tr.condition([...L("skaterId"), tok(0x42), name("NotAMemberAnywhere")], new Set([sp.NONE]), false);
    assert.equal(tr.text(never[1]!.name()!), sp.NEVER);
    // (root_window - no node: CObject's members, guarded by ObjectExists id=)
    tr.guard = null;
    assert.notEqual(tr.command([name("root_window"), tok(0x42), name("GetTags")], new Set([sp.NONE]), false), null);
    assert.equal(tr.guardById, true);
    assert.deepEqual(
        (tr.guard as sp.Tok[] | null)?.map((t) => t.name()),
        [checksum("root_window")],
    );
    assert.equal(tr.command([name("root_window"), tok(0x42), name("OnGround")], new Set([sp.NONE]), false), null);
});

test("condition: `if inside` - our proximity ghosts' parameter, or THUG2's Inside command (proximInside)", () => {
    const names = new Map<number, string>(["inside", "GotParam"].map((w) => [checksum(w), w]));
    const tr = Object.create(sp.Translator.prototype) as sp.Translator;
    // (the command checked as any other: here, kept as it is)
    const command = (toks: readonly sp.Tok[]): sp.Tok[] => [...toks];
    Object.assign(tr, {
        names,
        full: false,
        strictConditions: false,
        guard: null,
        proximInside: false,
        command,
        assignedGlobals: () => undefined,
    });
    const words = (toks: sp.Tok[]): string[] => toks.map((t) => tr.text(t.name()!));
    assert.deepEqual(words(tr.condition([name("inside")], new Set(), false)), ["GotParam", "inside"]);
    Object.assign(tr, { proximInside: true }); // (THUG1's ProximNodes: THUG2's own, which set Inside)
    assert.deepEqual(words(tr.condition([name("inside")], new Set(), false)), ["inside"]);
});

test("RENAMES: the proximity events THPS3 / THPS4 name after the skater are the ones THUG2 posts", () => {
    // (the event checksums THUG2's object proximity component posts - src/engine/objects/object_proximity.cpp)
    const posted = new Map([
        ["SkaterInRadius", 0x7048029a],
        ["SkaterOutOfRadius", 0x91bcad1d],
        ["AnySkaterInRadius", 0xf5b2a042],
        ["SkaterInAvoidRadius", 0xd69bd3de],
        ["SkaterOutOfAvoidRadius", 0x35fdafae],
    ]);
    assert.deepEqual(Object.keys(sp.RENAMES).sort(), [...posted.keys()].sort());
    for (const [from, event] of posted) assert.equal(checksum(sp.RENAMES[from]!), event, from);
});

test("THUG2's C functions are data (no exe needed); the list is the exe's table when a game is there", (t) => {
    assert.equal(CFUNC_NAMES.length, sp.Thug2.CFUNC_COUNT);
    assert.equal(CFUNC_NAMES[0], "Wait");
    assert.equal(new Set(CFUNC_NAMES.map((n) => n.toLowerCase())).size, CFUNC_NAMES.length);
    const exe = process.env.THUG2_EXE ?? String.raw`C:\Games\THUG2\Game\THUG2.exe`;
    if (!fs.existsSync(exe)) {
        t.skip(`no ${exe} (THUG2_EXE)`);
        return;
    }
    assert.deepEqual(sp.Thug2.cfuncNames(fs.readFileSync(exe)), CFUNC_NAMES);
});

test("Thug2: the names a global's value uses (a goal type's generic params: its default node names)", () => {
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        scripts: new Set(),
        globals: new Set(),
        anims: new Set(),
        bodies: new Map(),
        globalBodies: new Map(),
        uses: new Map(),
    });
    // Goal_X_genericParams = { S_obj_id = TRG_Goal_Letter_S  init = X_Init }   Other = [ ]
    // script AddGoal_X { GoalManager_AddGoal params = Goal_X_genericParams }
    const pairs = t2(
        ...["Goal_X_genericParams", 0x07, 0x03, EOL],
        ...["S_obj_id", 0x07, "TRG_Goal_Letter_S", EOL],
        ...["init", 0x07, "X_Init", EOL, 0x04, EOL],
        ...["Other", 0x07, 0x05, EOL, 0x06, EOL],
        ...[0x23, "AddGoal_X", EOL, "GoalManager_AddGoal", "params", 0x07, "Goal_X_genericParams", EOL, 0x24, EOL],
    ).map(([t, p]) => Buffer.concat([Buffer.from([t]), p]));
    (thug2 as unknown as { readQb(data: Buffer): void }).readQb(Buffer.concat([...pairs, Buffer.from([0x00])]));
    const names = (v: Set<number> | undefined): number[] => [...(v ?? [])].sort((a, b) => a - b);
    const want = (...n: string[]): number[] => n.map(checksum).sort((a, b) => a - b);
    assert.deepEqual(
        names(thug2.globalBodies.get(checksum("Goal_X_genericParams"))),
        want("S_obj_id", "TRG_Goal_Letter_S", "init", "X_Init"),
    );
    assert.deepEqual(names(thug2.globalBodies.get(checksum("Other"))), []);
    assert.ok(thug2.globals.has(checksum("Other")));
    assert.ok(thug2.bodies.get(checksum("AddGoal_X"))?.has(checksum("Goal_X_genericParams")));
    assert.equal(thug2.globalBodies.has(checksum("S_obj_id")), false);
});

// (round NODROP) compiled statements: a name (0x16 + checksum), `=` (0x07), a string (0x1B + length + text and a 0),
// end of line (0x01)
const nameTok = (w: string): Buffer => Buffer.concat([Buffer.from([0x16]), pack("<I", checksum(w))]);
const stringTok = (text: string): Buffer => {
    const bytes = Buffer.from(`${text}\0`, "latin1");
    return Buffer.concat([Buffer.from([0x1b]), pack("<I", bytes.length), bytes]);
};
const EQ = Buffer.from([0x07]);
const END = Buffer.from([0x01]);

test("objectsCreated: the names and prefixes a script's Creates make", () => {
    const code = Buffer.concat([
        nameTok("Create"),
        nameTok("name"),
        EQ,
        nameTok("TRG_Thing01"),
        END,
        nameTok("Create"),
        nameTok("prefix"),
        EQ,
        stringTok("TRG_Pigeon"),
        END,
        nameTok("Kill"),
        nameTok("name"),
        EQ,
        nameTok("TRG_Other"),
        END,
    ]);
    const made = sp.objectsCreated([code]);
    assert.deepEqual([...made.names], [checksum("TRG_Thing01")]);
    assert.deepEqual([...made.prefixes], ["trg_pigeon"]);
});

test("the object variables are members every object has (added_members.ts)", () => {
    const [members] = sp.Thug2.memberTable();
    for (const name of ["Obj_VarSet", "Obj_VarGet", "Obj_VarInc", "Obj_VarEQ", "Obj_VarGT", "Obj_VarLT"])
        assert.deepEqual(members.get(checksum(name)), ["object"]);
});

test("THPS3's Obj_StopMovingAndRotating and Ped_AvoidSkater are the engine's members (added_members.ts, round TWINTH27)", () => {
    const [members] = sp.Thug2.memberTable();
    assert.deepEqual(members.get(checksum("Obj_StopMovingAndRotating")), ["motion"]);
    assert.deepEqual(members.get(checksum("Ped_AvoidSkater")), ["pedlogic"]);
    const tr = memberTranslator();
    assert.notEqual(tr.command([name("Ped_AvoidSkater")], new Set([sp.PED]), false), null);
    assert.equal(tr.command([name("Ped_AvoidSkater")], new Set([sp.VEHICLE]), false), null);
    for (const c of [sp.PED, sp.OBJECT, sp.VEHICLE] as const)
        assert.notEqual(tr.command([name("Obj_StopMovingAndRotating")], new Set([c]), false), null);
});

test("THPS3's bouncy object's members are the engine's, on a rigid body's objects (added_members.ts, round TWINTH27)", () => {
    const [members] = sp.Thug2.memberTable();
    const tr = memberTranslator();
    for (const m of ["BouncyObj_Go", "BouncyObj_PlayerCollisionOff", "BouncyObj_PlayerCollisionOn"]) {
        assert.deepEqual(members.get(checksum(m)), ["rigidbody"]);
        assert.notEqual(tr.command([name(m)], new Set([sp.BOUNCY]), false), null);
        assert.equal(tr.command([name(m)], new Set([sp.PED]), false), null);
    }
});

test("DoFlash: kept where the skater runs it or skater= names one, left out on any other object (round LEFTOUT34)", () => {
    const tr = memberTranslator();
    tr.keptIn.add("doflash");
    const flash = [name("DoFlash"), name("duration"), tok(0x07), tok(0x1a, pack("<f", 0.25))];
    assert.notEqual(tr.command(flash, new Set([sp.SKATER]), false), null);
    assert.equal(tr.command(flash, new Set([sp.OBJECT]), false), null);
    assert.equal(tr.command(flash, new Set([sp.SKATER, sp.OBJECT]), false), null);
    assert.equal(tr.command(flash, new Set([sp.NONE]), false), null);
    const named = [...flash, name("skater"), tok(0x07), tok(0x17, pack("<i", 0))];
    assert.notEqual(tr.command(named, new Set([sp.OBJECT]), false), null);
});

test("animValue: the one value after `Anim =` - a name, a parameter, a random's choices; flags after it are flags (round BATCH10)", () => {
    const at = (toks: sp.Tok[]): sp.Tok[] =>
        toks.map((t, i) => new sp.Tok(t.t, t.p, i, t.t === 0x2f ? [i + 1, i + 3] : null));
    const flagged = at([name("Anim"), tok(0x07), name("GunRun"), name("Cycle")]);
    assert.deepEqual(sp.animValue(flagged, 2, sp.randomChoices(flagged)), { names: [checksum("GunRun")], params: [] });
    const param = at([name("Anim"), tok(0x07), tok(0x2d), name("Rotate"), name("Cycle")]);
    assert.deepEqual(sp.animValue(param, 2, sp.randomChoices(param)), { names: [], params: [checksum("Rotate")] });
    const random = at([name("Anim"), tok(0x07), tok(0x2f), name("Clap"), tok(0x2e), name("Cheer"), name("Cycle")]);
    assert.deepEqual(sp.animValue(random, 2, sp.randomChoices(random)), {
        names: [checksum("Clap"), checksum("Cheer")],
        params: [],
    });
});

test("withoutFileExtensions: a bare name's .<ext> taken off outside parentheses; a parameter's member and an expression's stay", () => {
    const n = (s: string): sp.Tok => sp.nameTok(checksum(s), 0);
    const t = (type: number): sp.Tok => new sp.Tok(type, Buffer.alloc(0), 0);
    const kinds = (toks: sp.Tok[]): (number | null)[] => toks.map((x) => x.name() ?? x.t);
    const stream = [n("Obj_PlayStream"), n("la2_vo_avoid1a_cr"), t(0x08), n("vag")];
    assert.deepEqual(kinds(sp.withoutFileExtensions(stream)), kinds([n("Obj_PlayStream"), n("la2_vo_avoid1a_cr")]));
    const member = [n("Printf"), t(0x2d), n("p"), t(0x08), n("x")];
    assert.equal(sp.withoutFileExtensions(member), member);
    const expression = [n("if"), t(0x0e), n("Global"), t(0x08), n("field"), t(0x0f)];
    assert.equal(sp.withoutFileExtensions(expression), expression);
});

// (round CAREERGLOBALS) A source game's globals that THUG2 has under one name.
function scopingTranslator(
    source: Record<string, qb.QbValue>,
    thug2: Record<string, number>,
    changed: string[] = [],
    scope: string | null = "thps4",
    thug2Scripts: string[] = [],
): sp.Translator {
    const thug2Globals = Object.assign(fakeThug2(), {
        globals: new Set(Object.keys(thug2).map(checksum)),
        scripts: new Set<number>(thug2Scripts.map(checksum)),
        cfuncs: new Set<number>(),
        members: new Map<number, readonly string[]>(),
        scriptNeeds: () => new Set<string>(),
        globalValue: (n: number): string | undefined => {
            const hit = Object.entries(thug2).find(([k]) => checksum(k) === n);
            return hit === undefined ? undefined : String(hit[1]);
        },
    });
    const body = changed.flatMap((n) => [name("change"), name(n), tok(0x07), tok(0x17, pack("<i", 1)), tok(EOL)]);
    const src = Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
        label: "gamemenu.qb",
        names: new Map<number, string>(),
        scripts: new Map<number, sp.Tok[]>(body.length ? [[checksum("setter"), body]] : []),
        globals: new Map(Object.entries(source).map(([k, v]) => [checksum(k), v])),
    });
    const names = new Map<number, string>(
        [...Object.keys(source), ...Object.keys(thug2), "change"].map((n) => [checksum(n), n]),
    );
    return new sp.Translator(
        [src],
        thug2Globals,
        () => true,
        [],
        [],
        names,
        scope === null ? {} : { scopeGlobals: scope },
    );
}

const asItems = (toks: sp.Tok[]): { kind: "tok"; tok: sp.Tok; orig: number }[] =>
    toks.map((t) => ({ kind: "tok", tok: t, orig: 0 }));
const spelled = (tr: sp.Translator, items: readonly { tok: sp.Tok }[]): string[] =>
    items.map((i) => (i.tok.t === 0x16 ? tr.text(i.tok.name()!) : `0x${i.tok.t.toString(16)}`));

test("scopeOf: every source global THUG2 hasn't is the game's own copy, a shared one when it differs or is changed (round PORTGAP 4)", () => {
    const tr = scopingTranslator(
        { differs: 1, same: 1, flips: 0, onlyMine: 5, Script2: 1, StartName: 1 },
        { differs: 0, same: 1, flips: 0 },
        ["flips"],
        "thps4",
        ["Script2"],
    );
    tr.thug2.startGlobals.add(checksum("StartName"));
    assert.equal(tr.scopeOf(checksum("differs")), checksum("thps4_global_differs"));
    assert.equal(tr.scopeOf(checksum("flips")), checksum("thps4_global_flips")); // (changed by the source: state)
    assert.equal(tr.scopeOf(checksum("same")), null); // (the same constant: THUG2's)
    // (round PORTGAP 4: before, a global THUG2 hasn't kept its bare name)
    assert.equal(tr.scopeOf(checksum("onlyMine")), checksum("thps4_global_onlyMine"));
    // (not a THUG2 script's name, nor an overlay start file's - the port's own definition of the name)
    assert.equal(tr.scopeOf(checksum("Script2")), null);
    assert.equal(tr.scopeOf(checksum("StartName")), null);
    assert.equal(tr.text(checksum("thps4_global_differs")), "thps4_global_differs");
});

test("scopeReferences: an argument naming a global THUG2 hasn't is renamed with it, not a name-valued one (round PORTGAP 4)", () => {
    const tr = scopingTranslator({ params_x: new qb.Struct([]), FLAG_X: 3, an_id: new qb.Name(checksum("x")) }, {});
    const items = asItems([
        tok(EOL),
        name("Cmd"),
        name("FLAG_X"),
        tok(EOL), // (an unnamed argument: THUG2's typed getters read the global through - renamed)
        name("Cmd"),
        name("params"),
        tok(0x07),
        name("params_x"),
        tok(EOL), // (a key's value - renamed)
        name("Cmd"),
        name("id"),
        tok(0x07),
        name("an_id"),
        tok(EOL), // (a name-valued global: the argument is the name itself - stays)
    ]);
    const after = spelled(tr, tr.scopeReferences(items) as { tok: sp.Tok }[]);
    assert.ok(after.includes("thps4_global_FLAG_X"));
    assert.ok(after.includes("thps4_global_params_x"));
    assert.ok(after.includes("an_id"));
});

test("scopeReferences: a global flag command's flag= is the flag's name, never the source's number (round PORTGAP 5)", () => {
    // (THUG1's `SetGlobalFlag flag=SKATER_UNLOCKED_IRONMAN` - a career's flag, kept by its name -, THPS4's `if
    // (GetGlobalFlag flag=BLOOD_OFF)` - 117 there, 461 in THUG2 -, a career's `PortedCareer_SetFlag career=thps3 flag=X`)
    const flags = { MINE: 3, BLOOD_OFF: 117 };
    const line = (...words: (string | number)[]): sp.Tok[] => [
        ...words.map((w) => (typeof w === "number" ? tok(w) : name(w))),
        tok(EOL),
    ];
    const tr = scopingTranslator(flags, { BLOOD_OFF: 461 });
    const items = asItems([
        ...line("SetGlobalFlag", "flag", 0x07, "MINE"),
        ...line("change", "x", 0x07, 0x0e, "GetGlobalFlag", "flag", 0x07, "BLOOD_OFF", 0x0f),
        ...line("PortedCareer_SetFlag", "career", 0x07, "thps3", "flag", 0x07, "MINE"),
    ]);
    const after = spelled(tr, tr.scopeReferences(items) as { tok: sp.Tok }[]);
    assert.equal(after.filter((w) => w === "MINE").length, 2);
    assert.ok(after.includes("BLOOD_OFF"));
    assert.ok(!after.some((w) => w.includes("_global_")));
    // (a level flag's flag= is a number, read through: the source's)
    const level = asItems(line("SetFlag", "flag", 0x07, "MINE"));
    assert.ok(
        spelled(tr, tr.scopeReferences([...asItems([tok(EOL)]), ...level]) as { tok: sp.Tok }[]).includes(
            "thps4_global_MINE",
        ),
    );
});

test("scopeReferences: a default parameter naming a global, an array's element (round PORTGAP 4)", () => {
    // (THPS3's `script GameStart DefaultGoalParams`; its skate shop's `Obj_FlagSet [FLAG_SKATESHOP_MAUL ...]`)
    const tr = scopingTranslator({ DefaultGoalParams: new qb.Struct([]), CANCEL_X: 1 }, {});
    const items = asItems([
        name("DefaultGoalParams"),
        tok(EOL),
        name("StartGap"),
        name("Flags"),
        tok(0x07),
        tok(0x05),
        name("CANCEL_X"),
        tok(0x06),
        tok(EOL),
    ]);
    const after = spelled(tr, tr.scopeReferences(items) as { tok: sp.Tok }[]);
    assert.equal(after[0], "thps4_global_DefaultGoalParams");
    // (an array's element is read as the global it names - Obj_FlagSet's [FLAG_A FLAG_B])
    assert.ok(after.includes("thps4_global_CANCEL_X"));
});

test("scopeReferences: a shared global the source's scripts change is its own copy in an argument too (round PORTGAP 4)", () => {
    // (THPS3's `if IsTrue FirstTimeFromSkateshop`: read THUG2's while `change` wrote THPS3's)
    const tr = scopingTranslator({ FirstTime: 1 }, { FirstTime: 1 }, ["FirstTime"]);
    const items = asItems([tok(EOL), name("IsTrue"), name("FirstTime"), tok(EOL)]);
    assert.ok(spelled(tr, tr.scopeReferences(items) as { tok: sp.Tok }[]).includes("thps4_global_FirstTime"));
});

test("globalsNs: a declared global's value names another declared one by its scoped name (round PORTGAP 4)", () => {
    const tr = scopingTranslator(
        { outer: new qb.Struct([[new qb.Name(checksum("c")), new qb.Name(checksum("inner"))]]), inner: [1] },
        {},
    );
    tr.names.set(checksum("c"), "c");
    tr.usedGlobals.add(checksum("outer"));
    tr.usedGlobals.add(checksum("inner"));
    const ns = tr.globalsNs();
    assert.match(ns, /thps4_global_outer = \{\s*c\s*=\s*thps4_global_inner\s*\}/);
    assert.match(ns, /thps4_global_inner = \[/);
});

test("stateGlobals: a changed global of the game's own files is the game's state, once - not the level's (round PORTGAP 4)", () => {
    // (THPS3's FirstTimeFromSkateshop: gameflow.qb's, set by the skate shop, read by every level)
    const tr = scopingTranslator({ FirstTime: 1, Constant: 2 }, {}, ["FirstTime"]);
    Object.assign(tr, { levelLabels: new Set(["level"]) });
    sp.takeStateGlobals();
    tr.usedGlobals.add(checksum("FirstTime"));
    tr.usedGlobals.add(checksum("Constant"));
    assert.match(tr.globalsNs(), /^thps4_global_Constant = 2\n$/);
    assert.deepEqual([...tr.stateGlobals()], [["thps4_global_FirstTime", "thps4_global_FirstTime = 1"]]);
    assert.deepEqual([...sp.takeStateGlobals().keys()], ["thps4_global_FirstTime"]);
    assert.equal(sp.takeStateGlobals().size, 0);
});

test("setGameChanged: a global another of the game's scripts changes is its state in every translator (round PORTGAP 4)", () => {
    // (THUG1's TOD_ENABLED: changed by a later level's scripts, read by an earlier level's career)
    sp.takeStateGlobals();
    sp.setGameChanged([checksum("TOD")]);
    const tr = scopingTranslator({ TOD: 1 }, {});
    Object.assign(tr, { levelLabels: new Set(["level"]) });
    tr.usedGlobals.add(checksum("TOD"));
    assert.equal(tr.globalsNs(), "");
    assert.deepEqual([...sp.takeStateGlobals().keys()], ["thps4_global_TOD"]);
    // (cleared with the state)
    const again = scopingTranslator({ TOD: 1 }, {});
    Object.assign(again, { levelLabels: new Set(["level"]) });
    again.usedGlobals.add(checksum("TOD"));
    assert.match(again.globalsNs(), /^thps4_global_TOD = 1\n$/);
});

test("text: a name the translator's names haven't is spelled as any source file spells it (round PORTGAP 4)", () => {
    // (THPS4's CPF_Scripts.qb calls GoalManager_AddCash, which only cash_icons.qb's names spell)
    const src = Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
        label: "cash_icons.qb",
        names: new Map<number, string>([[checksum("SomeCommand"), "SomeCommand"]]),
        scripts: new Map<number, sp.Tok[]>(),
        globals: new Map(),
    });
    const tr = new sp.Translator([src], fakeThug2(), () => true, [], [], new Map(), {});
    assert.equal(tr.text(checksum("SomeCommand")), "SomeCommand");
});

test("scopeReferences: a shared constant in an expression - not an argument, a key's value, a parameter or a key", () => {
    const tr = scopingTranslator({ differs: 1 }, { differs: 0 });
    const own = "thps4_global_differs";
    const items = asItems([
        tok(EOL), // (the default parameters)
        name("Cmd"),
        name("differs"),
        tok(EOL), // an argument: THUG2's constant, as THUG2's engine reads it (round PORTGAP 4: argumentGlobal)
        name("Cmd"),
        name("key"),
        tok(0x07),
        name("differs"),
        tok(EOL), // a key's value: likewise
        tok(0x2d),
        name("differs"),
        tok(EOL), // a parameter: stays
        name("change"),
        name("differs"),
        tok(0x07),
        tok(0x17, pack("<i", 2)),
        tok(EOL), // the write: the game's own
        name("local"),
        tok(0x07),
        name("differs"),
        tok(0x0b),
        tok(0x17, pack("<i", 1)),
        tok(EOL), // right side: read
        tok(0x39),
        tok(0x0e),
        name("differs"),
        tok(0x07),
        tok(0x17, pack("<i", 1)),
        tok(0x0f),
        tok(EOL), // (not (x == 1))
    ]);
    const before = spelled(tr, items);
    const after = spelled(tr, tr.scopeReferences(items) as { tok: sp.Tok }[]);
    const changed = after.flatMap((n, k) => (n !== before[k] ? [k] : []));
    assert.deepEqual(
        changed.map((k) => after[k]),
        [own, own, own],
    );
    assert.deepEqual(
        changed.map((k) => before[k - 1]),
        ["change", "0x7", "0xe"],
    ); // (change key; `local =`; an open parenthesis)
    assert.deepEqual([...tr.usedGlobals], [checksum("differs")]);
    assert.match(tr.globalsNs(), /^thps4_global_differs = 1\n$/);
});

test("a script's default parameters naming a source global THUG2 hasn't: declared (round REACH-T3GOALS2)", () => {
    // (THPS3's `script GameStart DefaultGoalParams`: the goals' default texts and cameras)
    const tr = scopingTranslator({ DefaultGoalParams: 1, unread: 2 }, {}, [], null);
    const script = checksum("GameStart");
    const body = [name("DefaultGoalParams"), tok(EOL), tok(EOL)];
    const source = Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
        label: "goal_scripts.qb",
        names: new Map<number, string>(),
        scripts: new Map<number, sp.Tok[]>([[script, body]]),
        globals: new Map(),
    });
    tr.where.set(script, source);
    tr.contexts.set(script, new Set());
    tr.translate(script, false);
    assert.deepEqual([...tr.usedGlobals], [checksum("DefaultGoalParams")]);
    assert.match(tr.globalsNs(), /^DefaultGoalParams = 1\n$/);
});

test("a repeat's count reading a source global THUG2 hasn't: declared (round PORTGAP)", () => {
    // (THPG's crib_get_object_which_is_turned_on: `while ... repeat (cap_max_pieces_allowed)`)
    const tr = scopingTranslator({ cap_max_pieces_allowed: 30 }, {}, [], null);
    const script = checksum("crib_get_object_which_is_turned_on");
    const body = [
        tok(EOL),
        tok(0x20),
        tok(EOL),
        name("Wait"),
        tok(EOL),
        tok(0x21),
        tok(0x0e),
        name("cap_max_pieces_allowed"),
        tok(0x0f),
        tok(EOL),
    ];
    const source = Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
        label: "cap_scripts.qb",
        names: new Map<number, string>(),
        scripts: new Map<number, sp.Tok[]>([[script, body]]),
        globals: new Map(),
    });
    tr.where.set(script, source);
    tr.contexts.set(script, new Set());
    Object.assign(tr, { command: (toks: readonly sp.Tok[]): sp.Tok[] => [...toks] });
    tr.translate(script, false);
    assert.deepEqual([...tr.usedGlobals], [checksum("cap_max_pieces_allowed")]);
});

test("a name the overlay's start-up files define is never declared by a level, whichever path names it (round STARTNAMES)", () => {
    // (THUG1's `script Get_Skaterlight_direction_levelsq {level_struct = level_NJ ...}`: level_NJ is the checksum of
    // the overlay's level list's level_nj - the level must not redefine it)
    const tr = scopingTranslator({ level_NJ: 1, own_cams: 2, panel_message_goal: 3 }, {}, [], null, [
        "panel_message_goal",
    ]);
    tr.thug2.startUpLevel({ level: "nj" });
    assert.ok(tr.thug2.startUpDefines(checksum("level_NJ")));
    assert.ok(tr.thug2.startUpDefines(checksum("Load_nj")));
    assert.ok(tr.provided.size === 0); // (the translator was made before: only a later one takes them as provided)
    const script = checksum("Get_Skaterlight_direction_levelsq");
    const body = [name("level_struct"), tok(0x07), name("level_NJ"), name("own_cams"), tok(EOL), tok(EOL)];
    const source = Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
        label: "skater_lights.qb",
        names: new Map<number, string>(),
        scripts: new Map<number, sp.Tok[]>([[script, body]]),
        globals: new Map(),
    });
    tr.where.set(script, source);
    tr.contexts.set(script, new Set());
    tr.translate(script, false);
    assert.deepEqual([...tr.usedGlobals], [checksum("own_cams")]);
    // (a converter's own path into the used globals - THUG2's script name and the start-up global alike: left out)
    tr.usedGlobals.add(checksum("level_NJ"));
    tr.usedGlobals.add(checksum("panel_message_goal"));
    assert.match(tr.globalsNs(), /^own_cams = 2\n$/);
    assert.deepEqual([...tr.startUpKept].sort(), [checksum("level_NJ"), checksum("panel_message_goal")].sort());
});

test("a scoped copy whose own name a start file defines is never declared by a level (round PORTGAP 3)", () => {
    // (a global of THUG2's name with another value is the game's copy, thps4_global_<name>; a start file defining that
    // name has it - the level would replace it and its unload take it away)
    const tr = scopingTranslator({ differs: 1, other: 2 }, { differs: 0, other: 0 });
    tr.usedGlobals.add(checksum("differs"));
    tr.usedGlobals.add(checksum("other"));
    tr.thug2.startGlobals.add(checksum("thps4_global_differs"));
    assert.match(tr.globalsNs(), /^thps4_global_other = 2\n$/);
});

test("Thug2.startUpFile: a start file's scripts and globals; a translator takes its scripts as provided (round STARTNAMES)", () => {
    const thug2 = fakeThug2();
    const data = Buffer.concat([
        nameTok("CarSetup"),
        EQ,
        Buffer.from([0x17]),
        pack("<i", 1),
        END,
        Buffer.from([0x23]),
        nameTok("DriveScript"),
        END,
        Buffer.from([0x24]),
        END,
        Buffer.from([0x00]),
    ]);
    thug2.startUpFile(data, "car_scripts.qb");
    assert.ok(thug2.startGlobals.has(checksum("CarSetup")));
    assert.ok(thug2.startScripts.has(checksum("DriveScript")));
    const tr = new sp.Translator([], thug2, () => true, [], [], new Map(), {});
    assert.ok(tr.provided.has(checksum("DriveScript")));
});

test("assignedGlobals: a source global THUG2 hasn't read on an assignment's right side is declared (round T1STORY)", () => {
    const tr = scopingTranslator({ table: 1, other: 2 }, {});
    tr.assignedGlobals([tok(0x0e), name("table"), tok(0x0f)]); // (`x = (table)`: read)
    tr.assignedGlobals([name("Cmd"), name("other")]); // (an argument: a name)
    assert.deepEqual([...tr.usedGlobals], [checksum("table")]);
    // (a statement `<local> = (other)`: through command)
    tr.command([tok(0x2d), name("local"), tok(0x07), tok(0x0e), name("other"), tok(0x0f)], new Set(), false);
    assert.deepEqual([...tr.usedGlobals].sort(), [checksum("table"), checksum("other")].sort());
    // (round PORTGAP 4: scoped - every brought global is the game's own copy)
    assert.match(
        tr.globalsNs(),
        /^thps4_global_other = 2\nthps4_global_table = 1\n$|^thps4_global_table = 1\nthps4_global_other = 2\n$/,
    );
});

test("condition: a source global THUG2 hasn't read in an if's expression is declared (round T1BRING)", () => {
    const tr = scopingTranslator({ flagged: 1, command_arg: 2 }, {});
    // `if (flagged)`: read; `if GotParam command_arg`: an argument, a name
    Object.assign(tr, {
        full: false,
        strictConditions: false,
        guard: null,
        proximInside: true,
        command: (toks: readonly sp.Tok[]): sp.Tok[] => [...toks],
    });
    tr.condition([tok(0x0e), name("flagged"), tok(0x0f)], new Set([sp.NONE]), false);
    tr.condition([name("GotParam"), name("command_arg")], new Set([sp.NONE]), false);
    assert.deepEqual([...tr.usedGlobals], [checksum("flagged")]);
});

test("shadowed: the source's names that resolve to THUG2's of the same name (round T1STORY)", () => {
    const tr = scopingTranslator({ shared: 1, own: 2 }, { shared: 5 }, ["x"], null, ["setter"]);
    tr.assignedGlobals([tok(0x0e), name("shared"), tok(0x0f), name("own")]);
    tr.require(checksum("setter"), sp.NONE); // (the source's script THUG2 has too: THUG2's runs)
    assert.deepEqual(
        [...tr.shadowed].sort(),
        [
            [checksum("shared"), "global"],
            [checksum("setter"), "script"],
        ].sort(),
    );
    // (a port that scopes its globals renames a differing one: not THUG2's)
    const scoped = scopingTranslator({ shared: 1 }, { shared: 5 });
    scoped.assignedGlobals([tok(0x0e), name("shared"), tok(0x0f)]);
    assert.equal(scoped.shadowed.size, 0);
});

// (round CORE75) The start-up script's `Change`s on the retail path: CD held, Bootstrap not, an unknown condition undecided.
test("startupValues: a global takes the value the start-up script leaves on the retail path", () => {
    const change = (n: string, v: number): sp.Tok[] => [
        name("change"),
        name(n),
        tok(0x07),
        tok(0x17, pack("<i", v)),
        tok(EOL),
    ];
    const iff = (cond: string, negate = false): sp.Tok[] => [
        tok(0x47, pack("<H", 0)),
        ...(negate ? [tok(0x39)] : []),
        name(cond),
        tok(EOL),
    ];
    const body = [
        ...iff("CD"),
        ...change("a", 0),
        tok(0x28),
        tok(EOL),
        ...iff("Bootstrap"),
        ...change("b", 0),
        tok(0x48, pack("<H", 0)),
        tok(EOL),
        ...change("c", 0),
        tok(0x28),
        tok(EOL),
        ...iff("IsDemo", true),
        ...change("e", 0),
        tok(0x28),
        tok(EOL),
        ...iff("SomeOtherCondition"),
        ...change("d", 0),
        tok(0x28),
        tok(EOL),
    ];
    const thug2Globals = Object.assign(fakeThug2(), {
        globals: new Set<number>(),
        scripts: new Set<number>(),
        globalValue: (): string | undefined => undefined,
    });
    const src = Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
        label: "startup.qb",
        names: new Map<number, string>(),
        scripts: new Map<number, sp.Tok[]>([[checksum("default_system_startup"), body]]),
        globals: new Map(["a", "b", "c", "d", "e", "f"].map((k) => [checksum(k), 1])),
    });
    const tr = new sp.Translator([src], thug2Globals, () => true, [], [], new Map(), { scopeGlobals: "thps4" });
    const value = (n: string): unknown => tr.globals.get(checksum(n));
    assert.deepEqual([value("a"), value("b"), value("c"), value("d"), value("e"), value("f")], [0, 1, 0, 1, 0, 1]);
    assert.deepEqual([...tr.startupChanges.keys()].sort(), ["a", "c", "e"].map(checksum).sort());
    assert.deepEqual([...tr.startupUndecided], [checksum("d")]);
    // (a game that isn't scoped keeps the declared values)
    const plain = new sp.Translator([src], thug2Globals, () => true, [], [], new Map(), {});
    assert.equal(plain.globals.get(checksum("a")), 1);
});

test("animationKeys: a value under Anim, or a parameter passed on as Anim, is an animation, never a script (round T3ANIMALS)", () => {
    // (THPS3's mainmenu.qb has a script StandIdle, and its peds' scripts cycle the clip StandIdle: `Obj_CycleAnim
    // Anim=StandIdle` was left out as a script value not brought)
    const source = Object.create(sp.Source.prototype) as sp.Source;
    const body = [name("Obj_CycleAnim"), name("Anim"), tok(0x07), tok(0x2d), name("Idle")];
    Object.assign(source, {
        label: "menu",
        names: new Map(),
        scripts: new Map([
            [checksum("StandIdle"), []],
            [checksum("Ped_Idle"), body],
        ]),
        globals: new Map(),
    });
    const [members, tableMembers] = sp.Thug2.memberTable();
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        cfuncs: new Set(CFUNC_NAMES.map(checksum)),
        members,
        tableMembers,
        scripts: new Set(),
        globals: new Set(),
        anims: new Set(),
        uses: new Map(),
        needs: new Map(),
    });
    const words = ["Obj_PlayAnim", "Anim", "Idle", "Other", "StandIdle", "Ped_Idle"];
    const tr = new sp.Translator([source], thug2, () => false, [], [], new Map(words.map((w) => [checksum(w), w])));
    assert.deepEqual(
        [...tr.animationKeys()].sort((a, b) => a - b),
        [checksum("Anim"), checksum("Idle")].sort((a, b) => a - b),
    );
    const play = (key: string): sp.Tok[] => [name("Obj_PlayAnim"), name(key), tok(0x07), name("StandIdle")];
    tr.keptIn.add("obj_playanim"); // (the animation commands are kept by the converter's own gate: the ped sets)
    assert.notEqual(tr.command(play("Anim"), new Set([sp.PED]), false), null);
    assert.notEqual(tr.command(play("Idle"), new Set([sp.PED]), false), null);
    // (another key naming the script still needs it)
    assert.equal(tr.command(play("Other"), new Set([sp.PED]), false), null);
    assert.equal(tr.leftOut.get("script value not available: StandIdle"), 1);
    // (round PORTGAP: LoadAnim's descChecksum names the clip it loads - THPS4's allanims.qb `LoadAnim name="..."
    // descChecksum=AnkleBust1`, which bails.qb also has a script of)
    tr.keptIn.add("loadanim");
    const load = [name("LoadAnim"), name(sp.ASSET_KEY), tok(0x07), name("StandIdle")];
    assert.notEqual(tr.command(load, new Set([sp.NONE]), false), null);
    assert.equal(tr.leftOut.get("script value not available: StandIdle"), 1);
});

test("objectExceptions: an engine whose objects had the exception commands as members gets the decomp's members", () => {
    const tr = (objectExceptions: boolean): sp.Translator =>
        new sp.Translator([], fakeThug2(), () => true, [], [], new Map(), {
            objectExceptions,
        });
    const on = tr(true);
    const off = tr(false);
    for (const [from, to] of Object.entries(sp.OBJECT_EXCEPTION_RENAMES)) {
        assert.equal(on.renames.get(checksum(from)), checksum(to));
        assert.equal(off.renames.has(checksum(from)), false);
    }
    assert.equal(on.renames.get(checksum("SkaterInRadius")), checksum("ObjectInRadius")); // (RENAMES still)
});

test("FLAG_RENAMES: THPS4's / THUG1's NoRotation is the decomp's lock flag no_rotate, in every translation", () => {
    // (the flag the decomp's lock component reads - src/engine/objects/lock_obj.cpp kKeepOrientation 0xD74A6981)
    assert.equal(checksum(sp.FLAG_RENAMES.NoRotation!), 0xd74a6981);
    const tr = new sp.Translator([], fakeThug2(), () => true, [], [], new Map(), {});
    assert.equal(tr.renames.get(checksum("NoRotation")), 0xd74a6981);
});

test("appendScripts: a renamed command's new name written though the caller's names haven't it", () => {
    const code = Buffer.concat([
        Buffer.from([0x01, 0x16]),
        pack("<I", checksum("Obj_SetObjectException")),
        Buffer.from([0x01]),
    ]);
    const out = sp.appendScripts(Buffer.from([0x00]), new Map([[checksum("x"), code]]), new Map());
    assert.ok(out.includes(Buffer.from("Obj_SetObjectException\0", "latin1")));
});

test("MakeSkaterGoto to a skater-file state THUG2 lacks: brought with its closure, or the career's skater layer's by name (round PUSHPED, D-108)", () => {
    // (THPS4's sk4_PedCollision.qb Ped_FallDownState `MakeSkaterGoto SkaterPushPed`: tricks.qb's state, which goes to
    // THUG2's FlailHitWall; a state of it calls another of the skater files' scripts, which comes along; a level script
    // calling a skater-file script directly - not a state - doesn't bring it)
    const EOL_TOK = tok(0x01);
    const source = (label: string, scripts: [string, sp.Tok[]][]): sp.Source => {
        const s = Object.create(sp.Source.prototype) as sp.Source;
        Object.assign(s, {
            label,
            names: new Map(),
            scripts: new Map(scripts.map(([n, body]) => [checksum(n), [EOL_TOK, ...body, EOL_TOK]])),
            globals: new Map(),
        });
        return s;
    };
    const tricks = source("tricks.qb", [
        ["SkaterPushPed", [name("PushPedHelper"), EOL_TOK, name("Goto"), name("FlailHitWall")]],
        ["PushPedHelper", [name("FlailVibrate"), EOL_TOK, name("SetTrickName")]],
        ["OtherSkaterScript", [name("FlailVibrate")]],
    ]);
    const peds = source("sk4_PedCollision.qb", [
        ["Ped_FallDownState", [name("MakeSkaterGoto"), name("SkaterPushPed")]],
        ["Ped_Other", [name("OtherSkaterScript"), EOL_TOK, name("SetTrickName")]],
    ]);
    const [members, tableMembers] = sp.Thug2.memberTable();
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        cfuncs: new Set(CFUNC_NAMES.map(checksum)),
        members,
        tableMembers,
        scripts: new Set(["FlailHitWall", "FlailVibrate"].map(checksum)),
        globals: new Set(),
        anims: new Set(),
        uses: new Map(),
        needs: new Map(),
    });
    const words = ["MakeSkaterGoto", "SkaterPushPed", "PushPedHelper", "OtherSkaterScript", "Goto", "FlailHitWall"];
    const translator = (skaterLayer: boolean): sp.Translator =>
        new sp.Translator(
            [tricks, peds],
            thug2,
            (label) => label !== "tricks.qb",
            [],
            [],
            new Map(words.map((w) => [checksum(w), w])),
            {
                skaterLayer,
                // (MakeSkaterGoto is LEFT_OUT: a converter keeps it - keptIn - with core's rewrite)
                keptIn: ["MakeSkaterGoto"],
                rewrites: new Map([
                    [checksum("MakeSkaterGoto"), sp.skaterGotoRewrite(new Set(), new Set(), () => null)],
                ]),
            },
        );
    assert.equal(sp.SKATER_FILES.test("Tricks.qb"), true);
    assert.equal(sp.SKATER_FILES.test("sk4_PedCollision.qb"), false);
    // free skate: the state and the script of the skater files it reaches brought, run by the skater
    const free = translator(false);
    const out = free.run([
        [checksum("Ped_FallDownState"), sp.PED],
        [checksum("Ped_Other"), sp.PED],
    ]);
    assert.equal(out.has(checksum("SkaterPushPed")), true);
    assert.equal(out.has(checksum("PushPedHelper")), true);
    assert.deepEqual([...free.contexts.get(checksum("SkaterPushPed"))!], [sp.SKATER]);
    assert.equal(out.has(checksum("OtherSkaterScript")), false);
    // (LEFT_OUT's skater commands: the state's own, kept; a level script's left out, as before)
    const has = (script: string, word: string): boolean =>
        out.get(checksum(script))!.includes(Buffer.concat([Buffer.from([0x16]), pack("<I", checksum(word))]));
    assert.equal(has("PushPedHelper", "SetTrickName"), true);
    assert.equal(has("Ped_Other", "SetTrickName"), false);
    assert.equal(free.leftOut.get("script not available: SkaterPushPed"), undefined);
    // a career: the skater layer's, kept by name, not brought
    const career = translator(true);
    const careerOut = career.run([[checksum("Ped_FallDownState"), sp.PED]]);
    assert.equal(careerOut.has(checksum("SkaterPushPed")), false);
    assert.equal(career.leftOut.get("script not available: SkaterPushPed"), undefined);
    assert.notEqual(career.command([name("MakeSkaterGoto"), name("SkaterPushPed")], new Set([sp.PED]), false), null);
});

test("MakeSkaterGoto to a state of a file the translation brings: the skater's own state, LEFT_OUT's skater commands kept (round T3TUT)", () => {
    // (THPS3's tutorials.qb Tut_Start_Node `MakeSkaterGoto SkaterWaitingForTurorial`: the state holds the skater while
    // the chapter list is up - SetTrickName stands for its DisablePlayerInput / PlayAnim...; a script it only calls
    // keeps the level's rule)
    const EOL_TOK = tok(0x01);
    const s = Object.create(sp.Source.prototype) as sp.Source;
    Object.assign(s, {
        label: "tutorials.qb",
        names: new Map(),
        scripts: new Map(
            (
                [
                    ["Tut_Start_Node", [name("MakeSkaterGoto"), name("Waiting"), EOL_TOK, name("Helper")]],
                    ["Waiting", [name("SetTrickName")]],
                    ["Helper", [name("SetTrickName")]],
                ] as [string, sp.Tok[]][]
            ).map(([n, body]) => [checksum(n), [EOL_TOK, ...body, EOL_TOK]]),
        ),
        globals: new Map(),
    });
    const [members, tableMembers] = sp.Thug2.memberTable();
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        cfuncs: new Set(CFUNC_NAMES.map(checksum)),
        members,
        tableMembers,
        scripts: new Set(),
        globals: new Set(),
        anims: new Set(),
        uses: new Map(),
        needs: new Map(),
    });
    const words = ["MakeSkaterGoto", "Waiting", "Helper", "SetTrickName", "Tut_Start_Node"];
    const tr = new sp.Translator([s], thug2, () => true, [], [], new Map(words.map((w) => [checksum(w), w])), {
        keptIn: ["MakeSkaterGoto"],
        rewrites: new Map([[checksum("MakeSkaterGoto"), sp.skaterGotoRewrite(new Set(), new Set(), () => null)]]),
    });
    const out = tr.run([[checksum("Tut_Start_Node"), sp.NONE]]);
    const has = (script: string, word: string): boolean =>
        out.get(checksum(script))!.includes(Buffer.concat([Buffer.from([0x16]), pack("<I", checksum(word))]));
    assert.equal(has("Waiting", "SetTrickName"), true);
    assert.equal(has("Helper", "SetTrickName"), false);
});

test("scriptNeeds: an `if (<ObjType> = <type>)` branch counts only for an object of that type (round PUSHPED)", () => {
    // (THUG2's bails.qb GeneralBail: `Obj_GetType  if (<ObjType> = OBJECT_TYPE_PED)  goto Ped_Skater_BeginBail  endif`
    // - the ped branch made every bail need the ped logic, so the skater's own bail states were refused to it)
    const thug2 = fakeThug2();
    const [members] = sp.Thug2.memberTable();
    Object.assign(thug2, {
        members,
        scripts: new Set([checksum("Bail"), checksum("PedBail")]),
        uses: new Map(),
        needs: new Map(),
    });
    thug2.uses.set(
        checksum("Bail"),
        sp.Thug2.commandsOf(
            t2(
                ...["Obj_GetType", EOL],
                ...[0x47, 0x0e, 0x2d, "ObjType", 0x07, "OBJECT_TYPE_PED", 0x0f, EOL, "Goto", "PedBail", EOL, 0x28, EOL],
                ...["Vibrate", "actuator", EOL],
            ),
        ),
    );
    thug2.uses.set(checksum("PedBail"), sp.Thug2.commandsOf(t2(...["Obj_LockToObject", EOL])));
    const needs = (type: number | null): string[] =>
        [...thug2.scriptNeeds(checksum("Bail"), null, undefined, type)].sort();
    const ped = sp.CONTEXT_OBJECT_TYPES[sp.PED]!;
    const skater = sp.CONTEXT_OBJECT_TYPES[sp.SKATER]!;
    assert.equal(ped, checksum("OBJECT_TYPE_PED"));
    // (Obj_GetType is the composite object's member)
    assert.deepEqual(needs(skater), ["compositeobject", "vibration"]);
    assert.deepEqual(needs(ped), ["compositeobject", "lockobj", "vibration"]);
    assert.deepEqual(needs(null), ["compositeobject", "lockobj", "vibration"]);
});

test("a brought skater state's clips are THUG2's skater's by kind; a clip THUG2's skater loads stays (round FREEANIMS, D-111)", () => {
    // (THPS4's tricks.qb SkaterPushPed: `if AnimEquals [CrouchIdle SkateIdle Land MongoPushCycle PushCycle]` and
    // `if AnimEquals [runout runoutquick Smackwallupright] goto Bailsmack Params = {SmackAnim = Smackwallupright}`;
    // bails.qb BailSmack plays `Anim = <SmackAnim>` - SmackAnim is an animation key)
    const EOL_TOK = tok(0x01);
    const tricks = Object.create(sp.Source.prototype) as sp.Source;
    const bails = Object.create(sp.Source.prototype) as sp.Source;
    Object.assign(bails, {
        label: "bails.qb",
        names: new Map(),
        scripts: new Map([
            [
                checksum("BailSmack"),
                [EOL_TOK, name("PlayAnim"), name("Anim"), tok(0x07), tok(0x2d), name("SmackAnim"), EOL_TOK],
            ],
        ]),
        globals: new Map(),
    });
    Object.assign(tricks, { label: "tricks.qb", names: new Map(), scripts: new Map(), globals: new Map() });
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        scripts: new Set(["animload_THPS6_human", "animload_THPS6_human_0"].map(checksum)),
        bodies: new Map([[checksum("animload_THPS6_human"), new Set([checksum("animload_THPS6_human_0")])]]),
        animLoads: new Map([
            [checksum("animload_THPS6_human_0"), new Set(["CrouchIdle", "RunOutQuick"].map(checksum))],
        ]),
        skaterAnimsMemo: null,
    });
    assert.deepEqual([...thug2.skaterAnims()].sort(), ["CrouchIdle", "RunOutQuick"].map(checksum).sort());
    const words = ["AnimEquals", "CrouchIdle", "SkateIdle", "runout", "runoutquick", "Smackwallupright", "SmackAnim"];
    const tr = new sp.Translator(
        [tricks, bails],
        thug2,
        () => true,
        [],
        [],
        new Map(words.map((w) => [checksum(w), w])),
    );
    assert.equal(tr.animationKeys().has(checksum("SmackAnim")), true);
    const names = (toks: sp.Tok[]): (string | number)[] =>
        toks.map((t) => (t.t === 0x16 ? (THUG2_NAMES.get(t.name()!) ?? t.name()!) : t.t));
    const THUG2_NAMES = new Map(
        [...words, "goto", "Bailsmack", "Params", ...Object.values(sp.THUG2_CLIPS).flat()].map((w) => [checksum(w), w]),
    );
    const test1 = [
        name("AnimEquals"),
        tok(0x05),
        name("CrouchIdle"),
        name("SkateIdle"),
        name("runout"),
        name("Smackwallupright"),
        tok(0x06),
    ];
    assert.deepEqual(names(tr.skaterClips(test1, true)), [
        "AnimEquals",
        0x05,
        "CrouchIdle",
        "SkateIdle",
        ...sp.THUG2_CLIPS.run_out,
        ...sp.THUG2_CLIPS.wall_smack_upright,
        0x06,
    ]);
    const play = [
        name("goto"),
        name("Bailsmack"),
        name("Params"),
        tok(0x07),
        tok(0x03),
        name("SmackAnim"),
        tok(0x07),
        name("Smackwallupright"),
        tok(0x04),
    ];
    assert.deepEqual(names(tr.skaterClips(play, true)), [
        "goto",
        "Bailsmack",
        "Params",
        0x07,
        0x03,
        "SmackAnim",
        0x07,
        "Bail_Wall_FWD_Regular",
        0x04,
    ]);
    // (a bare name after AnimEquals, and THUG2's own clip of a name)
    assert.deepEqual(names(tr.skaterClips([name("AnimEquals"), name("runoutquick")], false)), [
        "AnimEquals",
        "runoutquick",
    ]);
    assert.equal(tr.skaterClipUses.get("SkateIdle: never played by the source game - kept"), 1);
    assert.equal(tr.skaterClipUses.get("CrouchIdle: THUG2's clip of the name"), 1);
    // every clip of the table is a kind THUG2 has, and every kind's clips are named
    for (const kind of Object.values(sp.SOURCE_CLIP_KINDS))
        if (kind !== null) assert.ok(sp.THUG2_CLIPS[kind].length > 0);
});

test("a career's skater layer keeps a brought state's own clips (round GOALSWEEP)", () => {
    // (THPS4's bails.qb Spasmodic, which Junkyard's mines send the career's skater to: `GeneralBail {Anim1 = Spasmodic}`
    // - free skate's mapping put THUG2's spin bail there, the career's skater plays THPS4's own clip)
    const EOL_TOK = tok(0x01);
    const bails = Object.create(sp.Source.prototype) as sp.Source;
    Object.assign(bails, {
        label: "bails.qb",
        names: new Map(),
        scripts: new Map([
            [checksum("Spasmodic"), [EOL_TOK, name("PlayAnim"), name("Anim"), tok(0x07), name("Spasmodic"), EOL_TOK]],
        ]),
        globals: new Map(),
    });
    const [members, tableMembers] = sp.Thug2.memberTable();
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        cfuncs: new Set(CFUNC_NAMES.map(checksum)),
        members,
        tableMembers,
        scripts: new Set(["animload_THPS6_human", "animload_THPS6_human_0"].map(checksum)),
        bodies: new Map([[checksum("animload_THPS6_human"), new Set([checksum("animload_THPS6_human_0")])]]),
        animLoads: new Map([[checksum("animload_THPS6_human_0"), new Set([checksum("Bail_Spin_FWD_Regular")])]]),
        skaterAnimsMemo: null,
        globals: new Set(),
        anims: new Set(),
        uses: new Map(),
        needs: new Map(),
    });
    const has = (out: Map<number, Buffer>, word: string): boolean =>
        out.get(checksum("Spasmodic"))!.includes(Buffer.concat([Buffer.from([0x16]), pack("<I", checksum(word))]));
    const run = (skaterLayer: boolean): Map<number, Buffer> => {
        const tr = new sp.Translator(
            [bails],
            thug2,
            () => true,
            [],
            [],
            new Map([[checksum("Spasmodic"), "Spasmodic"]]),
            {
                skaterLayer,
            },
        );
        tr.skaterStates.add(checksum("Spasmodic"));
        return tr.run([[checksum("Spasmodic"), sp.SKATER]]);
    };
    // (the career: THPS4's clip; free skate: THUG2's of its kind)
    assert.equal(has(run(true), "Bail_Spin_FWD_Regular"), false);
    assert.equal(has(run(false), "Bail_Spin_FWD_Regular"), true);
});

test("FREEANIMS2: a state a brought skater state goes to that THUG2 has differently is the source's, under a port name", () => {
    // (round FREEANIMS2, D-118) THPS4's SkaterPushPed `goto FlailHitWall` - THPS4's FlailHitWall `goto FlailLeft`, THUG2's
    // `Baildone` + `goto FlailLeft`: the source's brought as thps4_FlailHitWall; Baildone (the same in both) stays THUG2's
    const EOL_TOK = tok(0x01);
    const tricks = Object.create(sp.Source.prototype) as sp.Source;
    const flail = [EOL_TOK, name("goto"), name("FlailLeft"), EOL_TOK];
    const same = [EOL_TOK, name("ClearExceptions"), EOL_TOK];
    Object.assign(tricks, {
        label: "tricks.qb",
        names: new Map([
            [checksum("FlailHitWall"), "FlailHitWall"],
            [checksum("PushPedHelper"), "PushPedHelper"],
        ]),
        scripts: new Map([
            [checksum("FlailHitWall"), flail],
            [checksum("Baildone"), same],
            [checksum("PushPedHelper"), same],
        ]),
        globals: new Map(),
    });
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        scripts: new Set(["FlailHitWall", "Baildone"].map(checksum)),
        cfuncs: new Set(),
        members: new Map(),
        scriptNames: new Map(),
        scriptBodies: new Map([
            [checksum("FlailHitWall"), [EOL_TOK, name("Baildone"), EOL_TOK, name("goto"), name("FlailLeft"), EOL_TOK]],
            [checksum("Baildone"), [EOL_TOK, name("ClearExceptions"), tok(0x02, Buffer.alloc(4)), EOL_TOK]],
        ]),
    });
    const words = [
        "goto",
        "GotoRandomScript",
        "SetException",
        "Ex",
        "Scr",
        "MakeSkaterGoto",
        "FlailHitWall",
        "Baildone",
    ];
    const tr = new sp.Translator([tricks], thug2, () => true, [], [], new Map(words.map((w) => [checksum(w), w])), {
        scopeGlobals: "thps4",
    });
    const port = checksum("thps4_FlailHitWall");
    const ids = (toks: sp.Tok[]): number[] => toks.flatMap((t) => (t.t === 0x16 ? [t.name()!] : []));
    // a Goto, an exception's script, a GotoRandomScript's list - in a brought state
    assert.deepEqual(ids(tr.sourceStates([name("goto"), name("FlailHitWall")], true)), [checksum("goto"), port]);
    assert.deepEqual(
        ids(
            tr.sourceStates(
                [
                    name("SetException"),
                    name("Ex"),
                    tok(0x07),
                    name("FlailHitWall"),
                    name("Scr"),
                    tok(0x07),
                    name("FlailHitWall"),
                ],
                true,
            ),
        ),
        [checksum("SetException"), checksum("Ex"), checksum("FlailHitWall"), checksum("Scr"), port],
    );
    assert.deepEqual(
        ids(
            tr.sourceStates(
                [name("GotoRandomScript"), tok(0x05), name("FlailHitWall"), name("Baildone"), tok(0x06)],
                true,
            ),
        ),
        [checksum("GotoRandomScript"), port, checksum("Baildone")],
    );
    // (round PLATFORMTESTS, D-158) a call of a script in a brought state: the source's own where it differs (THPS4's
    // BloodSmall calling `BloodOn <...>`), THUG2's where it's the same; not a `name = value`, not outside a brought state
    assert.deepEqual(ids(tr.sourceStates([name("FlailHitWall"), tok(0x2c)], true)), [port]);
    assert.deepEqual(ids(tr.sourceStates([name("Baildone")], true)), [checksum("Baildone")]);
    assert.deepEqual(ids(tr.sourceStates([name("FlailHitWall"), tok(0x07), name("Baildone")], true)), [
        checksum("FlailHitWall"),
        checksum("Baildone"),
    ]);
    assert.deepEqual(ids(tr.sourceStates([name("FlailHitWall")], false)), [checksum("FlailHitWall")]);
    // a script THUG2 hasn't that a port calls comes under the port's game name too (THPS4's SkaterBloodOn calling
    // skutils.qb's VerifyParam, which another career's layer defines by its own name); outside a port, as it is
    tr.translating = port;
    const helper = checksum("thps4_PushPedHelper");
    assert.deepEqual(ids(tr.sourceStates([name("PushPedHelper")], true)), [helper]);
    assert.equal(
        tr.where.get(helper)!.scripts.get(helper),
        tr.where.get(checksum("PushPedHelper"))!.scripts.get(checksum("PushPedHelper")),
    );
    tr.translating = checksum("SkaterPushPed");
    assert.deepEqual(ids(tr.sourceStates([name("PushPedHelper")], true)), [checksum("PushPedHelper")]);
    tr.translating = null;
    // elsewhere only MakeSkaterGoto's
    assert.deepEqual(ids(tr.sourceStates([name("goto"), name("FlailHitWall")], false)), [
        checksum("goto"),
        checksum("FlailHitWall"),
    ]);
    assert.deepEqual(ids(tr.sourceStates([name("MakeSkaterGoto"), name("FlailHitWall")], false)), [
        checksum("MakeSkaterGoto"),
        port,
    ]);
    // the port name's script is the source's body, from a skater file, named
    assert.equal(tr.where.get(port)!.scripts.get(port), flail);
    assert.equal(tr.inSkaterFile(port), true);
    assert.equal(tr.isThps3Script(port), true);
    assert.equal(tr.names.get(port), "thps4_FlailHitWall");
    assert.equal(tr.ownStates.get(checksum("Baildone")), null);
    // the career's skater layer holds the source's states by name: nothing renamed
    const career = new sp.Translator([tricks], thug2, () => true, [], [], new Map(), { skaterLayer: true });
    assert.deepEqual(ids(career.sourceStates([name("goto"), name("FlailHitWall")], true)), [
        checksum("goto"),
        checksum("FlailHitWall"),
    ]);
});

test("FREEANIMS3: THUG2's skating move set stays THUG2's; the source's bails and flails are brought (D-119)", () => {
    // (round FREEANIMS3, D-119) THUG2's skater: OnGroundExceptions declares the skater's state (a skating exception set);
    // OnGroundAI / Land2 install it, Land and HandBrake hand over to them; FlailLeft installs FlailExceptions (declares
    // nothing), FlailHitWall hands over to FlailLeft, Baildone ends a bail (NotInBail), YawBail's Bail_Spin runs
    // GeneralBail (InBail). SkaterInit is the engine's reset state.
    const EOL_TOK = tok(0x01);
    const line = (...words: (string | sp.Tok)[]): sp.Tok[] => [
        ...words.map((w) => (typeof w === "string" ? name(w) : w)),
        EOL_TOK,
    ];
    const body = (...lines: sp.Tok[][]): sp.Tok[] => [EOL_TOK, ...lines.flat()];
    const thug2Bodies: [string, sp.Tok[]][] = [
        ["OnGroundExceptions", body(line("LaunchStateChangeEvent", "State", tok(0x07), "Skater_OnGround"))],
        ["OnGroundAI", body(line("OnGroundExceptions"), line("goto", "HandBrake"))],
        ["HandBrake", body(line("goto", "OnGroundAI"))],
        ["Land", body(line("goto", "Land2"), line("goto", "YawBail"))],
        ["Land2", body(line("OnGroundExceptions"), line("goto", "OnGroundAI"))],
        ["FlailExceptions", body(line("SetException", "Ex", tok(0x07), "CarBail", "Scr", tok(0x07), "CarBail"))],
        ["FlailLeft", body(line("FlailExceptions"), line("goto", "OnGroundAI"))],
        ["FlailHitWall", body(line("Baildone"), line("goto", "FlailLeft"))],
        ["Baildone", body(line("NotInBail"), line("OnGroundExceptions"), line("goto", "OnGroundAI"))],
        ["YawBail", body(line("goto", "Bail_Spin"))],
        ["Bail_Spin", body(line("GeneralBail"))],
        ["GeneralBail", body(line("InBail"), line("LaunchStateChangeEvent", "State", tok(0x07), "Skater_InBail"))],
        ["SkaterInit", body(line("ClearAllExceptionGroups"), line("goto", "Switch_OnGroundAi"))],
    ];
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        scripts: new Set(thug2Bodies.map(([n]) => checksum(n))),
        cfuncs: new Set(),
        members: new Map(),
        scriptNames: new Map(),
        scriptBodies: new Map(thug2Bodies.map(([n, b]) => [checksum(n), b])),
    });
    const skating = thug2.skatingStates();
    for (const n of ["OnGroundAI", "HandBrake", "Land", "Land2", "SkaterInit"]) assert.ok(skating.has(checksum(n)), n);
    for (const n of ["FlailLeft", "FlailHitWall", "Baildone", "YawBail", "Bail_Spin", "GeneralBail"])
        assert.ok(!skating.has(checksum(n)), n);
    // the source's (THPS4's) Land and FlailHitWall differ from THUG2's: its FlailHitWall is brought, its Land isn't
    const tricks = Object.create(sp.Source.prototype) as sp.Source;
    Object.assign(tricks, {
        label: "tricks.qb",
        names: new Map(),
        scripts: new Map([
            [checksum("FlailHitWall"), body(line("goto", "FlailLeft"))],
            [checksum("Land"), body(line("goto", "PitchBail"))],
        ]),
        globals: new Map(),
    });
    const words = new Map(["FlailHitWall", "Land"].map((w) => [checksum(w), w]));
    const tr = new sp.Translator([tricks], thug2, () => true, [], [], words, { scopeGlobals: "thps4" });
    assert.equal(tr.ownState(checksum("Land")), null);
    assert.equal(tr.ownState(checksum("FlailHitWall")), checksum("thps4_FlailHitWall"));
});

test("anyRunner: a command of a script several kinds of object share stays when one of them has it", () => {
    const tr = memberTranslator();
    const kept = (...contexts: sp.Context[]): boolean =>
        tr.command([name("OnGround")], new Set(contexts), false) !== null;
    // (OnGround: the skater's alone)
    assert.equal(kept(sp.SKATER), true);
    assert.equal(kept(sp.SKATER, sp.OBJECT), true);
    assert.equal(kept(sp.OBJECT), false);
    assert.equal(kept(sp.OBJECT, sp.PED), false);
});

test("closeCase: a case the source left empty shares the next one's statements; one whose statements were left out does nothing (round GOALSWEEP)", () => {
    const body = (sw: { body: number; empty: boolean }): string[] => {
        const items: Parameters<typeof sp.Translator.closeCase>[1] = [];
        sp.Translator.closeCase({ id: 1, k: 1, open: "case", ...sw }, items, 0);
        return items.map((i) => i.kind);
    };
    assert.deepEqual(body({ body: 0, empty: true }), ["swjump", "label"]);
    assert.deepEqual(body({ body: 0, empty: false }), ["tok", "tok", "tok", "swjump", "label"]);
    assert.deepEqual(body({ body: 2, empty: false }), ["swjump", "label"]);
});

test("condition: one asked of an object stays a question to that object (round GOALSWEEP)", () => {
    const tr = memberTranslator();
    const asked = [name("TRG_Ped01"), tok(0x42), name("Obj_FlagNotSet"), name("SOME_FLAG")];
    const out = tr.condition(asked, new Set([sp.OBJECT]), false);
    assert.deepEqual(
        out.map((t) => t.name()),
        asked.map((t) => t.name()),
    );
});

test("an endless loop that lost a statement gets a frame's wait only where its body no longer waits every time round (round SCRIPTDIFF)", () => {
    const EOL_TOK = tok(0x01);
    const frames = [name("Wait"), tok(0x17, pack("<i", 1)), name("frames")];
    const loop = (...body: sp.Tok[][]): sp.Tok[] => [
        EOL_TOK,
        tok(0x20),
        EOL_TOK,
        ...body.flatMap((s) => [...s, EOL_TOK]),
        tok(0x21),
        EOL_TOK,
    ];
    const s = Object.create(sp.Source.prototype) as sp.Source;
    Object.assign(s, {
        label: "loops.qb",
        names: new Map(),
        scripts: new Map([
            [checksum("Waits"), loop([name("NoSuchCommand")], frames)],
            [
                checksum("WaitsInIf"),
                loop([name("NoSuchCommand")], [tok(0x25), name("GotParam"), name("x")], frames, [tok(0x28)]),
            ],
            [checksum("Spins"), loop([name("NoSuchCommand")], [name("Obj_WaitAnimFinished")])],
        ]),
        globals: new Map(),
    });
    const tr = memberTranslator();
    const out = new sp.Translator([s], tr.thug2, () => true, [], [], new Map(), { full: true }).run([
        [checksum("Waits"), sp.NONE],
        [checksum("WaitsInIf"), sp.NONE],
        [checksum("Spins"), sp.NONE],
    ]);
    const waits = (script: string): number => {
        const body = out.get(checksum(script))!;
        const word = Buffer.concat([Buffer.from([0x16]), pack("<I", checksum("Wait"))]);
        let n = 0;
        for (let k = body.indexOf(word); k >= 0; k = body.indexOf(word, k + 1)) n += 1;
        return n;
    };
    assert.equal(waits("Waits"), 1); // (its own Wait 1 frames only)
    assert.equal(waits("WaitsInIf"), 2); // (a Wait inside an if: none added)
    assert.equal(waits("Spins"), 1); // (the added frame's wait)
});

test("a guarded statement's argument random: its closing jumps land on the statement's line end, inside the guard (round THUG1CAREER)", () => {
    // THUG1's NJ_scripts.qb NJ_Goal_Collect5_GotDeck: `GO_G_COLLECT5_SkatePart_02:Obj_Hover Amp=random(...)
    // Freq=random(...)` - a member of a level object, so guarded (`if IsAlive name=... ... endif`); the random's branches
    // join at the token after the statement, its line end.
    const at = (t: number, k: number, p: Buffer = Buffer.alloc(0), targets: number[] | null = null): sp.Tok =>
        new sp.Tok(t, p, k, targets, targets ? targets.map(() => 1) : null);
    const int = (v: number): Buffer => pack("<i", v);
    const body: sp.Tok[] = [
        at(EOL, 0),
        sp.nameTok(checksum("TRG_Ped01"), 1),
        at(0x42, 2),
        sp.nameTok(checksum("Obj_Hover"), 3),
        sp.nameTok(checksum("Amp"), 4),
        at(0x07, 5),
        // random { 1 {5} 1 {10} } : branches at 7 and 9, each but the last closed by a jump to the line end (10)
        at(0x2f, 6, Buffer.alloc(0), [7, 9]),
        at(0x17, 7, int(5)),
        at(0x2e, 8, Buffer.alloc(0), [10]),
        at(0x17, 9, int(10)),
        at(EOL, 10),
    ];
    const s = Object.create(sp.Source.prototype) as sp.Source;
    Object.assign(s, {
        label: "guard.qb",
        names: new Map(),
        scripts: new Map([[checksum("Guarded"), body]]),
        globals: new Map(),
    });
    const tr = memberTranslator();
    const out = new sp.Translator(
        [s],
        tr.thug2,
        () => true,
        [checksum("TRG_Ped01")],
        [checksum("TRG_Ped01")],
        new Map(),
        {
            objects: new Map<number, sp.ObjectContext>([[checksum("TRG_Ped01"), sp.OBJECT]]), // (THUG1's form: guarded)
            full: true,
        },
    ).run([[checksum("Guarded"), sp.NONE]]);
    const code = out.get(checksum("Guarded"))!;
    const toks = [...qb.tokens(code, true)];
    const endif = toks.findIndex(([, t]) => t === 0x28);
    assert.ok(endif > 0, "guarded");
    const lineEnd = toks[endif - 1]!;
    assert.equal(lineEnd[1], EOL);
    // (the jump closing the first branch lands on the line end before the endif)
    const [jumpAt, , jump] = toks.find(([, t]) => t === 0x2e)!;
    assert.equal(jumpAt + 5 + jump.readInt32LE(0), lineEnd[0]);
});

// (round T1STORY) RunScriptOnObject's script is a script the statement sends its object to (brought along)
test("stateIndices: RunScriptOnObject's script", () => {
    const toks = [name("RunScriptOnObject"), name("ID"), tok(0x07), tok(0x2d), name("ID"), name("init_object2")];
    assert.deepEqual(sp.stateIndices(toks, false), [5]);
    // (a script handed in a parameter: none of the names after it)
    assert.deepEqual(
        sp.stateIndices([name("SpawnScript"), tok(0x2d), name("scr"), name("NotSessionSpecific")], false),
        [],
    );
});

// (round PORTGAP) A script-running command's flags are never its script: THP8's `SpawnScript NoQbId
// Chalk_AnnounceStateUI` (NoQbId SpawnScript's flag 0x01917DF2) spawns Chalk_AnnounceStateUI; the first other unnamed name is
test("stateIndices / scriptArgument: the first unnamed name that isn't the command's flag is its script", () => {
    const spawn = [
        name("SpawnScript"),
        name("NoQbId"),
        name("Chalk_AnnounceStateUI"),
        name("params"),
        tok(0x07),
        tok(0x03),
        tok(0x04),
    ];
    assert.equal(checksum("NoQbId"), 0x01917df2);
    assert.deepEqual(sp.stateIndices(spawn, false), [2]);
    const obj = [name("Obj_SpawnScript"), name("blink_run_timer"), name("PauseWithObject")];
    assert.deepEqual(sp.stateIndices(obj, false), [1]);
    assert.deepEqual(sp.stateIndices([name("Goto"), name("X"), name("on")], false), [1]);
    assert.equal(
        sp.scriptArgument(
            "obj_spawnscript",
            2,
            () => true,
            (i) => (i === 0 ? checksum("PauseWithObject") : 7),
        ),
        1,
    );
});

// (round REACH-T1SCRIPTS) SpawnSound's script: spawned on the caller's object (brought along, run by the caller's runner)
test("stateIndices: SpawnSound's script", () => {
    assert.deepEqual(sp.stateIndices([name("SpawnSound"), name("VC_SFX_UndergroundCafe01")], false), [1]);
    assert.equal(sp.SCRIPT_COMMANDS.get("spawnsound"), "same");
    // (a sound handed in a parameter - VC's Van_televator `SpawnSound <sound>`: no name after it is one)
    assert.deepEqual(sp.stateIndices([name("SpawnSound"), tok(0x2d), name("sound")], false), []);
});

// (round GOTDECK2) a script named inside a structure / array a statement passes is handed on: run by one of the level's
// objects, not by the caller - THUG1's NJ_Goal_Collect5_GotDeck (a collect goal's `goal_collect_objects` handler, run
// as each part's exception) kept its last statement `Die` only so
test("a script key inside a passed structure: its script runs on an object, not the caller (round GOTDECK2)", () => {
    const at = (t: number, k: number, p: Buffer = Buffer.alloc(0)): sp.Tok => new sp.Tok(t, p, k);
    const goals: sp.Tok[] = [
        at(EOL, 0),
        sp.nameTok(checksum("GoalManager_AddGoal"), 1),
        sp.nameTok(checksum("params"), 2),
        at(0x07, 3),
        at(0x03, 4),
        sp.nameTok(checksum("objects"), 5),
        at(0x07, 6),
        at(0x05, 7),
        at(0x03, 8),
        sp.nameTok(checksum("scr"), 9),
        at(0x07, 10),
        sp.nameTok(checksum("GotIt"), 11),
        at(0x04, 12),
        at(0x06, 13),
        at(0x04, 14),
        at(EOL, 15),
    ];
    const gotIt: sp.Tok[] = [at(EOL, 0), sp.nameTok(checksum("Die"), 1), at(EOL, 2)];
    const s = Object.create(sp.Source.prototype) as sp.Source;
    Object.assign(s, {
        label: "goals.qb",
        names: new Map(["scr", "GotIt", "Die"].map((n) => [checksum(n), n])),
        scripts: new Map([
            [checksum("Goals"), goals],
            [checksum("GotIt"), gotIt],
        ]),
        globals: new Map(),
    });
    const tr = memberTranslator();
    const names = new Map(["scr", "GotIt", "Die"].map((n) => [checksum(n), n]));
    const out = new sp.Translator([s], tr.thug2, () => true, [], [], names, { full: true }).run([
        [checksum("Goals"), sp.NONE],
    ]);
    const code = out.get(checksum("GotIt"));
    assert.ok(code, "brought along");
    const die = Buffer.concat([Buffer.from([0x16]), pack("<I", checksum("Die"))]);
    assert.ok(code.includes(die), "its Die kept (an object runs it)");
    // (a direct scr= is still the caller's: nestedTokens sees only what is inside { } / [ ])
    assert.equal(sp.nestedTokens(goals).has(goals[11]!), true);
    assert.equal(sp.nestedTokens(goals).has(goals[2]!), false);
    // (an unnamed structure at the top is the statement's own parameters: THPS4's `Obj_SetObjectException
    // {ex=ObjectInAvoidRadius scr=AVOIDSTATE_KNOCKDOWN}` - its scr= the caller's)
    const own = [
        name("Obj_SetObjectException"),
        tok(0x03),
        name("ex"),
        tok(0x07),
        name("X"),
        name("scr"),
        tok(0x07),
        name("Y"),
        tok(0x04),
    ];
    assert.equal(sp.nestedTokens(own).size, 0);
});

test("round T1BRING2: runtimeContext names an object by the components its CreateCompositeObject gave it", () => {
    assert.equal(sp.runtimeContext(["vehicle", "carphysics", "vehicle"]), sp.runtimeContext(["carphysics", "vehicle"]));
    assert.notEqual(sp.runtimeContext(["vehicle"]), sp.runtimeContext(["flexibleparticle"]));
    assert.ok(sp.runtimeContext([]).startsWith(sp.RUNTIME_CONTEXT));
});

test("round T1BRING2: the commands the engine adds for THUG1's career scripts are known to the converter", async () => {
    const { ENGINE_CFUNC_NAMES } = await import("./thug2_cfuncs.ts");
    for (const n of [
        "AllowPause",
        "SwitchToReplayIdleMode",
        "CreateParticleSystem",
        "DestroyParticleSystem",
        "ParticleExists",
    ])
        assert.ok(ENGINE_CFUNC_NAMES.includes(n), n);
});

test("condition: a local read with a left-out command's name is not a call of it (THUG1's <oldskool_icon>)", () => {
    const tr = memberTranslator();
    const left = new Set(["oldskool_icon"]);
    Object.assign(tr, { isLeftOut: (t: string) => left.has(t) });
    const local = [tok(0x2d), name("OldSkool_Icon")];
    const call = [name("OldSkool_Icon")];
    assert.equal(tr.callsLeftOut(local, 1), false);
    assert.equal(tr.callsLeftOut(call, 0), true);
});

test("command: a statement with a `=` where a value should be is left out - the source's parser never gets past it", () => {
    const tr = memberTranslator();
    const eq = tok(0x07);
    // CreateParticleSystem max = emitscript = texture = particle_test01 (THPS4's emitter scripts' empty fields)
    const empty = [
        name("CreateParticleSystem"),
        name("max"),
        eq,
        name("emitscript"),
        eq,
        name("texture"),
        eq,
        name("p"),
    ];
    assert.equal(tr.command(empty, new Set([sp.NONE]), false), null);
    assert.ok([...tr.leftOut.keys()].some((r) => r.includes('"=" where a value should be')));
});

// (round TRIGGERONLY) A kept list (a level's TriggerScripts): its scripts brought after the roots', in their nodes'
// contexts, never adding one to a script the roots brought; the list itself written; a run again makes them again
test("keptRoots: the list's scripts brought, a root's script left its own contexts, the list written", () => {
    const body = (...calls: string[]): sp.Tok[] => [tok(EOL), ...calls.flatMap((c) => [name(c), tok(EOL)])];
    const LIST = sp.TRIGGER_SCRIPTS;
    const src = Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
        label: "lvl.qb",
        names: new Map<number, string>(),
        scripts: new Map<number, sp.Tok[]>([
            [checksum("RootScript"), body("Shared")],
            [checksum("KeptScript"), body("Shared", "KeptOnly")],
            [checksum("KeptOnly"), body()],
            [checksum("Shared"), body()],
        ]),
        globals: new Map<number, qb.QbValue>([
            [LIST, [new qb.Name(checksum("RootScript")), new qb.Name(checksum("KeptScript"))]],
        ]),
    });
    const thug2 = Object.assign(fakeThug2(), {
        cfuncs: new Set<number>(),
        members: new Set<number>(),
        tableMembers: new Set<number>(),
        scripts: new Set<number>(),
        globals: new Set<number>(),
        uses: new Map(),
        needs: new Map(),
        scriptNeeds: () => new Set<string>(),
    });
    const names = new Map<number, string>(
        ["RootScript", "KeptScript", "KeptOnly", "Shared", "TriggerScripts"].map((n) => [checksum(n), n]),
    );
    const tr = new sp.Translator([src], thug2, () => true, [], [], names, {});
    const kept = tr.keptRoots(LIST, new Map([[checksum("KeptScript"), sp.PED]]));
    assert.deepEqual(kept, [
        [checksum("RootScript"), sp.ANY_OBJECT],
        [checksum("KeptScript"), sp.PED],
    ]);
    const check = (): void => {
        const out = tr.run([[checksum("RootScript"), sp.SKATER]], kept);
        assert.deepEqual(
            [...out.keys()].sort(),
            ["RootScript", "KeptScript", "KeptOnly", "Shared"].map(checksum).sort(),
        );
        assert.deepEqual([...tr.contexts.get(checksum("Shared"))!], [sp.SKATER]); // (not the kept script's ped)
        assert.deepEqual([...tr.contexts.get(checksum("RootScript"))!], [sp.SKATER]);
        assert.deepEqual([...tr.contexts.get(checksum("KeptOnly"))!], [sp.PED]);
        assert.deepEqual([...tr.keptOnly].sort(), ["KeptScript", "KeptOnly"].map(checksum).sort());
        assert.deepEqual([...tr.runContexts().keys()].sort(), ["RootScript", "Shared"].map(checksum).sort());
    };
    check();
    check(); // (run again: the kept scripts' contexts made again, none left over)
    assert.match(tr.globalsNs(), /^TriggerScripts = \[/m);
    // (a script the level writes by other means - a car's own: not brought again)
    assert.deepEqual(tr.keptRoots(LIST, new Map(), new Set([checksum("KeptScript")])), [
        [checksum("RootScript"), sp.ANY_OBJECT],
    ]);
});

test("text: every string the translation writes in THUG2's writing - its scripts' and its globals' (round T3TUT3)", () => {
    const upper = (s: string): string => s.toUpperCase();
    const tr = new sp.Translator([], fakeThug2(), () => true, [], [], new Map(), { text: upper });
    const str = (s: string): sp.Tok => tok(0x1b, Buffer.concat([Buffer.from(s, "latin1"), Buffer.from([0])]));
    const code = tr.assemble(checksum("Speak"), sp.Translator.tokenItems([name("Say"), str("hi there"), tok(EOL)]));
    assert.ok(code.includes(Buffer.from("HI THERE\0", "latin1")));
    assert.ok(!code.includes(Buffer.from("hi there", "latin1")));
    // (names and numbers as they are; a structure's and an array's strings too)
    assert.ok(tr.textTok(name("Say")).p.equals(name("Say").p));
    const value = new qb.Struct([
        [new qb.Name(checksum("text")), ["a", "b"]],
        [null, 3],
    ]);
    assert.deepEqual(
        tr.renamedValue(value),
        new qb.Struct([
            [new qb.Name(checksum("text")), ["A", "B"]],
            [null, 3],
        ]),
    );
    // (without it the strings stay)
    const plain = new sp.Translator([], fakeThug2(), () => true, [], [], new Map(), {});
    assert.ok(plain.textTok(str("hi")).p.equals(str("hi").p));
});

test('a global holding a local string is written as any other, in NeverScript\'s %"..." form (round NETSCOPE)', () => {
    // (THUG1's board shop: boardshop_deck_options, a list of structures whose text is a local string - left out before,
    // its pages were empty. ns.exe -c reads the form as token 0x1C, -d writes it.)
    assert.equal(qb.toNs(new qb.Local('Mc%Twist "x" it\'s \\ y'), new Map()), '%"Mc%Twist \\"x\\" it\'s \\\\ y"');
    const text = new qb.Struct([[new qb.Name(checksum("text")), new qb.Local("Decks")]]);
    const tr = scopingTranslator({ deck_options: [text] as qb.QbValue }, {});
    tr.usedGlobals.add(checksum("deck_options"));
    assert.match(tr.globalsNs(), /^thps4_global_deck_options = \[\n\s+\{\n\s+\S+=%"Decks"\n/);
    // (a trick structure keeps its name: the trick set's)
    const trick = new qb.Struct([
        [new qb.Name(checksum("Scr")), new qb.Name(checksum("GrabTrick"))],
        [new qb.Name(checksum("Params")), text],
    ]);
    const tricks = scopingTranslator({ Trick_Own: trick as qb.QbValue }, {});
    tricks.usedGlobals.add(checksum("Trick_Own"));
    assert.match(tricks.globalsNs(), /^Trick_Own = \{/);
    // (so does a skater part's list: `part=cad_graphic` is the appearance's part)
    const choice = new qb.Struct([
        [new qb.Name(checksum("desc_id")), new qb.Name(checksum("None"))],
        [new qb.Name(checksum("frontend_desc")), new qb.Local("None")],
    ]);
    const parts = scopingTranslator({ own_graphic: [choice] as qb.QbValue }, {});
    assert.equal(parts.scopeOf(checksum("own_graphic")), null);
    parts.usedGlobals.add(checksum("own_graphic"));
    assert.equal(parts.globalsNs(), ""); // (Create-a-Skater's, not the level's)
});

test("a carried global naming a ped's profile brings the structure; one THUG2 has is read there (round NETSCOPE)", () => {
    const struct = (...entries: [string, qb.QbValue][]): qb.Struct =>
        new qb.Struct(entries.map(([k, v]) => [new qb.Name(checksum(k)), v]));
    const ref = (s: string): qb.Name => new qb.Name(checksum(s));
    const goals = [struct(["profile", ref("own_ped")]), struct(["profile", ref("their_ped")])];
    const ped = struct(["body", 1]);
    const tr = scopingTranslator({ goals, own_ped: ped, their_ped: ped }, { their_ped: 1 });
    tr.usedGlobals.add(checksum("goals"));
    const text = tr.globalsNs();
    assert.match(text, /^thps4_global_own_ped = \{/m);
    assert.match(text, /=thps4_global_own_ped$/m);
    assert.doesNotMatch(text, /thps4_global_their_ped/);
});

test("a trick handed on by name is the source's, its animations the source skater's under trickClip's names (round T3TUT3)", () => {
    // (THPS3's tutorials: `SpawnSkaterScript Remap_Trickslot Params={Slot=SpAir_L_R_Circle Trick=Trick_ChristAir}` -
    // THUG2's Trick_ChristAir is an array of extra grabs, THPS3's a GrabTrick)
    const struct = (...entries: [string | null, qb.QbValue][]): qb.Struct =>
        new qb.Struct(entries.map(([k, v]) => [k === null ? null : new qb.Name(checksum(k)), v]));
    const christ = struct(
        ["Scr", new qb.Name(checksum("GrabTrick"))],
        [
            "Params",
            struct(
                ["name", new qb.Local("Christ Air")], // (THPS3's trick names are local strings)
                ["Anim", new qb.Name(checksum("ChristAir_Init"))],
                ["Idle", new qb.Name(checksum("ChristAir_Range"))],
                [null, new qb.Name(checksum("IsSpecial"))],
            ),
        ],
    );
    const anims = [name("PlayAnim"), name("Anim"), tok(0x07), tok(0x2d), name("Idle"), tok(EOL)];
    const src = Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
        label: "airtricks.qb",
        names: new Map<number, string>(),
        scripts: new Map<number, sp.Tok[]>([[checksum("GrabTrick"), anims]]),
        globals: new Map<number, qb.QbValue>([[checksum("Trick_ChristAir"), christ]]),
    });
    const thug2 = Object.assign(fakeThug2(), {
        globals: new Set<number>([checksum("Trick_ChristAir")]),
        scripts: new Set<number>(),
        globalValue: (n: number): string | undefined => (n === checksum("Trick_ChristAir") ? "[...]" : undefined),
    });
    const words = new Map(
        ["Trick_ChristAir", "ChristAir_Init", "ChristAir_Range", "Trick", "Slot", "Params"].map((w) => [
            checksum(w),
            w,
        ]),
    );
    const make = (trickClip?: (clip: string) => string): sp.Translator =>
        new sp.Translator([src], thug2, () => true, [], [], new Map(words), {
            scopeGlobals: "thps3",
            ...(trickClip === undefined ? {} : { trickClip }),
        });
    const tr = make((clip) => `thps3_freeskate_${clip}`);
    assert.equal(tr.isTrickGlobal(checksum("Trick_ChristAir")), true);
    // `Params={Slot=SpAir_L_R_Circle Trick=Trick_ChristAir}`: the trick's name the game's own copy's
    const items = sp.Translator.tokenItems([
        name("SpawnSkaterScript"),
        name("Remap_Trickslot"),
        name("Params"),
        tok(0x07),
        tok(0x03),
        name("Slot"),
        tok(0x07),
        name("SpAir_L_R_Circle"),
        name("Trick"),
        tok(0x07),
        name("Trick_ChristAir"),
        tok(0x04),
        tok(EOL),
    ]);
    const scoped = checksum("thps3_global_Trick_ChristAir");
    const named = (out: ReturnType<sp.Translator["scopeReferences"]>): number[] =>
        out.flatMap((i) => (i.kind === "tok" && i.tok.t === 0x16 ? [i.tok.name()!] : []));
    assert.ok(named(tr.scopeReferences(items)).includes(scoped));
    // its definition: THPS3's, playing the clips under trickClip's names (each one listed)
    const ns = tr.globalsNs();
    assert.match(ns, /^thps3_global_Trick_ChristAir = \{\n/);
    assert.match(ns, /="Christ Air"\n/);
    assert.match(ns, /=thps3_freeskate_ChristAir_Init\n {8}\S+=thps3_freeskate_ChristAir_Range\n/);
    assert.deepEqual(
        [...tr.trickClips],
        [
            ["ChristAir_Init", "thps3_freeskate_ChristAir_Init"],
            ["ChristAir_Range", "thps3_freeskate_ChristAir_Range"],
        ],
    );
    // (without trickClip - a career, whose trick set is the source's - the name stays)
    assert.ok(!named(make().scopeReferences(items)).includes(scoped));
});

test("condition: a source engine's negated test as THUG2's test negated (NEGATED_TESTS, round T3TUT4)", () => {
    const tr = memberTranslator();
    const args = [name("dist"), tok(0x07), tok(0x17, pack("<i", 50))];
    const kept = tr.condition([name("Obj_ObjectNotInRect"), ...args], new Set([sp.OBJECT]), false);
    assert.deepEqual(
        kept.map((t) => (t.t === 0x16 ? t.name() : t.t)),
        [0x39, checksum("Obj_ObjectInRect"), checksum("dist"), 0x07, 0x17],
    );
    // (`not Obj_ObjectNotInRect`: the test itself)
    const twice = tr.condition([tok(0x39), name("Obj_ObjectNotInRect"), ...args], new Set([sp.OBJECT]), false);
    assert.deepEqual(
        twice.map((t) => (t.t === 0x16 ? t.name() : t.t)),
        [checksum("Obj_ObjectInRect"), checksum("dist"), 0x07, 0x17],
    );
});

test("(round DROPROWS) condition: `if NOT <left out>` decided false and recorded by the final translation", () => {
    const names = new Map<number, string>(
        ["IntroScriptFinished", "GotParam", "Startup", sp.NEVER].map((w) => [checksum(w), w]),
    );
    const tr = Object.create(sp.Translator.prototype) as sp.Translator;
    Object.assign(tr, {
        names,
        full: false,
        strictConditions: false,
        guard: null,
        proximInside: false,
        command: () => null, // (left out)
        assignedGlobals: () => undefined,
        leftOut: new Map(),
        negatedLeftOut: [],
        translating: checksum("Startup"),
        thug2: { cfuncs: new Set(), members: new Map(), scripts: new Set() },
    });
    const words = (toks: sp.Tok[]): string[] => toks.map((t) => (t.t === 0x16 ? tr.text(t.name()!) : `<${t.t}>`));
    // (the discovering pass notes it, only the final one records it)
    assert.deepEqual(words(tr.condition([tok(0x39), name("IntroScriptFinished")], new Set(), true)), [
        "GotParam",
        sp.NEVER,
    ]);
    assert.deepEqual(tr.negatedLeftOut, []);
    tr.condition([tok(0x39), name("IntroScriptFinished")], new Set(), false);
    assert.deepEqual(tr.negatedLeftOut, [{ script: "Startup", command: "IntroScriptFinished" }]);
    assert.equal(tr.leftOut.get("negated test of something left out: IntroScriptFinished"), 2);
});

test("(round DROPROWS) callsLeftOut: a parameter's value is data, never a call of a left-out command", () => {
    const names = new Map<number, string>(["ScreenElementExists", "id", "goal_cam_end"].map((w) => [checksum(w), w]));
    const tr = Object.create(sp.Translator.prototype) as sp.Translator;
    Object.assign(tr, { names, isLeftOut: (text: string) => text.startsWith("goal_") });
    const content = [name("ScreenElementExists"), name("id"), tok(0x07), name("goal_cam_end")];
    assert.deepEqual(
        content.map((_t, j) => tr.callsLeftOut(content, j)),
        [false, false, false, false],
    );
    // (a bare left-out name is still a call)
    assert.equal(tr.callsLeftOut([name("goal_cam_end")], 0), true);
});

test("(round DROPROWS) condition: the engine's build tests THUG2 hasn't (IsDemo) as the retail PC build answers them", () => {
    const names = new Map<number, string>(["IsDemo", "GotParam"].map((w) => [checksum(w), w]));
    const tr = Object.create(sp.Translator.prototype) as sp.Translator;
    Object.assign(tr, {
        names,
        full: false,
        strictConditions: false,
        guard: null,
        proximInside: false,
        command: () => null,
        assignedGlobals: () => undefined,
        leftOut: new Map(),
        negatedLeftOut: [],
        translating: null,
        thug2: { cfuncs: new Set(), members: new Map(), scripts: new Set() },
    });
    const words = (toks: sp.Tok[]): string[] => toks.map((t) => (t.t === 0x16 ? tr.text(t.name()!) : `<${t.t}>`));
    // (`if NOT IsDemo`: true - the retail build is no demo; `if IsDemo`: false)
    assert.deepEqual(words(tr.condition([tok(0x39), name("IsDemo")], new Set(), false)), [
        "<57>",
        "GotParam",
        sp.NEVER,
    ]);
    assert.deepEqual(words(tr.condition([name("IsDemo")], new Set(), false)), ["GotParam", sp.NEVER]);
    assert.deepEqual(tr.negatedLeftOut, []);
});

// (round UNDEFHEADS) A screen element's event handlers: each event_handlers entry's second unnamed name is a script the
// element runs (THUG2's SignalRouteTable::add_handlers 0x004601A0); RunScriptOnScreenElement's script is run by the
// element (0x004AD370) - both brought along, run by any object
test("eventHandlerScripts: each event_handlers entry's script; RunScriptOnScreenElement's script", () => {
    const params = [name("params"), tok(0x07), tok(0x03), name("x"), tok(0x07), name("y"), tok(0x04)];
    const toks = [
        name("CreateScreenElement"),
        tok(0x03),
        name("event_handlers"),
        tok(0x07),
        tok(0x05),
        tok(0x03),
        name("focus"),
        name("menu_focus"),
        ...params,
        tok(0x04),
        tok(0x03),
        name("pad_choose"),
        name("menu_choose"),
        tok(0x04),
        tok(0x06),
        tok(0x04),
    ];
    const text = (n: number): string =>
        ["event_handlers", "focus", "menu_focus", "pad_choose", "menu_choose", "params", "x", "y"].find(
            (w) => checksum(w) === n,
        ) ?? "";
    const found = [...sp.eventHandlerScripts(toks, text)].map((t) => text(t.name()!));
    assert.deepEqual(found, ["menu_focus", "menu_choose"]);
    assert.equal(sp.SCRIPT_COMMANDS.get("runscriptonscreenelement"), sp.ANY_OBJECT);
});

// (round UNDEFHEADS) The translator reads a command by its text: THUG2's command names stand in where the caller's
// names haven't the word (Hollywood's names had no "Goto": its ped states' Goto was never followed)
test("Translator.text: THUG2's command names where the caller's names haven't them", () => {
    const tr = new sp.Translator([], fakeThug2(), () => true, [], [], new Map());
    assert.equal(tr.text(checksum("Goto")), "Goto");
    assert.equal(tr.text(checksum("RunScriptOnScreenElement")), "RunScriptOnScreenElement");
    assert.match(
        tr.text(checksum("no_such_word_here")),
        new RegExp(`^#${(checksum("no_such_word_here") >>> 0).toString(16).padStart(8, "0")}$`, "i"),
    );
});

test("Skater:<THUG2 C function> run by the skater: the statement without its Skater: (round TPCALLEES)", () => {
    const tr = memberTranslator();
    const call = [name("Skater"), tok(0x42), name("PlaySkaterStream")];
    // (run by the skater: THUG2's C function acts on the running script's object - the same skater)
    assert.deepEqual(
        tr.command(call, new Set([sp.SKATER]), false)?.map((t) => t.name()),
        [checksum("PlaySkaterStream")],
    );
    // (run by another object: kept as it was)
    assert.deepEqual(
        tr.command(call, new Set([sp.OBJECT]), false)?.map((t) => t.t),
        [0x16, 0x42, 0x16],
    );
});

test("a used global's GameObject structure brings the TriggerScript the made object runs (round TPCALLEES)", () => {
    // (THPS4's specialitems_bmx.qb: `CreateSpecialItem Params=bmx_collision_details`, the structure's
    // TriggerScript=Bmx_Collision_Script the made object's script)
    const EOL_TOK = tok(0x01);
    const details = new qb.Struct([
        [new qb.Name(checksum("Class")), new qb.Name(checksum("GameObject"))],
        [new qb.Name(checksum("TriggerScript")), new qb.Name(checksum("ItemScript"))],
    ]);
    const source = (label: string, scripts: [string, sp.Tok[]][], globals: [string, qb.QbValue][]): sp.Source =>
        Object.assign(Object.create(sp.Source.prototype) as sp.Source, {
            label,
            names: new Map(),
            scripts: new Map(scripts.map(([n, body]) => [checksum(n), body])),
            globals: new Map(globals.map(([n, v]) => [checksum(n), v])),
        });
    const level = source(
        "level.qb",
        [["Maker", [EOL_TOK, name("CreateSpecialItem"), name("Params"), tok(0x07), name("item_details"), EOL_TOK]]],
        [],
    );
    // (the item's file: no file the level's scripts are brought from - its script comes all the same)
    const items = source(
        "items.qb",
        [["ItemScript", [EOL_TOK, name("Obj_ClearExceptions"), EOL_TOK]]],
        [["item_details", details]],
    );
    const tr = memberTranslator();
    const port = new sp.Translator([level, items], tr.thug2, (l) => l === "level.qb", [], [], new Map(), {
        full: true,
    });
    const out = port.run([[checksum("Maker"), sp.SKATER]]);
    assert.ok(out.has(checksum("ItemScript")));
    assert.match(port.globalsNs(), /^#?\S+ = \{/);
});

test("scopeCompiled: a brought compiled script names the source's globals as the level declares them (round PORTGAP 4)", () => {
    const tr = scopingTranslator({ SI_FLAG: 7 }, {});
    const n = (t: string): Buffer => {
        const b = Buffer.alloc(5);
        b[0] = 0x16;
        b.writeUInt32LE(checksum(t), 1);
        return b;
    };
    const code = Buffer.concat([
        n("GetFlag"),
        n("flag"),
        Buffer.from([0x07]),
        n("SI_FLAG"),
        Buffer.from([0x01]),
        n("SI_FLAG"),
        Buffer.from([0x07]),
        Buffer.from([0x17, 1, 0, 0, 0, 0x01]),
        Buffer.from([0x2d]),
        n("SI_FLAG"),
        Buffer.from([0x01]),
    ]);
    const out = tr.scopeCompiled(code);
    assert.equal(out.length, code.length);
    assert.equal(out.readUInt32LE(12), checksum("thps4_global_SI_FLAG")); // (flag=SI_FLAG)
    assert.equal(out.readUInt32LE(18), checksum("SI_FLAG")); // (a key)
    assert.equal(out.readUInt32LE(31), checksum("SI_FLAG")); // (a parameter)
    assert.ok(tr.usedGlobals.has(checksum("SI_FLAG")));
    // (`change SI_FLAG = 2`: the global)
    const change = Buffer.concat([n("change"), n("SI_FLAG"), Buffer.from([0x07, 0x17, 2, 0, 0, 0, 0x01])]);
    assert.equal(tr.scopeCompiled(change).readUInt32LE(6), checksum("thps4_global_SI_FLAG"));
    // (round PORTGAP 5: a global flag's name is the flag itself)
    const global = Buffer.concat([
        n("GetGlobalFlag"),
        n("flag"),
        Buffer.from([0x07]),
        n("SI_FLAG"),
        Buffer.from([0x01]),
    ]);
    assert.deepEqual(tr.scopeCompiled(global), global);
});

test("scopeNodes: a node's parameter naming a global by its declared name, not the node's Name (round PORTGAP 4)", () => {
    const tr = scopingTranslator({ ALC_FLAG01: 3 }, {});
    const node = new qb.Struct([
        [new qb.Name(checksum("Name")), new qb.Name(checksum("ALC_FLAG01"))],
        [
            new qb.Name(checksum("CallbackParams")),
            new qb.Struct([[new qb.Name(checksum("myFlag")), new qb.Name(checksum("ALC_FLAG01"))]]),
        ],
    ]);
    assert.equal(tr.scopeNodes([node]), 1);
    assert.equal((node.entries[0]![1] as qb.Name).value, checksum("ALC_FLAG01"));
    const params = node.entries[1]![1] as qb.Struct;
    assert.equal((params.entries[0]![1] as qb.Name).value, checksum("thps4_global_ALC_FLAG01"));
    assert.ok(tr.usedGlobals.has(checksum("ALC_FLAG01")));
});

test("AttachToSkater: what a script runs after it is checked as the skater's, until AttachToSkater End (round TWINTH29)", () => {
    // (THPS3's judges.qb placing_screen: `AttachToSkater ... SparksOn ... AttachToSkater End` - THPS3.exe 0x00425100 makes
    // the script's object the skater; a script with no object runs no skater member)
    const EOL_TOK = tok(0x01);
    const s = Object.create(sp.Source.prototype) as sp.Source;
    Object.assign(s, {
        label: "judges.qb",
        names: new Map(),
        scripts: new Map(
            (
                [
                    [
                        "Placing",
                        [
                            name("SparksOn"),
                            EOL_TOK,
                            name("AttachToSkater"),
                            EOL_TOK,
                            name("SparksOff"),
                            EOL_TOK,
                            name("AttachToSkater"),
                            name("End"),
                            EOL_TOK,
                            name("SparksOn"),
                        ],
                    ],
                ] as [string, sp.Tok[]][]
            ).map(([n, body]) => [checksum(n), [EOL_TOK, ...body, EOL_TOK]]),
        ),
        globals: new Map(),
    });
    const [members, tableMembers] = sp.Thug2.memberTable();
    const thug2 = fakeThug2();
    Object.assign(thug2, {
        cfuncs: new Set([...CFUNC_NAMES, "AttachToSkater"].map(checksum)),
        members,
        tableMembers,
        scripts: new Set(),
        globals: new Set(),
        anims: new Set(),
        uses: new Map(),
        needs: new Map(),
    });
    const words = ["Placing", "SparksOn", "SparksOff", "AttachToSkater", "End"];
    const tr = new sp.Translator([s], thug2, () => true, [], [], new Map(words.map((w) => [checksum(w), w])), {});
    const out = tr.run([[checksum("Placing"), sp.NONE]]);
    const has = (word: string): boolean =>
        out.get(checksum("Placing"))!.includes(Buffer.concat([Buffer.from([0x16]), pack("<I", checksum(word))]));
    assert.equal(has("AttachToSkater"), true);
    assert.equal(has("SparksOff"), true); // (attached: the skater's member)
    assert.equal(has("SparksOn"), false); // (before and after: no object)
});

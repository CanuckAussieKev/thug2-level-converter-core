// NOT ORIGINAL - tests of proxim_hide.ts (no game data): a level's .qb files made of THUG2 tokens by hand - a node
// array with proximity nodes, their scripts and the "on" / "off" scripts they call.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pack } from "../lib/struct.ts";
import { applyHides, audit, findHides, type LevelFile, noHide, readLevel } from "./proxim_hide.ts";
import * as qb from "./qb.ts";
import { Name, type QbValue, Struct } from "./qb.ts";
import { encodeValue, scriptSpans } from "./qb_write.ts";

const c = qb.checksum;
const n = (text: string): Name => new Name(c(text));
const EOL = [0x01];
const word = (text: string): number[] => [0x16, ...pack("<I", c(text) >>> 0)];
const str = (text: string): number[] => {
    const b = Buffer.from(`${text}\0`, "latin1");
    return [0x1b, ...pack("<I", b.length), ...b];
};
// `<command> name=<target>` / `<command> prefix="<text>"`
const on = (command: string, target: string): number[] => [
    ...word(command),
    ...word("name"),
    0x07,
    ...word(target),
    ...EOL,
];
const onPrefix = (command: string, prefix: string): number[] => [
    ...word(command),
    ...word("prefix"),
    0x07,
    ...str(prefix),
    ...EOL,
];
const call = (script: string): number[] => [...word(script), ...EOL];
// if Inside <a> else <b> endif (the jumps aren't read)
const ifInside = (a: number[][], b: number[][]): number[] => [
    0x47,
    0,
    0,
    ...word("Inside"),
    ...EOL,
    ...a.flat(),
    0x48,
    0,
    0,
    ...EOL,
    ...b.flat(),
    0x28,
    ...EOL,
];

const global = (name: string, value: QbValue): Buffer =>
    Buffer.concat([Buffer.from([0x01, 0x16]), pack("<I", c(name) >>> 0), Buffer.from([0x07]), encodeValue(value)]);
const script = (name: string, ...lines: number[][]): Buffer =>
    Buffer.from([0x01, 0x23, ...word(name).slice(), ...EOL, ...lines.flat(), 0x24]);
const names = (...texts: string[]): Buffer =>
    Buffer.concat(
        texts.map((t) => Buffer.concat([Buffer.from([0x2b]), pack("<I", c(t) >>> 0), Buffer.from(`${t}\0`, "latin1")])),
    );

const node = (name: string, ...entries: [string | null, QbValue][]): Struct =>
    new Struct([
        [n("Name"), n(name)],
        ...entries.map(([k, v]): [Name | null, QbValue] => [k === null ? null : n(k), v]),
    ]);
const geometry = (name: string): Struct => node(name, ["Class", n("LevelGeometry")], [null, n("CreatedAtStart")]);
const proxim = (name: string, script: string): Struct =>
    node(name, ["Class", n("ProximNode")], ["Type", n("Camera")], ["TriggerScript", n(script)]);

// A level: an interior (Room01, Room02 and the ped Ped01) shown inside a proximity box and hidden outside, with the
// fog switched at the door (the mood); a swap (a static Escalator outside, its moving Steps inside); a level setup
// script calling the interior's "off" script; a one-way kill.
function level(): LevelFile[] {
    const nodes = global("lv_NodeArray", [
        geometry("Room01"),
        geometry("Room02"),
        node("Ped01", ["Class", n("Pedestrian")]),
        geometry("Escalator"),
        geometry("Steps"),
        geometry("Gone"),
        node("Occluder01", ["Class", n("LevelGeometry")], [null, n("Occluder")]),
        proxim("TRG_Room", "TRG_RoomScript"),
        proxim("TRG_Escalator", "TRG_EscalatorScript"),
        proxim("TRG_Once", "TRG_OnceScript"),
    ]);
    const nodesFile = Buffer.concat([
        nodes,
        script("TRG_RoomScript", ifInside([call("Room_On")], [call("Room_Off")])),
        script(
            "TRG_EscalatorScript",
            ifInside(
                [on("Kill", "Escalator"), on("Create", "Steps")],
                [on("Kill", "Steps"), on("Create", "Escalator")],
            ),
        ),
        // (a one-way kill in a node that does more than cull: the fog on its other side)
        script("TRG_OnceScript", ifInside([on("Kill", "Gone")], [[...word("SetFogActive"), ...EOL]])),
        Buffer.from([0x01]),
        names(
            "lv_NodeArray",
            "LevelGeometry",
            "Pedestrian",
            "ProximNode",
            "Room01",
            "Room02",
            "Ped01",
            "Escalator",
            "Steps",
            "Gone",
            "TRG_Room",
            "Room_On",
            "Room_Off",
        ),
        Buffer.from([0x00]),
    ]);
    const scriptsFile = Buffer.concat([
        script(
            "Room_Off",
            [...word("SetFogActive"), ...EOL],
            onPrefix("Invisible", "Room"),
            on("Kill", "Ped01"),
            on("Kill", "Occluder01"),
        ),
        script(
            "Room_On",
            [...word("SetFogOff"), ...EOL],
            onPrefix("Visible", "Room"),
            on("Create", "Ped01"),
            on("Create", "Occluder01"),
        ),
        script("lv_Setup", call("Room_Off")),
        Buffer.from([0x01]),
        names("Room_Off", "Room_On", "lv_Setup", "SetFogActive", "SetFogOff"),
        Buffer.from([0x00]),
    ]);
    return [
        { name: "lv.qb", data: nodesFile },
        { name: "lv_scripts.qb", data: scriptsFile },
    ];
}

test("the interior is held: what one side hides and the other shows; the swap and the one-way kill aren't", () => {
    const lv = readLevel(level());
    assert.equal(lv.proxims.length, 3);
    const h = findHides(lv);
    const kinds = new Map(h.nodes.map((x) => [x.node, x.kind]));
    assert.equal(kinds.get(c("TRG_Room")), "held");
    assert.equal(kinds.get(c("TRG_Escalator")), "unplaced swap"); // (no scene: where the two are isn't known)
    assert.equal(kinds.get(c("TRG_Once")), "nothing hidden");
    const room = h.nodes.find((x) => x.node === c("TRG_Room"))!;
    assert.equal(room.heldBy.inside.size, 0);
    assert.deepEqual([...room.heldBy.outside].sort(), [...room.held].sort());
    // (the occluder isn't drawn: neither held nor counted)
    assert.deepEqual([...room.held].sort(), [c("Room01"), c("Room02"), c("Ped01")].sort());
    assert.deepEqual(room.mood.outside, ["setfogactive"]);
    assert.deepEqual(room.mood.inside, ["setfogoff"]);
    // the off script's Invisible and Kill, the on script's Create - nothing of the swap
    assert.deepEqual(
        h.rewrites.map((r) => [r.kind, r.command]),
        [
            ["visible", c("Invisible")],
            ["kill", c("Kill")],
            ["create", c("Create")],
        ],
    );
    const a = audit(lv, h);
    assert.equal(a.hiding, 4); // Invisible + Kill (room), Kill Escalator + Kill Steps (the swap)
    assert.equal(a.rewritten, 2);
    assert.equal(a.kept, 2);
    assert.equal(a.oneWay, 1); // TRG_Once's Kill Gone
    assert.equal(a.mood.get("setfogactive"), 1);
});

test("the rewrite: commands replaced in place, helpers added; the mood and every other byte kept", () => {
    const files = level();
    const r = noHide(files, "nohide_lv");
    assert.deepEqual([...r.changed], [1]); // (only the scripts file: the node file's scripts are the swap's)
    assert.equal(r.helpers, 2);
    assert.ok(r.files[0]!.equals(files[0]!.data));
    const spans = scriptSpans(r.files[1]!);
    const body = (name: string): Buffer => {
        const [a, b] = spans.get(c(name))!;
        return r.files[1]!.subarray(a, b);
    };
    const was = (name: string): Buffer => {
        const [a, b] = scriptSpans(files[1]!.data).get(c(name))!;
        return files[1]!.data.subarray(a, b);
    };
    // same length, the fog statement untouched, Invisible -> Visible, Kill -> the helper
    const off = body("Room_Off");
    assert.equal(off.length, was("Room_Off").length);
    assert.ok(off.includes(Buffer.from(word("SetFogActive"))));
    assert.ok(off.includes(Buffer.from(onPrefix("Visible", "Room"))));
    assert.ok(!off.includes(Buffer.from(word("Invisible"))));
    assert.ok(off.includes(Buffer.from(on("nohide_lv_1", "Ped01"))));
    assert.ok(off.includes(Buffer.from(on("Kill", "Occluder01")))); // (an occluder: not drawn, left)
    assert.ok(body("Room_On").includes(Buffer.from(on("nohide_lv_2", "Ped01"))));
    assert.ok(body("lv_Setup").equals(was("lv_Setup")));
    // the helpers: if InNetGame <the original> else <made if not alive> endif
    const helper = body("nohide_lv_1");
    assert.ok(helper.includes(Buffer.from(word("InNetGame"))));
    assert.ok(helper.includes(Buffer.from(on("Kill", "Ped01"))));
    assert.ok(helper.includes(Buffer.from([0x39, ...word("IsAlive"), ...word("name"), 0x07, ...word("Ped01")])));
    assert.ok(helper.includes(Buffer.from(on("Create", "Ped01"))));
    assert.ok(body("nohide_lv_2").includes(Buffer.from(on("Create", "Ped01"))));
    // the file still reads, its names include the helpers
    const q = new qb.QbFile(r.files[1]!, "lv_scripts.qb", true);
    assert.equal(q.names.get(c("nohide_lv_1")), "nohide_lv_1");
    // and read again, nothing is left to rewrite (the rule holds)
    const again = findHides(readLevel([files[0]!, { name: "lv_scripts.qb", data: r.files[1]! }]));
    assert.deepEqual(
        again.rewrites.map((x) => x.kind),
        [],
    );
});

test("the helpers' jumps land where the compiler's do", () => {
    const r = noHide(level(), "nohide_lv");
    const [a, b] = scriptSpans(r.files[1]!).get(c("nohide_lv_1"))!;
    const toks = [...qb.tokens(r.files[1]!.subarray(a + 6, b - 1), true)];
    const at = new Map(toks.map(([o], i) => [o, i]));
    let jumps = 0;
    for (const [o, t, p] of toks) {
        if (t !== 0x47 && t !== 0x48) continue;
        jumps += 1;
        const target = o + 1 + p.readUInt16LE(0);
        assert.ok(at.has(target), `the jump at ${o} lands on a token`);
        // (the interpreter adds the offset to the place of the offset itself - the decomp's script_qb/cscript_exec.cpp:
        // the if's lands just after the else (0x48 <u16>), the else's just after the endif)
        assert.equal(toks[at.get(target)! - 1]![1], t === 0x47 ? 0x48 : 0x28);
    }
    assert.equal(jumps, 4); // (if InNetGame ... else if NOT IsAlive ... else endif endif)
});

test("applyHides refuses a statement that isn't there", () => {
    const files = level();
    const h = findHides(readLevel(files));
    const wrong = h.rewrites.map((r) => ({ ...r, at: r.at + 1 }));
    assert.throws(() => applyHides(files, wrong, "nohide_lv"));
});

// The escalator's two forms placed: in one place a swap (the moving Steps, shown inside, held; the static Escalator,
// the far side's stand-in, always hidden), apart two culls (both held).
test("a swap by where its two sets are: the near side's version kept, the stand-in gone; apart, two culls", () => {
    const files = level();
    const box = (x: number): [number, number, number, number, number, number] => [x, 0, 0, x + 100, 50, 300];
    const same = readLevel(files, {
        boxes: new Map([
            [c("Escalator"), box(0)],
            [c("Steps"), box(0)],
        ]),
    });
    const h = findHides(same);
    const esc = h.nodes.find((x) => x.node === c("TRG_Escalator"))!;
    assert.equal(esc.kind, "swap");
    assert.deepEqual([...esc.held], [c("Steps")]);
    assert.deepEqual([...esc.standIn], [c("Escalator")]);
    const mine = h.rewrites.filter((r) => r.script === c("TRG_EscalatorScript"));
    // inside: Kill Escalator stays, Create Steps -> made once; outside: Kill Steps -> kept alive, Create Escalator -> gone
    assert.deepEqual(mine.map((r) => r.kind).sort(), ["create", "kill", "unshow"]);
    assert.equal(audit(same, h).kept, 0);
    const r = noHide(files, "nohide_lv", {
        boxes: new Map([
            [c("Escalator"), box(0)],
            [c("Steps"), box(0)],
        ]),
    });
    const [a, b] = scriptSpans(r.files[0]!).get(c("nohide_lv_3")) ?? scriptSpans(r.files[0]!).get(c("nohide_lv_2"))!;
    assert.ok(a < b);
    const apart = readLevel(files, {
        boxes: new Map([
            [c("Escalator"), box(0)],
            [c("Steps"), box(5000)],
        ]),
    });
    const e2 = findHides(apart).nodes.find((x) => x.node === c("TRG_Escalator"))!;
    assert.equal(e2.kind, "held");
    assert.deepEqual([...e2.held].sort(), [c("Escalator"), c("Steps")].sort());
    assert.equal(audit(apart).kept, 0);
});

test("a node that only culls holds what its hiding side takes away, shown again or not (CULL2's reading)", () => {
    const files = level();
    const spans = scriptSpans(files[0]!.data).get(c("TRG_OnceScript"))!;
    const data = Buffer.concat([
        files[0]!.data.subarray(0, spans[0] + 6),
        Buffer.from(ifInside([on("Kill", "Gone")], [])),
        files[0]!.data.subarray(spans[1] - 1),
    ]);
    const lv = readLevel([{ name: "lv.qb", data }, files[1]!]);
    const h = findHides(lv);
    const once = h.nodes.find((x) => x.node === c("TRG_Once"))!;
    assert.equal(once.kind, "held");
    assert.deepEqual([...once.heldBy.inside], [c("Gone")]);
    assert.ok(h.rewrites.some((r) => r.script === c("TRG_OnceScript") && r.kind === "kill"));
});

test("a return: what follows it in its branch never runs", () => {
    const files = level();
    // TRG_OnceScript: if Inside return Kill Gone endif - nothing taken away
    const body = [0x47, 0, 0, ...word("Inside"), ...EOL, 0x29, ...EOL, ...on("Kill", "Gone"), 0x28, ...EOL];
    const spans = scriptSpans(files[0]!.data).get(c("TRG_OnceScript"))!;
    const data = Buffer.concat([
        files[0]!.data.subarray(0, spans[0] + 6),
        Buffer.from(body),
        files[0]!.data.subarray(spans[1] - 1),
    ]);
    const lv = readLevel([{ name: "lv.qb", data }, files[1]!]);
    const once = findHides(lv).nodes.find((x) => x.node === c("TRG_Once"))!;
    assert.equal(audit(lv).oneWay, 0);
    assert.equal(once.kind, "nothing hidden");
});

test("a message on the side that shows what it names is left as it is; on the side that takes it away, rewritten", () => {
    // (round GOALSWEEP: THPS3 Canada's laughers - made inside, told to stop laughing there once their goal is won,
    // told to go outside)
    const nodes = global("lv_NodeArray", [
        node("Ped01", ["Class", n("Pedestrian")]),
        proxim("TRG_Laugh", "TRG_LaughScript"),
    ]);
    const file = Buffer.concat([
        nodes,
        script(
            "TRG_LaughScript",
            ifInside([on("Create", "Ped01"), on("SendFlag", "Ped01")], [on("SendException", "Ped01")]),
        ),
        Buffer.from([0x01]),
        names("lv_NodeArray", "Pedestrian", "ProximNode", "Ped01", "TRG_Laugh"),
        Buffer.from([0x00]),
    ]);
    const h = findHides(readLevel([{ name: "lv.qb", data: file }]));
    assert.deepEqual(
        h.rewrites.map((r) => [r.kind, r.command]),
        [
            ["create", c("Create")],
            ["tell", c("SendException")],
        ],
    );
});

test("a ghost that hosts a script (a sound emitter with a marker model) is not held: its Kill / Create stay (round NOHIDESND)", () => {
    const nodes = global("lv_NodeArray", [
        geometry("Room01"),
        node(
            "Sounds01",
            ["Class", n("GameObject")],
            ["Type", n("Ghost")],
            ["model", "thps4\\stat_point\\thps4_stat_point.mdl"],
            ["TriggerScript", n("Sounds01Script")],
        ),
        node("Deck01", ["Class", n("GameObject")], ["Type", n("Ghost")], ["model", "thps4\\board.mdl"]),
        proxim("TRG_Room", "TRG_RoomScript"),
    ]);
    const data = Buffer.concat([
        nodes,
        script(
            "TRG_RoomScript",
            ifInside(
                [on("Create", "Room01"), on("Create", "Sounds01"), on("Create", "Deck01")],
                [on("Kill", "Room01"), on("Kill", "Sounds01"), on("Kill", "Deck01")],
            ),
        ),
        Buffer.from([0x01]),
        names("lv_NodeArray", "LevelGeometry", "GameObject", "Ghost", "ProximNode", "Room01", "Sounds01", "Deck01"),
        Buffer.from([0x00]),
    ]);
    const lv = readLevel([{ name: "lv.qb", data }]);
    const h = findHides(lv);
    const room = h.nodes.find((x) => x.node === c("TRG_Room"))!;
    // (the geometry and the ghost that is only a model - a skate shop deck - are held; the host is not)
    assert.deepEqual([...room.held].sort(), [c("Room01"), c("Deck01")].sort());
    const named = h.rewrites.flatMap((r) => r.named);
    assert.ok(!named.includes(c("Sounds01")));
    assert.deepEqual(named.sort(), [c("Room01"), c("Room01"), c("Deck01"), c("Deck01")].sort());
});

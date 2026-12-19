// NOT ORIGINAL - tests of the career's layer from the source conversion (career_source.ts, port decision D-144).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { pack } from "../lib/struct.ts";
import {
    applyCareerSource,
    auditCareer,
    auditModelCollision,
    careerLayer,
    nodeSet,
    sourceArgs,
} from "./career_source.ts";
import { checksum, Name, QbFile, type QbValue, Struct, Vector } from "./qb.ts";
import { encodeValue } from "./qb_write.ts";

const nm = (t: string): Name => new Name(checksum(t));

// (the names a converter's .qb keeps in its name table)
const VOCABULARY = ["Boards", "Door", "Rail", "Tail", "NewRail", "Gone", "Pro", "GenericNode"];

// A .qb: its globals (`name = value`), its scripts (each a statement naming the given words) and its name table.
function qbFile(globals: [string, QbValue][], scripts: [string, string[]][] = []): Buffer {
    const parts: Buffer[] = [];
    const names = new Set<string>();
    for (const [k, v] of globals) {
        names.add(k);
        parts.push(
            Buffer.from([0x16]),
            pack("<I", checksum(k)),
            Buffer.from([0x07]),
            encodeValue(v),
            Buffer.from([0x01]),
        );
    }
    for (const [k, words] of scripts) {
        names.add(k);
        parts.push(Buffer.from([0x23, 0x16]), pack("<I", checksum(k)), Buffer.from([0x01]));
        for (const w of words) parts.push(Buffer.from([0x16]), pack("<I", checksum(w)));
        parts.push(Buffer.from([0x01, 0x24, 0x01]));
    }
    for (const n of VOCABULARY) names.add(n);
    for (const n of names) parts.push(Buffer.from([0x2b]), pack("<I", checksum(n)), Buffer.from(`${n}\0`, "latin1"));
    parts.push(Buffer.from([0x00]));
    return Buffer.concat(parts);
}

const node = (name: string, ...rest: [Name | null, QbValue][]): Struct => new Struct([[nm("Name"), nm(name)], ...rest]);
const flag = (f: string): [null, Name] => [null, nm(f)];
const at = (key: string, x: number, y: number, z: number): [Name, Vector] => [nm(key), new Vector("vector", [x, y, z])];

// The profile's level (THUGPRO-like edits) and the source's.
const PROFILE = qbFile(
    [
        [
            "lv_NodeArray",
            [
                node("Boards", [nm("Class"), nm("LevelGeometry")]), // (CreatedAtStart taken off)
                node("Door", [nm("Class"), nm("LevelGeometry")], flag("CreatedAtStart")), // (added)
                node("Rail", at("Pos", 1, 2, -3), [nm("Links"), [3]]), // (Pos, link to Tail at index 3)
                node("Tail"),
                node("NewRail", [nm("Class"), nm("RailNode")]), // (the profile's own)
            ],
        ],
        ["lv_option_items", [1, 2]],
    ],
    [
        ["lv_Setup", ["CreateBoards", "ProfileHook"]],
        ["lv_Same", ["printf"]],
        ["ProfileHook", ["printf"]],
    ],
);
const SOURCE = qbFile(
    [
        [
            "lv_NodeArray",
            [
                node("Boards", [nm("Class"), nm("LevelGeometry")], flag("CreatedAtStart")),
                node("Tail"),
                node("Door", [nm("Class"), nm("LevelGeometry")]),
                node("Rail", at("Position", 1, 2, 3), [nm("Links"), [1]]), // (Position; Tail is index 1 here)
                node("Gone", [nm("Class"), nm("Restart")]), // (taken out by the profile)
            ],
        ],
        ["lv_option_items", [1]],
    ],
    [
        ["lv_Setup", ["CreateBoards"]],
        ["lv_Same", ["printf"]],
        ["lv_CareerOwn", ["SourceLevelForm"]],
    ],
);
const CAREER = qbFile(
    [["lv_career_nodes", [node("Pro", [nm("Class"), nm("Pedestrian")])]]],
    [["lv_CareerOwn", ["CareerForm"]]],
);

test("careerLayer: the source form of every node the profile changed, added and bare nodes, scripts and globals", () => {
    const layer = careerLayer({
        level: "lv",
        levelQb: PROFILE,
        sourceLevelQb: SOURCE,
        sourceCareerQb: CAREER,
        careerNodes: "lv_career_nodes",
    });
    assert.deepEqual([...layer.replaced], [["flags", 2]]); // (Boards, Door; Rail's Pos / Position and links agree)
    assert.equal(layer.added, 1); // (Gone)
    assert.equal(layer.bare, 1); // (NewRail)
    assert.equal(layer.scripts, 1); // (lv_Setup; lv_CareerOwn is the career's own)
    assert.equal(layer.globals, 1); // (lv_option_items)
    assert.deepEqual(layer.profileOnlyScripts, ["ProfileHook"]);
    assert.deepEqual(layer.reachedProfileOnly, []); // (the source's lv_Setup no longer names it)
    const career = new QbFile(layer.careerQb, "lv_career.qb", true);
    const nodes = nodeSet(career, "lv_career_nodes", false).byName;
    assert.deepEqual(
        [...nodes.keys()].map((k) => career.names.get(k)),
        ["Pro", "Boards", "Door", "Gone", "NewRail"],
    );
    assert.ok(nodes.get(checksum("Boards"))!.node.hasFlag("CreatedAtStart"));
    assert.ok(!nodes.get(checksum("Door"))!.node.hasFlag("CreatedAtStart"));
    assert.equal(nodes.get(checksum("NewRail"))!.node.get("Class") instanceof Name, true);
    assert.equal((nodes.get(checksum("NewRail"))!.node.get("Class") as Name).value, checksum("GenericNode"));
    // (the career's own script kept; the source's level script defined again)
    const words = (s: string): number[] =>
        career.scripts
            .get(checksum(s))!
            .flat()
            .map(([, p]) => p.readUInt32LE(0));
    assert.deepEqual(words("lv_CareerOwn"), [checksum("CareerForm")]);
    assert.deepEqual(words("lv_Setup"), [checksum("CreateBoards")]);
    assert.deepEqual(career.globals.find(([k]) => k.value === checksum("lv_option_items"))?.[1], [1]);
});

test("applyCareerSource / auditCareer: what reached the career before, nothing after; the collision file split", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-source-"));
    try {
        const write = (dir: string, rel: string, data: Buffer): void => {
            fs.mkdirSync(path.dirname(path.join(root, dir, rel)), { recursive: true });
            fs.writeFileSync(path.join(root, dir, rel), data);
        };
        for (const [dir, level, col] of [
            ["out", PROFILE, "profile faces"],
            ["src", SOURCE, "source faces"],
        ] as const) {
            write(dir, "levels/lv/lv.qb", level);
            write(dir, "levels/lv/lv_career.qb", CAREER);
            write(dir, "levels/lv/lv.col.xbx", Buffer.from(col));
            write(dir, "levels/lv/lv.scn.xbx", Buffer.from(`${col} scene`));
            write(dir, "levels/lv2/lv2.scn.xbx", Buffer.from("same scene"));
            write(dir, "models/shared.col.xbx", Buffer.from(col));
        }
        write("src", "models/goal_letter.mdl.xbx", Buffer.from("letter"));
        const out = path.join(root, "out");
        const src = path.join(root, "src");
        assert.deepEqual(auditModelCollision(out, src), ["models/shared.col.xbx"]);
        const before = auditCareer(out, src)[0]!;
        assert.deepEqual([...before.nodes.changed], [["flags", 2]]);
        assert.equal(before.nodes.sourceOnly, 1);
        assert.equal(before.nodes.profileOnly, 1);
        assert.equal(before.collision, true);
        assert.equal(before.scene, true);
        const report: string[] = [];
        const counts = applyCareerSource(out, src, report);
        assert.deepEqual(counts.collision, ["lv"]);
        // (round T1STORY: the scene split the same way - only where it differs)
        assert.deepEqual(counts.scene, ["lv"]);
        assert.equal(fs.readFileSync(path.join(out, "levels/lv/lv_career.scn.xbx"), "latin1"), "source faces scene");
        assert.equal(fs.readFileSync(path.join(out, "levels/lv/lv.scn.xbx"), "latin1"), "profile faces scene");
        assert.ok(!fs.existsSync(path.join(out, "levels/lv2/lv2_career.scn.xbx")));
        assert.equal(counts.copied, 1);
        assert.equal(counts.modelCollision, 1);
        assert.deepEqual(counts.shared, []);
        assert.equal(fs.readFileSync(path.join(out, "models/shared_career.col.xbx"), "latin1"), "source faces");
        assert.deepEqual(auditModelCollision(out, src), []);
        assert.equal(fs.readFileSync(path.join(out, "levels/lv/lv_career.col.xbx"), "latin1"), "source faces");
        assert.equal(fs.readFileSync(path.join(out, "levels/lv/lv.col.xbx"), "latin1"), "profile faces");
        const after = auditCareer(out, src)[0]!;
        assert.deepEqual(
            [after.nodes.changed.size, after.nodes.sourceOnly, after.nodes.profileOnly, after.scripts, after.globals],
            [0, 0, 0, 0, 0],
        );
        assert.equal(after.collision, false);
        assert.equal(after.scene, false);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("sourceArgs: --compat none, its own --out, no second career step", () => {
    assert.deepEqual(sourceArgs(["convert", "Zoo", "--compat", "thugpro", "--out=X", "--ns", "ns.exe"], "S"), [
        "convert",
        "Zoo",
        "--ns",
        "ns.exe",
        "--compat",
        "none",
        "--out",
        "S",
        "--no-career-source",
    ]);
});

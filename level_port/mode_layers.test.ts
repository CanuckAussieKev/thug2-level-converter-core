// NOT ORIGINAL - tests of a level's network layer (mode_layers.ts, round NETSCOPE): the variant names, the level
// structures of two conversions made one, the merge of two staging folders and its audit.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { addDefinitions, scriptBytes } from "./career_source.ts";
import {
    aliasScript,
    applyNetworkLayer,
    auditNetwork,
    auditOwn,
    EMPTY_QB,
    filesOfView,
    mergeEntry,
    mergeJson,
    networkName,
    ownArgs,
} from "./mode_layers.ts";
import { checksum, Name, QbFile, type QbValue, Struct, Vector } from "./qb.ts";
import { addNames } from "./qb_write.ts";
import { packStreams, readStreamPack } from "./stream_pack.ts";

const names = new Map<number, string>();
const nm = (t: string): Name => {
    names.set(checksum(t), t);
    return new Name(checksum(t));
};
const node = (name: string, cls: string, x: number, trigger?: string): Struct =>
    new Struct([
        [nm("Name"), nm(name)],
        [nm("Class"), nm(cls)],
        [nm("Pos"), new Vector("vector", [x, 0, 0])],
        ...(trigger === undefined ? [] : [[nm("TriggerScript"), nm(trigger)] as [Name, QbValue]]),
    ]);
const levelQb = (nodes: Struct[], scripts: Buffer[]): Buffer => {
    nm("foo_NodeArray");
    return addNames(addDefinitions(EMPTY_QB, scripts, [[checksum("foo_NodeArray"), nodes]]), names);
};
const folder = (files: Record<string, Buffer | string>): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mode_layers-"));
    for (const [rel, data] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), data);
    }
    return dir;
};
const manifest = (entry: object): string => JSON.stringify({ levels: [{ level: "foo", level_num: 1, ...entry }] });

test("networkName: before the file name's first dot", () => {
    assert.equal(networkName("levels/foo/foo.col.xbx"), "levels/foo/foo_network.col.xbx");
    assert.equal(networkName("levels\\a.b\\foo.qb"), "levels\\a.b\\foo_network.qb");
    assert.equal(networkName("foo"), "foo_network");
});

test("ownArgs: the converter's own arguments for the other profile and folder", () => {
    assert.deepEqual(ownArgs(["convert", "foo", "--compat", "thugpro", "--out=x", "--thug2", "g"], "y"), [
        "convert",
        "foo",
        "--thug2",
        "g",
        "--compat",
        "free-skate",
        "--out",
        "y",
    ]);
});

test("mergeEntry: one level structure, its scripts defined in both forms", () => {
    const none = { network: () => false, own: () => false };
    const m = mergeEntry(
        { level: "foo", goals_script: "foo_goals", setup_script: "a", more_level_qbs: ["x", "y"] },
        { level: "foo", setup_script: "b", startup_script: "s", more_level_qbs: ["x"] },
        none,
    );
    assert.deepEqual(m.entry, {
        level: "foo",
        goals_script: "foo_goals",
        setup_script: "a",
        startup_script: "s",
        more_level_qbs: ["x", "y"],
    });
    assert.deepEqual(
        m.own,
        [
            ["goals_script", null],
            ["setup_script", "b"],
        ].map(([f, t]) => [f === "goals_script" ? "foo_goals" : "a", t]),
    );
    assert.deepEqual(m.network, [["s", null]]);
    assert.deepEqual(m.extra, ["y"]);
    // (one name in two spellings - THAW's skatepark_Goals, THUGPRO's skatepark_goals - is one script)
    const spelt = mergeEntry(
        { level: "foo", goals_script: "foo_goals" },
        { level: "foo", goals_script: "foo_Goals" },
        { network: () => true, own: () => true },
    );
    assert.deepEqual([spelt.entry.goals_script, spelt.own, spelt.network], ["foo_goals", [], []]);
    assert.throws(() => mergeEntry({ level: "foo", level_num: 1 }, { level: "foo", level_num: 2 }, none), /level_num/);
    assert.throws(
        () => mergeEntry({ level: "foo", setup_script: "a" }, { level: "foo" }, { ...none, own: () => true }),
        /another script/,
    );
});

test("mergeJson: lists join, other values must agree", () => {
    assert.deepEqual(mergeJson({ a: [1, 2] }, { a: [2, 3], b: 1 }, "x"), { a: [1, 2, 3], b: 1 });
    assert.throws(() => mergeJson({ a: 1 }, { a: 2 }, "x"), /another value/);
});

test("applyNetworkLayer: one stream pack for every mode, with both conversions' streams", () => {
    const pack = (...streams: string[]): Record<string, Buffer> => {
        const { wad, index } = packStreams(
            streams.map((s) => ({ checksum: checksum(s), data: Buffer.from(`BIKi${s}`) })),
        );
        return { "streams/thaw/pcm.wad": wad, "streams/thaw/pcm.dat": index };
    };
    const levels = { "levels.json": manifest({}) };
    const network = { ...levels, ...pack("Both", "NetworkOnly") };
    const [out, alone] = [folder(network), folder(network)];
    const own = folder({ ...levels, ...pack("Both", "OwnOnly") });
    const counts = applyNetworkLayer(out, own, []);
    assert.deepEqual(counts.variants, []);
    assert.deepEqual(fs.readdirSync(path.join(out, "streams/thaw")).sort(), ["pcm.dat", "pcm.wad"]);
    assert.deepEqual(
        readStreamPack(path.join(out, "streams/thaw"))
            .map((s) => s.data.toString())
            .sort(),
        ["BIKiBoth", "BIKiNetworkOnly", "BIKiOwnOnly"],
    );
    assert.deepEqual(auditNetwork(out, alone).differ, []);
    // (a pack without the network conversion's streams is told)
    assert.deepEqual(auditNetwork(own, alone).differ.sort(), ["streams/thaw/pcm.dat", "streams/thaw/pcm.wad"]);
    for (const d of [own, out, alone]) fs.rmSync(d, { recursive: true, force: true });
});

test("applyNetworkLayer: the own files under their names, the network's as variants; the audit reads each view", () => {
    const wall = node("Wall", "LevelGeometry", 0);
    const start = node("Start", "Restart", 5);
    const source = folder({
        "levels.json": manifest({}),
        "levels/foo/foo.qb": levelQb([wall, node("Start", "Restart", 1)], []),
        "levels/foo/foo.col.xbx": "source col",
    });
    const own = folder({
        "levels.json": manifest({}),
        "levels/foo/foo.qb": levelQb([wall, start], []),
        "levels/foo/foo.col.xbx": "source col",
        "levels/foo/foo.rwtree.xbx": "trees",
        "levels/foo/foo.tex.xbx": "tex",
        "levels/foo/foo_career.qb": "own career",
    });
    const network = {
        "levels.json": manifest({ goals_script: "foo_goals" }),
        "levels/foo/foo.qb": levelQb(
            [node("Wall", "LevelGeometry", 9), start, node("Extra", "RailNode", 2)],
            [aliasScript("foo_goals", "StartGoals")],
        ),
        "levels/foo/foo.col.xbx": "network col",
        "levels/foo/foo.rwtree.xbx": "trees",
        "levels/foo/foo.tex.xbx": "tex",
        "levels/foo/foo_career.qb": "network career",
        "models/new.mdl.xbx": "model",
    };
    const out = folder(network);
    const alone = folder(network);
    const counts = applyNetworkLayer(out, own, []);
    const text = (rel: string): string => fs.readFileSync(path.join(out, rel), "utf8");
    assert.equal(text("levels/foo/foo.col.xbx"), "source col");
    assert.equal(text("levels/foo/foo_network.col.xbx"), "network col");
    assert.equal(text("levels/foo/foo_network.rwtree.xbx"), "trees"); // (with the collision it was made for)
    assert.ok(!fs.existsSync(path.join(out, "levels/foo/foo_network.tex.xbx")));
    assert.equal(text("levels/foo/foo_career.qb"), "own career");
    assert.ok(!fs.existsSync(path.join(out, "levels/foo/foo_career_network.qb")));
    assert.deepEqual(counts.networkOnly, ["models/new.mdl.xbx"]);
    assert.deepEqual(counts.aliases, ["foo: foo_goals"]);
    // (the level structure's goals script: there outside network games too, doing nothing)
    const base = fs.readFileSync(path.join(out, "levels/foo/foo.qb"));
    assert.ok(scriptBytes(base).get(checksum("foo_goals"))?.equals(aliasScript("foo_goals", null)));
    assert.ok(new QbFile(base, "foo.qb", true).names.has(checksum("foo_goals")));
    assert.deepEqual(auditNetwork(out, alone), { files: 5, differ: [], added: [] });
    const [a] = auditOwn(out, source);
    assert.deepEqual([...a!.nodes], [["restart: place", 1]]);
    assert.deepEqual(a!.scripts, { kill: [], restart: [], structure: ["foo_goals"], other: [] });
    assert.deepEqual([a!.others, a!.globals], [[], []]);
    // (and a network view that isn't the network conversion's is told)
    fs.writeFileSync(path.join(out, "levels/foo/foo_network.col.xbx"), "other");
    assert.deepEqual(auditNetwork(out, alone).differ, ["levels/foo/foo.col.xbx"]);
    for (const d of [source, own, out, alone]) fs.rmSync(d, { recursive: true, force: true });
});

test("filesOfView: a network game reads the variants in their files' place, every other mode none of them", () => {
    const files = ["levels/x/x.qb", "levels/x/X_network.qb", "levels/x/x_career.qb", "levels/x/y.qb"];
    const name = (f: string): string => f;
    assert.deepEqual(filesOfView(files, name, false), ["levels/x/x.qb", "levels/x/x_career.qb", "levels/x/y.qb"]);
    assert.deepEqual(filesOfView(files, name, true), [
        "levels/x/X_network.qb",
        "levels/x/x_career.qb",
        "levels/x/y.qb",
    ]);
});

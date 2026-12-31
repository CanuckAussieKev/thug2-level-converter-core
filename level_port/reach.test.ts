import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { FILE_LIST_SUFFIX } from "./archive_files.ts";
import { startsWithRule, stringPrefixFinds, thug2Finds, thug2Prefixes, thug2Rule } from "./prefix_rule.ts";
import { checksum, Name, Struct } from "./qb.ts";
import {
    allowListOf,
    bodyRefs,
    compare,
    type Definition,
    defaultAliases,
    gate,
    listKept,
    nodeEntries,
    type Side,
    type TokLike,
    walk,
} from "./reach.ts";
import { engineNode, gateInputsProblem, levelEntryRoots } from "./reach_load.ts";

test("THUG2's prefix rule: the parts before each '_' (not TRG alone) and before the closing digits", () => {
    assert.deepEqual([...thug2Prefixes("TRG_G_RACE3_Checkpoint_01")].sort(), [
        "trg_g",
        "trg_g_race3",
        "trg_g_race3_checkpoint",
        "trg_g_race3_checkpoint_",
    ]);
    assert.ok(thug2Finds("ProSet7_Pipe03", "ProSet7"));
    assert.ok(!thug2Finds("ProSet7_Pipe03", "ProSet7_")); // (round C4GOALEND's ProSet7_)
    assert.ok(thug2Finds("G_RACE3_CHECK_CONE01", "G_RACE3_CHECK_CONE")); // (the digits' prefix)
    assert.ok(!thug2Finds("G_RACE3_CHECKPOINT_01", "G_RACE3_CHECK")); // (round C4LUGE: the gates)
    assert.ok(thug2Finds("Tok_Light01", "Tok_Light"));
    assert.ok(!thug2Finds("TRG_Spew_01", "TRG"));
    assert.ok(stringPrefixFinds("TRG_G_TS_SpineChecker", "TRG_G_TS_SpineChecker")); // (a whole name)
    assert.ok(thug2Rule(["ProSet7_"])("ProSet7_Pipe03", "proset7_"));
    assert.ok(!thug2Rule([])("ProSet7_Pipe03", "ProSet7_"));
    assert.ok(startsWithRule("ProSet7_Pipe03", "proset7_p"));
});

// A side from text: scripts as `name: word word key="text" ...` (a word is a name, `k="x"` a string key).
function side(
    game: string,
    scripts: Record<string, string>,
    nodes: { name: string; cls: string; cas?: boolean; trigger?: string; links?: number[] }[],
    entries: string[],
    rule = startsWithRule,
): Side {
    const names = new Map<number, string>();
    const name = (t: string): number => {
        names.set(checksum(t), t);
        return checksum(t);
    };
    const u = (n: number): Uint8Array => new Uint8Array(new Uint32Array([n]).buffer);
    const defs = new Map<number, Definition>();
    for (const [s, text] of Object.entries(scripts)) {
        const body: TokLike[] = [];
        for (const w of text.split(" ").filter(Boolean)) {
            const m = /^(\w+)="(.*)"$/.exec(w);
            if (m) {
                body.push({ t: 0x16, p: u(name(m[1]!)) }, { t: 0x07, p: new Uint8Array() });
                body.push({ t: 0x1b, p: Buffer.from(`${m[2]!}\0`, "latin1") });
            } else body.push({ t: 0x16, p: u(name(w)) });
        }
        defs.set(name(s), { kind: "script", file: `${game}.qb`, body });
    }
    const array = nodes.map(
        (n) =>
            new Struct([
                [new Name(name("Name")), new Name(name(n.name))],
                [new Name(name("Class")), new Name(name(n.cls))],
                ...(n.cas ? [[null, new Name(name("CreatedAtStart"))] as [null, Name]] : []),
                ...(n.trigger ? [[new Name(name("TriggerScript")), new Name(name(n.trigger))] as [Name, Name]] : []),
                ...(n.links ? [[new Name(name("Links")), n.links] as [Name, number[]]] : []),
            ]),
    );
    return {
        game,
        level: "lvl",
        names,
        defs,
        nodes: nodeEntries(array, names, game),
        entries: entries.map((e) => ({ key: name(e), why: "entry" })),
        engineNode,
        rule,
    };
}

test("the walk reaches by name, link, field, prefix and the engine's classes; the comparison finds the port's losses", () => {
    const nodes = [
        { name: "Start", cls: "Restart" },
        { name: "Ped01", cls: "Pedestrian", trigger: "PedScript", links: [2] },
        { name: "Nav01", cls: "Waypoint" },
        { name: "ProSet7_Pipe03", cls: "LevelGeometry" },
        { name: "Spew_01", cls: "ParticleEmitter", cas: true },
        { name: "Old01", cls: "LevelGeometry" },
    ];
    const source = side(
        "src",
        { setup: 'MakePeds create prefix="ProSet7_"', MakePeds: "create Ped01", PedScript: "walk" },
        nodes,
        ["setup"],
    );
    const s = walk(source);
    const reached = (n: string): boolean => [...s.nodes.keys()].some((i) => source.nodes[i]!.name === n);
    for (const n of ["Start", "Ped01", "Nav01", "ProSet7_Pipe03", "Spew_01"]) assert.ok(reached(n), n);
    assert.ok(!reached("Old01"));
    assert.ok(s.defs.has(checksum("PedScript")));

    // the port: the emitter not brought, ProSet7_ not found by THUG2's rule, the ped script left out
    const port = side(
        "port",
        { setup: 'MakePeds create prefix="ProSet7_"', MakePeds: "create Ped01" },
        nodes.filter((n) => n.cls !== "ParticleEmitter"),
        ["setup"],
        thug2Rule([]),
    );
    const c = compare(
        s,
        [walk(port)],
        (t) => [t],
        (d) => d.file === "src.qb",
    );
    const got = c.findings.map((f) => `${f.kind} ${f.name}`).sort();
    assert.deepEqual(got, [
        "lost node Spew_01",
        "lost script PedScript",
        "prefix finds fewer ProSet7_",
        "unreached node ProSet7_Pipe03",
    ]);
    assert.deepEqual(
        c.leftovers.map((l) => l.name),
        ["Old01"],
    );

    // the gate: today's counts pass; one more fails, one fewer is stale
    for (const f of c.findings) f.mechanism = f.kind;
    const allow = allowListOf(c.findings, () => "GAP: test");
    assert.deepEqual(gate(c.findings, allow, ["lvl"]), []);
    assert.equal(gate(c.findings.slice(1), allow, ["lvl"]).length, 1);
    assert.equal(gate([...c.findings, c.findings[0]!], allow, ["lvl"]).length, 1);
    assert.equal(
        gate(c.findings, { entries: allow.entries.map((e) => ({ ...e, reason: "by design" })) }, ["lvl"]).length,
        4,
    );
});

// (round TRIGGERONLY) a list the source keeps and never runs (THPS3 / THPS4 / THUG1's TriggerScripts): not an entry
// point - what only it names is a leftover; one the port doesn't define is still a finding
test("kept definitions: leftovers when brought, findings when not; never walked from", () => {
    const nodes = [
        { name: "Start", cls: "Restart", trigger: "StartScript" },
        { name: "Box01", cls: "GameObject", trigger: "BoxScript" },
        { name: "Box02", cls: "GameObject", trigger: "Box2Script" },
    ];
    const scripts = { StartScript: "wait", BoxScript: "create Box02", Box2Script: "wait" };
    const source = side("src", scripts, nodes, []);
    const list = ["StartScript", "BoxScript", "Box2Script"].map((t) => new Name(checksum(t)));
    const LIST = checksum("TriggerScripts");
    source.kept = listKept(new Map([[LIST, list]]), [{ key: LIST, why: "the list" }]);
    assert.equal(source.kept.size, 4); // (the list and its three names)
    source.defs.set(LIST, { kind: "global", file: "src.qb", value: list });
    source.names.set(LIST, "TriggerScripts");
    const s = walk(source);
    assert.ok(s.defs.has(checksum("StartScript"))); // (its node is the engine's)
    assert.ok(!s.defs.has(checksum("BoxScript")) && !s.defs.has(checksum("Box2Script"))); // (kept, not walked)
    assert.ok(![...s.nodes.keys()].some((i) => source.nodes[i]!.name === "Box02")); // (BoxScript's create)
    const port = side("port", { StartScript: "wait", BoxScript: "create Box02" }, nodes, []);
    const c = compare(
        s,
        [walk(port)],
        (t) => [t],
        (d) => d.file === "src.qb",
    );
    assert.deepEqual(c.findings.map((f) => `${f.kind} ${f.name} ${f.why} ${f.kept === true}`).sort(), [
        "lost global TriggerScripts the list true",
        "lost script Box2Script the list true",
    ]);
    assert.deepEqual(
        c.leftovers.filter((l) => l.kind === "script").map((l) => `${l.name} ${l.note}`),
        ["BoxScript the list"],
    );
    // (a script mentioning the list - THUG2's load_level frees it, CleanUpAndRemoveSymbol TriggerScripts - reaches the
    // list, not its names)
    const freeing = side("port", { StartScript: "CleanUpAndRemoveSymbol TriggerScripts" }, nodes, []);
    freeing.defs.set(LIST, { kind: "global", file: "port.qb", value: list });
    freeing.kept = source.kept;
    const f = walk(freeing);
    assert.ok(f.defs.has(LIST) && !f.defs.has(checksum("BoxScript")));
});

// (round REACH-T1SCRIPTS) a gap's GapID is an id, not a mention of a script of that name
test("bodyRefs: GapID= names no script", () => {
    const n = (text: string): TokLike => ({ t: 0x16, p: Buffer.from(new Uint32Array([checksum(text)]).buffer) });
    const key: TokLike = { t: 0x07, p: new Uint8Array() };
    const r = bodyRefs([n("EndGap"), n("GapID"), key, n("NJ_Gap_Rail2Rail03"), n("text"), key, n("Other")], new Map());
    assert.deepEqual(r.names, [checksum("EndGap"), checksum("Other")]);
});

// (round T3NODES) GotParam's argument is a parameter's name; model= names a model - neither mentions a node or script
test("bodyRefs / nodeRefs: GotParam <name> and model=<name> name no node", () => {
    const n = (text: string): TokLike => ({ t: 0x16, p: Buffer.from(new Uint32Array([checksum(text)]).buffer) });
    const key: TokLike = { t: 0x07, p: new Uint8Array() };
    const ifTok: TokLike = { t: 0x25, p: new Uint8Array() };
    const endif: TokLike = { t: 0x28, p: new Uint8Array() };
    const r = bodyRefs(
        [ifTok, n("GotParam"), n("Foundry"), n("Show"), endif, n("Create"), n("model"), key, n("Boat")],
        new Map(),
    );
    assert.deepEqual(r.names, [checksum("GotParam"), checksum("Show"), checksum("Create")]);
    const node = new Struct([
        [new Name(checksum("Name")), new Name(checksum("TRG_Boat"))],
        [new Name(checksum("Class")), new Name(checksum("GameObject"))],
        [null, new Name(checksum("CreatedAtStart"))],
        [new Name(checksum("model")), new Name(checksum("sgo_Boat"))],
        [new Name(checksum("TriggerScript")), new Name(checksum("BoatScript"))],
    ]);
    const template = new Struct([
        [new Name(checksum("Name")), new Name(checksum("sgo_Boat"))],
        [new Name(checksum("Class")), new Name(checksum("GameObject"))],
    ]);
    const names = new Map(
        [checksum("TRG_Boat"), checksum("sgo_Boat")].map((k, i) => [k, ["TRG_Boat", "sgo_Boat"][i]!]),
    );
    const s = walk({
        game: "src",
        level: "x",
        names,
        defs: new Map(),
        nodes: nodeEntries([node, template], names, "level"),
        entries: [],
        engineNode: () => null,
        rule: startsWithRule,
    });
    assert.deepEqual([...s.nodes.keys()], [0]);
});

test("(REACHGATES) a gate refuses to count without the inputs its allow-list's counts were taken with", () => {
    const here = import.meta.filename;
    assert.equal(gateInputsProblem({ gate: false, engine: undefined, thug2: "nowhere" }), null);
    assert.match(gateInputsProblem({ gate: true, engine: undefined, thug2: "nowhere" }) ?? "", /need --engine/);
    assert.match(gateInputsProblem({ gate: true, engine: `${here}.absent`, thug2: "nowhere" }) ?? "", /not found/);
    assert.match(gateInputsProblem({ gate: true, engine: here, thug2: "nowhere" }) ?? "", /qb_scripts\.prx/);
});

test("a gate takes THUG2's scripts archive either way it is there: packed, or an unpack's list of it", () => {
    const here = import.meta.filename;
    const game = fs.mkdtempSync(path.join(os.tmpdir(), "reach-gate-"));
    try {
        const pre = path.join(game, "Data", "pre");
        fs.mkdirSync(pre, { recursive: true });
        assert.match(gateInputsProblem({ gate: true, engine: here, thug2: game }) ?? "", /qb_scripts\.prx/);
        fs.writeFileSync(path.join(pre, `qb_scripts.prx${FILE_LIST_SUFFIX}`), "{}");
        assert.equal(gateInputsProblem({ gate: true, engine: here, thug2: game }), null);
        fs.rmSync(path.join(pre, `qb_scripts.prx${FILE_LIST_SUFFIX}`));
        fs.writeFileSync(path.join(pre, "QB_Scripts.prx"), Buffer.alloc(12));
        assert.equal(gateInputsProblem({ gate: true, engine: here, thug2: game }), null);
    } finally {
        fs.rmSync(game, { recursive: true, force: true });
    }
});

// (round TWIN7) a name built at run time: FormatText ChecksumName's whole format text, and the names it can build
test("compare: a career copy's own constant and a flag kept by its name are the source's, reached (round PORTGAP 5)", () => {
    // (THPS4's alc_HighScore_Desc: `thps4_global_thps4_alc_HighScore_Desc` in the port; THPS3's `SetGlobalFlag
    // flag=SKATESHOP_JUST_GOT_GOAL`: the flag's own name, the port's copy of its number named by nothing)
    const source = side("source", { Goal: "Cmd a_Desc SetGlobalFlag FLAG_X lost_Desc" }, [], ["Goal"]);
    const port = side("port", { Goal: "Cmd thps4_global_thps4_a_Desc SetGlobalFlag FLAG_X" }, [], ["Goal"]);
    const global = (s: Side, name: string): void => {
        s.names instanceof Map && s.names.set(checksum(name), name);
        s.defs instanceof Map && s.defs.set(checksum(name), { kind: "global", file: "g.qb", value: 1 });
    };
    for (const n of ["a_Desc", "FLAG_X", "lost_Desc"]) global(source, n);
    for (const n of ["thps4_global_thps4_a_Desc", "thps4_global_FLAG_X", "thps4_global_lost_Desc"]) global(port, n);
    // (`flag=FLAG_X`: the helper writes words only)
    const u = (t: string): Uint8Array => new Uint8Array(new Uint32Array([checksum(t)]).buffer);
    const body = port.defs.get(checksum("Goal"))!.body as TokLike[];
    const at = body.findIndex((t) => t.t === 0x16 && Buffer.from(t.p).equals(Buffer.from(u("FLAG_X"))));
    body.splice(at, 0, { t: 0x16, p: u("flag") }, { t: 0x07, p: new Uint8Array() });
    const found = compare(walk(source), [walk(port)], defaultAliases("thps4"), () => true).findings;
    assert.deepEqual(
        found.map((f) => f.name),
        ["lost_Desc"],
    );
});

test("bodyRefs: FormatText ChecksumName's whole format texts", () => {
    const n = (text: string): TokLike => ({ t: 0x16, p: Buffer.from(new Uint32Array([checksum(text)]).buffer) });
    const key: TokLike = { t: 0x07, p: new Uint8Array() };
    const str = (text: string): TokLike => ({ t: 0x1b, p: Buffer.from(`${text}\0`, "latin1") });
    const r = bodyRefs(
        [n("FormatText"), n("ChecksumName"), key, n("ReadyLevelScript"), str("%l_KillVehicles")],
        new Map(),
    );
    assert.deepEqual(r.built, ["%l_KillVehicles"]);
    assert.deepEqual(r.maybe, [""]);
});

test("levelEntryRoots - a level's intro scripts are free-skate roots (round T3INTRO)", () => {
    const entry = { level: "foun", once_on_startup: "StartRunScript", once_on_exit: "EndRunScript" };
    const keys = (career: boolean): number[] => levelEntryRoots(entry, career).map((r) => r.key);
    assert.ok(keys(false).includes(checksum("StartRunScript")));
    assert.ok(keys(false).includes(checksum("EndRunScript")));
    // (a career runs its own start-of-run script: careers/<id>.json)
    assert.ok(!keys(true).includes(checksum("StartRunScript")));
});

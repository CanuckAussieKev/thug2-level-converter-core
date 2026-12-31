// NOT ORIGINAL - the reachability audit's sides (reach.ts) read from files (round REACH2): a converted level from a
// convert's staging output (the port), and a source game's level from the game's own .qb files.
//
// The port's level is what the game loads: levels\<level>\<level>.qb (its node array `<level>_NodeArray`, its string
// prefixes, its scripts and globals), the more_level_qbs its levels.json entry names, and in the career also
// <level>_career.qb, whose `<level>_career_nodes` the engine appends to the array (PortedCareer_AddNodes) and whose
// definitions come first. Its entry points: the names its levels.json entry gives the engine (Load_<load>,
// Level_<load>, setup_script, startup_script, goals_script...; the free skate's goals_script is not the career's), the
// career's (careers/<id>.json: each level's goals_script / load_script, the new story's start level's after_cas and
// cas_spawns, its cinematics' scripts in their levels - as the content pipeline's career_resolution.ts reads them), and
// the scripts THUG2's engine starts by name (the decomp's engine_started_scripts.json, when given). What the port
// doesn't define is THUG2's own (Data\pre\qb_scripts.prx - the host's definitions).

import * as fs from "node:fs";
import * as path from "node:path";
import { exitWith, parseCli, print } from "../lib/cli.ts";
import { findArchive } from "./archive_files.ts";
import { expandIncludes } from "./nodes.ts";
import { type PrefixRule, stringPrefixesIn, thug2Rule } from "./prefix_rule.ts";
import * as prx from "./prx.ts";
import { checksum, Name, QbFile, type QbValue } from "./qb.ts";
import {
    type Aliases,
    allowListOf,
    type BranchSkip,
    type Compared,
    compare,
    type Definition,
    defaultMechanism,
    type Finding,
    type FindingKind,
    findingsTsv,
    gate,
    type Leftover,
    leftoversTsv,
    listKept,
    type NodeEntry,
    nodeEntries,
    type Root,
    readAllowList,
    type Side,
    summaryLines,
    type TokLike,
    walk,
} from "./reach.ts";
import { Source } from "./script_port.ts";

// The engine's hard-coded node entry points (every game here alike - THUG2's rail_manager.cpp builds every RailNode
// and ClimbingNode of the array, its skater / goal code finds the restarts by their type; THPS3 / THPS4 / THUG1 the
// same): a node of these classes is set up by the engine whatever names it. Everything else needs CreatedAtStart, a
// name, a link or a prefix.
export const ENGINE_NODES: ReadonlyMap<string, string> = new Map([
    ["restart", "engine: restart point"],
    ["railnode", "engine: rail (built at load)"],
    ["climbingnode", "engine: climbing rail (built at load)"],
]);

export const engineNode = (n: NodeEntry): string | null => ENGINE_NODES.get(n.cls) ?? null;

// A set of .qb files read into definitions (the first file defining a name wins) and their names.
export class Definitions {
    readonly defs = new Map<number, Definition>();
    readonly names = new Map<number, string>();
    readonly globals = new Map<number, QbValue>(); // (the globals' values, the first's)

    add(data: Uint8Array, label: string, weights: boolean): QbFile | null {
        const source = new Source(data, label, weights);
        for (const [k, v] of source.names) if (!this.names.has(k)) this.names.set(k, v);
        for (const [k, body] of source.scripts)
            if (!this.defs.has(k)) this.defs.set(k, { kind: "script", file: label, body: body as readonly TokLike[] });
        let q: QbFile | null = null;
        try {
            q = new QbFile(data, label, weights);
        } catch {
            q = null; // (a file whose globals the reader can't take: its scripts are still usable)
        }
        for (const [k, v] of q?.globals ?? []) {
            if (!this.globals.has(k.value)) this.globals.set(k.value, v);
            if (!this.defs.has(k.value)) this.defs.set(k.value, { kind: "global", file: label, value: v });
        }
        return q;
    }
}

// THUG2's scripts archive in a game folder.
const QB_SCRIPTS = ["Data", "pre", "qb_scripts.prx"];

// THUG2's own scripts and globals (its Data\pre\qb_scripts.prx, packed or unpacked - findArchive), read once per folder.
const HOSTS = new Map<string, Definitions>();
export function thug2Definitions(thug2Dir: string): Definitions {
    const key = path.resolve(thug2Dir).toLowerCase();
    let d = HOSTS.get(key);
    if (d === undefined) {
        d = new Definitions();
        const archive = findArchive(thug2Dir, ...QB_SCRIPTS) ?? path.join(thug2Dir, ...QB_SCRIPTS);
        for (const [file, data] of prx.entries(archive, (n) => n.toLowerCase().endsWith(".qb"))) {
            try {
                d.add(data, `thug2:${path.win32.basename(file).toLowerCase()}`, true);
            } catch {
                // (a file the reader can't take)
            }
        }
        HOSTS.set(key, d);
    }
    return d;
}

// The scripts THUG2's engine starts by name: the decomp's tools/pipeline/menu_level/engine_started_scripts.json
// ({scripts: [{name, sites}]}; a name "#xxxxxxxx" is a checksum).
export function engineStartedScripts(file: string): Root[] {
    const data = JSON.parse(fs.readFileSync(file, "utf-8")) as { scripts?: { name: string; sites?: string[] }[] };
    return (data.scripts ?? []).map((s) => ({
        key: /^#[0-9a-f]{8}$/i.test(s.name) ? Number.parseInt(s.name.slice(1), 16) >>> 0 : checksum(s.name),
        why: `engine starts it (${(s.sites ?? []).join(", ")})`,
    }));
}

interface LevelJson {
    level: string;
    load?: string;
    goals_script?: string;
    more_level_qbs?: string[];
    [key: string]: unknown;
}

// A staging's levels.json entries by level (lower case).
export function stagingLevels(staging: string): Map<string, LevelJson> {
    const file = path.join(staging, "levels.json");
    const out = new Map<string, LevelJson>();
    if (!fs.existsSync(file)) return out;
    for (const l of (JSON.parse(fs.readFileSync(file, "utf-8")) as { levels?: LevelJson[] }).levels ?? [])
        if (typeof l.level === "string") out.set(l.level.toLowerCase(), l);
    return out;
}

const IDENT = /^[A-Za-z0-9_]+$/;

// The names a levels.json entry gives the engine (all but the goals_script when `career`).
export function levelEntryRoots(l: LevelJson, career: boolean): Root[] {
    const load = l.load ?? l.level;
    const out: Root[] = [
        { key: checksum(`Load_${load}`), why: "levels.json: the level's load script" },
        { key: checksum(`Level_${load}`), why: "levels.json: the level's structure" },
    ];
    for (const [k, v] of Object.entries(l)) {
        if (typeof v !== "string" || !IDENT.test(v) || !/_script$|script$/i.test(k)) continue;
        if (career && k === "goals_script") continue;
        out.push({ key: checksum(v), why: `levels.json ${k}` });
    }
    // (round T3INTRO) a level's intro scripts: the free-skate game flow's SpawnLevelScript target=once_on_startup /
    // once_on_exit runs the one its level structure names (THPS3.exe 0x00422620; the engine's level_intro_script.h)
    if (!career)
        for (const k of LEVEL_INTRO_FIELDS) {
            const v = (l as Record<string, unknown>)[k];
            if (typeof v === "string" && IDENT.test(v)) out.push({ key: checksum(v), why: `levels.json ${k}` });
        }
    return out;
}

const LEVEL_INTRO_FIELDS = ["once_on_startup", "once_on_exit"] as const;

// The career's entry points per level (careers/<id>.json; lower-case level -> roots).
export function careerRoots(staging: string, id: string): Map<string, Root[]> {
    const out = new Map<string, Root[]>();
    const file = path.join(staging, "careers", `${id}.json`);
    if (!fs.existsSync(file)) return out;
    interface Entry {
        level: string;
        goals_script?: string;
        load_script?: string;
    }
    const data = JSON.parse(fs.readFileSync(file, "utf-8")) as {
        levels?: Entry[];
        story?: {
            chapters?: {
                level: string;
                stages?: { completion_script?: string; tod?: string; goals?: { goal?: string }[] }[];
            }[];
            new_story?: {
                start?: string;
                after_cas?: string;
                cas_spawns?: string[];
                cinematics?: { load_script: string; script: string }[];
                levels?: Entry[];
            };
        };
    };
    const add = (level: string, names: (string | undefined)[], why: string): void => {
        if (typeof level !== "string") return; // (a chapter of no level)
        const list = out.get(level.toLowerCase()) ?? [];
        for (const n of names) if (n !== undefined && n !== "") list.push({ key: checksum(n), why });
        out.set(level.toLowerCase(), list);
    };
    const story = data.story?.new_story;
    const entries = [...(data.levels ?? []), ...(story?.levels ?? [])];
    // (the career's own scripts the engine runs in any of its levels: unlock_script, secrets_script, reset_goals_script...)
    const careerWide = Object.entries(data as Record<string, unknown>)
        .filter(([k, v]) => /_script$/.test(k) && typeof v === "string" && IDENT.test(v))
        .map(([k, v]) => [k, v as string] as const);
    for (const l of entries) {
        add(l.level, [l.goals_script, l.load_script], `careers/${id}.json`);
        for (const [k, v] of careerWide) add(l.level, [v], `careers/${id}.json ${k}`);
        // (and the level entry's own: THPS3's start_run_script / run_script / end_run_script - the run the career's host
        // runs in that level)
        for (const [k, v] of Object.entries(l as unknown as Record<string, unknown>))
            if (
                /_script$/.test(k) &&
                k !== "goals_script" &&
                k !== "load_script" &&
                typeof v === "string" &&
                IDENT.test(v)
            )
                add(l.level, [v], `careers/${id}.json ${k}`);
    }
    // (a story career's chapters: each stage's completion script, time of day and goals, in the chapter's level)
    for (const c of data.story?.chapters ?? [])
        for (const st of c.stages ?? [])
            add(
                c.level,
                [st.completion_script, st.tod, ...(st.goals ?? []).map((g) => g.goal)],
                `careers/${id}.json story chapter`,
            );
    if (story !== undefined) {
        const levelOf = (load: string | undefined): string | undefined =>
            load === undefined ? undefined : entries.find((l) => l.load_script === load)?.level;
        for (const c of story.cinematics ?? []) {
            const level = levelOf(c.load_script);
            if (level !== undefined) add(level, [c.script], `careers/${id}.json cinematic`);
        }
        const start = levelOf(story.start);
        if (start !== undefined)
            add(start, [story.after_cas, ...(story.cas_spawns ?? [])], `careers/${id}.json new story`);
    }
    return out;
}

// A career's source layer: the source game's scripts the converter staged beside the career (careers/<id>.json
// trick_set.scripts or source_scripts.scripts - a folder under careers\), which the career's layers install over THUG2's
// while it runs (the content pipeline's career_definitions.ts picks the names; all of the folder's are taken here).
export function careerLayer(staging: string, id: string): Definitions | null {
    const file = path.join(staging, "careers", `${id}.json`);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, "utf-8")) as {
        trick_set?: { scripts?: string };
        source_scripts?: { scripts?: string };
    };
    const folder = data.source_scripts?.scripts ?? data.trick_set?.scripts;
    if (folder === undefined) return null;
    const dir = path.join(staging, "careers", folder);
    if (!fs.existsSync(dir)) return null;
    const d = new Definitions();
    const weights = id !== "thps3" && id !== "thps4"; // (the staged files are the source game's own)
    for (const f of fs.readdirSync(dir).sort())
        if (f.toLowerCase().endsWith(".qb"))
            d.add(fs.readFileSync(path.join(dir, f)), `${folder}/${f.toLowerCase()}`, weights);
    return d;
}

// The names of the state globals a staging's levels.json declares (Manifest.state_globals), read once per folder.
const stateGlobalsRead = new Map<string, string[]>();
export function stateGlobals(staging: string): string[] {
    let out = stateGlobalsRead.get(staging);
    if (out === undefined) {
        const file = path.join(staging, "levels.json");
        const manifest = fs.existsSync(file)
            ? (JSON.parse(fs.readFileSync(file, "utf-8")) as { state_globals?: Record<string, string> })
            : {};
        out = Object.keys(manifest.state_globals ?? {});
        stateGlobalsRead.set(staging, out);
    }
    return out;
}

export interface PortOptions {
    staging: string; // the convert's output folder
    level: string; // the converted level's name (its folder under levels\)
    thug2: string; // THUG2's game folder (its qb_scripts.prx: the host's definitions)
    career?: string; // the career's id (careers/<id>.json)
    engine?: Root[]; // the scripts THUG2's engine starts (engineStartedScripts)
    // (round TRIGGERONLY) the source's kept lists (SourceOptions.keptLists): the port's copy kept the same - reached, its
    // names not followed
    keptLists?: readonly Root[];
}

// The port's sides of a level: its free skate and, when it has a career .qb, its career.
export function portSides(o: PortOptions): Side[] {
    const host = thug2Definitions(o.thug2);
    const dir = path.join(o.staging, "levels", o.level);
    const levelQb = path.join(dir, `${o.level}.qb`);
    if (!fs.existsSync(levelQb)) throw new Error(`${levelQb}: not found`);
    const entry = stagingLevels(o.staging).get(o.level.toLowerCase());
    const more = (entry?.more_level_qbs ?? []).map((f) => path.join(o.staging, ...f.split(/[\\/]/)));
    const careerQb = path.join(dir, `${o.level}_career.qb`);
    const careers = o.career ? careerRoots(o.staging, o.career) : new Map<string, Root[]>();
    const layer = o.career ? careerLayer(o.staging, o.career) : null;
    const make = (career: boolean): Side => {
        const d = new Definitions();
        const files: [string, string][] = [];
        if (career) files.push([careerQb, `${o.level}_career.qb`]);
        files.push([levelQb, `${o.level}.qb`]);
        for (const f of more) if (fs.existsSync(f)) files.push([f, path.basename(f).toLowerCase()]);
        const qbs = new Map<string, QbFile | null>();
        for (const [f, label] of files) qbs.set(label, d.add(fs.readFileSync(f), label, true));
        // (round PORTGAP 6) the source game's state its scripts change, declared once for every level in the levels'
        // start-up file (ported_levels.ts Manifest.state_globals), in no level's .qb
        for (const name of stateGlobals(o.staging)) {
            const k = checksum(name);
            if (!d.names.has(k)) d.names.set(k, name);
            if (!d.defs.has(k)) d.defs.set(k, { kind: "global", file: "levels.qb" });
        }
        for (const [k, v] of host.names) if (!d.names.has(k)) d.names.set(k, v);
        const arrayName = `${o.level}_NodeArray`;
        const levelArray = qbs.get(`${o.level}.qb`)?.get(arrayName);
        let nodes: NodeEntry[] = Array.isArray(levelArray)
            ? nodeEntries(expandIncludes(levelArray, d.globals), d.names, `${o.level}.qb`)
            : [];
        if (career) {
            const extra = qbs.get(`${o.level}_career.qb`)?.get(`${o.level}_career_nodes`);
            if (Array.isArray(extra))
                nodes = [
                    ...nodes,
                    ...nodeEntries(expandIncludes(extra, d.globals), d.names, `${o.level}_career.qb`, nodes.length),
                ];
        }
        const roots: Root[] = [
            ...(entry ? levelEntryRoots(entry, career) : []),
            ...(career ? (careers.get(o.level.toLowerCase()) ?? []) : []),
            ...(o.engine ?? []),
        ];
        const rule: PrefixRule = thug2Rule(stringPrefixesIn(d.globals, arrayName));
        return {
            game: "port",
            level: o.level,
            names: d.names,
            defs: d.defs,
            host: (k) => host.defs.get(k),
            ...(career && layer !== null ? { layer: (k: number) => layer.defs.get(k) } : {}),
            nodes,
            entries: roots,
            engineNode,
            rule,
            ...(o.keptLists?.length ? { kept: listKept(d.globals, o.keptLists) } : {}),
        };
    };
    return fs.existsSync(careerQb) ? [make(false), make(true)] : [make(false)];
}

export interface SourceFile {
    data: Uint8Array;
    label: string; // its name, lower case (the level's own files: what the leftovers count)
}

export interface SourceOptions {
    game: string;
    level: string; // (the port's name of it: the findings' level)
    files: readonly SourceFile[]; // the level's files first (their definitions win), then the game's
    weights: boolean; // (THUG1's random tokens have weights; THPS3's / THPS4's don't - qb.RANDOM_WEIGHTS)
    nodeArray: QbValue[]; // the level's node array
    entries: Root[];
    rule: PrefixRule;
    // THUG2's game folder: the source's names THUG2 defines too, outside the level's own files (`own`), are reached but
    // not followed (Side.stop)
    thug2?: string;
    own?: (label: string) => boolean;
    skipBranch?: BranchSkip;
    // (round TRIGGERONLY) list globals whose names the source's engine keeps and never runs (Side.kept - listKept)
    keptLists?: readonly Root[];
}

// A source game's side of a level.
export function sourceSide(o: SourceOptions): Side {
    const d = new Definitions();
    for (const f of o.files) d.add(f.data, f.label, o.weights);
    return {
        game: o.game,
        level: o.level,
        names: d.names,
        defs: d.defs,
        nodes: nodeEntries(expandIncludes(o.nodeArray, d.globals), d.names, "source"),
        entries: o.entries,
        engineNode,
        rule: o.rule,
        ...(o.skipBranch !== undefined ? { skipBranch: o.skipBranch } : {}),
        ...(o.keptLists?.length ? { kept: listKept(d.globals, o.keptLists) } : {}),
        ...(o.thug2 !== undefined
            ? {
                  stop: (k: number, def: Definition): boolean =>
                      !(o.own?.(def.file) ?? false) && thug2Definitions(o.thug2!).defs.has(k),
              }
            : {}),
    };
}

// The names a level structure (a source game's Levels.qb entry) gives the engine: every name it holds.
export function structRoots(struct: QbValue, why: string): Root[] {
    const out: Root[] = [];
    const visit = (v: QbValue): void => {
        if (v instanceof Name) out.push({ key: v.value, why });
        else if (Array.isArray(v)) v.forEach(visit);
        else if (v !== null && typeof v === "object" && "entries" in v)
            for (const [, x] of (v as { entries: [unknown, QbValue][] }).entries) visit(x);
    };
    visit(struct);
    return out;
}

// --- a converter's audit command ----------------------------------------------------------------------------------

// One level to audit: its source side, its port's sides, and which of the source's files are the level's own.
export interface AuditLevel {
    source: Side;
    ports: Side[];
    levelFile: (label: string) => boolean;
}

export interface AuditOptions {
    aliases: Aliases;
    // the converter's mechanism of a finding (null: the default - reach.ts defaultMechanism)
    mechanism?: (f: Finding, level: AuditLevel) => string | null;
}

// The findings and leftovers of the levels (each walked, compared, its findings' mechanisms named).
export function auditLevels(levels: Iterable<AuditLevel>, o: AuditOptions): Compared {
    const findings: Finding[] = [];
    const leftovers: Leftover[] = [];
    for (const l of levels) {
        const source = walk(l.source);
        const ports = l.ports.map(walk);
        const c = compare(source, ports, o.aliases, (d) => l.levelFile(d.file));
        for (const f of c.findings) f.mechanism = o.mechanism?.(f, l) ?? defaultMechanism(f, l.levelFile);
        findings.push(...c.findings);
        leftovers.push(...c.leftovers);
    }
    return { findings, leftovers };
}

export const REACH_USAGE = (tool: string): string =>
    `usage: node ${tool} --staging <convert output> [--thug2 <THUG2 game folder>] [--source <source game>]
       [--engine <engine_started_scripts.json>] [--tsv <findings.tsv>] [--leftovers <leftovers.tsv>] [--gate]
       [--write-allow] [level ...]`;

export interface ReachArgs {
    staging: string;
    thug2: string;
    source: string | undefined;
    engine: Root[];
    tsv: string | undefined;
    leftovers: string | undefined;
    gate: boolean;
    writeAllow: boolean;
    levels: string[];
}

// (round REACHGATES) The allow-lists' counts are taken with the engine-started scripts as roots and THUG2's own
// definitions read from its qb_scripts.prx: a gate run (or --write-allow) without either compares other counts and
// reports dozens of false losses / stale entries (the 2026-12-23 failures: THPS4 33, THUG1 77 - all from a run
// without --engine). So a gate refuses missing inputs instead of counting without them. Returns the problem or null.
export function gateInputsProblem(o: { gate: boolean; engine: string | undefined; thug2: string }): string | null {
    if (!o.gate) return null;
    if (!o.engine)
        return "--gate / --write-allow need --engine <engine_started_scripts.json> (the allow-list's counts are taken with it)";
    if (!fs.existsSync(o.engine)) return `--engine ${o.engine}: not found`;
    // (THUG2's scripts archive either way it is there: packed, or soft-deleted by an unpack and read by its list -
    // archive_files findArchive; thug2Definitions reads it so)
    if (findArchive(o.thug2, ...QB_SCRIPTS) === null)
        return `--thug2 ${o.thug2}: no ${path.join(...QB_SCRIPTS)} (packed, or an unpack's list of it)`;
    return null;
}

export function parseReachArgs(tool: string, argv: readonly string[]): ReachArgs {
    const { values, positionals } = parseCli(REACH_USAGE(tool), {
        args: [...argv],
        allowPositionals: true,
        options: {
            staging: { type: "string" },
            thug2: { type: "string", default: "C:\\Games\\THUG2\\Game" },
            source: { type: "string" },
            engine: { type: "string" },
            tsv: { type: "string" },
            leftovers: { type: "string" },
            gate: { type: "boolean", default: false },
            "write-allow": { type: "boolean", default: false },
        },
    });
    if (!values.staging) exitWith(`${REACH_USAGE(tool)}\nerror: --staging is required`);
    const problem = gateInputsProblem({
        gate: values.gate! || values["write-allow"]!,
        engine: values.engine,
        thug2: values.thug2!,
    });
    if (problem) exitWith(`${REACH_USAGE(tool)}\nerror: ${problem}`);
    return {
        staging: values.staging,
        thug2: values.thug2!,
        source: values.source,
        engine: values.engine ? engineStartedScripts(values.engine) : [],
        tsv: values.tsv,
        leftovers: values.leftovers,
        gate: values.gate!,
        writeAllow: values["write-allow"]!,
        levels: positionals.map((p) => p.toLowerCase()),
    };
}

// The command's work once the converter has its levels: the summary, the TSVs, --write-allow (the allow-list at
// today's counts, the reasons kept) and --gate (reach.ts gate). Returns the exit code.
export function reportAudit(
    a: ReachArgs,
    result: Compared,
    levels: readonly string[],
    allowFile: string,
    reasonOf: (kind: FindingKind, mechanism: string) => string,
): number {
    for (const line of summaryLines(result.findings)) print(line);
    print(`${result.findings.length} findings, ${result.leftovers.length} leftovers (unreached in the source too)`);
    if (a.tsv) fs.writeFileSync(a.tsv, findingsTsv(result.findings), "utf-8");
    if (a.leftovers) fs.writeFileSync(a.leftovers, leftoversTsv(result.leftovers), "utf-8");
    const previous = fs.existsSync(allowFile) ? readAllowList(allowFile) : undefined;
    if (a.writeAllow) {
        fs.writeFileSync(allowFile, `${JSON.stringify(allowListOf(result.findings, reasonOf, previous), null, 2)}\n`);
        print(`written: ${allowFile}`);
    }
    if (!a.gate) return 0;
    const errors = gate(result.findings, previous ?? { entries: [] }, levels);
    for (const e of errors) print(`GATE: ${e}`);
    print(errors.length ? `gate: ${errors.length} failures` : "gate: passed");
    return errors.length ? 1 : 0;
}

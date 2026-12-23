// NOT ORIGINAL - finds the animations a port lost, from the finished files alone: every animation each of the source
// game's scripts plays, against what the converted script of that name plays (round ANIMAUDIT).
//
//   node level_port/anim_audit.ts --source <source game's data folder> --out <converter's output folder>
//                                 [--thug2 <THUG2's game folder>] [--prefix <text>]... [--expected <file.json>] [--all] [<level>...]
//
// Per level of the output (its free skate file and, when it has one, its career's):
//   lost clip     a script that came across plays fewer of a clip (its animation commands' `Anim=<name>`, every choice
//                 of a random) than the source's, or a clip passed in as a parameter (<anim>) fewer times
//   not brought   a script of the level that plays animations is in neither file, though a node, a waypoint or a
//                 script that came across names it
//   not loaded    (with --thug2 <THUG2's game folder>) a clip a script plays that no set of the level's, THUG2's skater's
//                 or the career's skater's loads: THUG2 crashes playing it (0x00482BA0)
//   no file       a clip the level's animation sets load (LoadAnim) whose file isn't in the output
// --prefix: what a career's copies of the source's scripts are named with (thps4_). --expected: a JSON object of
// "<level> <kind> <script> <clip>" -> why it is right; those are counted, not listed. --all lists them too.
// Exit code 1 when there is one that isn't expected.

import * as fs from "node:fs";
import * as path from "node:path";
import { helpFromHeader, isMain, print, runMain } from "../lib/cli.ts";
import { pathRunners } from "./path_spawns.ts";
import { checksum, Name, type QbValue, Struct } from "./qb.ts";
import { isScriptGlobals } from "./qbts/game_files.ts";
import * as sp from "./script_port.ts";
import { SOURCE_CLIP_KINDS, THUG2_CLIPS } from "./skater_clips.ts";

export const ANIM_COMMANDS: ReadonlySet<number> = new Set(
    ["Obj_PlayAnim", "Obj_CycleAnim", "PlayAnim", "CycleAnim"].map(checksum),
);
const ANIM = checksum("Anim");
const KINDS = new Map(Object.entries(SOURCE_CLIP_KINDS).map(([clip, kind]) => [clip.toLowerCase(), kind]));
const EQUALS = 0x07;

export type Kind = "lost clip" | "not brought" | "not loaded" | "no file";
export interface Finding {
    kind: Kind;
    script: string;
    clip: string;
    detail: string;
}

// How often a script plays each clip: its name, or `<name>` for one passed in.
export function clipsOf(body: readonly sp.Tok[], text: (n: number) => string): Map<string, number> {
    const out = new Map<string, number>();
    const add = (clip: string): void => {
        out.set(clip, (out.get(clip) ?? 0) + 1);
    };
    const choices = sp.randomChoices(body);
    let command = false;
    body.forEach((t, k) => {
        if (sp.EOL.includes(t.t)) command = false;
        const name = t.name();
        if (name === null) return;
        if (ANIM_COMMANDS.has(name) && body[k - 1]?.t !== 0x2d) command = true;
        if (!command || name !== ANIM || body[k + 1]?.t !== EQUALS) return;
        const value = sp.animValue(body, k + 2, choices);
        for (const n of value.names) add(text(n).toLowerCase());
        for (const n of value.params) add(`<${text(n).toLowerCase()}>`);
    });
    return out;
}

// The scripts a file's node arrays and scripts name.
export function namedIn(sources: readonly sp.Source[]): Map<number, string> {
    const out = new Map<number, string>();
    const value = (v: QbValue, by: string): void => {
        if (v instanceof Name) {
            if (!out.has(v.value)) out.set(v.value, by);
        } else if (Array.isArray(v)) for (const x of v) value(x, by);
        else if (v instanceof Struct) {
            const own = v.get("Name");
            for (const [k, x] of v.entries) {
                if (k !== null && k.value === checksum("Name")) continue;
                value(x, own instanceof Name ? `node #${own.value.toString(16)}` : by);
            }
        }
    };
    for (const s of sources) {
        for (const [k, v] of s.globals) value(v, `#${k.toString(16)}`);
        for (const [script, body] of s.scripts)
            for (const [k, t] of body.entries()) {
                // (KillSpawnedScript name=<script>: ends it, doesn't start it)
                if (body[k - 3]?.name() === checksum("KillSpawnedScript")) continue;
                const n = t.name();
                if (n !== null && n !== script && !out.has(n)) out.set(n, `#${script.toString(16)}`);
            }
    }
    return out;
}

// The scripts that can start: named by a node that is made (created at the start, a class that always is, or made by a
// Create of a script that can start), by another global, or by such a script. A goal's object in free skate, which no
// script there makes, starts nothing - nor did the source game's without the goal.
export function startable(sources: readonly sp.Source[]): Set<number> {
    const key = (s: string): number => checksum(s);
    const MADE = new Set(["pedestrian", "vehicle", "gameobject", "bouncyobject", "levelobject"].map(key));
    const creates = key("Create");
    const names = new Map<number, string>();
    const bodies = new Map<number, readonly sp.Tok[]>();
    const nodes: Struct[] = [];
    const todo: number[] = [];
    const namesIn = (v: QbValue): void => {
        if (v instanceof Name) todo.push(v.value);
        else if (Array.isArray(v)) v.forEach(namesIn);
        else if (v instanceof Struct) for (const [, x] of v.entries) namesIn(x);
    };
    for (const s of [...sources].reverse()) {
        for (const [k, v] of s.names) names.set(k, v);
        for (const [k, v] of s.scripts) bodies.set(k, v);
    }
    // (a converted level's nodes share their common keys: a bare name in one is a global structure of them)
    const common = new Map<number, Struct>();
    for (const s of sources) for (const [k, v] of s.globals) if (v instanceof Struct) common.set(k, v);
    const whole = (n: Struct): Struct[] => [
        n,
        ...n.entries.flatMap(([k, v]) => {
            const part = k === null && v instanceof Name ? common.get(v.value) : undefined;
            return part === undefined ? [] : [part];
        }),
    ];
    const classOf = (n: Struct): number | null => {
        for (const p of whole(n)) {
            const c = p.get("Class");
            if (c instanceof Name) return c.value;
        }
        return null;
    };
    const shared = new Set<Struct>();
    for (const s of sources)
        for (const [, v] of s.globals)
            for (const x of Array.isArray(v) ? v : [])
                if (x instanceof Struct && x.get("Name") instanceof Name && classOf(x) !== null) {
                    nodes.push(x);
                    for (const p of whole(x).slice(1)) shared.add(p);
                }
    const isNode = new Set<QbValue>(nodes);
    for (const s of sources)
        for (const [, v] of s.globals)
            for (const x of Array.isArray(v) ? v : [v])
                if (!isNode.has(x) && !(x instanceof Struct && shared.has(x))) namesIn(x);
    const out = new Set<number>();
    const made = new Set<Struct>();
    const passed = new Set<number>();
    const make = (n: Struct): void => {
        if (made.has(n)) return;
        made.add(n);
        for (const p of whole(n)) namesIn(p);
    };
    for (const n of nodes) if (!MADE.has(classOf(n)!) || whole(n).some((p) => p.hasFlag("CreatedAtStart"))) make(n);
    while (todo.length) {
        const script = todo.pop()!;
        const body = bodies.get(script);
        if (body === undefined || out.has(script)) continue;
        out.add(script);
        body.forEach((t, k) => {
            const n = t.name();
            if (n !== null) {
                todo.push(n);
                passed.add(n);
            }
            if (n !== creates) return;
            const value = body[k + 3];
            const prefix =
                value?.t === 0x1b || value?.t === 0x1c ? value.p.toString("latin1").replace(/\0+$/, "") : null;
            for (const node of nodes) {
                const name = (node.get("Name") as Name).value;
                if (
                    prefix !== null
                        ? (names.get(name) ?? "").toLowerCase().startsWith(prefix.toLowerCase())
                        : value?.name() === name
                )
                    make(node);
                // (a name passed in: any node a script that can start names)
                else if (value?.t === 0x2d && (todo.includes(name) || passed.has(name))) make(node);
            }
        });
    }
    return out;
}

// What `ported` (a level's converted files, the later ones first) lost of `source` (the level's own files, then the
// game's shared ones).
export function lostClips(
    level: readonly sp.Source[],
    shared: readonly sp.Source[],
    ported: readonly sp.Source[],
    prefixes: readonly string[] = [],
    // the files of `ported` the career runs its own skater for: a skater script of the source game's there is free
    // skate's, the career's is its skater layer's (the pipeline's tools/career_audit.ts checks those)
    freeSkater: ReadonlySet<sp.Source> = new Set(),
): Finding[] {
    const names = new Map<number, string>();
    for (const s of [...ported, ...shared, ...level]) for (const [k, v] of s.names) names.set(k, v);
    const text = (n: number): string => names.get(n) ?? `#${n.toString(16).padStart(8, "0")}`;
    const readable = (by: string): string => by.replace(/#([0-9a-f]+)/g, (_, h: string) => text(parseInt(h, 16)));
    const find = (name: number): readonly sp.Tok[] | null => {
        const ids = [...prefixes.map((p) => checksum(p + text(name))), name];
        for (const s of ported) for (const id of ids) if (s.scripts.has(id)) return s.scripts.get(id)!;
        return null;
    };
    const named = namedIn(ported);
    // (free skate only: a career's goals and the engine start scripts by names no file holds - a competition's judging)
    const starts = freeSkater.size ? null : startable(ported);
    // (a name several of the game's files define: the port has one of them - the first one it has all of, else the first)
    const bodies = new Map<number, (readonly sp.Tok[])[]>();
    for (const s of [...level, ...shared])
        for (const [name, body] of s.scripts) bodies.set(name, [...(bodies.get(name) ?? []), body]);
    const out: Finding[] = [];
    const seen = new Set<number>();
    for (const [own, files] of [
        [true, level],
        [false, shared],
    ] as const) {
        for (const s of files) {
            for (const [name, body] of s.scripts) {
                if (seen.has(name)) continue;
                seen.add(name);
                const played = clipsOf(body, text);
                if (!played.size) continue;
                const there = find(name);
                const ids = [...prefixes.map((p) => checksum(p + text(name))), name];
                if (there !== null && starts !== null && !ids.some((id) => starts.has(id))) continue;
                if (there === null) {
                    const by = named.get(name);
                    if (own && by !== undefined)
                        out.push({
                            kind: "not brought",
                            script: text(name),
                            clip: [...played.keys()].join(", "),
                            detail: `named by ${readable(by)}`,
                        });
                    continue;
                }
                if (
                    sp.SKATER_FILES.test(s.label) &&
                    [...freeSkater].some((f) => [...f.scripts.values()].includes(there as sp.Tok[]))
                )
                    continue;
                const kept = clipsOf(there, text);
                // (a clip of the source's skater THUG2's hasn't, played as THUG2's of its kind - skater_clips.ts)
                for (const clip of played.keys()) {
                    const kind = KINDS.get(clip);
                    if (kind && THUG2_CLIPS[kind].some((c) => kept.has(c.toLowerCase())))
                        kept.set(clip, Number.POSITIVE_INFINITY);
                }
                const lostOf = (clips: ReadonlyMap<string, number>): [string, number][] =>
                    [...clips].filter(([clip, n]) => (kept.get(clip) ?? 0) < n);
                if (bodies.get(name)!.some((b) => !lostOf(clipsOf(b, text)).length)) continue;
                for (const [clip, n] of lostOf(played))
                    out.push({
                        kind: "lost clip",
                        script: text(name),
                        clip,
                        detail: `${n} -> ${kept.get(clip) ?? 0}`,
                    });
            }
        }
    }
    return out;
}

// The clips the files' animation sets load whose file isn't there (`exists`: an animation's path in the game's data).
export function missingFiles(ported: readonly sp.Source[], exists: (file: string) => boolean): Finding[] {
    const load = checksum("LoadAnim");
    const out: Finding[] = [];
    for (const s of ported)
        for (const [script, body] of s.scripts)
            body.forEach((t, k) => {
                if (t.name() !== load || body[k + 1]?.name() !== checksum("name")) return;
                const file = body[k + 3];
                if (file?.t !== 0x1b) return;
                const name = file.p.toString("latin1").replace(/\0+$/, "");
                if (!exists(name))
                    out.push({
                        kind: "no file",
                        script: s.names.get(script) ?? script.toString(16),
                        clip: name,
                        detail: "",
                    });
            });
    return out;
}

// The clips the files' scripts play that nothing loads (`loaded`: those loaded besides the files' own sets).
export function notLoaded(ported: readonly sp.Source[], loaded: ReadonlySet<number>): Finding[] {
    const desc = checksum("descChecksum");
    const own = new Set<number>();
    for (const s of ported)
        for (const body of s.scripts.values())
            body.forEach((t, k) => {
                const clip = t.name() === desc ? body[k + 2]?.name() : null;
                if (clip !== null && clip !== undefined) own.add(clip);
            });
    const starts = startable(ported);
    const out: Finding[] = [];
    for (const s of ported)
        for (const [script, body] of s.scripts) {
            if (!starts.has(script)) continue;
            const text = (n: number): string => s.names.get(n) ?? `#${n.toString(16).padStart(8, "0")}`;
            for (const clip of clipsOf(body, text).keys()) {
                if (clip.startsWith("<")) continue;
                const n = clip.startsWith("#") ? parseInt(clip.slice(1), 16) : checksum(clip);
                if (!own.has(n) && !loaded.has(n))
                    out.push({ kind: "not loaded", script: text(script), clip, detail: s.label });
            }
        }
    return out;
}

// The clips a person's or animal's scripts play - its TriggerScript, its path's, what they call, THUG2's own scripts too
// - that its own animation sets (AnimName, Extra_Anims) don't load, though another object's do: it holds its pose.
// Not a loss: one the source game hadn't loaded for it either (`source`: the level's own files and the shared ones) - men
// and women share scripts, each branch naming its own sex's clips.
export function notInSet(
    ported: readonly sp.Source[],
    thug2: Pick<sp.Thug2, "scriptBody" | "scriptName" | "animLoads">,
    source: readonly sp.Source[] = [],
): Finding[] {
    const sourceHad = sourceClips(source);
    const desc = checksum("descChecksum");
    const names = new Map<number, string>();
    const bodies = new Map<number, readonly sp.Tok[]>();
    const nodes = new Map<number, Struct>();
    let array: QbValue[] = [];
    const common = new Map<number, Struct>();
    for (const s of [...ported].reverse()) {
        for (const [k, v] of s.names) names.set(k, v);
        for (const [k, v] of s.scripts) bodies.set(k, v);
        for (const [k, v] of s.globals) if (v instanceof Struct) common.set(k, v);
    }
    const get = (n: Struct, key: string): QbValue | undefined => {
        const v = n.get(key);
        if (v !== undefined) return v;
        for (const [k, part] of n.entries)
            if (k === null && part instanceof Name) {
                const shared = common.get(part.value)?.get(key);
                if (shared !== undefined) return shared;
            }
        return undefined;
    };
    for (const s of [...ported].reverse())
        for (const [, v] of s.globals)
            if (Array.isArray(v) && v[0] instanceof Struct && v[0].get("Name") instanceof Name) {
                array = v;
                for (const n of v)
                    if (n instanceof Struct && n.get("Name") instanceof Name)
                        nodes.set((n.get("Name") as Name).value, n);
            }
    const text = (n: number): string => names.get(n) ?? thug2.scriptName(n) ?? `#${n.toString(16).padStart(8, "0")}`;
    const whole = array.map((n) =>
        n instanceof Struct && get(n, "Class") !== undefined
            ? new Struct([...n.entries, [new Name(checksum("Class")), get(n, "Class")!]])
            : n,
    );
    const onPath = new Map<number, number[]>();
    for (const [object, script] of pathRunners(whole, names))
        onPath.set(object, [...(onPath.get(object) ?? []), script]);
    const out: Finding[] = [];
    for (const [name, node] of nodes) {
        const sets = ["AnimName", "Extra_Anims"].map((k) => get(node, k)).filter((v) => v instanceof Name);
        const trigger = get(node, "TriggerScript");
        if (!sets.length || !(trigger instanceof Name)) continue;
        const loaded = new Set<number>();
        for (const set of sets) {
            for (const clip of thug2.animLoads.get(set.value) ?? []) loaded.add(clip);
            bodies.get(set.value)?.forEach((t, k, body) => {
                const clip = t.name() === desc ? body[k + 2]?.name() : null;
                if (clip !== null && clip !== undefined) loaded.add(clip);
            });
        }
        if (!loaded.size) continue; // (a set none of these files holds: script_check.ts)
        const seen = new Set<number>();
        const todo = [trigger.value, ...(onPath.get(name) ?? [])];
        while (todo.length) {
            const script = todo.pop()!;
            const body = seen.has(script) ? undefined : (bodies.get(script) ?? thug2.scriptBody(script));
            seen.add(script);
            if (body === undefined) continue;
            for (const clip of clipsOf(ownStatements(body), text).keys()) {
                if (clip.startsWith("<")) continue;
                const n = clip.startsWith("#") ? parseInt(clip.slice(1), 16) : checksum(clip);
                if (!loaded.has(n) && sourceHad(name, n) !== false)
                    out.push({ kind: "not loaded", script: text(script), clip, detail: text(name) });
            }
            body.forEach((t, k) => {
                const n = t.name();
                const before = body[k - 1];
                if (
                    n !== null &&
                    (before === undefined ||
                        sp.EOL.includes(before.t) ||
                        before.t === 0x2e ||
                        sp.RANDOMS.includes(before.t) ||
                        RUNS_ON_ITSELF.has(before.name() ?? 0))
                )
                    todo.push(n);
            });
        }
    }
    return out;
}
// A script's statements on its own object: not `<object>:<command>`.
function ownStatements(body: readonly sp.Tok[]): sp.Tok[] {
    const out: sp.Tok[] = [];
    let line: sp.Tok[] = [];
    const end = (): void => {
        if (!line.slice(0, 3).some((t) => t.t === 0x42)) out.push(...line);
        line = [];
    };
    for (const t of body) {
        line.push(t);
        if (sp.EOL.includes(t.t)) end();
    }
    end();
    return out;
}

// Whether the source game had a clip loaded for one of its objects (node name, clip): every set it loads under the
// reference the object's AnimName / Extra_Anims sets have. undefined: not known (no such sets in its files).
function sourceClips(source: readonly sp.Source[]): (node: number, clip: number) => boolean | undefined {
    const desc = checksum("descChecksum");
    const loads = new Map<number, { ref: number; clips: Set<number> }>();
    const nodes = new Map<number, Struct>();
    for (const s of source) {
        for (const [script, body] of s.scripts) {
            let ref = script;
            const clips = new Set<number>();
            body.forEach((t, k) => {
                const n = body[k + 1]?.name();
                if (t.name() === checksum("SetReferenceChecksum") && n) ref = n;
                const clip = t.name() === desc ? body[k + 2]?.name() : null;
                if (clip) clips.add(clip);
            });
            if (clips.size) loads.set(script, { ref, clips });
        }
        for (const [, v] of s.globals)
            for (const n of Array.isArray(v) ? v : [])
                if (n instanceof Struct && n.get("Name") instanceof Name) nodes.set((n.get("Name") as Name).value, n);
    }
    return (node, clip) => {
        const sets = ["AnimName", "Extra_Anims"]
            .map((k) => nodes.get(node)?.get(k))
            .flatMap((v) => (v instanceof Name ? (loads.get(v.value) ?? []) : []));
        if (!sets.length) return undefined;
        const refs = new Set(sets.map((set) => set.ref));
        return [...loads.values()].some((set) => refs.has(set.ref) && set.clips.has(clip));
    };
}
const RUNS_ON_ITSELF = new Set(["goto", "GotoPreserveParams", "Obj_SpawnScript", "Obj_SwitchScript"].map(checksum));

// The clips of a source game's skater, by its animation files (anims\skater...\<clip>ska.dat, skater_m_<clip>.ska).
export function skaterClips(anims: string): Set<number> {
    const out = new Set<number>();
    for (const folder of fs.readdirSync(anims).filter((n) => /^skater/i.test(n)))
        for (const file of fs.readdirSync(path.join(anims, folder))) {
            const clip = /^(?:skater_m_)?(.+?)\.?ska(?:\.|$)/i.exec(file)?.[1];
            if (clip !== undefined) out.add(checksum(clip));
        }
    return out;
}

function qbFiles(folder: string): string[] {
    if (!fs.existsSync(folder)) return [];
    return fs
        .readdirSync(folder, { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile() && /\.qb$/i.test(e.name))
        .map((e) => path.join(e.parentPath, e.name))
        .sort();
}

// A file's scripts: THPS3's / THPS4's format, or THUG2's (a random's weights). null: neither.
function read(file: string, weights: boolean): sp.Source | null {
    const data = fs.readFileSync(file);
    for (const w of [weights, !weights]) {
        try {
            return new sp.Source(data, path.basename(file), w);
        } catch {}
    }
    return null;
}
const readAll = (files: readonly string[], weights: boolean): sp.Source[] =>
    files.map((f) => read(f, weights)).filter((s) => s !== null);

function main(argv: string[]): number {
    const options = new Map<string, string[]>();
    const levels: string[] = [];
    let all = false;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i]!;
        if (a === "--all") all = true;
        else if (a.startsWith("--")) options.set(a, [...(options.get(a) ?? []), argv[++i] ?? ""]);
        else levels.push(a.toLowerCase());
    }
    const source = options.get("--source")?.[0];
    const out = options.get("--out")?.[0];
    if (source === undefined || out === undefined) {
        print(helpFromHeader(import.meta.url));
        return 2;
    }
    const prefixes = options.get("--prefix") ?? [];
    const expectedFile = options.get("--expected")?.[0];
    const expected = new Map<string, string>(
        expectedFile === undefined ? [] : Object.entries(JSON.parse(fs.readFileSync(expectedFile, "utf8"))),
    );
    const sourceFolder = (sub: string): string => {
        const found = fs.readdirSync(source).find((n) => n.toLowerCase() === sub);
        return path.join(source, found ?? sub);
    };
    const shared = readAll(qbFiles(sourceFolder("scripts")), false);
    const sourceLevels = new Map(
        fs.readdirSync(sourceFolder("levels")).map((n) => [n.toLowerCase(), path.join(sourceFolder("levels"), n)]),
    );
    const files = new Set(
        fs
            .readdirSync(out, { withFileTypes: true, recursive: true })
            .filter((e) => e.isFile())
            .map((e) =>
                path
                    .relative(out, path.join(e.parentPath, e.name))
                    .replaceAll("\\", "/")
                    .toLowerCase()
                    .replace(/\.xbx$/, ""),
            ),
    );
    const thug2 = options.get("--thug2")?.[0];
    const engine = thug2 === undefined ? null : new sp.Thug2(thug2);
    const game = engine?.anims ?? null;
    const careerClips = game === null ? null : new Set([...game, ...skaterClips(sourceFolder("anims"))]);
    const careers = path.join(out, "careers");
    for (const f of fs.existsSync(careers) ? fs.readdirSync(careers) : [])
        if (f.endsWith(".json") && !isScriptGlobals(path.join(careers, f)) && careerClips !== null)
            for (const clip of JSON.parse(fs.readFileSync(path.join(careers, f), "utf8")).skater_anims ?? [])
                careerClips.add(checksum(clip));
    let bad = 0;
    let known = 0;
    let scripts = 0;
    for (const name of fs.readdirSync(path.join(out, "levels")).sort()) {
        const folder = path.join(out, "levels", name);
        const free = path.join(folder, `${name}.qb`);
        // (a level whose name THUG2 has too is converted as <game>_<name>)
        const from =
            sourceLevels.get(name.toLowerCase()) ?? sourceLevels.get(name.toLowerCase().replace(/^[^_]+_/, ""));
        if (!fs.existsSync(free) || (levels.length > 0 && !levels.includes(name.toLowerCase()))) continue;
        if (from === undefined) {
            print(`${name}: not looked at - no level of the source game's`);
            continue;
        }
        const own = readAll(qbFiles(from), false);
        const level = readAll([free], true);
        const career = readAll([path.join(folder, `${name}_career.qb`)].filter(fs.existsSync), true);
        scripts += own.reduce((n, s) => n + s.scripts.size, 0);
        const modes: [string, sp.Source[], readonly string[]][] = [[name, level, []]];
        if (career.length) modes.push([`${name} career`, [...career, ...level], prefixes]);
        for (const [mode, ported, pre] of modes) {
            const found = [
                ...lostClips(own, shared, ported, pre, mode === name ? undefined : new Set(level)),
                ...(game === null || careerClips === null ? [] : notLoaded(ported, mode === name ? game : careerClips)),
                ...(engine === null ? [] : notInSet(ported, engine, [...shared, ...own])),
                ...(mode === name ? missingFiles(ported, (f) => files.has(f.replaceAll("\\", "/").toLowerCase())) : []),
            ];
            for (const f of found) {
                const why = expected.get(`${mode} ${f.kind} ${f.script} ${f.clip}`);
                if (why === undefined) bad += 1;
                else known += 1;
                if (why === undefined || all)
                    print(
                        `${mode}: ${f.kind}: ${f.script}: ${f.clip}  ${f.detail}${why === undefined ? "" : `  (${why})`}`,
                    );
            }
        }
    }
    print(`${scripts} level scripts looked at; ${bad} lost, ${known} expected`);
    return bad || !scripts ? 1 : 0; // (nothing looked at is no pass)
}

if (isMain(import.meta.url)) runMain(() => main(process.argv.slice(2)));

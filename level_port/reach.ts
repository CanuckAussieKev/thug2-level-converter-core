// NOT ORIGINAL - the reachability audit of a ported level (round REACH2; the idea the user's, 2026-12-11: "Everything in a
// level should be converted, and everything has a purpose for existing. Even if we convert it, if we never find an
// entry point for that script / object / etc, we know we must be missing something fundamentally.").
//
// A level, on either side - the source game's own files, or the port's converted ones - is a Side: its definitions
// (scripts, globals), its nodes, its entry points and its game's prefix rule (prefix_rule.ts). `walk` marks everything
// reached from the entry points:
//   - a name a reached script, global or node mentions reaches the scripts / globals / nodes of that name (a key - the
//     `name` of `name = value` - and a parameter - `<name>` - are not mentions);
//   - a reached node reaches the nodes its Links name and everything its fields name (TriggerScript, SpawnObjScript...);
//   - a `<key>_prefix = "X"` / `prefix = "X"` text (in a script, a global, a node) is a prefix operation: every node the
//     side's rule finds by X is reached; a goal's geometry (geo_prefix / proset_prefix) also by its TRG_ and NOT forms;
//   - a name built at run time (FormatText ChecksumName= "<text>%...") is unresolved: the nodes and definitions whose
//     names start with the text's constant part are only "maybe" - never reached;
//   - a node the engine sets up by itself (each game's list: ENGINE_NODES - restarts, rails, climbing nodes...) and one
//     created at start are entry points; so are the names the side's game starts by itself (its level structure's
//     scripts, its engine's hard-coded scripts - the caller's `entries`).
// `compare` lines the two up: reached in the source and not reached in the port (absent there, or present and reached
// by nothing) is a finding; unreached in both is the original's leftover (listed apart, nothing to fix). A converter's
// audit command (THPS4's thps4_levels/thps4_reach.ts...) builds both Sides, names each finding's mechanism - the
// converter step or engine gap that loses it - and gates the counts with a reasoned allow-list (`gate`).

import * as fs from "node:fs";
import { Float } from "../lib/numbers.ts";
import { GEOMETRY_KEYS, geometryForms, isPrefixKey, type PrefixRule } from "./prefix_rule.ts";
import { AllArgs, Arg, checksum, Expr, Local, Name, type QbValue, Struct, StructScript, Vector } from "./qb.ts";
import { namesGlobalFlag } from "./script_port.ts";

// A token of a script body: its kind and payload (script_port's Tok, qb.Statement's pairs).
export interface TokLike {
    readonly t: number;
    readonly p: Uint8Array;
}

export interface Definition {
    kind: "script" | "global";
    file: string; // the file defining it (its label)
    body?: readonly TokLike[]; // a script's
    value?: QbValue; // a global's
}

export interface NodeEntry {
    index: number; // in the side's node list (Links count in it)
    key: number; // the name's checksum
    name: string; // its text (or #hex)
    cls: string; // class, lower case
    type: string; // type, lower case
    createdAtStart: boolean;
    node: Struct;
    origin: string; // where it comes from (the level's array, the career's nodes...)
}

export interface Root {
    key: number;
    why: string;
}

export interface Side {
    game: string; // thps3, thps4, thug1, port
    level: string;
    names: Map<number, string>; // checksum -> text
    defs: Map<number, Definition>;
    // the host game's own definitions (THUG2's, on the port's side): reached when the side has none of its own
    host?: (key: number) => Definition | undefined;
    // definitions the side runs as its own while it runs, read from elsewhere (a ported career's source layer: the
    // source game's scripts its layers install over THUG2's) - reached as the side's own, but not counted as defining
    layer?: (key: number) => Definition | undefined;
    nodes: NodeEntry[];
    entries: Root[];
    // why the engine sets a node up by itself (null: it doesn't) - besides CreatedAtStart
    engineNode: (n: NodeEntry) => string | null;
    rule: PrefixRule;
    skipBranch?: BranchSkip;
    // the definitions reached but not followed: on the source's side the names THUG2 has too, outside the level's own
    // files - the port runs THUG2's of them (the engine's level loading, tricks, menus, the goal system...): the
    // boundary is listed ("thug2 stands in"), what the source's body reaches beyond it is not THUG2's port's to keep
    stop?: (key: number, d: Definition) => boolean;
    // (round TRIGGERONLY) definitions the source's engine keeps but never runs - a list global it reads only to unload
    // or not at all (THPS3 / THPS4 / THUG1's TriggerScripts: listKept) and the names in it -> why. Not entry points:
    // reached by nothing else they are the source's leftovers; but a port drops nothing, so one the port doesn't
    // define is a finding (`kept`)
    kept?: ReadonlyMap<number, string>;
}

export interface PrefixUse {
    text: string;
    why: string; // the first reached thing passing it
    nodes: number[]; // the indices it finds
}

export interface Reach {
    side: Side;
    defs: Map<number, string>; // reached definitions -> why
    hostDefs: Map<number, string>; // the host's definitions reached (THUG2's) -> why
    nodes: Map<number, string>; // node index -> why
    prefixes: Map<string, PrefixUse>; // lower-case text -> use
    maybe: Map<string, string>; // unresolved constant parts (lower case) -> why
    maybeNodes: Map<number, string>;
    maybeDefs: Map<number, string>;
    flags: Set<number>; // (round PORTGAP 5) the names reached code gives global flag commands (Refs.flags)
}

const KEY = 0x07;
const PARAM = 0x2d;
const NAME = 0x16;
const STRING = 0x1b;
const LOCAL_STRING = 0x1c;
const EOLS = new Set([0x01, 0x02]);
const FORMAT_TEXT = checksum("FormatText");
const CHECKSUM_NAME = checksum("ChecksumName");
const LINKS = checksum("Links");
const NAME_KEY = checksum("Name");
const CLASS_KEY = checksum("Class");
const TYPE_KEY = checksum("Type");
// (round REACH-T1SCRIPTS) Keys whose value is an id, never a mention of a script or node of that name: a gap's GapID
// (StartGap / EndGap's id, THUG2's RiderGapTracker - src/game/rider/gap_entry.cpp - keeps it as the gap's key; THUG1
// New Jersey's NJ_Gap_Rail2Rail05 ends gap NJ_Gap_Rail2Rail03, which is also the name of a script no node runs)
const ID_KEYS: ReadonlySet<number> = new Set(["GapID"].map(checksum));
// (round T3NODES) Keys whose name value is a model, never a node or a script: a game object's `model` - THPS3's object
// setup (0x004FACF0) loads a text `model` as MODELS\<x>\<x>.dff and looks a checksum one up among the level scene's
// models (0x004FB640 -> 0x004C3AE0), never in the NodeArray. THPS3's exporter writes a node of the model's name too (Cruise
// Ship's sgo_Sailboat01 ... named by TRG_LeftAmb_Sailboat05's model=sgo_Sailboat01): nothing creates it.
const MODEL_KEYS: ReadonlySet<number> = new Set(["model"].map(checksum));
// (round T3NODES) Commands whose argument is a parameter's name, never a mention: `GotParam <name>` tests the script's
// parameters (THPS3's levels.qb LevelLoadingScreens: `if GotParam Foundry` - and the skate shop has GameObject nodes
// named foundry, canada...).
const PARAM_NAME_COMMANDS: ReadonlySet<number> = new Set(["GotParam"].map(checksum));

const u32 = (p: Uint8Array): number => (p[0]! | (p[1]! << 8) | (p[2]! << 16) | (p[3]! << 24)) >>> 0;
const hex = (k: number): string => `#${k.toString(16).toUpperCase().padStart(8, "0")}`;
const textOf = (p: Uint8Array): string => Buffer.from(p).toString("latin1").replace(/\0.*$/s, "");

// Node classes and types by checksum, for files whose names table lacks them (a converted level's .qb has only the
// names NeverScript wrote).
export const KNOWN_NAMES: ReadonlyMap<number, string> = new Map(
    [
        "Restart",
        "RailNode",
        "ClimbingNode",
        "LevelGeometry",
        "LevelObject",
        "GameObject",
        "Pedestrian",
        "Vehicle",
        "Waypoint",
        "ProximNode",
        "ParticleEmitter",
        "ParticleObject",
        "GenericNode",
        "EnvironmentObject",
        "AnimatingObject",
        "BouncyObject",
        "Vehicle_Misc",
        "Camera",
        "ObjectHook",
        "Default",
        "Ped_Generic",
    ].map((n) => [checksum(n), n]),
);

export function nameText(names: ReadonlyMap<number, string>, k: number): string {
    return names.get(k) ?? KNOWN_NAMES.get(k) ?? hex(k);
}

// The node entries of a node array (`array` as QbFile reads it: structures), `names` for their texts.
export function nodeEntries(
    array: readonly QbValue[],
    names: ReadonlyMap<number, string>,
    origin: string,
    first = 0,
): NodeEntry[] {
    const out: NodeEntry[] = [];
    array.forEach((v, i) => {
        if (!(v instanceof Struct)) return;
        const n = v.get(NAME_KEY);
        const key = n instanceof Name ? n.value : 0;
        const cls = v.get(CLASS_KEY);
        const type = v.get(TYPE_KEY);
        out.push({
            index: first + i,
            key,
            name: key ? nameText(names, key) : `(node ${first + i})`,
            cls: cls instanceof Name ? nameText(names, cls.value).toLowerCase() : "",
            type: type instanceof Name ? nameText(names, type.value).toLowerCase() : "",
            createdAtStart: v.hasFlag("CreatedAtStart"),
            node: v,
            origin,
        });
    });
    return out;
}

// What a script body (or a structure's script) refers to: its mentions, its prefix texts (with the key passing each)
// and its unresolved names' constant parts.
export interface Refs {
    names: number[];
    prefixes: [string, string][]; // [text, key]
    maybe: string[];
    // (round TWIN7) the whole format texts of its built names (FormatText ChecksumName=...): THUG1's car_begin_driving_run
    // builds "%l_KillVehicles" with the level's prefix
    built: string[];
    // (round PORTGAP 5) the names that are what they name, kept as they are whether or not a global of the name is there:
    // those given to global flag commands (`SetGlobalFlag flag=<name>` - script_port.ts namesGlobalFlag) and the events
    // EX_...
    flags: number[];
}

// (a branch another level takes: `if <command> <name>` where `skip(command, name)` - THPS3's `if CareerLevelIs
// LevelNum_<x>` in StartRunScript - is left out up to its else / elseif / endif)
export type BranchSkip = (command: number, arg: number) => boolean;
const IFS = new Set([0x25, 0x47]);
const ELSES = new Set([0x26, 0x27, 0x48]);
const ENDIF = 0x28;

export function bodyRefs(body: readonly TokLike[], names: ReadonlyMap<number, string>, skipBranch?: BranchSkip): Refs {
    const out: Refs = { names: [], prefixes: [], maybe: [], built: [], flags: [] };
    let depth = 0;
    let skipping = -1; // (the depth of the branch being left out)
    let formatText = false;
    let checksumName = false;
    let formats: string[] = [];
    const endStatement = (): void => {
        if (formatText && checksumName)
            for (const f of formats) {
                out.maybe.push(constantPart(f));
                out.built.push(f);
            }
        formatText = false;
        checksumName = false;
        formats = [];
    };
    body.forEach((tok, k) => {
        const { t, p } = tok;
        if (IFS.has(t)) {
            depth++;
            const cmd = body[k + 1];
            const arg = body[k + 2];
            if (
                skipping < 0 &&
                skipBranch !== undefined &&
                cmd?.t === NAME &&
                arg?.t === NAME &&
                skipBranch(u32(cmd.p), u32(arg.p))
            )
                skipping = depth;
            return;
        }
        if (ELSES.has(t) && skipping === depth) skipping = -1;
        if (t === ENDIF) {
            if (skipping === depth) skipping = -1;
            depth--;
            return;
        }
        if (skipping >= 0) return;
        if (EOLS.has(t)) {
            endStatement();
            return;
        }
        if (t === NAME) {
            const key = u32(p);
            if (key === FORMAT_TEXT) formatText = true;
            if (key === CHECKSUM_NAME) checksumName = true;
            if (body[k + 1]?.t === KEY) return; // (a key)
            if (body[k - 1]?.t === PARAM) return; // (a parameter: <name>)
            const flag = namesGlobalFlag(k, (i) => {
                const x = body[i];
                return x === undefined ? null : { t: x.t, name: x.t === NAME ? u32(x.p) : null };
            });
            // (and THPS3's / THPS4's exception numbers EX_...: THUG2's events are names - scopeReferences leaves them names)
            if (flag || /^EX_/i.test(names.get(key) ?? "")) out.flags.push(key);
            if (body[k - 1]?.t === KEY && body[k - 2]?.t === NAME && ID_KEYS.has(u32(body[k - 2]!.p))) return; // (an id)
            if (body[k - 1]?.t === KEY && body[k - 2]?.t === NAME && MODEL_KEYS.has(u32(body[k - 2]!.p))) return; // (a model)
            if (body[k - 1]?.t === NAME && PARAM_NAME_COMMANDS.has(u32(body[k - 1]!.p))) return; // (a parameter's name)
            out.names.push(key);
            return;
        }
        if (t === STRING || t === LOCAL_STRING) {
            const text = textOf(p);
            if (formatText) formats.push(text);
            const eq = body[k - 1];
            const key = body[k - 2];
            if (eq?.t === KEY && key?.t === NAME) {
                const keyText = names.get(u32(key.p)) ?? "";
                if (isPrefixKey(keyText) && text !== "") out.prefixes.push([text, keyText.toLowerCase()]);
            }
        }
    });
    endStatement();
    return out;
}

// A format text's part before its first %-field (FormatText's): what every name it builds starts with.
export const constantPart = (format: string): string => format.split("%")[0]!.toLowerCase();

export function valueRefs(v: QbValue, names: ReadonlyMap<number, string>, out: Refs = emptyRefs()): Refs {
    if (v instanceof Name) out.names.push(v.value);
    else if (v instanceof StructScript) {
        const toks: TokLike[] = [];
        for (const line of v.statements) {
            for (const [t, p] of line) toks.push({ t, p });
            toks.push({ t: 0x01, p: new Uint8Array() });
        }
        const r = bodyRefs(toks, names);
        out.names.push(...r.names);
        out.prefixes.push(...r.prefixes);
        out.maybe.push(...r.maybe);
        out.built.push(...r.built);
    } else if (v instanceof Struct) {
        for (const [key, x] of v.entries) {
            const keyText = key === null ? "" : (names.get(key.value) ?? "");
            const s = typeof x === "string" ? x : x instanceof Local ? x.text : null;
            if (s !== null && s !== "" && isPrefixKey(keyText)) out.prefixes.push([s, keyText.toLowerCase()]);
            valueRefs(x, names, out);
        }
    } else if (Array.isArray(v)) for (const x of v) valueRefs(x, names, out);
    else if (v instanceof Expr) {
        valueRefs(v.left, names, out);
        valueRefs(v.right, names, out);
    } else if (v instanceof Arg || v instanceof AllArgs || v instanceof Vector) {
        // (nothing named)
    }
    return out;
}

const emptyRefs = (): Refs => ({ names: [], prefixes: [], maybe: [], built: [], flags: [] });

// A node's references: its fields' (not its own name, class or type), and its Links (indices: `links`).
export function nodeRefs(n: NodeEntry, names: ReadonlyMap<number, string>): Refs & { links: number[] } {
    const out = { ...emptyRefs(), links: [] as number[] };
    for (const [key, v] of n.node.entries) {
        if (key !== null && (key.value === NAME_KEY || key.value === CLASS_KEY || key.value === TYPE_KEY)) continue;
        if (key !== null && key.value === LINKS && Array.isArray(v)) {
            for (const x of v) if (typeof x === "number") out.links.push(x);
            continue;
        }
        if (key === null && v instanceof Name) continue; // (a flag: CreatedAtStart, TrickObject...)
        if (key !== null && MODEL_KEYS.has(key.value) && v instanceof Name) continue; // (a model, not a node)
        const keyText = key === null ? "" : (names.get(key.value) ?? "");
        if (typeof v === "string" && v !== "" && isPrefixKey(keyText)) out.prefixes.push([v, keyText.toLowerCase()]);
        valueRefs(v, names, out);
    }
    return out;
}

// The prefix texts a passed text stands for: itself, and a goal geometry's TRG_ / NOT forms.
export const prefixForms = (text: string, key: string): string[] =>
    GEOMETRY_KEYS.has(key) ? geometryForms(text) : [text];

// Everything `side` reaches from its entry points.
export function walk(side: Side): Reach {
    const r: Reach = {
        side,
        defs: new Map(),
        hostDefs: new Map(),
        nodes: new Map(),
        prefixes: new Map(),
        maybe: new Map(),
        maybeNodes: new Map(),
        maybeDefs: new Map(),
        flags: new Set(),
    };
    const byKey = new Map<number, NodeEntry[]>();
    for (const n of side.nodes) {
        const list = byKey.get(n.key) ?? [];
        list.push(n);
        byKey.set(n.key, list);
    }
    const byIndex = new Map(side.nodes.map((n) => [n.index, n]));
    const todo: (() => void)[] = [];
    const label = (k: number): string => nameText(side.names, k);

    const reachRefs = (refs: Refs, why: string): void => {
        for (const k of refs.names) reachName(k, why);
        for (const k of refs.flags) r.flags.add(k);
        for (const [text, key] of refs.prefixes) for (const f of prefixForms(text, key)) reachPrefix(f, why);
        for (const m of refs.maybe) if (m !== "" && !r.maybe.has(m)) r.maybe.set(m, why);
    };
    const reachNode = (n: NodeEntry, why: string): void => {
        if (r.nodes.has(n.index)) return;
        r.nodes.set(n.index, why);
        todo.push(() => {
            const refs = nodeRefs(n, side.names);
            const by = `node ${n.name}`;
            for (const l of refs.links) {
                const linked = byIndex.get(l);
                if (linked) reachNode(linked, `link of ${by}`);
            }
            reachRefs(refs, by);
        });
    };
    const reachName = (k: number, why: string): void => {
        for (const n of byKey.get(k) ?? []) reachNode(n, why);
        const own = side.defs.get(k) ?? side.layer?.(k);
        if (own !== undefined) {
            if (r.defs.has(k)) return;
            r.defs.set(k, why);
            if (side.stop?.(k, own)) return;
            // (round TRIGGERONLY: a kept list mentioned is no run of its names - THUG2's load_level frees a level's
            // TriggerScripts list, `CleanUpAndRemoveSymbol TriggerScripts`, which named every script of it reached)
            if (own.kind === "global" && side.kept?.has(k)) return;
            todo.push(() => reachDef(k, own));
            return;
        }
        const host = side.host?.(k);
        if (host !== undefined && !r.hostDefs.has(k)) {
            r.hostDefs.set(k, why);
            todo.push(() => reachDef(k, host));
        }
    };
    const reachDef = (k: number, d: Definition): void => {
        const by = `${d.kind} ${label(k)}`;
        if (d.body) reachRefs(bodyRefs(d.body, side.names, side.skipBranch), by);
        if (d.value !== undefined) reachRefs(valueRefs(d.value, side.names), by);
    };
    const reachPrefix = (text: string, why: string): void => {
        const low = text.toLowerCase();
        if (r.prefixes.has(low)) return;
        const use: PrefixUse = { text, why, nodes: [] };
        r.prefixes.set(low, use);
        const by = `prefix "${text}" <- ${why}`;
        for (const n of side.nodes) {
            if (!n.key || !side.rule(n.name, text)) continue;
            use.nodes.push(n.index);
            reachNode(n, by);
        }
    };

    for (const e of side.entries) reachName(e.key, e.why);
    for (const n of side.nodes) {
        if (n.createdAtStart) reachNode(n, "created at start");
        else {
            const why = side.engineNode(n);
            if (why !== null) reachNode(n, why);
        }
    }
    while (todo.length) todo.shift()!();

    // (unresolved names: what they could be)
    for (const [m, why] of r.maybe) {
        for (const n of side.nodes)
            if (!r.nodes.has(n.index) && n.name.toLowerCase().startsWith(m)) r.maybeNodes.set(n.index, why);
        for (const k of side.defs.keys()) {
            if (r.defs.has(k)) continue;
            if (label(k).toLowerCase().startsWith(m)) r.maybeDefs.set(k, why);
        }
    }
    return r;
}

// --- the comparison ---------------------------------------------------------------------------------------------

export type FindingKind =
    | "lost node" // reached in the source; the port has no node of the name
    | "unreached node" // reached in the source; the port has it, nothing reaches it
    | "lost script" // reached in the source; neither the port nor THUG2 defines it
    | "thug2 stands in" // reached in the source; the port defines none, THUG2's runs (reached in the port)
    | "unreached script" // reached in the source; the port has a definition (its own or THUG2's), nothing reaches it
    | "lost global"
    | "unreached global"
    | "prefix finds fewer" // a prefix reached on both sides finds fewer of the source's reached nodes in the port
    | "prefix not passed"; // a prefix the source passes that the port's reached code doesn't

export interface Finding {
    level: string;
    kind: FindingKind;
    name: string;
    what: string; // a node's class (and type), a definition's file, a prefix's counts
    why: string; // how the source reaches it
    port: string; // what the port has of it
    maybe: boolean; // (the port's unresolved names may reach it)
    // a definition's: the source's reached nodes naming it in a field (its TriggerScript...) and what the port has of
    // each - "lost", "unreached" or "reached" (the first's)
    owner?: { cls: string; port: "lost" | "unreached" | "reached" };
    constant?: boolean; // a global whose value is a number (a flag's or a setting's value)
    kept?: boolean; // (a definition the source keeps and never runs - Side.kept -, the port lacks: `why` says by what)
    mechanism: string; // (the converter's classify fills it)
}

// The original's leftovers: nodes and definitions of the source level's own files that nothing reaches there.
export interface Leftover {
    level: string;
    kind: "node" | "script" | "global";
    name: string;
    what: string;
    maybe: boolean;
    note?: string; // (a kept definition's: what keeps it - Side.kept)
}

// The source's kept definitions (Side.kept) from list globals - each a global whose value is a list of names the
// source's engine keeps and never runs: the global itself and every name in it, with the list's why.
export function listKept(globals: ReadonlyMap<number, QbValue>, lists: readonly Root[]): Map<number, string> {
    const out = new Map<number, string>();
    for (const l of lists) {
        const value = globals.get(l.key);
        if (value === undefined) continue;
        out.set(l.key, l.why);
        if (!Array.isArray(value)) continue;
        for (const v of value) if (v instanceof Name && !out.has(v.value)) out.set(v.value, l.why);
    }
    return out;
}

// How a source name may be spelt in the port (the converter's renames: THPS4's `thps4_<x>` career copies, scoped
// globals `<game>_global_<x>`...): the texts to look for, the name itself first.
export type Aliases = (text: string) => string[];

export const defaultAliases =
    (game: string): Aliases =>
    // (round PORTGAP 5: and a career copy's own constant, both renames: `thps4_global_thps4_alc_HighScore_Desc`)
    (text) => [text, `${game}_${text}`, `${game}_global_${text}`, `${game}_global_${game}_${text}`];

export interface Compared {
    findings: Finding[];
    leftovers: Leftover[];
}

const nodeWhat = (n: NodeEntry): string => (n.type ? `${n.cls}/${n.type}` : n.cls);

// The findings of a source level against its port: `ports` - the port's walks (free skate, career...: reached in any
// is reached); `own` - the source files whose definitions are the level's own (the leftovers' scope).
export function compare(
    source: Reach,
    ports: readonly Reach[],
    aliases: Aliases,
    own: (d: Definition) => boolean,
): Compared {
    const src = source.side;
    const level = src.level;
    const findings: Finding[] = [];
    const leftovers: Leftover[] = [];
    const portNodesByName = new Map<string, NodeEntry[]>();
    for (const p of ports) {
        for (const n of p.side.nodes) {
            const low = n.name.toLowerCase();
            const list = portNodesByName.get(low) ?? [];
            if (!list.some((x) => x.index === n.index)) list.push(n);
            portNodesByName.set(low, list);
        }
    }
    const byName = new Map<Reach, Map<string, NodeEntry[]>>();
    for (const r of ports) {
        const m = new Map<string, NodeEntry[]>();
        for (const n of r.side.nodes) {
            const low = n.name.toLowerCase();
            m.set(low, [...(m.get(low) ?? []), n]);
        }
        byName.set(r, m);
    }
    const candidates = (k: number): number[] => {
        const text = src.names.get(k);
        if (text === undefined) return [k];
        return [...new Set(aliases(text).map((t) => checksum(t)))];
    };
    const anyReached = (f: (r: Reach) => boolean): boolean => ports.some(f);
    const indices = new Map<Reach, Map<number, NodeEntry>>();
    const indexOf = (r: Reach): Map<number, NodeEntry> => {
        let m = indices.get(r);
        if (m === undefined) {
            m = new Map(r.side.nodes.map((n) => [n.index, n]));
            indices.set(r, m);
        }
        return m;
    };

    // nodes
    for (const n of src.nodes) {
        const why = source.nodes.get(n.index);
        if (why === undefined) {
            leftovers.push({
                level,
                kind: "node",
                name: n.name,
                what: nodeWhat(n),
                maybe: source.maybeNodes.has(n.index),
            });
            continue;
        }
        const have = portNodesByName.get(n.name.toLowerCase()) ?? [];
        if (!have.length) {
            findings.push(finding(level, "lost node", n.name, nodeWhat(n), why, "absent"));
            continue;
        }
        const low = n.name.toLowerCase();
        const named = (r: Reach): NodeEntry[] => byName.get(r)!.get(low) ?? [];
        if (anyReached((r) => named(r).some((h) => r.nodes.has(h.index)))) continue;
        const maybe = anyReached((r) => named(r).some((h) => r.maybeNodes.has(h.index)));
        const f = finding(level, "unreached node", n.name, nodeWhat(n), why, `${have[0]!.origin}, reached by nothing`);
        f.maybe = maybe;
        findings.push(f);
    }

    // the reached source nodes naming each definition in a field (a trigger script's node), and how the port has them
    const owners = new Map<number, NodeEntry>();
    for (const n of src.nodes) {
        if (!source.nodes.has(n.index)) continue;
        for (const k of nodeRefs(n, src.names).names) if (!owners.has(k)) owners.set(k, n);
    }
    const nodeStatus = (n: NodeEntry): "lost" | "unreached" | "reached" => {
        const low = n.name.toLowerCase();
        const named = ports.map((r) => [r, byName.get(r)!.get(low) ?? []] as const);
        if (named.every(([, list]) => !list.length)) return "lost";
        return named.some(([r, list]) => list.some((h) => r.nodes.has(h.index))) ? "reached" : "unreached";
    };

    // definitions
    for (const [k, d] of src.defs) {
        const why = source.defs.get(k);
        const name = nameText(src.names, k);
        if (why === undefined) {
            // (round TRIGGERONLY: kept, never run - a leftover of the source the port still brings; not brought, a finding)
            const kept = src.kept?.get(k);
            if (kept !== undefined) {
                const ks = candidates(k);
                const brought = ports.some((r) =>
                    ks.some((c) => r.side.defs.has(c) || r.side.layer?.(c) !== undefined),
                );
                if (brought) {
                    const maybe = source.maybeDefs.has(k);
                    leftovers.push({ level, kind: d.kind, name, what: d.file, maybe, note: kept });
                } else {
                    const f = finding(
                        level,
                        d.kind === "script" ? "lost script" : "lost global",
                        name,
                        d.file,
                        kept,
                        "absent",
                    );
                    f.kept = true;
                    findings.push(f);
                }
                continue;
            }
            if (own(d)) leftovers.push({ level, kind: d.kind, name, what: d.file, maybe: source.maybeDefs.has(k) });
            continue;
        }
        const ks = candidates(k);
        const reachedOwn = anyReached((r) => ks.some((c) => r.defs.has(c)));
        if (reachedOwn) continue;
        // (round PORTGAP 5: a flag the port names by the source's own name - the name is the flag, its number unread)
        if (d.kind === "global" && anyReached((r) => ks.some((c) => r.flags.has(c)))) continue;
        const reachedHost = anyReached((r) => ks.some((c) => r.hostDefs.has(c)));
        const portDefines = ports.some((r) => ks.some((c) => r.side.defs.has(c)));
        const hostDefines = ports.some((r) => ks.some((c) => r.side.host?.(c) !== undefined));
        // (a ported career's source layer stages the source's scripts as they are: there but reached by nothing is
        // unreached, not lost)
        const layerDefines = ports.some((r) => ks.some((c) => r.side.layer?.(c) !== undefined));
        const maybe = anyReached((r) => ks.some((c) => r.maybeDefs.has(c)));
        let kind: FindingKind;
        let port: string;
        if (reachedHost && !portDefines) {
            kind = "thug2 stands in";
            port = "THUG2's runs";
        } else if (portDefines || layerDefines || hostDefines) {
            kind = d.kind === "script" ? "unreached script" : "unreached global";
            port = portDefines
                ? "brought, reached by nothing"
                : layerDefines
                  ? "in the career's source layer, reached by nothing"
                  : "THUG2 defines it, reached by nothing";
        } else {
            kind = d.kind === "script" ? "lost script" : "lost global";
            port = "absent";
        }
        const f = finding(level, kind, name, d.file, why, port);
        const owner = owners.get(k);
        if (owner !== undefined) f.owner = { cls: owner.cls, port: nodeStatus(owner) };
        if (d.kind === "global" && (typeof d.value === "number" || d.value instanceof Float)) f.constant = true;
        f.maybe = maybe;
        findings.push(f);
    }

    // prefixes
    for (const [low, use] of source.prefixes) {
        const reachedFound = use.nodes.filter((i) => source.nodes.has(i));
        if (!reachedFound.length) continue;
        const portUse = ports.map((r) => r.prefixes.get(low)).find((u) => u !== undefined);
        if (portUse === undefined) {
            findings.push(
                finding(
                    level,
                    "prefix not passed",
                    use.text,
                    `${reachedFound.length} source nodes`,
                    use.why,
                    "no reached code passes it",
                ),
            );
            continue;
        }
        const srcNames = new Set(reachedFound.map((i) => indexOf(source).get(i)!.name.toLowerCase()));
        const portFound = new Set<string>();
        for (const r of ports) {
            const u = r.prefixes.get(low);
            if (u === undefined) continue;
            for (const i of u.nodes) {
                const n = indexOf(r).get(i);
                if (n) portFound.add(n.name.toLowerCase());
            }
        }
        const missing = [...srcNames].filter((x) => !portFound.has(x));
        if (missing.length)
            findings.push(
                finding(
                    level,
                    "prefix finds fewer",
                    use.text,
                    `${srcNames.size} source / ${srcNames.size - missing.length} port`,
                    use.why,
                    `not found: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ", ..." : ""}`,
                ),
            );
    }
    return { findings, leftovers };
}

function finding(level: string, kind: FindingKind, name: string, what: string, why: string, port: string): Finding {
    return { level, kind, name, what, why, port, maybe: false, mechanism: "" };
}

// --- reports and the gate ---------------------------------------------------------------------------------------

export const TSV_HEADER = ["level", "kind", "name", "what", "mechanism", "source reach", "port", "maybe"];
export const LEFTOVER_HEADER = ["level", "kind", "name", "what", "maybe", "kept by"];

const cell = (s: string): string => s.replace(/[\t\r\n]+/g, " ");

export function findingsTsv(findings: readonly Finding[]): string {
    const rows = findings.map((f) =>
        [f.level, f.kind, f.name, f.what, f.mechanism, f.why, f.port, f.maybe ? "maybe" : ""].map(cell).join("\t"),
    );
    return `${[TSV_HEADER.join("\t"), ...rows].join("\n")}\n`;
}

export function leftoversTsv(leftovers: readonly Leftover[]): string {
    const rows = leftovers.map((l) =>
        [l.level, l.kind, l.name, l.what, l.maybe ? "maybe" : "", l.note ?? ""].map(cell).join("\t"),
    );
    return `${[LEFTOVER_HEADER.join("\t"), ...rows].join("\n")}\n`;
}

// An allow-list entry: the findings of a kind and mechanism a converter still has, at most `max[level]` per level, and
// why - "GAP: <what ports it>" (everything gets ported: no entry is a decision to leave a thing out).
export interface AllowEntry {
    kind: FindingKind;
    mechanism: string;
    max: Record<string, number>;
    reason: string;
}

export interface AllowList {
    comment?: string;
    entries: AllowEntry[];
}

export function readAllowList(file: string): AllowList {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as AllowList;
}

// Counts by level, kind and mechanism.
export function countFindings(findings: readonly Finding[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const f of findings) {
        const key = JSON.stringify([f.level, f.kind, f.mechanism]);
        out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
}

// The gate: every (level, kind, mechanism) count must be the allow-list's max for it - more is a new loss, fewer a
// stale entry (lower its max: the counts only go down). An entry's reason must start "GAP:". `levels`: the levels the
// findings cover (an entry's max for another level isn't checked).
export function gate(findings: readonly Finding[], allow: AllowList, levels: Iterable<string>): string[] {
    const errors: string[] = [];
    const covered = new Set([...levels].map((l) => l.toLowerCase()));
    const counts = countFindings(findings);
    const allowed = new Map<string, number>();
    for (const e of allow.entries) {
        if (!/^GAP: \S/.test(e.reason))
            errors.push(`allow entry ${e.kind} / ${e.mechanism}: reason must be "GAP: <what ports it>"`);
        for (const [level, max] of Object.entries(e.max)) {
            const key = JSON.stringify([level.toLowerCase(), e.kind, e.mechanism]);
            if (allowed.has(key)) errors.push(`allow entry ${e.kind} / ${e.mechanism} for ${level}: listed twice`);
            allowed.set(key, max);
        }
    }
    for (const [key, n] of counts) {
        const [level, kind, mechanism] = JSON.parse(key) as [string, string, string];
        const max = allowed.get(key) ?? 0;
        if (n > max) errors.push(`${level}: ${n} ${kind} (${mechanism}), the allow-list has ${max} - a new loss`);
    }
    for (const [key, max] of allowed) {
        const [level, kind, mechanism] = JSON.parse(key) as [string, string, string];
        if (!covered.has(level)) continue;
        const n = counts.get(key) ?? 0;
        if (n < max)
            errors.push(`${level}: ${n} ${kind} (${mechanism}), the allow-list has ${max} - stale: lower it to ${n}`);
    }
    return errors;
}

// The allow-list the findings make today (each count as its max), keeping the reasons of `previous` - a new mechanism
// gets "GAP: <reason>" from `reasonOf`.
export function allowListOf(
    findings: readonly Finding[],
    reasonOf: (kind: FindingKind, mechanism: string) => string,
    previous?: AllowList,
): AllowList {
    const entries = new Map<string, AllowEntry>();
    const old = new Map((previous?.entries ?? []).map((e) => [JSON.stringify([e.kind, e.mechanism]), e]));
    for (const [key, n] of countFindings(findings)) {
        const [level, kind, mechanism] = JSON.parse(key) as [string, FindingKind, string];
        const k = JSON.stringify([kind, mechanism]);
        const e = entries.get(k) ?? {
            kind,
            mechanism,
            max: {},
            reason: old.get(k)?.reason ?? reasonOf(kind, mechanism),
        };
        e.max[level] = n;
        entries.set(k, e);
    }
    const sorted = [...entries.values()].sort((a, b) =>
        a.kind === b.kind ? a.mechanism.localeCompare(b.mechanism) : a.kind.localeCompare(b.kind),
    );
    for (const e of sorted) e.max = Object.fromEntries(Object.entries(e.max).sort(([a], [b]) => a.localeCompare(b)));
    return { ...(previous?.comment !== undefined ? { comment: previous.comment } : {}), entries: sorted };
}

// A summary: counts by kind and mechanism (all levels), most first.
export function summaryLines(findings: readonly Finding[]): string[] {
    const by = new Map<string, number>();
    for (const f of findings) {
        const key = `${f.kind}\t${f.mechanism}`;
        by.set(key, (by.get(key) ?? 0) + 1);
    }
    return [...by].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${String(n).padStart(6)}  ${k}`);
}

// A finding's mechanism when the converter knows no better one: a node's by its class, a definition's by its file (the
// level's own, or the game's file it is in), a prefix's by its kind.
export function defaultMechanism(f: Finding, levelFile: (label: string) => boolean): string {
    const cls = f.what.split("/")[0] || "(no class)";
    const file = levelFile(f.what) ? "level" : f.what.replace(/\.qb$/i, "");
    switch (f.kind) {
        case "lost node":
            return `${cls} nodes not brought`;
        case "unreached node":
            return `${cls} node brought, nothing in the port reaches it`;
        case "lost script":
        case "lost global":
            if (f.constant) return `${file}: a number constant the port names nowhere (its value written in, or lost)`;
            if (f.owner !== undefined && f.owner.port !== "reached")
                return `${file}: script of a ${f.owner.cls} node the port ${f.owner.port === "lost" ? "lacks" : "never reaches"}`;
            if (f.kept) return `${file}: kept by the source, never run there - not brought (${f.why})`;
            return `${file} ${f.kind === "lost script" ? "script" : "global"} not brought`;
        case "thug2 stands in":
            return `${file}: THUG2's definition runs instead`;
        case "unreached script":
        case "unreached global":
            if (f.owner !== undefined && f.owner.port !== "reached")
                return `${file}: script of a ${f.owner.cls} node the port ${f.owner.port === "lost" ? "lacks" : "never reaches"}`;
            if (f.port.startsWith("in the career's source layer"))
                return `${file}: in the career's source scripts, nothing in the port reaches it`;
            return `${file}: defined in the port, nothing reaches it`;
        case "prefix finds fewer":
            return "prefix finds fewer nodes";
        case "prefix not passed":
            return "prefix user not reached";
    }
}

// A new allow entry's reason: what ports the findings of its kind and mechanism (every one a gap - the user wants
// everything a level has ported). The fix rounds replace it with their own as they take an entry on.
export function defaultReason(kind: FindingKind, mechanism: string, game: string): string {
    const src = game.toUpperCase();
    if (/a number constant/.test(mechanism))
        return `GAP: the translation writes the constant's value in (check), or brings ${src}'s global`;
    if (/kept by the source, never run there/.test(mechanism))
        return `GAP: bring what ${src} keeps (a port drops nothing, run or not)`;
    if (/script of a (\S+) node the port lacks/.test(mechanism))
        return `GAP: port the ${/script of a (\S+) node/.exec(mechanism)![1]} nodes ${src} reaches, with their scripts`;
    if (/script of a (\S+) node the port never reaches/.test(mechanism))
        return `GAP: the port's entry point for the ${/script of a (\S+) node/.exec(mechanism)![1]} node (what creates it in ${src})`;
    switch (kind) {
        case "lost node":
            return `GAP: port every node ${src} reaches (${mechanism})`;
        case "unreached node":
            return `GAP: the port's entry point for it - the script, prefix or field that creates it in ${src}`;
        case "lost script":
        case "lost global":
            return `GAP: bring the definitions ${src} runs in the level (${mechanism})`;
        case "thug2 stands in":
            return `GAP: run ${src}'s definition where it differs from THUG2's (the career's source layer, free skate)`;
        case "unreached script":
        case "unreached global":
            return `GAP: the port's entry point that runs it (a call, a node field, an engine hook) as ${src}'s`;
        case "prefix finds fewer":
            return `GAP: bring the nodes the prefix finds in ${src}, or list the prefix in the level's string prefixes`;
        case "prefix not passed":
            return `GAP: bring the code that passes the prefix in ${src}`;
    }
}

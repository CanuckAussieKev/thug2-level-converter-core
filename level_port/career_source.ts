// NOT ORIGINAL - a ported career plays its levels exactly as the source game had them (port decision D-144, the user,
// 2026-12-18: "London Zoo should be exactly as per THPS4 career - when in career mode. Same as any other level in
// THPS3/THPS4 and THUG1"). Free skate and network games keep a compatibility profile's edits (THUGPRO's: node flags,
// setup states, moves, renames, removed and added nodes, terrains, face edits, its own content); a career gets none.
//
// The rule: a career sees each level as the converter makes it from the source game alone (`--compat none`). A
// converter that writes a career converts its levels a second time that way (the "source conversion") and this module
// turns the difference into the career's own layer - whatever the profile changed, by whatever register entry:
//   nodes      every level node whose profile form differs from its source form (fields as THUG2 resolves them: shared
//              structures put in place, Position as Pos, Links as the names they reach) gets a career node of its source
//              form - PortedCareer_AddNodes puts a career node of a level node's name in that node's place, before
//              ParseNodeArray; a source node the profile took out or renamed is added; a node only the profile has
//              (added rails / restarts / lights, renamed nodes' new names, its own content) is made a bare GenericNode
//              (THUG2 makes nothing of one) in its place;
//   scripts    every level script and global whose source form differs (or the profile's level lacks) is defined
//              again in the career's .qb, which loads after the level's;
//   the career .qb itself is the source conversion's (its goals, nodes and translations made against the source level);
//   collision  a level whose collision file differs gets the source's as levels\<L>\<L>_career.col.xbx (and THPS3's
//              collision trees as <L>_career.rwtree.xbx), which the engine loads in a ported career
//   scene      (round T1STORY) a level whose scene file differs gets the source's as levels\<L>\<L>_career.scn.xbx,
//              which the engine loads in a ported career (the decomp's render::engine::use_career_scene_file) - one
//              rule with the collision's: the profile's scene stays every other mode's
//              (WorldScene::load_collision_file); any other collision file that differs (a model's, which every
//              level and mode loads by its name) the same way, <name>_career.col.xbx beside it
//              (SkinCollisionAsset::read_in);
//   files      what only the source conversion wrote (models of the source's goal objects...) is copied in.
// What can't be split per mode is counted, not hidden (CareerSourceCounts.shared): files both conversions write that
// every mode shares (the level's scene - its z-fighting fixes follow the nodes there at the start).
//
//   node level_port/career_source.ts <converted folder> <source conversion folder>
//
// prints, per level, what reached the career from the profile (before: the converted folder as it is) - run it after a
// converter applied the layer and every count is 0.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { helpFromHeader, isMain, print, runMain } from "../lib/cli.ts";
import { Float } from "../lib/numbers.ts";
import { pack } from "../lib/struct.ts";
import { checksum, Name, nameText, QbFile, type QbValue, Struct, tokens, Vector } from "./qb.ts";
import { addNames, encodeValue, replaceGlobalArray, scriptSpans } from "./qb_write.ts";

const INC = /_inc_\d+$/i;
const PREFIXES = /_string_prefixes$/i;
const POSITION = checksum("Position");
const POS = checksum("Pos");
const LINKS = checksum("Links");
const NAME = checksum("Name");
const CLASS = checksum("Class");

// --- nodes as THUG2 resolves them --------------------------------------------------------------------------------------

export interface LevelNode {
    name: number;
    node: Struct; // its own form for a career node: shared structures put in place, Links as names
    canon: string; // the form compared
}

export interface NodeSet {
    byName: Map<number, LevelNode>;
    unnamed: number; // nodes without a Name (a career node can't stand in for one)
    duplicates: string[]; // names on more than one node (the engine finds the first)
}

const zero = (v: number): number => (Object.is(v, -0) ? 0 : v);

// A value in a form two conversions compare equal by when THUG2 reads them alike: -0 as 0, structures' entries in
// order of their encoding.
function canonValue(value: QbValue): string {
    if (value instanceof Vector) return `v(${value.values.map(zero).join(",")})`;
    if (value instanceof Float) return `f(${zero(value.value)})`;
    if (typeof value === "number" && !Number.isInteger(value)) return `f(${zero(value)})`;
    if (value instanceof Struct)
        return `{${value.entries
            .map(([k, v]) => `${k === null ? "" : `${k.value.toString(16)}=`}${canonValue(v)}`)
            .sort()
            .join(";")}}`;
    if (Array.isArray(value)) return `[${value.map(canonValue).join(",")}]`;
    return encodeValue(value).toString("hex");
}

// A node with every global structure it names put in place (the script's AppendStructure) - one level deep, as
// nodes.expandIncludes.
function expand(node: Struct, globals: ReadonlyMap<number, QbValue>): Struct {
    const entries: [Name | null, QbValue][] = [];
    for (const [key, value] of node.entries) {
        const included = key === null && value instanceof Name ? globals.get(value.value) : undefined;
        if (included instanceof Struct) entries.push(...included.entries);
        else entries.push([key, value]);
    }
    return new Struct(entries);
}

// A value with every shared node structure (`<level>_inc_<n>`) it names put in place, at any depth: the profile's level
// numbers its shared structures its own way, so a source value naming one by name would reach another.
function withoutShares(
    value: QbValue,
    globals: ReadonlyMap<number, QbValue>,
    names: ReadonlyMap<number, string>,
): QbValue {
    if (value instanceof Struct) {
        const entries: [Name | null, QbValue][] = [];
        for (const [key, v] of value.entries) {
            const included =
                key === null && v instanceof Name && INC.test(names.get(v.value) ?? "")
                    ? globals.get(v.value)
                    : undefined;
            if (included instanceof Struct)
                entries.push(...(withoutShares(included, globals, names) as Struct).entries);
            else entries.push([key, withoutShares(v, globals, names)]);
        }
        return new Struct(entries);
    }
    if (Array.isArray(value)) return value.map((v) => withoutShares(v, globals, names));
    return value;
}

// The nodes of a level's node array (`<level>_NodeArray`) - or of a career's node array, whose Links are names already.
export function nodeSet(qb: QbFile, arrayName: string, levelForm = true): NodeSet {
    const globals = new Map(qb.globals.map(([k, v]): [number, QbValue] => [k.value, v]));
    const array = (globals.get(checksum(arrayName)) as QbValue[] | undefined) ?? [];
    const nameAt = array.map((n) => {
        const v = n instanceof Struct ? n.get("Name") : undefined;
        return v instanceof Name ? v.value : null;
    });
    const out: NodeSet = { byName: new Map(), unnamed: 0, duplicates: [] };
    array.forEach((n, i) => {
        const name = nameAt[i];
        if (!(n instanceof Struct)) return;
        if (name === null || name === undefined) {
            out.unnamed++;
            return;
        }
        if (out.byName.has(name)) {
            out.duplicates.push(nameText(name, qb.names));
            return;
        }
        const node = expand(n, globals);
        node.entries = node.entries.map(([k, v]): [Name | null, QbValue] => {
            // (a level's Links are indices into its own array: the names they reach - a career node's are names)
            if (levelForm && k !== null && k.value === LINKS && Array.isArray(v))
                return [k, v.map((x) => (typeof x === "number" && nameAt[x] != null ? new Name(nameAt[x]!) : x))];
            return [k, v];
        });
        out.byName.set(name, { name, node, canon: canonNode(node) });
    });
    return out;
}

// A node's compared form: Position (legacy, z negated in the game) as Pos.
export function canonNode(node: Struct): string {
    return canonValue(
        new Struct(
            node.entries.map(([k, v]): [Name | null, QbValue] =>
                k !== null && k.value === POSITION && v instanceof Vector && v.kind === "vector"
                    ? [new Name(POS), new Vector("vector", [v.values[0]!, v.values[1]!, -v.values[2]!])]
                    : [k, v],
            ),
        ),
    );
}

// What PortedCareer_AddNodes leaves: the level's nodes with the career's in place of those of their names, the others
// added (the engine's cfunc_add_nodes).
export function careerView(level: NodeSet, career: NodeSet | null): Map<number, string> {
    const out = new Map([...level.byName].map(([k, v]): [number, string] => [k, v.canon]));
    for (const [k, v] of career?.byName ?? []) out.set(k, v.canon);
    return out;
}

// --- the kinds of difference (the report's) ----------------------------------------------------------------------------

const KIND_KEYS: ReadonlyMap<number, string> = new Map([
    [POS, "place"],
    [checksum("Angles"), "place"],
    [CLASS, "class"],
    [checksum("Type"), "type / terrain"],
    [checksum("TerrainType"), "type / terrain"],
    [LINKS, "links"],
    [checksum("TriggerScript"), "trigger script"],
]);

// The kinds a node's two forms differ in: flags (CreatedAtStart, AbsentInNetGames... - the unnamed entries), place,
// class, type / terrain, links, trigger script, other fields.
export function differenceKinds(a: string, b: string): string[] {
    const split = (canon: string): Map<string, string[]> => {
        const out = new Map<string, string[]>();
        // (the top-level entries of a canonical structure: split at ';' outside brackets)
        const body = canon.slice(1, -1);
        let depth = 0;
        let start = 0;
        const parts: string[] = [];
        for (let i = 0; i <= body.length; i++) {
            const c = body[i];
            if (c === "{" || c === "[" || c === "(") depth++;
            else if (c === "}" || c === "]" || c === ")") depth--;
            if (i === body.length || (c === ";" && depth === 0)) {
                if (i > start) parts.push(body.slice(start, i));
                start = i + 1;
            }
        }
        for (const p of parts) {
            const eq = /^([0-9a-f]+)=/.exec(p);
            const key = eq ? eq[1]! : "";
            out.set(key, [...(out.get(key) ?? []), p]);
        }
        return out;
    };
    const x = split(a);
    const y = split(b);
    const kinds = new Set<string>();
    for (const key of new Set([...x.keys(), ...y.keys()])) {
        if ((x.get(key) ?? []).join(";") === (y.get(key) ?? []).join(";")) continue;
        kinds.add(key === "" ? "flags" : (KIND_KEYS.get(Number.parseInt(key, 16)) ?? "other fields"));
    }
    return [...kinds].sort();
}

// What reached a career from the profile: the career's view of the level (level + career nodes) against the source
// conversion's, by node.
export interface ViewDifference {
    changed: Map<string, number>; // kind -> nodes
    sourceOnly: number; // source nodes the career hasn't (the profile took them out or renamed them)
    profileOnly: number; // nodes the career has and the source hasn't (the profile added them) - not counting bare ones
}

export function viewDifference(career: Map<number, string>, source: Map<number, string>): ViewDifference {
    const out: ViewDifference = { changed: new Map(), sourceOnly: 0, profileOnly: 0 };
    for (const [name, canon] of source) {
        const there = career.get(name);
        if (there === undefined) {
            out.sourceOnly++;
            continue;
        }
        if (there === canon) continue;
        for (const k of differenceKinds(there, canon)) out.changed.set(k, (out.changed.get(k) ?? 0) + 1);
    }
    for (const [name, canon] of career) if (!source.has(name) && canon !== BARE_CANON(name)) out.profileOnly++;
    return out;
}

// A node only the profile has, in the career: its name on a GenericNode, nothing else (THUG2 makes nothing of one).
export function bareNode(name: number): Struct {
    return new Struct([
        [new Name(NAME), new Name(name)],
        [new Name(CLASS), new Name(checksum("GenericNode"))],
    ]);
}
const BARE_CANON = (name: number): string => canonNode(bareNode(name));

// --- scripts and globals --------------------------------------------------------------------------------------------------

export function scriptBytes(data: Buffer): Map<number, Buffer> {
    const out = new Map<number, Buffer>();
    for (const [name, [a, b]] of scriptSpans(data)) out.set(name, data.subarray(a, b));
    return out;
}

export function topGlobals(qb: QbFile): Map<number, QbValue> {
    return new Map(qb.globals.map(([k, v]): [number, QbValue] => [k.value, v]));
}

// `data` with whole scripts (`script ... endscript` as another file has them) and globals (`name = value`) added before
// its name table - every other byte kept, as qb_write.putScripts adds scripts.
export function addDefinitions(
    data: Buffer,
    scripts: readonly Buffer[],
    globals: readonly [number, QbValue][],
): Buffer {
    if (!scripts.length && !globals.length) return data;
    const added: Buffer[] = [];
    for (const [name, value] of globals)
        added.push(
            Buffer.from([0x16]),
            pack("<I", name >>> 0),
            Buffer.from([0x07]),
            encodeValue(value),
            Buffer.from([0x01]),
        );
    for (const s of scripts) added.push(s, Buffer.from([0x01]));
    const toks = [...tokens(data, true)];
    let at = toks.length;
    while (at > 0 && (toks[at - 1]![1] === 0x2b || toks[at - 1]![1] === 0x00)) at--;
    const offset = at < toks.length ? toks[at]![0] : data.length;
    const previous = at > 0 ? toks[at - 1]![1] : 0x01;
    const lead = previous === 0x01 || previous === 0x02 ? [] : [Buffer.from([0x01])];
    return Buffer.concat([data.subarray(0, offset), ...lead, ...added, data.subarray(offset)]);
}

// Every checksum a value names, with its text where `names` has it (the career .qb's name table: Create / Kill prefix=
// find added nodes by the names kept there - LoadQB KeepNames).
function namesIn(value: QbValue, names: ReadonlyMap<number, string>, out: Map<number, string>): void {
    if (value instanceof Name) {
        const text = names.get(value.value);
        if (text !== undefined) out.set(value.value, text);
    } else if (value instanceof Struct) {
        for (const [k, v] of value.entries) {
            if (k !== null) namesIn(k, names, out);
            namesIn(v, names, out);
        }
    } else if (Array.isArray(value)) for (const v of value) namesIn(v, names, out);
}

// --- one level's career layer ---------------------------------------------------------------------------------------------

export interface LayerInput {
    level: string; // the level's folder name (its node array is <level>_NodeArray)
    levelQb: Buffer; // the level's .qb as the converter wrote it (with the profile)
    sourceLevelQb: Buffer; // the source conversion's
    sourceCareerQb: Buffer; // the source conversion's career .qb of the level
    careerNodes: string; // its node array's name (<level>_career_nodes)
}

export interface Layer {
    careerQb: Buffer;
    replaced: Map<string, number>; // kind -> level nodes given their source form
    added: number; // source nodes the profile took out or renamed
    bare: number; // nodes only the profile has
    scripts: number; // level scripts defined again from the source
    globals: number; // level globals defined again from the source
    profileOnlyScripts: string[]; // scripts / globals only the profile's level defines (none of the source's names them)
    reachedProfileOnly: string[]; // of those, the ones a source script or node names (should be none)
    notCarried: string[]; // differing nodes a career node can't stand in for (no name, a name used twice)
}

export function careerLayer(input: LayerInput): Layer {
    const array = `${input.level}_NodeArray`;
    const level = new QbFile(input.levelQb, `${input.level}.qb`, true);
    const source = new QbFile(input.sourceLevelQb, `${input.level}.qb (source)`, true);
    const career = new QbFile(input.sourceCareerQb, `${input.level}_career.qb (source)`, true);
    const lv = nodeSet(level, array);
    const src = nodeSet(source, array);
    const own = nodeSet(career, input.careerNodes, false);
    const layer: Layer = {
        careerQb: input.sourceCareerQb,
        replaced: new Map(),
        added: 0,
        bare: 0,
        scripts: 0,
        globals: 0,
        profileOnlyScripts: [],
        reachedProfileOnly: [],
        notCarried: [],
    };
    const names = new Map([...level.names, ...source.names]);
    const newNodes: Struct[] = [];
    const newNames = new Map<number, string>();
    for (const [name, s] of src.byName) {
        if (own.byName.has(name)) continue; // (the career's own node of that name takes its place anyway)
        const there = lv.byName.get(name);
        if (there !== undefined && there.canon === s.canon) continue;
        // (a Link to a node without a name stays an index, which a career node can't hold)
        const links = s.node.get("Links");
        if (Array.isArray(links) && links.some((x) => typeof x === "number")) {
            layer.notCarried.push(`${nameText(name, names)} (links a node without a name)`);
            continue;
        }
        if (there === undefined) layer.added++;
        else
            for (const k of differenceKinds(there.canon, s.canon))
                layer.replaced.set(k, (layer.replaced.get(k) ?? 0) + 1);
        newNodes.push(s.node);
        namesIn(s.node, names, newNames);
    }
    for (const [name] of lv.byName) {
        if (src.byName.has(name) || own.byName.has(name)) continue;
        layer.bare++;
        newNodes.push(bareNode(name));
        namesIn(bareNode(name), names, newNames);
    }
    if (src.unnamed !== lv.unnamed) layer.notCarried.push(`${lv.unnamed} -> ${src.unnamed} unnamed nodes`);
    for (const d of new Set([...src.duplicates, ...lv.duplicates])) layer.notCarried.push(`${d} (more than one node)`);
    let out = input.sourceCareerQb;
    if (newNodes.length) {
        const nodesKey = checksum(input.careerNodes);
        const have = (topGlobals(career).get(nodesKey) as QbValue[] | undefined)?.length ?? 0;
        if (topGlobals(career).has(nodesKey))
            out = replaceGlobalArray(
                out,
                nodesKey,
                [...Array.from({ length: have }, (_, i) => ({ keep: i })), ...newNodes.map((value) => ({ value }))],
                newNames,
                true,
            );
        else out = addNames(addDefinitions(out, [], [[nodesKey, newNodes]]), newNames);
    }
    // (the level's scripts and globals: the source's where they differ; the career's own definitions win)
    const lvScripts = scriptBytes(input.levelQb);
    const srcScripts = scriptBytes(input.sourceLevelQb);
    const careerScripts = scriptBytes(input.sourceCareerQb);
    const scripts: Buffer[] = [];
    for (const [name, bytes] of srcScripts) {
        if (careerScripts.has(name)) continue;
        const there = lvScripts.get(name);
        if (there?.equals(bytes)) continue;
        scripts.push(bytes);
    }
    const skip = (k: number): boolean => {
        const text = names.get(k) ?? "";
        return k === checksum(array) || INC.test(text) || PREFIXES.test(text);
    };
    const lvGlobals = topGlobals(level);
    const srcGlobals = topGlobals(source);
    const careerGlobals = topGlobals(career);
    const globals: [number, QbValue][] = [];
    for (const [k, v] of srcGlobals) {
        if (skip(k) || careerGlobals.has(k)) continue;
        const there = lvGlobals.get(k);
        if (there !== undefined && encodeValue(there).equals(encodeValue(v))) continue;
        // (a source global naming the level's shared structures: put in place - the profile's level numbers its own)
        globals.push([k, withoutShares(v, srcGlobals, names)]);
    }
    layer.scripts = scripts.length;
    layer.globals = globals.length;
    out = addDefinitions(out, scripts, globals);
    // (what only the profile's level defines: left defined - THUG2 has no undefining - and checked unreachable from the
    // source's scripts and nodes and the career's)
    const profileOnly = [
        ...[...lvScripts.keys()].filter((k) => !srcScripts.has(k) && !careerScripts.has(k)),
        ...[...lvGlobals.keys()].filter((k) => !skip(k) && !srcGlobals.has(k) && !careerGlobals.has(k)),
    ];
    layer.profileOnlyScripts = profileOnly.map((k) => nameText(k, names));
    if (profileOnly.length) {
        const wanted = new Set(profileOnly);
        const reached = new Set<number>();
        for (const data of [input.sourceLevelQb, out])
            for (const [, t, payload] of tokens(data, true))
                if (t === 0x16 && payload.length >= 4 && wanted.has(payload.readUInt32LE(0)))
                    reached.add(payload.readUInt32LE(0));
        // (a definition's own name token is not a use: the source files don't define these)
        layer.reachedProfileOnly = [...reached].map((k) => nameText(k, names));
    }
    layer.careerQb = out;
    return layer;
}

// --- a converter's output folder -------------------------------------------------------------------------------------------

export interface CareerSourceCounts {
    levels: number; // levels given a career layer
    replaced: Map<string, number>;
    added: number;
    bare: number;
    scripts: number;
    globals: number;
    collision: string[]; // levels given <L>_career.col.xbx
    scene: string[]; // levels given <L>_career.scn.xbx (round T1STORY)
    modelCollision: number; // other collision files (models') given <name>_career.col.xbx
    copied: number; // files only the source conversion wrote, copied in
    shared: string[]; // files both wrote, differing, that every mode shares (not split per mode)
    notCarried: string[];
    reachedProfileOnly: string[];
}

export function walk(root: string, rel = ""): string[] {
    const dir = path.join(root, rel);
    if (!fs.existsSync(dir)) return [];
    const out: string[] = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) out.push(...walk(root, r));
        else out.push(r);
    }
    return out;
}

const COL = /^levels\/([^/]+)\/\1\.col\.xbx$/i;
const SCN = /^levels\/([^/]+)\/\1\.scn\.xbx$/i;
const RWTREE = (level: string): string => `levels/${level}/${level}.rwtree.xbx`;
// (written by the converter for every mode, or reports: not a mode's data)
const NOT_SPLIT = /^(levels\.json|peds\.json|careers\/|zfight\/)/i;

// The career layer of every level of `out` (a converter's output, written with a profile) from `source` (the same
// levels converted from the source game alone). `careerNodes`: a level's career node array's name.
export function applyCareerSource(
    out: string,
    source: string,
    report: string[],
    careerNodes: (level: string) => string = (l) => `${l}_career_nodes`,
): CareerSourceCounts {
    const counts: CareerSourceCounts = {
        levels: 0,
        replaced: new Map(),
        added: 0,
        bare: 0,
        scripts: 0,
        globals: 0,
        collision: [],
        scene: [],
        modelCollision: 0,
        copied: 0,
        shared: [],
        notCarried: [],
        reachedProfileOnly: [],
    };
    const outFiles = new Set(walk(out).map((f) => f.toLowerCase()));
    const handled = new Set<string>();
    for (const rel of walk(source)) {
        const lower = rel.toLowerCase();
        const career = /^levels\/([^/]+)\/\1_career\.qb$/i.exec(rel);
        if (career) {
            const level = career[1]!;
            const levelQb = path.join(out, "levels", level, `${level}.qb`);
            if (!fs.existsSync(levelQb)) continue;
            const layer = careerLayer({
                level,
                levelQb: fs.readFileSync(levelQb),
                sourceLevelQb: fs.readFileSync(path.join(source, "levels", level, `${level}.qb`)),
                sourceCareerQb: fs.readFileSync(path.join(source, rel)),
                careerNodes: careerNodes(level),
            });
            fs.writeFileSync(path.join(out, "levels", level, `${level}_career.qb`), layer.careerQb);
            counts.levels++;
            for (const [k, n] of layer.replaced) counts.replaced.set(k, (counts.replaced.get(k) ?? 0) + n);
            counts.added += layer.added;
            counts.bare += layer.bare;
            counts.scripts += layer.scripts;
            counts.globals += layer.globals;
            counts.notCarried.push(...layer.notCarried.map((x) => `${level}: ${x}`));
            counts.reachedProfileOnly.push(...layer.reachedProfileOnly.map((x) => `${level}: ${x}`));
            const kinds = [...layer.replaced].map(([k, n]) => `${k} ${n}`).join(", ");
            report.push(
                `  ${level}: the career as the source - ${[...layer.replaced.values()].reduce((a, b) => a + b, 0) ? `nodes given their source form (${kinds}), ` : ""}` +
                    `${layer.added} source nodes added, ${layer.bare} of the profile's left bare, ${layer.scripts} scripts and ` +
                    `${layer.globals} globals the source's` +
                    (layer.profileOnlyScripts.length
                        ? `; the profile's own definitions left unreached: ${layer.profileOnlyScripts.length}`
                        : ""),
            );
            handled.add(lower);
            handled.add(`levels/${level}/${level}.qb`.toLowerCase());
            continue;
        }
        const col = COL.exec(rel);
        if (col) {
            const level = col[1]!;
            const mine = path.join(out, rel);
            handled.add(lower);
            if (fs.existsSync(mine) && fs.readFileSync(mine).equals(fs.readFileSync(path.join(source, rel)))) continue;
            fs.copyFileSync(path.join(source, rel), path.join(out, "levels", level, `${level}_career.col.xbx`));
            const tree = path.join(source, RWTREE(level));
            if (fs.existsSync(tree))
                fs.copyFileSync(tree, path.join(out, "levels", level, `${level}_career.rwtree.xbx`));
            handled.add(RWTREE(level).toLowerCase());
            counts.collision.push(level);
            continue;
        }
        const scn = SCN.exec(rel);
        if (scn) {
            const level = scn[1]!;
            const mine = path.join(out, rel);
            handled.add(lower);
            if (fs.existsSync(mine) && fs.readFileSync(mine).equals(fs.readFileSync(path.join(source, rel)))) continue;
            fs.copyFileSync(path.join(source, rel), path.join(out, "levels", level, `${level}_career.scn.xbx`));
            counts.scene.push(level);
        }
    }
    for (const rel of walk(source)) {
        const lower = rel.toLowerCase();
        if (handled.has(lower) || NOT_SPLIT.test(rel)) continue;
        if (!outFiles.has(lower)) {
            fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true });
            fs.copyFileSync(path.join(source, rel), path.join(out, rel));
            counts.copied++;
            continue;
        }
        if (/^levels\/[^/]+\/[^/]+\.qb$/i.test(rel)) continue; // (a level without a career: free skate's only)
        if (fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(source, rel)))) continue;
        // (any other collision file - a model's, which every level and mode loads by its name: the source's beside it as
        // <name>_career.col.xbx, which the engine reads in a ported career - SkinCollisionAsset::read_in)
        const model = /^(.*)(\.col\.xbx)$/i.exec(rel);
        if (model) {
            fs.copyFileSync(path.join(source, rel), path.join(out, `${model[1]}_career${model[2]}`));
            counts.modelCollision++;
            continue;
        }
        counts.shared.push(rel);
    }
    const total = [...counts.replaced.values()].reduce((a, b) => a + b, 0);
    report.push(
        `career as the source game (D-144): ${counts.levels} levels - ${total} nodes given their source form, ${counts.added} ` +
            `added, ${counts.bare} left bare, ${counts.scripts} scripts and ${counts.globals} globals, collision of ` +
            `${counts.collision.length} (${counts.collision.join(", ") || "none"}) and of ${counts.modelCollision} models, ` +
            `scene of ${counts.scene.length} (${counts.scene.join(", ") || "none"}), ` +
            `${counts.copied} files copied; shared by every ` +
            `mode, differing: ${counts.shared.length}`,
    );
    return counts;
}

// --- the converters' step ------------------------------------------------------------------------------------------------

// The source conversion's arguments: the converter's own, with `--compat none`, `--out <folder>` and
// `--no-career-source` in place of its --compat / --out (each `--x value` or `--x=value`).
export function sourceArgs(argv: readonly string[], folder: string): string[] {
    const out: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i]!;
        if (a === "--compat" || a === "--out") {
            i++;
            continue;
        }
        if (a.startsWith("--compat=") || a.startsWith("--out=") || a === "--no-career-source") continue;
        out.push(a);
    }
    return [...out, "--compat", "none", "--out", folder, "--no-career-source"];
}

// A converter's career step (its `convert` with a profile and a career): converts the same levels again from the
// source game alone (`script` run with sourceArgs, into <out>.career-source, removed after) and applies the difference
// as the career's layer (applyCareerSource). The source conversion's own output: <out>.career-source.log, kept when it
// fails.
export function careerFromSource(
    script: string,
    argv: readonly string[],
    out: string,
    report: string[],
    careerNodes?: (level: string) => string,
): CareerSourceCounts {
    const folder = `${path.resolve(out)}.career-source`;
    fs.rmSync(folder, { recursive: true, force: true });
    const run = spawnSync(process.execPath, [script, ...sourceArgs(argv, folder)], {
        encoding: "utf8",
        maxBuffer: 1 << 30,
        stdio: ["ignore", "pipe", "pipe"],
    });
    fs.writeFileSync(`${folder}.log`, `${run.stdout ?? ""}${run.stderr ?? ""}`);
    if (run.status !== 0)
        throw new Error(
            `the source conversion for the career (${path.basename(script)} --compat none) failed (${run.status ?? run.signal}): ` +
                `see ${folder}.log`,
        );
    const counts = applyCareerSource(out, folder, report, careerNodes);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.rmSync(`${folder}.log`, { force: true });
    return counts;
}

// --- the audit ---------------------------------------------------------------------------------------------------------------

export interface LevelAudit {
    level: string;
    nodes: ViewDifference;
    scripts: number; // level + career scripts whose effective definition differs from the source's
    globals: number;
    collision: boolean; // the career loads a collision file other than the source's
    scene: boolean; // the career loads a scene file other than the source's (round T1STORY)
}

// What a career of `out` plays that the source conversion's doesn't, per level: the engine's view of the level's nodes
// with the career's (careerView), the scripts and globals as the last definition loaded (the level's, then the
// career's), the collision file a ported career loads (<L>_career.col.xbx when there, else <L>.col.xbx).
export function auditCareer(
    out: string,
    source: string,
    careerNodes: (level: string) => string = (l) => `${l}_career_nodes`,
): LevelAudit[] {
    const audits: LevelAudit[] = [];
    const levelsDir = path.join(source, "levels");
    if (!fs.existsSync(levelsDir)) return audits;
    for (const level of fs.readdirSync(levelsDir).sort()) {
        const careerRel = path.join("levels", level, `${level}_career.qb`);
        const levelRel = path.join("levels", level, `${level}.qb`);
        if (!fs.existsSync(path.join(source, careerRel)) || !fs.existsSync(path.join(out, careerRel))) continue;
        const effective = (root: string) => {
            const lq = fs.readFileSync(path.join(root, levelRel));
            const cq = fs.readFileSync(path.join(root, careerRel));
            const l = new QbFile(lq, levelRel, true);
            const c = new QbFile(cq, careerRel, true);
            const view = careerView(nodeSet(l, `${level}_NodeArray`), nodeSet(c, careerNodes(level), false));
            const scripts = new Map([...scriptBytes(lq), ...scriptBytes(cq)].map(([k, v]) => [k, v.toString("hex")]));
            const names = new Map([...l.names, ...c.names]);
            const globals = new Map<number, string>();
            const levelGlobals = topGlobals(l); // (the shared node structures are the level's)
            for (const q of [l, c])
                for (const [k, v] of topGlobals(q)) {
                    const text = names.get(k) ?? "";
                    if (
                        INC.test(text) ||
                        PREFIXES.test(text) ||
                        k === checksum(`${level}_NodeArray`) ||
                        k === checksum(careerNodes(level))
                    )
                        continue;
                    globals.set(k, canonValue(withoutShares(v, levelGlobals, names)));
                }
            return { view, scripts, globals };
        };
        const a = effective(out);
        const b = effective(source);
        const differ = (x: Map<number, string>, y: Map<number, string>): number =>
            [...y].filter(([k, v]) => x.get(k) !== v).length;
        const file = (root: string, career: boolean, kind: string): Buffer | null => {
            const variant = path.join(root, "levels", level, `${level}_career.${kind}.xbx`);
            const base = path.join(root, "levels", level, `${level}.${kind}.xbx`);
            const chosen = career && fs.existsSync(variant) ? variant : base;
            return fs.existsSync(chosen) ? fs.readFileSync(chosen) : null;
        };
        const ca = file(out, true, "col");
        const cb = file(source, false, "col");
        const sa = file(out, true, "scn");
        const sb = file(source, false, "scn");
        audits.push({
            level,
            nodes: viewDifference(a.view, b.view),
            scripts: differ(a.scripts, b.scripts),
            globals: differ(a.globals, b.globals),
            collision: ca !== null && cb !== null && !ca.equals(cb),
            scene: sa !== null && sb !== null && !sa.equals(sb),
        });
    }
    return audits;
}

// The collision files other than the levels' own (models') a ported career reads that differ from the source
// conversion's: <name>_career.col.xbx where there, else the file itself.
export function auditModelCollision(out: string, source: string): string[] {
    const differ: string[] = [];
    for (const rel of walk(source)) {
        const m = /^(.*)(\.col\.xbx)$/i.exec(rel);
        if (!m || COL.test(rel) || /_career\.col\.xbx$/i.test(rel)) continue;
        const variant = path.join(out, `${m[1]}_career${m[2]}`);
        const file = fs.existsSync(variant) ? variant : path.join(out, rel);
        if (fs.existsSync(file) && !fs.readFileSync(file).equals(fs.readFileSync(path.join(source, rel))))
            differ.push(rel);
    }
    return differ;
}

export function auditLines(audits: readonly LevelAudit[]): string[] {
    const lines = [
        "level\tnodes changed (by kind)\tsource nodes missing\tprofile nodes added\tscripts\tglobals\tcollision\tscene",
    ];
    for (const a of audits) {
        const kinds = [...a.nodes.changed].map(([k, n]) => `${k} ${n}`).join(", ") || "0";
        lines.push(
            `${a.level}\t${kinds}\t${a.nodes.sourceOnly}\t${a.nodes.profileOnly}\t${a.scripts}\t${a.globals}\t${a.collision ? "differs" : "same"}\t${a.scene ? "differs" : "same"}`,
        );
    }
    return lines;
}

function main(argv: string[]): number {
    const [out, source] = argv.filter((a) => !a.startsWith("--"));
    if (!out || !source) {
        print("usage: node level_port/career_source.ts <converted folder> <source conversion folder>");
        return 2;
    }
    for (const line of auditLines(auditCareer(out, source))) print(line);
    print(
        `models' collision files a career reads that differ from the source's: ${auditModelCollision(out, source).length}`,
    );
    return 0;
}

if (isMain(import.meta.url)) helpFromHeader(import.meta.url);
if (isMain(import.meta.url)) await runMain(() => main(process.argv.slice(2)));

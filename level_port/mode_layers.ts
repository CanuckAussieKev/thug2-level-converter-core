// NOT ORIGINAL - a level's network layer (round NETSCOPE - the user, 2026-12-31: a compatibility profile's edits act in
// network games only; free skate plays the source game's level, with THUGPRO's restarts and kill zones). It is the
// career layer's idea (career_source.ts) turned round: the level's own files are the ones every mode reads, and what a
// network game has different is a second file beside them.
//
// The rule: a level is converted as each mode plays it, and the difference is by whole files -
//   the network conversion   (`--compat thugpro`, the converter's default) what a network game loads;
//   the own conversion       (`--compat free-skate`) the source game's level with what the profile's data lists as acting
//                            in every mode (thug2-thugpro-compat profile.ts: its scopes);
// - merged into one staging folder: a file both wrote alike is written once; one that differs is the own conversion's
// under its name and the network conversion's as its network variant, `_network` before the name's first dot
// (levels\<L>\<L>_network.qb, <L>_network.col.xbx, a model's too). In a network game the engine reads a name's network
// variant in its place, whatever the file (engine/file/data_overlay.cpp): the names scripts and structures use are one
// set. No node, script or face is split by a rule of its own.
//   levels.json   one level structure for every mode: the script fields the network conversion has more or other than the
//                 own one's (goals_script, setup_script...) keep one name, defined in both of the level's .qb - an alias
//                 of the own conversion's script, or an empty one where it has none (mergeEntry);
//   streams\       one stream pack for every mode, with the streams of both (the engine reads the packs once, when it
//                 starts - before any network game: a variant would never be read);
//   *_career.*    the own conversion's (the career step - career_source.ts careerFromSource - runs after this one and
//                 writes them against the level's own files).
//
//   node level_port/mode_layers.ts <converted folder> [--network <folder>] [--source <folder>]
//
// audits a converted folder: every file a network game reads against the network conversion's (a folder converted with
// --one-view, or by a converter from before this module), and each level outside network games against the source
// conversion (--compat identity): the nodes, scripts and globals that differ, by kind - restarts and kill zones only.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { helpFromHeader, isMain, parseCli, print, runMain } from "../lib/cli.ts";
import {
    addDefinitions,
    differenceKinds,
    type NodeSet,
    nodeSet,
    scriptBytes,
    topGlobals,
    walk,
} from "./career_source.ts";
import { killCommands } from "./nodes.ts";
import * as ports from "./ported_levels.ts";
import { checksum, Name, nameText, QbFile, type QbValue, tokens } from "./qb.ts";
import { addNames, encodeValue } from "./qb_write.ts";
import { mergeStreams, readStreamPack, writeStreamPack } from "./stream_pack.ts";

// A game file's network variant: `_network` before the file name's first dot ("levels/foun/foun.col.xbx" ->
// "levels/foun/foun_network.col.xbx"). The engine's rule too (engine/file/data_overlay.cpp).
export function networkName(name: string): string {
    const at = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1;
    const dot = name.indexOf(".", at);
    return dot < 0 ? `${name}_network` : `${name.slice(0, dot)}_network${name.slice(dot)}`;
}
export const isNetworkName = (name: string): boolean => /_network(\.[^/\\]*)?$/i.test(name);

// Of the files of a folder, those a mode reads: a network game each file's network variant in its place (and the files
// without one), every other mode the files but the variants. `nameOf`: a file's name (any path before it is its own).
export function filesOfView<T>(files: readonly T[], nameOf: (file: T) => string, network: boolean): T[] {
    if (!network) return files.filter((f) => !isNetworkName(nameOf(f)));
    const names = new Set(files.map((f) => nameOf(f).toLowerCase()));
    return files.filter((f) => !names.has(networkName(nameOf(f)).toLowerCase()));
}

// The file a network game reads for `rel` in a converted folder: its network variant when there, else the file; null when
// neither is.
export function networkFile(folder: string, rel: string): string | null {
    for (const name of [networkName(rel), rel]) {
        const file = path.join(folder, name);
        if (fs.existsSync(file)) return file;
    }
    return null;
}

// --- the level structures -----------------------------------------------------------------------------------------------

type Entry = Record<string, unknown>;

// The script fields of a level's levels.json entry: those whose value names a script (ported_levels.ts).
export const SCRIPT_FIELDS = [
    "setup_script",
    "startup_script",
    "goals_script",
    "extranetanimsscript",
    "once_on_startup",
    "once_on_exit",
] as const;

// A script of one call with its caller's parameters passed on (`name` calling `target <...>`), or an empty one.
export function aliasScript(name: string, target: string | null): Buffer {
    const word = (n: string): Buffer => {
        const b = Buffer.alloc(5);
        b[0] = 0x16;
        b.writeUInt32LE(checksum(n) >>> 0, 1);
        return b;
    };
    return Buffer.concat([
        Buffer.from([0x23]),
        word(name),
        Buffer.from([0x01]),
        ...(target === null ? [] : [word(target), Buffer.from([0x2c, 0x01])]),
        Buffer.from([0x24]),
    ]);
}

// An empty compiled script file (a level's extra .qb that only network games have).
export const EMPTY_QB = Buffer.from([0x01, 0x00]);

export interface MergedEntry {
    entry: Entry;
    own: [string, string | null][]; // scripts the level's own .qb needs: [name, the script it calls or null]
    network: [string, string | null][]; // the network .qb's
    extra: string[]; // more_level_qbs only the network conversion has
}

// One level's levels.json entry for every mode, from the network conversion's and the own one's. `defines`: whether a
// conversion's level .qb defines a script.
export function mergeEntry(
    network: Entry,
    own: Entry,
    defines: { network: (script: string) => boolean; own: (script: string) => boolean },
): MergedEntry {
    const out: MergedEntry = { entry: { ...network }, own: [], network: [], extra: [] };
    const level = String(network.level);
    for (const field of new Set([...Object.keys(network), ...Object.keys(own)])) {
        const a = network[field];
        const b = own[field];
        if (JSON.stringify(a) === JSON.stringify(b)) continue;
        if ((SCRIPT_FIELDS as readonly string[]).includes(field)) {
            const mine = b === undefined ? null : String(b);
            // (one name in two spellings: a script is found by its checksum)
            if (a !== undefined && mine !== null && checksum(String(a)) === checksum(mine)) continue;
            if (a === undefined) {
                // (a script only the own conversion has: a network game's does nothing, as without the field)
                out.entry[field] = mine;
                if (defines.network(mine!))
                    throw new Error(`${level}: ${field} ${mine} is another script in network games`);
                out.network.push([mine!, null]);
                continue;
            }
            const name = String(a);
            if (defines.own(name))
                throw new Error(`${level}: ${field} ${name} is another script outside network games`);
            out.own.push([name, mine]);
            continue;
        }
        if (field === "more_level_qbs") {
            const [x, y] = [(a ?? []) as string[], (b ?? []) as string[]];
            const missing = y.filter((f) => !x.includes(f));
            if (missing.length) throw new Error(`${level}: ${missing.join(", ")} only outside network games`);
            out.extra.push(...x.filter((f) => !y.includes(f)));
            continue;
        }
        throw new Error(`${level}: levels.json's ${field} differs by mode: one level structure can't hold both`);
    }
    return out;
}

// --- the merge ---------------------------------------------------------------------------------------------------------------

export interface LayerCounts {
    same: number; // files alike in both conversions
    variants: string[]; // files with a network variant
    networkOnly: string[]; // files only the network conversion wrote (read by no name of the own one's)
    ownOnly: string[]; // files only the own conversion wrote
    aliases: string[]; // scripts added for the level structures (level: name)
}

// (the career step's and the converter's own records: not a level's data)
const RECORDS =
    /^(levels\.json|peds\.json|left_out_tests\.json|\.?thug2-converter-output|careers\/|zfight\/|[^/]*\.log$)/i;
const CAREER = /_career(\.[^/]*)$/i;
const STREAMS = /^streams\/([^/]+)\/pcm\.(wad|dat)$/i;

const read = (folder: string, rel: string): Buffer => fs.readFileSync(path.join(folder, rel));
function put(folder: string, rel: string, data: Buffer): void {
    const file = path.join(folder, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
}

const defined = (data: Buffer): Set<number> => new Set(scriptBytes(data).keys());

// Merges the own conversion (`own`) into the network conversion's folder (`out`): see the header.
export function applyNetworkLayer(out: string, own: string, report: string[]): LayerCounts {
    const counts: LayerCounts = { same: 0, variants: [], networkOnly: [], ownOnly: [], aliases: [] };
    const outFiles = new Map(walk(out).map((f) => [f.toLowerCase(), f]));
    const ownFiles = new Map(walk(own).map((f) => [f.toLowerCase(), f]));
    // (a file named as another's network variant would be read in its place)
    for (const rel of [...outFiles.values(), ...ownFiles.values()])
        if (isNetworkName(rel)) throw new Error(`${rel}: a conversion's own file has a network variant's name`);
    for (const game of new Set([...ownFiles.values()].flatMap((f) => STREAMS.exec(f)?.[1] ?? []))) {
        const [a, b] = [out, own].map((f) => readStreamPack(path.join(f, "streams", game)));
        writeStreamPack(out, game, mergeStreams(a!, b!));
    }
    for (const [key, rel] of ownFiles) {
        if (RECORDS.test(rel) || STREAMS.test(rel)) continue;
        const mine = read(own, rel);
        const there = outFiles.get(key);
        if (there === undefined) {
            put(out, rel, mine);
            counts.ownOnly.push(rel);
        } else if (read(out, there).equals(mine)) counts.same++;
        else {
            if (!CAREER.test(rel)) {
                put(out, networkName(there), read(out, there));
                counts.variants.push(there);
            }
            put(out, there, mine);
        }
    }
    // (THPS3's collision trees are read with the collision file they were made for: a variant of either is of both)
    for (const rel of [...counts.variants]) {
        const m = /^(.*)\.(col|rwtree)\.xbx$/i.exec(rel);
        const other =
            m && outFiles.get(`${m[1]}.${m[2]!.toLowerCase() === "col" ? "rwtree" : "col"}.xbx`.toLowerCase());
        if (!other || counts.variants.includes(other)) continue;
        put(out, networkName(other), read(out, other));
        counts.variants.push(other);
    }
    mergeManifests(out, own, counts);
    mergePeds(out, own);
    for (const [key, rel] of outFiles)
        if (!ownFiles.has(key) && !RECORDS.test(rel) && !CAREER.test(rel)) counts.networkOnly.push(rel);
    const levels = new Set(counts.variants.flatMap((f) => /^levels\/([^/]+)\//i.exec(f)?.[1] ?? []));
    report.push(
        `network games' layer: ${counts.variants.length} files with a network variant in ${levels.size} levels, ${counts.same} ` +
            `alike, ${counts.networkOnly.length} only network games name, ${counts.ownOnly.length} only the others; ` +
            `scripts of the level structures added: ${counts.aliases.length}`,
        ...[...levels].sort().map((l) => {
            const mine = counts.variants.filter((f) => f.toLowerCase().startsWith(`levels/${l.toLowerCase()}/`));
            return `  ${l}: ${mine.map((f) => path.posix.basename(f)).join(", ")}`;
        }),
    );
    return counts;
}

// levels.json of both conversions made one (mergeEntry), the scripts it needs put into the levels' .qb files.
function mergeManifests(out: string, own: string, counts: LayerCounts): void {
    const file = path.join(out, ports.MANIFEST);
    const mine = ports.readManifest(file);
    const theirs = ports.readManifest(path.join(own, ports.MANIFEST));
    if (mine === null || theirs === null) throw new Error(`${file}: no ${ports.MANIFEST} of both conversions`);
    const byLevel = new Map(theirs.levels.map((l) => [String(l.level), l as Entry]));
    if (mine.levels.length !== theirs.levels.length)
        throw new Error("the network and the own conversion have other levels");
    mine.levels = mine.levels.map((l) => {
        const level = String(l.level);
        const other = byLevel.get(level);
        if (other === undefined) throw new Error(`${level}: not in the own conversion`);
        const rel = `levels/${level}/${level}.qb`;
        const ownQb = path.join(out, rel);
        if (!fs.existsSync(ownQb)) return l;
        let ownData = fs.readFileSync(ownQb);
        const networkRel = fs.existsSync(path.join(out, networkName(rel))) ? networkName(rel) : null;
        let networkData = networkRel === null ? ownData : read(out, networkRel);
        const [a, b] = [defined(networkData), defined(ownData)];
        const merged = mergeEntry(l as Entry, other, {
            network: (s) => a.has(checksum(s)),
            own: (s) => b.has(checksum(s)),
        });
        const withAliases = (data: Buffer, aliases: readonly [string, string | null][]): Buffer =>
            addNames(
                addDefinitions(
                    data,
                    aliases.map(([name, target]) => aliasScript(name, target)),
                    [],
                ),
                new Map(aliases.flat().flatMap((n) => (n === null ? [] : [[checksum(n), n] as const]))),
            ) as Buffer<ArrayBuffer>;
        if (merged.own.length || merged.network.length) {
            if (merged.own.length) ownData = withAliases(ownData, merged.own) as typeof ownData;
            if (merged.network.length) networkData = withAliases(networkData, merged.network) as typeof networkData;
            fs.writeFileSync(ownQb, ownData);
            put(out, networkName(rel), networkData);
            if (networkRel === null) counts.variants.push(rel);
            counts.aliases.push(...[...merged.own, ...merged.network].map(([n]) => `${level}: ${n}`));
        }
        for (const extra of merged.extra) {
            const name = extra.replaceAll("\\", "/");
            put(out, networkName(name), read(out, name));
            put(out, name, EMPTY_QB);
            counts.variants.push(name);
        }
        return merged.entry as typeof l;
    });
    // (the source game's state its levels' scripts read: either conversion's)
    const states = { ...theirs.state_globals, ...mine.state_globals };
    if (Object.keys(states).length) mine.state_globals = states;
    ports.writeManifest(file, mine);
}

// peds.json: the parts and profiles either conversion's levels use (one list for the game: ped_models.ts).
function mergePeds(out: string, own: string): void {
    const [a, b] = [out, own].map((f) => path.join(f, "peds.json"));
    if (!fs.existsSync(b!)) return;
    if (!fs.existsSync(a!)) {
        fs.copyFileSync(b!, a!);
        return;
    }
    const [x, y] = [a, b].map((f) => fs.readFileSync(f!, "utf8"));
    const merged = mergeJson(JSON.parse(x!), JSON.parse(y!), "peds.json");
    if (JSON.stringify(merged) !== JSON.stringify(JSON.parse(x!)))
        fs.writeFileSync(a!, `${JSON.stringify(merged, null, 1)}\n`);
}

export function mergeJson(a: unknown, b: unknown, where: string): unknown {
    if (JSON.stringify(a) === JSON.stringify(b)) return a;
    if (Array.isArray(a) && Array.isArray(b)) {
        const have = new Set(a.map((v) => JSON.stringify(v)));
        return [...a, ...b.filter((v) => !have.has(JSON.stringify(v)))];
    }
    if (
        a !== null &&
        b !== null &&
        typeof a === "object" &&
        typeof b === "object" &&
        !Array.isArray(a) &&
        !Array.isArray(b)
    ) {
        const out: Record<string, unknown> = { ...a };
        for (const [k, v] of Object.entries(b)) out[k] = k in out ? mergeJson(out[k], v, `${where} ${k}`) : v;
        return out;
    }
    throw new Error(`${where}: another value by mode`);
}

// --- the converters' step ------------------------------------------------------------------------------------------------

export const OWN_PROFILE = "free-skate";
export const NETWORK_PROFILE = "thugpro";

// The own conversion's arguments: the converter's own with `--compat free-skate`, `--out <folder>` and no career step.
export function ownArgs(argv: readonly string[], folder: string): string[] {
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
    return [...out, "--compat", OWN_PROFILE, "--out", folder];
}

// A converter's network step (its `convert` with the THUGPRO profile, before its career step): converts the same levels
// again as every other mode plays them (`script` run with ownArgs + `extra`, into <out>.free-skate, removed after) and
// merges the two (applyNetworkLayer). That conversion's own output: <out>.free-skate.log, kept when it fails.
export function networkLayer(
    script: string,
    argv: readonly string[],
    out: string,
    report: string[],
    extra: readonly string[] = [],
): LayerCounts {
    const folder = `${path.resolve(out)}.free-skate`;
    fs.rmSync(folder, { recursive: true, force: true });
    const run = spawnSync(process.execPath, [script, ...ownArgs(argv, folder), ...extra], {
        encoding: "utf8",
        maxBuffer: 1 << 30,
        stdio: ["ignore", "pipe", "pipe"],
    });
    fs.writeFileSync(`${folder}.log`, `${run.stdout ?? ""}${run.stderr ?? ""}`);
    if (run.status !== 0)
        throw new Error(
            `the conversion for free skate (${path.basename(script)} --compat ${OWN_PROFILE}) failed (${run.status ?? run.signal}): ` +
                `see ${folder}.log`,
        );
    const counts = applyNetworkLayer(out, folder, report);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.rmSync(`${folder}.log`, { force: true });
    return counts;
}

// --- the audit ------------------------------------------------------------------------------------------------------------------

export interface NetworkAudit {
    files: number; // files of the network conversion's levels and models read
    differ: string[]; // those a network game reads otherwise
    added: string[]; // level .qb that only gained scripts of the level structures (mergeEntry's empty ones)
}

// Every file of `network` (a network conversion alone) against what a network game reads for its name in `out`. A
// converter from before this module wrote some network files itself (THAW's <L>_network.col.xbx): `network`'s own view
// is read the same way.
export function auditNetwork(out: string, network: string): NetworkAudit {
    const audit: NetworkAudit = { files: 0, differ: [], added: [] };
    for (const rel of walk(network)) {
        if (RECORDS.test(rel) || isNetworkName(rel) || CAREER.test(rel)) continue;
        audit.files++;
        const pack = STREAMS.exec(rel);
        if (pack) {
            // (one pack for every mode: it has the network conversion's streams, and may have more)
            const [have, need] = [out, network].map((f) => readStreamPack(path.join(f, "streams", pack[1]!)));
            const got = new Map(have!.map((s) => [s.checksum, s.data]));
            if (!need!.every((s) => got.get(s.checksum)?.equals(s.data))) audit.differ.push(rel);
            continue;
        }
        const want = fs.readFileSync(networkFile(network, rel)!);
        const file = networkFile(out, rel);
        const got = file === null ? null : fs.readFileSync(file);
        if (got?.equals(want)) continue;
        if (got !== null && rel.toLowerCase().endsWith(".qb")) {
            const [a, b] = [scriptBytes(got), scriptBytes(want)];
            const more = [...a.keys()].filter((k) => !b.has(k));
            const same = [...b].every(([k, v]) => a.get(k)?.equals(v)) && sameGlobals(got, want);
            if (same && more.length) {
                audit.added.push(rel);
                continue;
            }
        }
        audit.differ.push(rel);
    }
    return audit;
}

function sameGlobals(a: Buffer, b: Buffer): boolean {
    const encoded = (d: Buffer) =>
        [...topGlobals(new QbFile(d, "", true))].map(([k, v]) => `${k}=${encodeValue(v).toString("hex")}`).join("\n");
    return encoded(a) === encoded(b);
}

export interface OwnAudit {
    level: string;
    nodes: Map<string, number>; // "restart: place", "kill zone: trigger script", "other: flags" ... -> nodes
    scripts: { kill: string[]; restart: string[]; structure: string[]; other: string[] };
    globals: string[];
    files: string[]; // the level's scene, collision, trees, textures that differ
    others: string[]; // the "other" nodes, for the reader
}

const TRIGGER = checksum("TriggerScript");
const CLASS = checksum("Class");
const RESTART = checksum("Restart");

// The scripts `script` names, transitively, among `bodies`.
function reached(roots: Iterable<number>, bodies: ReadonlyMap<number, Buffer>): Set<number> {
    const out = new Set<number>();
    const queue = [...roots];
    for (let k = queue.pop(); k !== undefined; k = queue.pop()) {
        const body = bodies.get(k);
        if (body === undefined || out.has(k)) continue;
        out.add(k);
        for (const [, t, payload] of tokens(body, true))
            if (t === 0x16 && payload.length >= 4) queue.push(payload.readUInt32LE(0));
    }
    return out;
}

// Each level outside network games against the source conversion. A kill zone is a node whose trigger script kills the
// skater (nodes.killCommands), in either form.
export function auditOwn(out: string, source: string): OwnAudit[] {
    const audits: OwnAudit[] = [];
    const root = path.join(source, "levels");
    for (const level of fs.readdirSync(root).sort()) {
        const rel = path.join("levels", level, `${level}.qb`);
        if (!fs.existsSync(path.join(source, rel)) || !fs.existsSync(path.join(out, rel))) continue;
        const form = (folder: string) => {
            const data = read(folder, rel);
            const file = new QbFile(data, rel, true);
            const nodes: NodeSet = nodeSet(file, `${level}_NodeArray`);
            const kills = killCommands([file], nodes.byName, file.names);
            return { nodes, kills, bodies: scriptBytes(data), globals: topGlobals(file), names: file.names };
        };
        const a = form(out);
        const b = form(source);
        const names = new Map([...a.names, ...b.names]);
        const triggerOf = (s: NodeSet, name: number): number | null => {
            const v = s.byName.get(name)?.node.entries.find(([k]) => k?.value === TRIGGER)?.[1];
            return v instanceof Name ? v.value : null;
        };
        const kill = (x: typeof a, name: number): boolean => {
            const t = triggerOf(x.nodes, name);
            return t !== null && x.kills.has(t);
        };
        const restart = (s: NodeSet, name: number): boolean => {
            const v = s.byName.get(name)?.node.entries.find(([k]) => k?.value === CLASS)?.[1];
            return v instanceof Name && v.value === RESTART;
        };
        const audit: OwnAudit = {
            level,
            nodes: new Map(),
            scripts: { kill: [], restart: [], structure: [], other: [] },
            globals: [],
            files: [],
            others: [],
        };
        const roots = { kill: new Set<number>(), restart: new Set<number>() };
        for (const name of new Set([...a.nodes.byName.keys(), ...b.nodes.byName.keys()])) {
            const isKill = kill(a, name) || kill(b, name);
            const isRestart = restart(a.nodes, name) || restart(b.nodes, name);
            for (const x of [a, b]) {
                const t = triggerOf(x.nodes, name);
                if (t !== null && isKill) roots.kill.add(t);
                if (t !== null && isRestart) roots.restart.add(t);
            }
            const x = a.nodes.byName.get(name)?.canon;
            const y = b.nodes.byName.get(name)?.canon;
            if (x === y) continue;
            const kinds = x === undefined ? ["the source's only"] : y === undefined ? ["added"] : differenceKinds(x, y);
            const group = isRestart ? "restart" : isKill ? "kill zone" : "other";
            const label = `${group}: ${kinds.join(" + ")}`;
            audit.nodes.set(label, (audit.nodes.get(label) ?? 0) + 1);
            if (group === "other") audit.others.push(`${nameText(name, names)} (${kinds.join(" + ")})`);
        }
        const differing = [...new Set([...a.bodies.keys(), ...b.bodies.keys()])].filter(
            (k) => !(a.bodies.get(k) ?? EMPTY_QB).equals(b.bodies.get(k) ?? EMPTY_QB),
        );
        const both = new Map([...b.bodies, ...a.bodies]);
        const ofKills = reached(roots.kill, both);
        const ofRestarts = reached(roots.restart, both);
        for (const k of differing) {
            const own = a.bodies.get(k);
            const structure = !b.bodies.has(k) && own !== undefined && own.length <= 18; // (aliasScript's)
            const list = ofKills.has(k) ? "kill" : ofRestarts.has(k) ? "restart" : structure ? "structure" : "other";
            audit.scripts[list].push(nameText(k, names));
        }
        const skip = (k: number): boolean => /(_nodearray|_inc_\d+|_string_prefixes)$/i.test(names.get(k) ?? "");
        const text = (v: QbValue | undefined): string => (v === undefined ? "" : encodeValue(v).toString("hex"));
        for (const k of new Set([...a.globals.keys(), ...b.globals.keys()]))
            if (!skip(k) && text(a.globals.get(k)) !== text(b.globals.get(k))) audit.globals.push(nameText(k, names));
        for (const kind of ["scn", "col", "rwtree", "tex"]) {
            const file = path.join("levels", level, `${level}.${kind}.xbx`);
            const [x, y] = [out, source].map((f) => path.join(f, file));
            const there = [x, y].map((f) => fs.existsSync(f!));
            if (there[0] !== there[1] || (there[0] && !fs.readFileSync(x!).equals(fs.readFileSync(y!))))
                audit.files.push(kind);
        }
        audits.push(audit);
    }
    return audits;
}

// The totals of auditOwn by kind of node difference.
export function auditLines(audits: readonly OwnAudit[]): string[] {
    const lines = [
        "level\trestarts\tkill zones\tother nodes\tscripts: kill / restart / structure / other\tglobals\tfiles",
    ];
    for (const a of audits) {
        const of = (group: string): string =>
            [...a.nodes]
                .filter(([k]) => k.startsWith(`${group}: `))
                .map(([k, n]) => `${k.slice(group.length + 2)} ${n}`)
                .join(", ") || "0";
        const s = a.scripts;
        lines.push(
            `${a.level}\t${of("restart")}\t${of("kill zone")}\t${of("other")}\t` +
                `${s.kill.length} / ${s.restart.length} / ${s.structure.length} / ${s.other.length}\t${a.globals.length}\t` +
                `${a.files.join(" ") || "same"}`,
        );
        for (const [what, list] of [
            ["other nodes", a.others],
            ["other scripts", s.other],
            ["globals", a.globals],
        ] as const)
            if (list.length) lines.push(`    ${what}: ${list.join(", ")}`);
    }
    return lines;
}

const USAGE = "usage: node level_port/mode_layers.ts <converted folder> [--network <folder>] [--source <folder>]";

function main(argv: readonly string[] = process.argv.slice(2)): number {
    const { values, positionals } = parseCli(USAGE, {
        args: [...argv],
        options: { network: { type: "string" }, source: { type: "string" } },
        allowPositionals: true,
    });
    const out = positionals[0];
    if (out === undefined || (values.network === undefined && values.source === undefined)) {
        print(USAGE);
        return 2;
    }
    let failed = false;
    if (values.network !== undefined) {
        const a = auditNetwork(out, values.network);
        print(
            `network games: ${a.files} files read, ${a.files - a.differ.length - a.added.length} byte for byte the network ` +
                `conversion's, ${a.added.length} with a level structure's empty script added (${a.added.join(", ") || "none"}), ` +
                `${a.differ.length} other (${a.differ.join(", ") || "none"})`,
        );
        failed ||= a.differ.length > 0;
    }
    if (values.source !== undefined) {
        const audits = auditOwn(out, values.source);
        for (const line of auditLines(audits)) print(line);
        failed ||= audits.some((a) => a.others.length + a.scripts.other.length + a.globals.length + a.files.length > 0);
    }
    return failed ? 1 : 0;
}

if (isMain(import.meta.url)) helpFromHeader(import.meta.url);
if (isMain(import.meta.url)) await runMain(() => main());

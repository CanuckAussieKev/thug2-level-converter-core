// Round NOHIDE: no proximity hiding in any level. A proximity node's script often does two things when the camera (or
// the skater) crosses its shape: it sets the mood of the place (fog, the level's lights, sounds, reverb - Boston's
// library and subway, Australia's secret area) and it hides what can't be seen from where the camera is - Kill /
// Invisible of the interior's geometry, peds and vehicles on one side, Create / Visible of them on the other. The
// hiding is a hand-made distance cull, and nothing is culled by distance any more (the decomp's objects/dormancy.h);
// the mood stays as the original has it.
//
// The rule, by what the statements do (never by names): a proximity node's script is read by its camera branches
// (proxim_cull.ts readProxim, following the scripts it calls). A drawn node one side takes away (Kill, Invisible,
// THUGPRO_SafeKill, or a message to it - SendException / SendFlag / ClearFlag) and the other side shows (Create, the
// create-once script, Visible) is held shown. Each statement that takes held nodes away is rewritten in its script
// (wherever else that script is called from - a level's start-up script calling the same "off" script sets the same
// cull's first state):
//   - Invisible -> Visible (the same arguments): drawing only - collision isn't touched (the decomp's
//     game/commands/node_object_cfuncs.cpp set_node_hidden: an object's hidden flag or a sector's viewport bits), so it
//     holds in every mode, net games too;
//   - Kill / THUGPRO_SafeKill -> a helper script `if InNetGame <the original statement> else <each node it names made
//     if it isn't alive> endif`: whether an object exists is physical (peds bump, trains collide, a sector's collision
//     goes with it), so a net game keeps the original's;
//   - a message telling a held object to go -> `if InNetGame <the original statement> endif`.
// And on the showing side, each Create of held nodes -> `if InNetGame <the original> else <each made if not alive>
// endif`: the original's Create made them again after the other side's Kill; held, they are alive already, and a
// second Create of a ped or a vehicle would make a second one.
// Every other statement of the script - the mood - is left as it is, on both sides.
//
// Kept as the original has them (each counted and listed by audit()):
//   - a swap: each side takes away what the other shows (a level-of-detail swap - THPS3 Airport's escalators: the
//     static escalator outside, the moving steps inside; an interior / exterior pair). Showing both would put two
//     versions of one thing in the same place - the player's own space -, so neither is held;
//   - a statement reached by two nodes that read it differently (held by one, not by another);
//   - a statement that takes away held nodes together with nodes that aren't held (one prefix= over both).
// Shared by every converter whose levels have proximity nodes and by the content pipeline for THUG2's own levels
// (thug2-content-pipeline thug2_levels/nohide.ts) - one rule for all.
//
// CLI - the counts over converted levels (a converter's output folder: one folder per level, its .qb files):
//   node level_port/proxim_hide.ts <levels folder> [<level> ...] [--details]
// per level: the proximity nodes by kind, the hiding statements (before), rewritten, left (after), one-way removals
// (a side that takes things away no side shows again - not a cull), the mood statements kept (by command).

import * as fs from "node:fs";
import * as path from "node:path";
import { helpFromHeader, isMain, parseCli, print, runMain } from "../lib/cli.ts";
import { expandIncludes } from "./nodes.ts";
import { isDrawnNode, type NodeView, type ProximReading, readProxim, type Side, type Site } from "./proxim_cull.ts";
import * as qb from "./qb.ts";
import { Name, type QbValue, Struct } from "./qb.ts";
import { addNames, putScripts, scriptSpans } from "./qb_write.ts";

const c = qb.checksum;
const CREATES = new Set(["create", "thps3_create_once"].map(c));
const INVISIBLE = c("invisible");
const VISIBLE = c("visible");
const PROXIM_NODE = c("ProximNode");
const SCRIPT_KEYS = ["TriggerScript", "Script"];

// One .qb file of a level (its name as the overlay / archive has it, its bytes).
export interface LevelFile {
    name: string;
    data: Buffer;
}

// Where a script's body is: the file and the body's first byte there (after 23 16 <name>).
interface ScriptPlace {
    file: number;
    base: number;
}

export interface LevelCode {
    nodes: Struct[];
    names: Map<number, string>;
    code: Map<number, Uint8Array>; // script -> body (after 23 16 <name>, before 24)
    places: Map<number, ScriptPlace>;
    proxims: { node: number; script: number; links: number[] }[];
    view: NodeView;
}

const isNodeArray = (v: QbValue): v is QbValue[] => Array.isArray(v) && v.length > 0 && v[0] instanceof Struct;

// A level's node array (included structures merged), scripts and proximity nodes, from its .qb files.
export function readLevel(files: readonly LevelFile[]): LevelCode {
    const names = new Map<number, string>();
    const globals = new Map<number, QbValue>();
    let array: QbValue[] | null = null;
    const code = new Map<number, Uint8Array>();
    const places = new Map<number, ScriptPlace>();
    files.forEach((f, i) => {
        const q = new qb.QbFile(f.data, f.name, true);
        for (const [k, v] of q.names) names.set(k, v);
        for (const [k, v] of q.globals) {
            globals.set(k.value, v);
            if (array === null && isNodeArray(v) && (q.names.get(k.value) ?? "").toLowerCase().endsWith("_nodearray"))
                array = v;
        }
        for (const [name, [a, b]] of scriptSpans(f.data)) {
            if (code.has(name)) continue;
            code.set(name, f.data.subarray(a + 6, b - 1));
            places.set(name, { file: i, base: a + 6 });
        }
    });
    if (array === null) array = [...globals.values()].find(isNodeArray) ?? [];
    const nodes = expandIncludes(array, globals).filter((n): n is Struct => n instanceof Struct);
    const byName = new Map<number, { drawn: boolean }>();
    const nodeNames: number[] = [];
    const proxims: LevelCode["proxims"] = [];
    for (const n of nodes) {
        const nm = n.get("Name");
        if (!(nm instanceof Name)) continue;
        byName.set(nm.value, { drawn: isDrawnNode(n, names) });
        nodeNames.push(nm.value);
        const cls = n.get("Class");
        if (!(cls instanceof Name) || cls.value !== PROXIM_NODE) continue;
        const script = SCRIPT_KEYS.map((k) => n.get(k)).find((v) => v instanceof Name);
        if (!(script instanceof Name)) continue;
        const links = n.get("Links");
        const linked = Array.isArray(links)
            ? links.flatMap((l) => {
                  if (typeof l !== "number") return [];
                  const target = nodes[l]?.get("Name");
                  return target instanceof Name ? [target.value] : [];
              })
            : [];
        proxims.push({ node: nm.value, script: script.value, links: linked });
    }
    const text = (v: number): string => names.get(v) ?? "";
    return { nodes, names, code, places, proxims, view: { byName, names: nodeNames, text } };
}

const flip = (side: Side): Side => (side === "inside" ? "outside" : "inside");

export type NodeKind = "no camera branch" | "nothing hidden" | "held" | "swap";

// What a proximity node does, read for the rule.
export interface NodeHides {
    node: number;
    script: number;
    kind: NodeKind;
    held: Set<number>; // the drawn nodes held shown
    hidingSide: Side | null;
    paired: { inside: Set<number>; outside: Set<number> }; // what each side takes away and the other shows
    mood: { inside: string[]; outside: string[]; always: string[] }; // the other things it does (commands)
    sites: Site[];
}

// The drawn nodes side `h` takes away (or tells to go) and the other side shows.
function heldBy(r: ProximReading, h: Side): Set<number> {
    const other = r[flip(h)];
    const away = new Set([...r[h].hides, ...r[h].told]);
    return new Set([...away].filter((n) => other.shows.has(n) && !r[h].shows.has(n)));
}

export function readNode(level: LevelCode, p: LevelCode["proxims"][number]): NodeHides {
    const sites: Site[] = [];
    const r = readProxim(p.script, level.code, level.view, p.links, (s) => sites.push(s));
    const mood = { inside: [...r.inside.other], outside: [...r.outside.other], always: [...r.always] };
    const byInside = r.branches ? heldBy(r, "inside") : new Set<number>();
    const byOutside = r.branches ? heldBy(r, "outside") : new Set<number>();
    const paired = { inside: byInside, outside: byOutside };
    const base = { node: p.node, script: p.script, mood, sites, paired };
    if (!r.branches) return { ...base, kind: "no camera branch", held: new Set(), hidingSide: null };
    if (byInside.size && byOutside.size) return { ...base, kind: "swap", held: new Set(), hidingSide: null };
    if (!byInside.size && !byOutside.size)
        return { ...base, kind: "nothing hidden", held: new Set(), hidingSide: null };
    const hidingSide: Side = byInside.size ? "inside" : "outside";
    return { ...base, kind: "held", held: hidingSide === "inside" ? byInside : byOutside, hidingSide };
}

// A statement to rewrite: where (file, the command token's offset), what it was and what it becomes.
export interface Rewrite {
    file: number;
    at: number;
    bodyAt: number; // (the offset in the script's body)
    script: number;
    command: number;
    kind: "visible" | "kill" | "tell" | "create";
    args: Buffer;
    named: number[];
}

export interface LevelHides {
    nodes: NodeHides[];
    rewrites: Rewrite[];
    kept: { site: Site; why: string }[]; // statements that hide held nodes but stay (see the header)
}

const siteKey = (s: { script: number; at: number }): string => `${s.script}:${s.at}`;

// Every proximity node of the level read, and the statements the rule rewrites.
export function findHides(level: LevelCode): LevelHides {
    const nodes = level.proxims.map((p) => readNode(level, p));
    // per statement: what each reading of it wants (a rewrite kind, or null: left)
    const wants = new Map<string, { site: Site; kinds: (Rewrite["kind"] | null)[]; why: string[] }>();
    const want = (s: Site, kind: Rewrite["kind"] | null, why = ""): void => {
        const k = siteKey(s);
        const w = wants.get(k) ?? { site: s, kinds: [], why: [] };
        w.kinds.push(kind);
        if (why) w.why.push(why);
        wants.set(k, w);
    };
    for (const n of nodes) {
        for (const s of n.sites) {
            const hiding = n.kind === "held" && s.side === n.hidingSide;
            const showing = n.kind === "held" && s.side !== null && s.side !== n.hidingSide;
            const allHeld = s.drawn.length > 0 && s.drawn.every((d) => n.held.has(d));
            const someHeld = s.drawn.some((d) => n.held.has(d));
            if (s.kind === "hides" || s.kind === "tells") {
                if (!hiding || !someHeld) {
                    want(s, null, n.kind === "swap" ? "swap" : "");
                    continue;
                }
                if (!allHeld) {
                    want(s, null, "names held nodes with others");
                    continue;
                }
                want(s, s.kind === "tells" ? "tell" : s.command === INVISIBLE ? "visible" : "kill");
            } else if (showing && CREATES.has(s.command) && allHeld) want(s, "create");
            else want(s, null);
        }
    }
    const rewrites: Rewrite[] = [];
    const kept: LevelHides["kept"] = [];
    for (const { site, kinds, why } of wants.values()) {
        const first = kinds[0] ?? null;
        const agreed = kinds.every((k) => k === first);
        if (first !== null && agreed) {
            const place = level.places.get(site.script);
            if (place === undefined) continue;
            rewrites.push({
                file: place.file,
                at: place.base + site.at,
                bodyAt: site.at,
                script: site.script,
                command: site.command,
                kind: first,
                args: site.args,
                named: site.named,
            });
        } else if (site.kind !== "shows" && (kinds.some((k) => k !== null) || why.length)) {
            kept.push({ site, why: agreed ? [...new Set(why)].join(", ") : "read differently by two nodes" });
        }
    }
    rewrites.sort((a, b) => a.file - b.file || a.at - b.at);
    return { nodes, rewrites, kept };
}

// --- writing ----------------------------------------------------------------------------------------------------------

const word = (v: number): Buffer => {
    const b = Buffer.alloc(5);
    b[0] = 0x16;
    b.writeUInt32LE(v >>> 0, 1);
    return b;
};
const u16 = (n: number): Buffer => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(n);
    return b;
};
const EOL = Buffer.from([0x01]);

// `if <cond> <a> else <b> endif` as the game's compiler writes it (the if's jump lands after the else's, the else's on
// the endif - thug2-content-pipeline thug2_levels/thugpro_apply.ts ifCond).
export function ifElse(cond: Buffer, a: Buffer, b: Buffer): Buffer {
    return Buffer.concat([
        Buffer.from([0x47]),
        u16(cond.length + a.length + 6),
        cond,
        EOL,
        a,
        Buffer.from([0x48]),
        u16(b.length + 4),
        EOL,
        b,
        Buffer.from([0x28]),
        EOL,
    ]);
}

// `if NOT IsAlive name=<n> Create name=<n> endif` for each node.
export function createOnce(named: readonly number[]): Buffer {
    return Buffer.concat(
        named.map((n) => {
            const target = Buffer.concat([word(c("name")), Buffer.from([0x07]), word(n)]);
            return ifElse(
                Buffer.concat([Buffer.from([0x39]), word(c("IsAlive")), target]),
                Buffer.concat([word(c("Create")), target, EOL]),
                Buffer.alloc(0),
            );
        }),
    );
}

// The helper script's body for a rewritten statement (none for Invisible -> Visible).
export function helperBody(r: Rewrite): Buffer {
    const original = Buffer.concat([word(r.command), r.args, EOL]);
    const single = r.kind === "tell" ? Buffer.alloc(0) : createOnce(r.named);
    return ifElse(word(c("InNetGame")), original, single);
}

export interface Rewritten {
    files: Buffer[]; // every file, changed or not
    changed: Set<number>; // the indices of the changed files
    helpers: number;
}

// The level's files with the rewrites made: each statement's command replaced in place (the same length: every jump
// of the script stays right) - Visible, or a helper script named `<prefix>_<n>` (one per distinct statement), added to
// the statement's file.
export function applyHides(
    files: readonly LevelFile[],
    rewrites: readonly Rewrite[],
    prefix: string,
    known: ReadonlyMap<number, string> = new Map(), // (names' texts, for the helpers' name tables)
): Rewritten {
    const out: Buffer[] = files.map((f) => Buffer.from(f.data));
    const changed = new Set<number>();
    const helpers = new Map<string, { name: string; file: number; body: Buffer }>();
    const perFile = new Map<number, Map<number, string>>();
    for (const r of rewrites) {
        const data = out[r.file]!;
        if (data[r.at] !== 0x16 || data.readUInt32LE(r.at + 1) !== r.command >>> 0)
            throw new Error(`${files[r.file]!.name}: no command at 0x${r.at.toString(16)} to rewrite`);
        let to: number;
        if (r.kind === "visible") to = VISIBLE;
        else {
            const body = helperBody(r);
            const key = `${r.file}:${body.toString("hex")}`;
            let h = helpers.get(key);
            if (h === undefined) {
                h = { name: `${prefix}_${helpers.size + 1}`, file: r.file, body };
                helpers.set(key, h);
            }
            to = c(h.name);
            const names = perFile.get(r.file) ?? new Map<number, string>();
            names.set(to, h.name);
            for (const n of r.named) {
                const text = known.get(n);
                if (text !== undefined) names.set(n, text);
            }
            perFile.set(r.file, names);
        }
        data.writeUInt32LE(to >>> 0, r.at + 1);
        changed.add(r.file);
    }
    for (const i of changed) {
        const mine = [...helpers.values()].filter((h) => h.file === i);
        const words = new Map<number, string>([
            ...(perFile.get(i) ?? new Map<number, string>()),
            ...["Visible", "InNetGame", "IsAlive", "Create", "name"].map((w): [number, string] => [c(w), w]),
        ]);
        out[i] = mine.length
            ? putScripts(
                  out[i]!,
                  mine.map((h) => [c(h.name), h.body] as [number, Buffer]),
                  words,
              )
            : addNames(out[i]!, words);
    }
    return { files: out, changed, helpers: helpers.size };
}

// The rule on one level: its files with the hiding statements rewritten (applyHides) and the counts (audit). `prefix`
// names the helper scripts (`<prefix>_<n>` - unique to the level: its scripts are the level's own).
export function noHide(files: readonly LevelFile[], prefix: string): Rewritten & { audit: Audit } {
    const level = readLevel(files);
    const hides = findHides(level);
    return { ...applyHides(files, hides.rewrites, prefix, level.names), audit: audit(level, hides) };
}

// For a converter, once a level's .qb files are written (before common.resolveZFight - its rules read what the scripts
// show and hide): the rule on the level's folder, the changed files written back. Returns the report line.
export function noHideFolder(levelDir: string, name: string): string {
    const files = levelFolderFiles(path.dirname(levelDir), path.basename(levelDir));
    const r = noHide(files, `nohide_${name}`);
    for (const i of r.changed) fs.writeFileSync(path.join(levelDir, files[i]!.name), r.files[i]!);
    return auditText("proximity hiding (proxim_hide.ts)", r.audit)[0]!;
}

// --- the audit --------------------------------------------------------------------------------------------------------

export interface Audit {
    proxims: number;
    byKind: Record<NodeKind, number>;
    hiding: number; // statements that take away on a camera side what the other side shows (before)
    rewritten: number;
    kept: number; // of those, the ones left (after)
    oneWay: number; // statements that take drawn things away on a camera side that no side shows again (not a cull)
    keptWhy: string[];
    mood: Map<string, number>; // the mood statements (commands) kept on the camera sides, by command
}

// The counts for one level: proximity nodes by kind, hiding statements before, rewritten, left (after), the mood kept.
export function audit(level: LevelCode, hides: LevelHides = findHides(level)): Audit {
    const byKind: Record<NodeKind, number> = { "no camera branch": 0, "nothing hidden": 0, held: 0, swap: 0 };
    const mood = new Map<string, number>();
    const hiding = new Set<string>();
    const oneWay = new Set<string>();
    for (const n of hides.nodes) {
        byKind[n.kind] += 1;
        for (const s of n.sites) {
            if ((s.kind !== "hides" && s.kind !== "tells") || s.side === null || !s.drawn.length) continue;
            if (s.drawn.some((d) => n.paired[s.side!].has(d))) hiding.add(siteKey(s));
            else if (s.kind === "hides") oneWay.add(siteKey(s));
        }
        if (n.kind === "held" || n.kind === "swap")
            for (const m of [...n.mood.inside, ...n.mood.outside, ...n.mood.always])
                mood.set(m, (mood.get(m) ?? 0) + 1);
    }
    for (const k of hiding) oneWay.delete(k);
    const name = (v: number): string => level.names.get(v) ?? `0x${(v >>> 0).toString(16)}`;
    const rewritten = new Set(
        hides.rewrites.filter((r) => r.kind !== "create").map((r) => siteKey({ script: r.script, at: r.bodyAt })),
    );
    return {
        proxims: hides.nodes.length,
        byKind,
        hiding: hiding.size,
        rewritten: rewritten.size,
        kept: [...hiding].filter((k) => !rewritten.has(k)).length,
        oneWay: oneWay.size,
        keptWhy: hides.kept.map(
            (k) => `${name(k.site.script)}: ${name(k.site.command)} ${k.site.named.map(name).join(" ")} (${k.why})`,
        ),
        mood,
    };
}

// The audit's line for a level, and with `details` its kept statements.
export function auditText(label: string, a: Audit, details = false): string[] {
    const kinds = Object.entries(a.byKind)
        .filter(([, n]) => n)
        .map(([k, n]) => `${n} ${k}`)
        .join(", ");
    const mood = [...a.mood].map(([m, n]) => `${m} x${n}`).join(", ");
    return [
        `${label}: ${a.proxims} proximity nodes${kinds ? ` (${kinds})` : ""}; hiding ${a.hiding} -> ${a.kept} ` +
            `(${a.rewritten} rewritten); one-way ${a.oneWay}${mood ? `; mood kept: ${mood}` : ""}`,
        ...(details ? a.keptWhy.map((k) => `    kept: ${k}`) : []),
    ];
}

// A converted level's .qb files (its folder), node array first.
export function levelFolderFiles(folder: string, level: string): LevelFile[] {
    const dir = path.join(folder, level);
    return fs
        .readdirSync(dir)
        .filter((f) => /\.qb$/i.test(f))
        .sort((a, b) => a.length - b.length || (a < b ? -1 : 1))
        .map((f) => ({ name: f, data: fs.readFileSync(path.join(dir, f)) }));
}

const USAGE = "usage: proxim_hide.ts <levels folder> [<level> ...] [--details]";

export function main(argv: readonly string[] = process.argv.slice(2)): number {
    const { values, positionals } = parseCli(USAGE, {
        args: [...argv],
        options: { details: { type: "boolean", default: false } },
        allowPositionals: true,
    });
    const [folder, ...only] = positionals;
    if (folder === undefined) {
        print(USAGE);
        return 2;
    }
    const levels = only.length
        ? only
        : fs.readdirSync(folder).filter((d) => {
              const dir = path.join(folder, d);
              return fs.statSync(dir).isDirectory() && fs.readdirSync(dir).some((f) => /\.qb$/i.test(f));
          });
    const total = { hiding: 0, kept: 0, rewritten: 0 };
    for (const level of levels) {
        const a = audit(readLevel(levelFolderFiles(folder, level)));
        total.hiding += a.hiding;
        total.kept += a.kept;
        total.rewritten += a.rewritten;
        print(auditText(level, a, values.details).join("\n"));
    }
    print(`all: hiding ${total.hiding} -> ${total.kept} (${total.rewritten} rewritten)`);
    return 0;
}

if (isMain(import.meta.url)) {
    helpFromHeader(import.meta.url);
    await runMain(() => main());
}

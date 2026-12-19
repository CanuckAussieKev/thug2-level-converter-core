// NOT ORIGINAL - which of a level's sectors its scripts show and hide, and where: for z-fighting (zfight_resolve.ts
// cuts a surface away only under one that is always there when it is; zfight_raster.ts counts two alternate states
// apart).
//
// Read from the level's compiled qb files: every script statement that starts with a command naming sectors by
// `name=` (a checksum) or `prefix="..."` (a string: every sector whose name starts with it - the names from the qb's
// checksum table). Invisible / Kill / Shatter / ShatterAndDie / Die hide what they name; Visible / Create show it.
// A sector named in any other way (a script's parameter, an object command, a global list) is `unknown`: anything
// may happen to it.
//
// Where: in runs - consecutive statements of one script with the same kind of command (hide or show), broken by any
// other statement (if / else, a wait, another command). An area's culling script hides a hundred pieces in one run
// (they come and go together); alternate states are shown and hidden in different runs (if ... Visible A, Invisible
// B else Invisible A, Visible B).
//
// A game unpacked to loose files and TypeScript (thug2-decomp's tools/qbjs/unpack_game.ts) has no .qb: a script file
// is its <name>.ts - its scripts, as thug2-decomp's tools/qbjs/emit_ts.ts writes them: `yield* Kill({ name: N.X })`,
// `prefix: "..."` or a translated `prefix: tr("token")` - and <name>.json, its globals (qb_data.ts). The same statements
// are read from those (addTogglesFromTs): a statement of the .ts is a line of the .qb (but a Random's: see there).

import * as fs from "node:fs";
import * as path from "node:path";
import { checksum, Name, QbFile, type QbValue, type Statement, Struct, StructScript } from "./qb.ts";
import { dataGlobals } from "./qb_data_values.ts";

const HIDE = new Set(["Invisible", "Kill", "Shatter", "ShatterAndDie", "Die"].map(checksum));
const SHOW = new Set(["Visible", "Create"].map(checksum));
const NAME = checksum("name");
const PREFIX = checksum("prefix");

export interface Toggles {
    hides: Map<number, Set<number>>; // sector -> the runs that hide it
    shows: Map<number, Set<number>>; // sector -> the runs that show it
    unknown: Set<number>; // sectors named otherwise
    runs: number; // (runs numbered so far)
}

export function emptyToggles(): Toggles {
    return { hides: new Map(), shows: new Map(), unknown: new Set(), runs: 0 };
}

function parse(data: Uint8Array, name: string): QbFile | null {
    try {
        return new QbFile(data, name, true);
    } catch {
        try {
            return new QbFile(data, name);
        } catch {
            return null;
        }
    }
}

// Adds a qb file's statements to `into`. `sectorNames`: checksum -> name text of the scene's sectors (for prefixes;
// the file's own checksum table is used too).
export function addToggles(
    into: Toggles,
    data: Uint8Array,
    file: string,
    sectors: ReadonlySet<number>,
    sectorNames: ReadonlyMap<number, string> = new Map(),
    only?: ReadonlySet<number>,
): void {
    const q = parse(data, file);
    if (!q) return;
    const nameText = new Map<number, string>(sectorNames);
    for (const [k, v] of q.names) if (sectors.has(k) && !nameText.has(k)) nameText.set(k, v);
    const byPrefix = (prefix: string): number[] => {
        const low = prefix.toLowerCase();
        return [...nameText.entries()]
            .filter(([c, n]) => sectors.has(c) && n.toLowerCase().startsWith(low))
            .map(([c]) => c);
    };
    const add = (map: Map<number, Set<number>>, sector: number, script: number): void => {
        const set = map.get(sector);
        if (set) set.add(script);
        else map.set(sector, new Set([script]));
    };
    for (const [defined, statements] of [...q.scripts.entries()].sort((a, b) => a[0] - b[0])) {
        if (only && !only.has(defined)) continue;
        let last = 0;
        for (const line of statements) {
            const verb = line[0]?.[0] === 0x16 && line[0][1].length === 4 ? line[0][1].readUInt32LE(0) : -1;
            const map = HIDE.has(verb) ? into.hides : SHOW.has(verb) ? into.shows : null;
            const kind = map === into.hides ? 1 : map ? 2 : 0;
            if (kind === 0 || kind !== last) into.runs++;
            last = kind;
            const script = into.runs;
            for (let k = 0; k < line.length; k++) {
                const [t, payload] = line[k]!;
                if (t === 0x16 && payload.length === 4) {
                    const c = payload.readUInt32LE(0);
                    if (k === 0 || !sectors.has(c)) continue;
                    // name=X after a show / hide command; anything else is another use
                    const isName =
                        k >= 2 &&
                        line[k - 1]![0] === 0x07 &&
                        line[k - 2]![0] === 0x16 &&
                        line[k - 2]![1].readUInt32LE(0) === NAME;
                    if (map && isName) add(map, c, script);
                    else into.unknown.add(c);
                } else if ((t === 0x1b || t === 0x1c) && k >= 2 && line[k - 1]![0] === 0x07) {
                    const key = line[k - 2]!;
                    if (key[0] !== 0x16 || key[1].readUInt32LE(0) !== PREFIX) continue;
                    const text = payload.subarray(
                        0,
                        Math.max(0, payload.indexOf(0) < 0 ? payload.length : payload.indexOf(0)),
                    );
                    for (const c of byPrefix(text.toString("latin1"))) {
                        if (map) add(map, c, script);
                        else into.unknown.add(c);
                    }
                }
            }
        }
    }
    addGlobals(into, q.globals, sectors);
}

// (globals other than the node array: lists of sectors some script walks)
function addGlobals(into: Toggles, globals: readonly [Name, QbValue][], sectors: ReadonlySet<number>): void {
    let nodeArray: QbValue[] | null = null;
    for (const [, value] of globals) {
        if (!Array.isArray(value) || (nodeArray && value.length <= nodeArray.length)) continue;
        if (value.some((v) => v instanceof Struct && v.get("Name") instanceof Name)) nodeArray = value;
    }
    const walk = (v: QbValue | undefined): void => {
        if (v instanceof Name) {
            if (sectors.has(v.value)) into.unknown.add(v.value);
        } else if (Array.isArray(v)) for (const x of v) walk(x);
        else if (v instanceof Struct) for (const [, x] of v.entries) walk(x);
    };
    for (const [, value] of globals) if (value !== nodeArray) walk(value);
}

// --- a game unpacked: the .ts and its .json ---------------------------------------------------------------------------

// The TypeScript's own helpers called in a statement (emit_ts.ts: no command has their names - it calls one so as
// cmd.X).
const HELPERS = new Set(
    (
        "script call run on callOn global cmd N fn G f fbits vec pair L all params val test is select add sub mul div eq " +
        "lt gt and or at dot s repeat random random2 randomNoRepeat randomPermute randomRange randomRange2 code branch " +
        "arm reach tr scriptValue twice again"
    ).split(" "),
);

// A name as the TypeScript writes it: its text, or _0x and its checksum.
const tsName = (text: string): number =>
    /^_0x[0-9a-fA-F]{8}$/.test(text) ? Number.parseInt(text.slice(3), 16) >>> 0 : checksum(text);
// A string literal's text (emit_ts.ts: \" \\ \n \t, other bytes \xNN).
const tsString = (body: string): string =>
    body.replace(/\\(x[0-9a-fA-F]{2}|.)/g, (_, e: string) =>
        e.length === 3 ? String.fromCharCode(Number.parseInt(e.slice(1), 16)) : e === "n" ? "\n" : e === "t" ? "\t" : e,
    );

// The checksum names of a script file's TypeScript: its manifest line (`// qb-file {..., "names": [checksum, text,
// ...]}`) - a .qb's checksum table.
export function tsManifestNames(ts: string): Map<number, string> {
    const names = new Map<number, string>();
    const line = /^\/\/ qb-file (\{.*\})\s*$/m.exec(ts.slice(ts.lastIndexOf("\n// qb-file ")));
    if (!line) return names;
    try {
        const list = (JSON.parse(line[1]!) as { names?: unknown[] }).names ?? [];
        for (let i = 0; i + 1 < list.length; i += 2) names.set(Number(list[i]) >>> 0, String(list[i + 1]));
    } catch {
        // (no names)
    }
    return names;
}

// The top-level scripts of a script file's TypeScript in its statements: by name, each statement one line of text
// (a statement over several lines joined), the definition's line first (its defaults, as a .qb's first line).
export function tsScripts(ts: string): Map<number, string[]> {
    const scripts = new Map<number, string[]>();
    let current: string[] | null = null;
    let pending = "";
    let depth = 0;
    for (const raw of ts.split(/\r?\n/)) {
        if (current === null) {
            const head = /^script\("((?:[^"\\]|\\.)*)",/.exec(raw);
            if (!head) continue;
            current = [raw];
            scripts.set(tsName(JSON.parse(`"${head[1]}"`) as string), current);
            continue;
        }
        if (raw === "});" && !pending) {
            current = null;
            continue;
        }
        pending = pending ? `${pending} ${raw.trim()}` : raw.trim();
        // (a statement ends where its brackets close: (), [] - an object literal is inside its call's)
        for (const m of raw.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/[()[\]]/g))
            depth += m[0] === "(" || m[0] === "[" ? 1 : -1;
        if (depth <= 0) {
            current.push(pending);
            pending = "";
            depth = 0;
        }
    }
    return scripts;
}

// Adds a script file's TypeScript (`ts`) and its data (`data`: its .json, null when it has no globals) to `into` -
// as addToggles adds its .qb. `text`: a translated text's English ({"$tr"} / tr(): Data\lang\en.json).
export function addTogglesFromTs(
    into: Toggles,
    ts: string,
    data: string | null,
    sectors: ReadonlySet<number>,
    text: (token: string) => string | undefined = () => undefined,
    sectorNames: ReadonlyMap<number, string> = new Map(),
): void {
    const nameText = new Map<number, string>(sectorNames);
    for (const [k, v] of tsManifestNames(ts)) if (sectors.has(k) && !nameText.has(k)) nameText.set(k, v);
    const byPrefix = (prefix: string): number[] => {
        const low = prefix.toLowerCase();
        return [...nameText.entries()]
            .filter(([c, n]) => sectors.has(c) && n.toLowerCase().startsWith(low))
            .map(([c]) => c);
    };
    const add = (map: Map<number, Set<number>>, sector: number, script: number): void => {
        const set = map.get(sector);
        if (set) set.add(script);
        else map.set(sector, new Set([script]));
    };
    // (in a statement with its strings blanked: N.x, p.x / G.x / fn.x, a key, a command called, cmd.X, N["..."])
    const NAME_REF =
        /\bN\.([A-Za-z_$][\w$]*)|\b(?:p|G|fn)\.([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*)\s*:|(?:yield\* |\.)([A-Za-z_$][\w$]*)\(|\bcmd\.([A-Za-z_$][\w$]*)|\bN\[\s*\]/g;
    const PREFIX_ARG =
        /(?:^|[{,(\s])([A-Za-z_$][\w$]*|"(?:[^"\\]|\\.)*")\s*:\s*(?:L\()?(?:"((?:[^"\\]|\\.)*)"|tr\("((?:[^"\\]|\\.)*)"\))/g;
    const keyOf = (key: string) => tsName(key.startsWith('"') ? (JSON.parse(key) as string) : key);
    for (const [, statements] of [...tsScripts(ts).entries()].sort((a, b) => a[0] - b[0])) {
        let last = 0;
        // (a Random's branches - if (pickN === 0) { ... } else if (pickN === 1) { ... } else { ... }: in the .qb every
        // branch but the first starts its first line with the branch's mark, `@` - that statement isn't a command's)
        const picks: boolean[] = [];
        let branchStart = false;
        for (const [i, line] of statements.entries()) {
            const marked = branchStart;
            branchStart = false;
            const closed = i > 0 && line.startsWith("}") ? (picks.pop() ?? false) : false;
            if (i > 0 && line.endsWith("{")) {
                const pick = /\bif \(pick\d+ === \d+\) \{$/.test(line) || (closed && line.startsWith("} else"));
                picks.push(pick);
                branchStart = pick && line.startsWith("} else");
            }
            const verbMatch = i > 0 && !marked ? /^yield\* (?:cmd\.)?([A-Za-z_$][\w$]*)\(/.exec(line) : null;
            const verb = verbMatch ? tsName(verbMatch[1]!) : -1;
            const map = HIDE.has(verb) ? into.hides : SHOW.has(verb) ? into.shows : null;
            const kind = map === into.hides ? 1 : map ? 2 : 0;
            if (kind === 0 || kind !== last) into.runs++;
            last = kind;
            const script = into.runs;
            // Every name in the statement but its first (the command, or the object it runs on: `on(N.x)`), as the
            // .qb's: names as values (N.x), parameters (p.x), globals (G.x, fn.x), members' and arguments' keys, the
            // commands called; a name after `name:` in a command that shows or hides is what it shows or hides.
            const code = line.replace(/"(?:[^"\\]|\\.)*"/g, (s) => " ".repeat(s.length));
            let first = line.startsWith("yield* ") && !marked;
            for (const m of code.matchAll(NAME_REF)) {
                if (m[4] !== undefined && HELPERS.has(m[4])) continue;
                const n =
                    m[1] ??
                    m[2] ??
                    m[3] ??
                    m[4] ??
                    m[5] ??
                    (JSON.parse(line.slice(m.index + 2, m.index + m[0].length - 1)) as string);
                if (first) {
                    first = false;
                    continue;
                }
                const c = tsName(n);
                if (!sectors.has(c)) continue;
                const key = m[1] !== undefined ? /([A-Za-z_$][\w$]*)\s*:\s*$/.exec(code.slice(0, m.index)) : null;
                if (map && key && keyOf(key[1]!) === NAME) add(map, c, script);
                else into.unknown.add(c);
            }
            for (const m of line.matchAll(PREFIX_ARG)) {
                if (keyOf(m[1]!) !== PREFIX) continue;
                const prefix = m[2] !== undefined ? tsString(m[2]) : (text(tsString(m[3]!)) ?? tsString(m[3]!));
                for (const c of byPrefix(prefix)) {
                    if (map) add(map, c, script);
                    else into.unknown.add(c);
                }
            }
        }
    }
    if (data !== null) {
        try {
            addGlobals(into, dataGlobals(data, text).globals, sectors);
        } catch {
            // (a data file that doesn't read: no globals)
        }
    }
}

const subset = (a: ReadonlySet<number> | undefined, b: ReadonlySet<number> | undefined): boolean =>
    !a || [...a].every((x) => b?.has(x));

export function named(t: Toggles, sector: number): boolean {
    return t.unknown.has(sector) || t.hides.has(sector) || t.shows.has(sector);
}

// Whether sector `k` is there whenever sector `v` is: never toggled, or hidden only where v is hidden too and shown
// wherever v is shown.
export function thereWhenever(t: Toggles, k: number, v: number): boolean {
    if (k === v || !named(t, k)) return true;
    // (k toggled: unknown whether it's there wherever v is - k named in any other use, or v, which may be shown in a
    // way the runs don't record - round SHOPCAM4: THPS3's shop TVs, hidden by prefix and shown by the cassette menu)
    if (t.unknown.has(k) || t.unknown.has(v)) return false;
    if (!t.hides.has(k)) return true; // (only ever shown: always there)
    return subset(t.hides.get(k), t.hides.get(v)) && subset(t.shows.get(v), t.shows.get(k));
}

// A script file of the source game outside the level's folder: its name and its compiled bytes. `scripts`: the
// scripts of it that run in the level (levelGameScripts) - absent: all of them.
export interface ScriptFile {
    file: string;
    data: Uint8Array;
    scripts?: ReadonlySet<number>;
}

// Every name statements refer to (into `out`): checksums, and strings that are a script's name (a menu item's
// `target="..."`).
function statementReferences(lines: readonly Statement[], out: Set<number>): void {
    for (const line of lines)
        for (const [t, payload] of line) {
            if (t === 0x16 && payload.length === 4) out.add(payload.readUInt32LE(0));
            else if (t === 0x1b || t === 0x1c) {
                const end = payload.indexOf(0);
                textReference(payload.subarray(0, end < 0 ? payload.length : end).toString("latin1"), out);
            }
        }
}

// (a checksum is of ASCII text; other strings name no script)
function textReference(text: string, out: Set<number>): void {
    if (/^[\x20-\x7e]*$/.test(text)) out.add(checksum(text));
}

// Every name a script file refers to: in its scripts, the scripts its structures hold and its globals (a node array's
// TriggerScript among them).
function references(q: QbFile): Set<number> {
    const out = new Set<number>();
    const value = (v: QbValue | undefined): void => {
        if (v instanceof Name) out.add(v.value);
        else if (typeof v === "string") textReference(v, out);
        else if (Array.isArray(v)) for (const x of v) value(x);
        else if (v instanceof Struct) for (const [, x] of v.entries) value(x);
        else if (v instanceof StructScript) statementReferences(v.statements, out);
    };
    for (const lines of q.scripts.values()) statementReferences(lines, out);
    for (const [, v] of q.globals) value(v);
    return out;
}

// Which of the source game's own script files' scripts run in each of its levels (round ZFSHOP). A game script file
// holds every level's scripts: a level designer's (THPS3's alf_scripts.qb: Rio, Skater Island, Tokyo, Suburbia), the
// tutorial's (tutorials.qb `Kill prefix="C"` - every name starting with C, in the tutorial: in Los Angeles it would
// name the car wash), the front end's, the game's flow. Its show / hide statements are a level's only where its
// script runs:
// - a script some level's own scripts reach (calling it, spawning it, naming it - transitively, through the game's
//   scripts) runs in the levels that reach it;
// - a script no level reaches runs from the game's own flow (the engine, a menu: mainmenu.qb InitTVScreensVisibility)
//   in the levels its file serves - those that reach any of the file's scripts (tutorials.qb's EndCurrentTutorial,
//   a menu item's: the tutorial's) -, or, a file no level reaches (gameflow.qb), in every level.
// A file's globals are a level's where the file serves it (or every level's). `levels`: every level of the game (key: any name the
// caller uses) with its own script files; the result: per level, the game files that apply, each with its `scripts`.
export function levelGameScripts(
    gameScripts: readonly ScriptFile[],
    levels: ReadonlyMap<string, readonly ScriptFile[]>,
): Map<string, ScriptFile[]> {
    const files = gameScripts.map((g) => ({ g, q: parse(g.data, g.file) }));
    const calls = new Map<number, Set<number>>(); // a game script -> the names it refers to
    const fileOf = new Map<number, number>(); // a game script -> its file (the last that defines it, as loading would)
    for (const [i, { q }] of files.entries()) {
        if (!q) continue;
        for (const [script, lines] of q.scripts) {
            const refs = new Set<number>();
            statementReferences(lines, refs);
            calls.set(script, refs);
            fileOf.set(script, i);
        }
    }
    const reachedBy = new Map<number, Set<string>>(); // a game script -> the levels that reach it
    for (const [level, own] of levels) {
        const stack: number[] = [];
        const seen = new Set<number>();
        for (const f of own) {
            const q = parse(f.data, f.file);
            if (!q) continue;
            for (const r of references(q)) {
                if (calls.has(r) && !seen.has(r)) {
                    seen.add(r);
                    stack.push(r);
                }
            }
        }
        while (stack.length) {
            for (const r of calls.get(stack.pop()!)!) {
                if (calls.has(r) && !seen.has(r)) {
                    seen.add(r);
                    stack.push(r);
                }
            }
        }
        for (const s of seen) {
            const set = reachedBy.get(s);
            if (set) set.add(level);
            else reachedBy.set(s, new Set([level]));
        }
    }
    const serves = files.map(() => new Set<string>()); // a file -> the levels that reach any of its scripts
    for (const [s, lv] of reachedBy) for (const l of lv) serves[fileOf.get(s)!]!.add(l);
    const out = new Map<string, ScriptFile[]>();
    for (const level of levels.keys()) {
        const list: ScriptFile[] = [];
        for (const [i, { g, q }] of files.entries()) {
            if (!q) continue;
            const fileWide = serves[i]!.size === 0 || serves[i]!.has(level);
            const scripts = new Set<number>();
            for (const s of q.scripts.keys()) {
                if (fileOf.get(s) !== i) continue;
                const lv = reachedBy.get(s);
                if (lv ? lv.has(level) : fileWide) scripts.add(s);
            }
            if (scripts.size || (fileWide && q.globals.length)) list.push({ file: g.file, data: g.data, scripts });
        }
        out.set(level, list);
    }
    return out;
}

// Every qb file in a level's folder (<level>.qb and any other: THUG1's <level>_thugpro.qb) - in a game unpacked, every
// script file's .ts (one with a qb-file manifest) and its .json. `text`: a translated text's English (default: the
// game's Data\lang\en.json, two folders above the levels folder - <game>\thug2-decomp-<port>\levels).
// `gameScripts`: the source game's own script files (its Data\Scripts) - a level's sectors are shown and hidden by them
// too, not only by the level's .qb (round SHOPCAM4: THPS3's front end shows its skate shop's TV pictures by the cassette
// menu's TVImageName / LockedTVImageName, mainmenu.qb; without them the shop's locked-level TV screens - one surface in
// one material, shown one at a time - were taken as always there, and all but three cut away as copies).
const CAREER_QB = /_career\.qb$/i;

export function levelToggles(
    dir: string,
    scene: { sectors: { checksum: number }[] },
    text: (token: string) => string | undefined = englishText(path.join(dir, "..", "..", "..")),
    gameScripts: readonly ScriptFile[] = [],
): Toggles {
    const out = emptyToggles();
    const sectors = new Set(scene.sectors.map((s) => s.checksum));
    const files = fs.readdirSync(dir).sort();
    // (round T1STORY: not a ported career's own <level>_career.qb - only the career loads it, and the scene it decides is
    // every mode's: free skate's and net games' files stay those of a conversion without the career. THUG1's stage
    // scripts, brought into it, show and hide Florida's sectors)
    const qb = files.filter((x) => x.toLowerCase().endsWith(".qb") && !CAREER_QB.test(x));
    const ts = qb.length
        ? []
        : files
              .filter((x) => x.toLowerCase().endsWith(".ts"))
              .map((f) => ({ f, text: fs.readFileSync(path.join(dir, f), "utf8") }))
              .filter((x) => x.text.includes("\n// qb-file {"));
    // (the game's files name the level's sectors by prefix too - `Invisible prefix="ss_go_TV_"`: matched against the
    // level's own names of its sectors, which the game's files needn't hold)
    if (gameScripts.length) {
        const levelNames = new Map<number, string>();
        for (const f of qb) {
            const q = parse(fs.readFileSync(path.join(dir, f)), f);
            for (const [k, v] of q?.names ?? []) if (sectors.has(k)) levelNames.set(k, v);
        }
        for (const x of ts) for (const [k, v] of tsManifestNames(x.text)) if (sectors.has(k)) levelNames.set(k, v);
        for (const g of gameScripts) addToggles(out, g.data, g.file, sectors, levelNames, g.scripts);
    }
    for (const f of qb) addToggles(out, fs.readFileSync(path.join(dir, f)), f, sectors);
    if (qb.length) return out;
    for (const { f, text: source } of ts) {
        const json = files.find((x) => x.toLowerCase() === `${f.slice(0, -3)}.json`.toLowerCase());
        addTogglesFromTs(out, source, json ? fs.readFileSync(path.join(dir, json), "utf8") : null, sectors, text);
    }
    return out;
}

// The translated texts' English: <game>\Data\lang\en.json (a game unpacked - thug2-decomp's tools/qbjs/localize.ts).
export function englishText(game: string): (token: string) => string | undefined {
    let table: Record<string, string> | null = null;
    return (token) => {
        if (table === null) {
            try {
                table = JSON.parse(fs.readFileSync(path.join(game, "Data", "lang", "en.json"), "utf8")) as Record<
                    string,
                    string
                >;
            } catch {
                table = {};
            }
        }
        return table[token];
    };
}

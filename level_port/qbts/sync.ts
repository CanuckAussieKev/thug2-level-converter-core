// NOT ORIGINAL - a game folder's scripts brought into step: each .qb and its TypeScript (<name>.ts, and <name>.json -
// its globals and trigger data) are the same script file, and whichever was changed last is the one the other is made
// from. Every tool that writes or edits a script runs this (the decomp's unpack_game.ts, the converters, the content
// pipeline, the level editor's import), so the two never drift apart; [features] ts_scripts= only picks which one the
// game runs.
//
// For each .qb / .ts pair under the folders given (a game's Data and its overlays, or one overlay):
//   - neither changed since the .ts was made: nothing;
//   - the .qb changed (its bytes' hash isn't the manifest's `qb`): the .ts and .json made again from it;
//   - the .ts or .json edited (their hash isn't the manifest's `made`): the .qb compiled from them (compile_qb.ts),
//     then the .ts and .json made again from that .qb (the generated form, every record up to date);
//   - both changed: an error naming the file - nothing written for it;
//   - a .qb with no .ts: its .ts made; a .ts with no .qb: the .qb compiled;
//   - a .ts (or .json) using a token with no text in Data\lang (the tables made again without it since - an unpack
//     redone after an overlay was made): made again from its .qb, its text new tokens; edited too: an error.
// A Data script's language copies (<name>.qb.fr / .de: game_files.ts languageCopy - what the French / German archive
// had) are made from the .ts and the language's table (Data\lang\<language>.json) whenever the pair changes, so the
// QB interpreter reads the same text in each language as TypeScript does; one edited by hand is an error (its edit
// has nowhere to go). A cutscene's script file is inside its .cut (<checksum of its name>.ts at its folder's root):
// made again when the .cut changes; its .ts edited is compiled back into the .cut (game_files.ts withCutsceneScript).
//
// The text: a script's strings a player may read are tokens - tr("<token>") - with each language's text in Data\lang
// (localize.ts); a file made again keeps the tokens its earlier .ts had for each text, and new text gets a new token
// in en.json. The trigger data (trigger_data.ts) is made against every version of the game's files (game_files.ts
// qbVersions) - read only when some file is made.
//
//   node level_port/qbts/sync.ts --game <folder> [--folder <overlay>]... [--patch <game name>=<bps>]... [--localise]
//                                [--dry-run]
// --folder: only those script folders (Data, thug2-decomp-<id>; default all); --patch: a binary patch the game applies
// to a file as it loads it (PartyMod's keyboard.qb); --localise: tokens for the text even when the game has no
// Data\lang\en.json yet (an unpack); --dry-run: what would be done, nothing written. Exit code 1 on any error.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isMain } from "../../lib/cli.ts";
import { isUnpacked } from "../archive_files.ts";
import { addTriggers, type QbDataValue, readQbData } from "../qb_data.ts";
import { compileQb, MANIFEST_LINE, type Manifest, trailingRecord } from "./compile_qb.ts";
import { fileHash } from "./file_hash.ts";
import {
    COPY_LANGUAGES,
    careerSourceScripts,
    cutsceneLabel,
    cutsceneScript,
    folderScripts,
    gameName,
    gameRoot,
    gameTriggerData,
    languageCopy,
    type ScriptPatches,
    scriptBytes,
    scriptFolders,
    walkFiles,
    withCutsceneScript,
} from "./game_files.ts";
import type { ModuleIR } from "./ir.ts";
import { Localizer, notLocalised, stringLiterals, type TextTables } from "./localize.ts";
import { type Translation, translateQb } from "./qb_to_ts.ts";
import { readIR } from "./reader.ts";
import { TextTokens, type TriggerData, textKey, triggersValue } from "./trigger_data.ts";
import { readTs } from "./ts_to_ir.ts";

// --- the manifest's records of what the .ts was made from -------------------------------------------------------------

// Where the manifest line starts (the end when there is none).
function manifestStart(ts: string): number {
    const at = ts.lastIndexOf(`\n${MANIFEST_LINE}{`);
    return at >= 0 ? at + 1 : ts.startsWith(`${MANIFEST_LINE}{`) ? 0 : ts.length;
}

// A hash of a .ts (above its manifest line) and its .json as they are: the manifest's `made`.
export function madeHash(ts: string, json: string | null): string {
    return createHash("sha1")
        .update(ts.slice(0, manifestStart(ts)))
        .update("\0")
        .update(json ?? "")
        .digest("hex")
        .slice(0, 16);
}

// The .ts with its manifest's fields set (`fields`; undefined: removed).
export function withManifest(ts: string, fields: Partial<Manifest>): string {
    const at = manifestStart(ts);
    const manifest: Manifest = { ...(trailingRecord<Manifest>(ts, MANIFEST_LINE) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
        if (value === undefined) delete (manifest as Record<string, unknown>)[key];
        else (manifest as Record<string, unknown>)[key] = value;
    }
    const end = ts.indexOf("\n", at);
    return `${ts.slice(0, at)}${MANIFEST_LINE}${JSON.stringify(manifest)}\n${end >= 0 ? ts.slice(end + 1) : ""}`;
}

// --- the text tables ---------------------------------------------------------------------------------------------------

export const langFolder = (root: string): string => join(root, "Data", "lang");

// The game's text tables (Data\lang\<language>.json), English's first; none when there are none.
export function readTables(root: string): TextTables {
    const folder = langFolder(root);
    const tables: TextTables = {};
    if (!existsSync(join(folder, "en.json"))) return tables;
    tables.en = JSON.parse(readFileSync(join(folder, "en.json"), "utf8")) as Record<string, string>;
    for (const name of readdirSync(folder).sort()) {
        const m = /^([a-z]{2})\.json$/i.exec(name);
        if (!m || m[1]!.toLowerCase() === "en") continue;
        tables[m[1]!.toLowerCase()] = JSON.parse(readFileSync(join(folder, name), "utf8")) as Record<string, string>;
    }
    return tables;
}

// A language's text for a token (English's where the language has none).
const textIn = (tables: TextTables, language: string) => (token: string) =>
    tables[language]?.[token] ?? tables.en?.[token];

// What the sync last saw of the tables (Data\lang\synced.json - not a language's table, whose names are <xx>.json):
// each language's tokens with a hash of their text. A token whose text is different now was edited by hand since: the
// script files using it are made again with the new text (the .qb from the .ts for English, each language copy).
export const TABLES_SEEN = "synced.json";
type TablesSeen = { format: "tables-seen 1"; tables: Record<string, Record<string, string>> };
const seenOf = (tables: TextTables): TablesSeen => ({
    format: "tables-seen 1",
    tables: Object.fromEntries(
        Object.entries(tables).map(([language, table]) => [
            language,
            Object.fromEntries(Object.entries(table ?? {}).map(([t, text]) => [t, fileHash(Buffer.from(text))])),
        ]),
    ),
});
// The tokens edited since the tables were seen, per language (a language whose text falls back to English's: English's
// edits too); nothing when the sync never saw them.
function editedTokens(root: string, tables: TextTables): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const file = join(langFolder(root), TABLES_SEEN);
    if (!existsSync(file)) return out;
    const before = (JSON.parse(readFileSync(file, "utf8")) as TablesSeen).tables;
    const now = seenOf(tables).tables;
    for (const language of new Set([...Object.keys(before), ...Object.keys(now)])) {
        const was = before[language] ?? {};
        const is = now[language] ?? {};
        const edited = new Set([...Object.keys(was)].filter((t) => is[t] !== undefined && is[t] !== was[t]));
        if (edited.size) out.set(language, edited);
    }
    const en = out.get("en");
    if (en) for (const language of Object.keys(now)) out.set(language, new Set([...(out.get(language) ?? []), ...en]));
    return out;
}

// --- one file's TypeScript -----------------------------------------------------------------------------------------------

export type ScriptTranslation = Translation & { triggers: [number, QbDataValue][] };

// A .qb's TypeScript and data with its scripts' trigger data declared (the .json gets them later - addTriggers - once
// every file's text has its tokens): translateQb with trigger_data.ts's declarations. `source`: its name in the runtime
// ("Data\\levels\\bo\\bo_scripts.qb", lower case - as qbVersions names them), `name` its game path; `read` the bytes on
// disk (patched here if the game patches the file). Null when it doesn't translate.
export function translateScript(
    source: string,
    name: string,
    read: Buffer,
    triggers: TriggerData,
    options: { check?: boolean; localize?: (ir: ModuleIR) => void; patches?: ScriptPatches } = {},
): ScriptTranslation | null {
    const bytes = scriptBytes(name, read, options.patches);
    try {
        const declared = triggersValue(triggers.declarations({ bytes, ir: readIR(bytes, source) }));
        const made = translateQb(bytes, source, {
            ...(options.localize ? { localize: options.localize } : {}),
            check: options.check === true,
            data: basename(name).replace(/\.qb$/i, ".json"),
            triggers: declared,
        });
        return { ...made, identical: made.identical || options.check === true, triggers: declared };
    } catch {
        return null;
    }
}

// The tokens a module's strings have (its .ts's tr() and its .json's $tr - each language-table token by its text), by
// TextTokens' key: a file made again gives the same text the same token.
function tokensOf(ts: string, json: string | null, file: string, text: (t: string) => string | undefined) {
    const out = new Map<string, string>();
    const visit = (node: unknown): void => {
        if (Array.isArray(node)) node.forEach(visit);
        else if (node && typeof node === "object") {
            const x = node as { type?: number; bytes?: number[]; token?: string };
            if ((x.type === 3 || x.type === 4) && Array.isArray(x.bytes) && typeof x.token === "string")
                out.set(textKey(x.type, x.bytes), x.token);
            else Object.values(node).forEach(visit);
        }
    };
    try {
        visit(readTs(ts, file, text).definitions);
    } catch {
        // (a .ts the compiler refuses: no tokens from it)
    }
    if (json)
        try {
            const data = readQbData(json, text);
            visit(data.globals);
            visit(data.triggers);
        } catch {
            // (as above)
        }
    return out;
}

// The tokens a .ts and its .json use that have no text in the tables (`text`: English's): a file made against tables
// that were made again without its tokens since (an unpack redone after an overlay's files were made - --refresh, or
// --restore and an unpack - makes Data\lang from the game's own files; the overlay's, in step with their .qb, kept
// their tokens). Read with every token's text known, so that a .ts reads whatever its tokens are - only when a quick
// look at the text (tr("...") / {"$tr": "..."}, as the emitters write them) finds a token the tables lack.
function untextedTokens(ts: string, json: string | null, file: string, text: (t: string) => string | undefined) {
    // (a token written with an escape reads as missing here: the exact read below decides)
    const written = (s: string, pattern: RegExp) => [...s.matchAll(pattern)].map((m) => m[1]!);
    const candidates = [
        ...written(ts, /\btr\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g),
        ...(json ? written(json, /"\$tr"\s*:\s*"((?:[^"\\]|\\.)*)"/g) : []),
    ];
    if (candidates.every((t) => text(t) !== undefined)) return [];
    const used = new Set<string>();
    const visit = (node: unknown): void => {
        if (Array.isArray(node)) node.forEach(visit);
        else if (node && typeof node === "object") {
            const token = (node as { token?: unknown }).token;
            if (typeof token === "string") used.add(token);
            Object.values(node).forEach(visit);
        }
    };
    const any = () => "";
    try {
        visit(readTs(ts, file, any).definitions);
    } catch {
        // (a .ts the compiler refuses: its error is the compile's)
    }
    if (json)
        try {
            const data = readQbData(json, any);
            visit(data.globals);
            visit(data.triggers);
        } catch {
            // (as above)
        }
    return [...used].filter((t) => text(t) === undefined).sort();
}

// --- the sync ----------------------------------------------------------------------------------------------------------

export type SyncOptions = {
    folders?: string[]; // the script folders to bring into step (their names: "Data", "thug2-decomp-thps3"); default all
    patches?: ScriptPatches;
    triggers?: TriggerData; // (the trigger data to make files with - an unpack's, read from the game as installed)
    localise?: boolean; // tokens for the text (default: when the game has Data\lang\en.json)
    dryRun?: boolean;
};

export type SyncReport = {
    made: string[]; // files written that weren't there (paths in the game root)
    changed: string[]; // files written over
    removed: string[]; // files removed (a .json a file no longer needs)
    dirs: string[]; // folders made for them
    translated: string[]; // .ts made from their .qb (the .qb's path)
    compiled: string[]; // .qb compiled from their .ts (the .ts's path)
    retexted: string[]; // .qb / language copies made again for a token's text edited in Data\lang (the .ts's path)
    untexted: string[]; // .ts made again from their .qb: tokens with no text in Data\lang (the .ts's path; also in translated)
    sealed: string[]; // manifests given the records sync reads (made by an older tool), nothing else changed
    unchanged: number;
    errors: string[];
    failed: string[]; // .qb that don't translate (no .ts)
    different: string[]; // .ts that don't compile back to their .qb's bytes (a fault of the compiler)
    leftOut: string[]; // localize.ts's: a language's version not the same code as English's
    triggers?: TriggerData; // (the trigger data used, when a file was made)
};

type Unit = {
    folder: string; // its script folder ("Data", an overlay)
    name: string; // its game name ("scripts\\game\\levels.qb"; a cutscene's "<checksum>.qb")
    qb: string; // the .qb's path (a cutscene's: where it would be)
    ts: string;
    json: string;
    cut?: string; // a cutscene's .cut
};

type Pending = {
    unit: Unit;
    made: ScriptTranslation;
    disk: Buffer; // the .qb's bytes (written when `write`)
    write: boolean;
    previous: Map<string, string>;
    own: Map<string, string>;
    // the language copies: made from the .ts (regenerate) or kept as they are (the unpack's, the source of the text)
    copies: { language: string; regenerate: boolean }[];
    cutscene?: string;
};

const withoutExtension = (path: string) => path.replace(/\.[^.\\/]+$/, "");

// The pairs of the script folders: every .qb (folderScripts) and every .ts beside none, and the cutscenes' scripts.
function unitsOf(root: string, folder: string): Unit[] {
    const base = join(root, folder);
    const units = new Map<string, Unit>();
    const unit = (path: string): Unit => ({
        folder,
        name: gameName(base, `${withoutExtension(path)}.qb`),
        qb: `${withoutExtension(path)}.qb`,
        ts: `${withoutExtension(path)}.ts`,
        json: `${withoutExtension(path)}.json`,
    });
    const scripts = folderScripts(root, folder);
    for (const qb of scripts) units.set(withoutExtension(qb).toLowerCase(), unit(qb));
    // (the cutscenes' script files, at the folder's root: the first .cut of a name has it)
    const cutscenes = new Set<string>();
    for (const cut of walkFiles(join(base, "cutscenes"))) {
        if (!/\.cut\.xbx$/i.test(cut)) continue;
        const label = cutsceneLabel(basename(cut).replace(/\.cut\.xbx$/i, ""))
            .toString(16)
            .padStart(8, "0");
        const key = join(base, label).toLowerCase();
        if (cutscenes.has(key) || units.has(key) || cutsceneScript(readFileSync(cut)) === null) continue;
        cutscenes.add(key);
        units.set(key, { ...unit(join(base, `${label}.qb`)), cut });
    }
    // (a .ts with no .qb: compiled - but in Data\pre's folders and a converter's staged source scripts, which aren't
    // the game's)
    const pre = `${join(root, "Data", "pre").toLowerCase()}${sep}`;
    const sources = careerSourceScripts(base);
    for (const ts of walkFiles(base)) {
        const lower = ts.toLowerCase();
        if (!lower.endsWith(".ts") || lower.startsWith(pre) || sources.some((s) => lower.startsWith(s))) continue;
        const key = withoutExtension(ts).toLowerCase();
        if (!units.has(key)) units.set(key, unit(ts));
    }
    return [...units.values()].sort((a, b) => (a.qb.toLowerCase() < b.qb.toLowerCase() ? -1 : 1));
}

export function syncScripts(game: string, options: SyncOptions = {}): SyncReport {
    const root = gameRoot(game);
    const patches = options.patches ?? {};
    const all = scriptFolders(root);
    const folders = (options.folders ?? all).map((f) => {
        const found = all.find((a) => a.toLowerCase() === f.toLowerCase());
        if (!found) throw Error(`${f}: not a script folder of ${root} (${all.join(", ")})`);
        return found;
    });
    const tables = readTables(root);
    const localise = options.localise ?? tables.en !== undefined;
    const localizer = Localizer.fromTables(tables);
    const tokensBefore = Object.keys(localizer.tables.en ?? {}).length;
    const edits = editedTokens(root, tables);
    const en = (t: string) => localizer.tables.en?.[t];
    const report: SyncReport = {
        made: [],
        changed: [],
        removed: [],
        dirs: [],
        translated: [],
        compiled: [],
        retexted: [],
        untexted: [],
        sealed: [],
        unchanged: 0,
        errors: [],
        failed: [],
        different: [],
        leftOut: [],
    };
    const rel = (path: string) => relative(root, path);
    const write = (path: string, data: string | Buffer) => {
        const there = existsSync(path);
        if (there && readFileSync(path).equals(Buffer.from(data))) return;
        (there ? report.changed : report.made).push(rel(path));
        if (options.dryRun) return;
        for (let dir = dirname(path); !existsSync(dir); dir = dirname(dir)) report.dirs.push(rel(dir));
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, data);
    };
    const remove = (path: string) => {
        if (!existsSync(path)) return;
        report.removed.push(rel(path));
        if (!options.dryRun) rmSync(path);
    };
    let triggers = options.triggers;
    const triggerData = () => {
        triggers ??= gameTriggerData(root, patches);
        report.triggers = triggers;
        return triggers;
    };
    const tokens = new TextTokens();
    const isBoot = (u: Unit) => u.folder === "Data" && !u.name.startsWith("levels\\") && !u.cut;
    // Whether a file's text becomes tokens: not the translators' tables, not Anteara Mod's (English only), not a
    // cutscene's.
    const localised = (u: Unit) =>
        localise &&
        !u.cut &&
        !notLocalised(u.name) &&
        !(u.folder.toLowerCase() === "thug2-decomp-data" && u.name.startsWith("anteara\\"));
    const qbBytes = (u: Unit): Buffer | null =>
        u.cut ? cutsceneScript(readFileSync(u.cut)) : existsSync(u.qb) ? readFileSync(u.qb) : null;
    const copiesOf = (u: Unit, m: Manifest | null) =>
        u.folder !== "Data" || u.cut
            ? []
            : COPY_LANGUAGES.filter((l) => existsSync(languageCopy(u.qb, l)) || m?.langs?.[l] !== undefined);

    // One file made from `disk` (its .qb's bytes): `languages` - its language copies' text paired with it (only when
    // its .ts is made the first time: the copies are the archives' then; afterwards they are made from the .ts);
    // `previous` - the tokens its earlier .ts had.
    const make = (u: Unit, disk: Buffer, previous: Map<string, string>, pairWithCopies: boolean) => {
        const source = `${u.folder}\\${u.name}`;
        const languages: Record<string, ModuleIR> = {};
        if (pairWithCopies)
            for (const l of copiesOf(u, null)) {
                const copy = languageCopy(u.qb, l);
                if (existsSync(copy)) languages[l] = readIR(scriptBytes(u.name, readFileSync(copy), patches), source);
            }
        const localize = (ir: ModuleIR) => {
            for (const { literal } of stringLiterals(ir)) {
                const token = previous.get(textKey(literal.type, literal.bytes));
                if (token !== undefined && en(token) === String.fromCharCode(...literal.bytes)) literal.token = token;
            }
            const patched = scriptBytes(u.name, disk, patches) !== disk;
            localizer.localize(source, ir, languages, patched ? readIR(disk, source) : undefined);
        };
        return translateScript(source, u.name, disk, triggerData(), {
            patches,
            ...(localised(u) ? { localize } : {}),
        });
    };

    const pending: Pending[] = [];
    const translatedNow = new Set<string>();
    for (const folder of folders)
        for (const u of unitsOf(root, folder)) {
            try {
                const disk = qbBytes(u);
                const tsThere = existsSync(u.ts);
                const ts = tsThere ? readFileSync(u.ts, "utf8") : null;
                const json = existsSync(u.json) ? readFileSync(u.json, "utf8") : null;
                const m = ts === null ? null : trailingRecord<Manifest>(ts, MANIFEST_LINE);
                if (disk === null && ts === null) continue;
                // (a language copy edited by hand: nowhere for its edit to go)
                const copies = copiesOf(u, m);
                const edited = copies.filter((l) => {
                    const copy = languageCopy(u.qb, l);
                    const recorded = m?.langs?.[l];
                    return recorded !== undefined && existsSync(copy) && fileHash(readFileSync(copy)) !== recorded;
                });
                if (edited.length) {
                    report.errors.push(
                        `${rel(languageCopy(u.qb, edited[0]!))}: edited since it was made from ${rel(u.ts)} - edit ` +
                            `the .ts (or the .qb) and Data\\lang\\${edited[0]}.json instead; remove it to have it made again`,
                    );
                    continue;
                }
                if (ts === null) {
                    // a .qb with no .ts: made
                    const made = make(u, disk!, new Map(), true);
                    if (!made) {
                        report.failed.push(rel(u.cut ?? u.qb));
                        continue;
                    }
                    translatedNow.add(u.ts.toLowerCase());
                    report.translated.push(rel(u.cut ?? u.qb));
                    pending.push({
                        unit: u,
                        made,
                        disk: disk!,
                        write: false,
                        previous: new Map(),
                        own: new Map(),
                        copies: copies.map((language) => ({ language, regenerate: false })),
                    });
                    continue;
                }
                if (m === null && disk !== null) {
                    report.errors.push(`${rel(u.ts)}: no manifest (// qb-file {...}) - not made from ${rel(u.qb)}`);
                    continue;
                }
                const qbChanged =
                    disk !== null &&
                    (m?.qb !== undefined
                        ? fileHash(disk) !== m.qb
                        : fileHash(scriptBytes(u.name, disk, patches)) !== m?.from);
                const tsEdited = disk === null || (m?.made !== undefined && madeHash(ts, json) !== m.made);
                const previous = tokensOf(ts, json, u.ts, en);
                // (tokens with no text in the tables: the file is in step only with text for every token it uses - its
                // .qb, the text itself, makes it again with tokens the tables have; an edited one can't be)
                const untexted = localizer.tables.en !== undefined ? untextedTokens(ts, json, u.ts, en) : [];
                if (untexted.length && tsEdited) {
                    report.errors.push(
                        `${rel(u.ts)}: no text in Data\\lang\\en.json for ${untexted.slice(0, 5).join(", ")}` +
                            `${untexted.length > 5 ? ` (+${untexted.length - 5})` : ""} - give the tokens text there, ` +
                            "or put the .ts back as it was (or remove it) to make it from the .qb",
                    );
                    continue;
                }
                if (untexted.length) report.untexted.push(rel(u.ts));
                if (qbChanged && tsEdited) {
                    report.errors.push(
                        `${rel(u.ts)}: both it (or its .json) and ${rel(u.cut ?? u.qb)} changed since the .ts was ` +
                            "made - keep one: put the other back as it was (or remove the .ts to make it from the .qb)",
                    );
                    continue;
                }
                if (tsEdited) {
                    // (a cutscene's: compiled into its .cut - withCutsceneScript - when the pending files are written)
                    const qb = compileQb(ts, json, { file: u.ts, text: en });
                    const made = make(u, qb, previous, false);
                    if (!made) {
                        report.errors.push(`${rel(u.ts)}: compiled, but its .qb doesn't translate back`);
                        continue;
                    }
                    translatedNow.add(u.ts.toLowerCase());
                    report.compiled.push(rel(u.ts));
                    pending.push({
                        unit: u,
                        made,
                        disk: qb,
                        write: true,
                        previous,
                        own: new Map(),
                        copies: copies.map((language) => ({ language, regenerate: true })),
                    });
                    continue;
                }
                if (qbChanged || untexted.length) {
                    const made = make(u, disk!, previous, false);
                    if (!made) {
                        report.failed.push(rel(u.cut ?? u.qb));
                        continue;
                    }
                    translatedNow.add(u.ts.toLowerCase());
                    report.translated.push(rel(u.cut ?? u.qb));
                    pending.push({
                        unit: u,
                        made,
                        disk: disk!,
                        write: false,
                        previous,
                        own: new Map(),
                        copies: copies.map((language) => ({ language, regenerate: true })),
                    });
                    continue;
                }
                // neither changed: a token's text edited in Data\lang - the .qb (English's) and the language copies
                // that use it made again from the .ts with the tables as they are now
                let onDisk = disk!;
                const regenerate = new Set<string>();
                if (edits.size && !u.cut) {
                    const used = new Set(tokensOf(ts, json, u.ts, en).values());
                    const uses = (language: string) => [...(edits.get(language) ?? [])].some((t) => used.has(t));
                    if (uses("en")) {
                        onDisk = compileQb(ts, json, { file: u.ts, text: en });
                        write(u.qb, onDisk);
                    }
                    for (const l of copies) if (uses(l)) regenerate.add(l);
                    if (uses("en") || regenerate.size) report.retexted.push(rel(u.ts));
                }
                // a language copy gone is made again; a manifest of an older tool given its records
                const missing = copies.filter((l) => regenerate.has(l) || !existsSync(languageCopy(u.qb, l)));
                const langs: Record<string, string> = {};
                for (const l of copies)
                    if (!missing.includes(l)) langs[l] = m?.langs?.[l] ?? fileHash(readFileSync(languageCopy(u.qb, l)));
                for (const l of missing) {
                    const bytes = compileQb(ts, json, { file: u.ts, text: textIn(localizer.tables, l) });
                    write(languageCopy(u.qb, l), bytes);
                    langs[l] = fileHash(bytes);
                }
                const fields: Partial<Manifest> = {
                    qb: fileHash(onDisk),
                    made: madeHash(ts, json),
                    ...(copies.length ? { langs } : {}),
                    ...(u.cut ? { cutscene: rel(u.cut) } : {}),
                };
                const sealed = withManifest(ts, fields);
                if (sealed !== ts) {
                    write(u.ts, sealed);
                    report.sealed.push(rel(u.ts));
                } else report.unchanged++;
            } catch (e) {
                report.errors.push(`${rel(u.ts)}: ${(e as Error).message}`);
            }
        }

    // The files made: their text's tokens known (a boot file's offered to every file), then each one's trigger data
    // given them and written with its .qb, its language copies and its manifest's records.
    for (const p of pending) p.own = tokens.of(p.made.ir, isBoot(p.unit));
    if (pending.some((p) => p.made.triggers.length)) {
        // (the boot files not made now: their tokens from their .ts and .json)
        for (const u of unitsOf(root, "Data")) {
            if (!isBoot(u) || translatedNow.has(u.ts.toLowerCase()) || !existsSync(u.ts)) continue;
            const ts = readFileSync(u.ts, "utf8");
            const json = existsSync(u.json) ? readFileSync(u.json, "utf8") : null;
            const own = tokensOf(ts, json, u.ts, en);
            const ir = {
                definitions: [...own].map(([key, token]) => {
                    const [type, bytes] = key.split(":");
                    return {
                        type: Number(type),
                        bytes: bytes ? bytes.split(",").map(Number) : [],
                        token,
                    };
                }),
            } as unknown as ModuleIR;
            tokens.of(ir, true);
        }
    }
    for (const p of pending) {
        const u = p.unit;
        try {
            let json = p.made.json;
            if (p.made.triggers.length && json !== null)
                json = addTriggers(
                    json,
                    tokens.tokenized(p.made.triggers, new Map([...p.previous, ...p.own])),
                    (n) => p.made.ir.names?.[n] ?? triggerData().nameText(n),
                );
            if (!p.made.identical) report.different.push(rel(u.ts));
            const langs: Record<string, string> = {};
            for (const { language, regenerate } of p.copies) {
                const copy = languageCopy(u.qb, language);
                if (regenerate) {
                    const bytes = compileQb(p.made.ts, json, { file: u.ts, text: textIn(localizer.tables, language) });
                    write(copy, bytes);
                    langs[language] = fileHash(bytes);
                } else langs[language] = fileHash(readFileSync(copy));
            }
            const ts = withManifest(p.made.ts, {
                qb: fileHash(p.disk),
                made: madeHash(p.made.ts, json),
                ...(p.copies.length ? { langs } : {}),
                ...(u.cut ? { cutscene: rel(u.cut) } : {}),
            });
            if (p.write) write(u.cut ?? u.qb, u.cut ? withCutsceneScript(readFileSync(u.cut), p.disk) : p.disk);
            write(u.ts, ts);
            if (json !== null) write(u.json, json);
            else remove(u.json);
        } catch (e) {
            report.errors.push(`${rel(u.ts)}: ${(e as Error).message}`);
        }
    }
    // The text tables, when there are new tokens (an unpack's: all of them)
    report.leftOut = [...localizer.leftOut];
    const tokensAfter = Object.keys(localizer.tables.en ?? {}).length;
    if (tokensAfter > tokensBefore)
        for (const language of Object.keys(localizer.tables))
            write(join(langFolder(root), `${language}.json`), localizer.json(language));
    // (what the tables are now, for the next sync to see their hand edits - only where there are tables, and only once
    // every file is in step with them: every script folder synced, without an error)
    const everyFolder = all.every((f) => folders.includes(f));
    if (localizer.tables.en !== undefined && everyFolder && !report.errors.length)
        write(join(langFolder(root), TABLES_SEEN), `${JSON.stringify(seenOf(localizer.tables))}\n`);
    return report;
}

// A sync's report as the lines a tool prints: each file made, compiled or failed, each error, then the counts.
export function reportLines(report: SyncReport, dryRun = false): string[] {
    return [
        ...report.translated.map((f) => `made from its .qb: ${f}`),
        ...report.compiled.map((f) => `compiled into its .qb: ${f}`),
        ...report.failed.map((f) => `ERROR - doesn't translate: ${f}`),
        ...report.different.map((f) => `WARNING - its .ts doesn't compile back to its .qb's bytes: ${f}`),
        ...report.errors.map((e) => `ERROR - ${e}`),
        ...report.retexted.map((f) => `made again for its text (Data\\lang): ${f}`),
        ...report.untexted.map((f) => `made again: tokens with no text in Data\\lang: ${f}`),
        `${dryRun ? "would be: " : ""}${report.translated.length} made from their .qb, ` +
            `${report.compiled.length} compiled from their .ts, ${report.retexted.length} made again for their text, ` +
            `${report.sealed.length} manifests brought up to date, ` +
            `${report.unchanged} unchanged; ${report.made.length} files made, ${report.changed.length} written over, ` +
            `${report.errors.length + report.failed.length} errors`,
    ];
}

// What a tool that wrote script files into a game runs after writing (a converter's staging folder - staging.ts
// finish -, the content pipeline's data overlay, Anteara Mod's, the level editor's import, the retail export's Data):
// when `folder` is one of an unpacked game's script folders (the game root itself: its Data), the folder's .qb / .ts
// pairs brought into step (syncScripts over it alone), so both script engines read the same scripts. A packed game,
// or a folder outside a game: nothing (null). Errors set the process's exit code to 1.
export function syncWritten(folder: string, options: Omit<SyncOptions, "folders"> = {}): SyncReport | null {
    const at = resolve(folder);
    const inData = existsSync(join(at, "Data", "scripts"));
    const game = inData ? at : dirname(at);
    if (!existsSync(join(game, "Data", "scripts")) || !isUnpacked(game)) return null;
    const name = inData ? "Data" : basename(at);
    if (!scriptFolders(game).some((f) => f.toLowerCase() === name.toLowerCase())) return null;
    const report = syncScripts(game, { ...options, folders: [name] });
    if (report.errors.length || report.failed.length) process.exitCode = 1;
    return report;
}

if (isMain(import.meta.url)) {
    const args = process.argv.slice(2);
    const values = (flag: string) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]!] : []));
    const game = values("--game")[0];
    if (!game)
        throw Error(
            "Usage: node level_port/qbts/sync.ts --game <folder> [--folder <overlay>]... " +
                "[--patch <game name>=<bps>]... [--localise] [--dry-run]",
        );
    const patches: ScriptPatches = {};
    for (const p of values("--patch")) {
        const at = p.indexOf("=");
        if (at < 0) throw Error(`--patch ${p}: <game name>=<bps file>`);
        patches[p.slice(0, at).replace(/\//g, "\\").toLowerCase()] = readFileSync(p.slice(at + 1));
    }
    const folders = values("--folder");
    const report = syncScripts(game, {
        ...(folders.length ? { folders } : {}),
        patches,
        ...(args.includes("--localise") ? { localise: true } : {}),
        dryRun: args.includes("--dry-run"),
    });
    for (const line of reportLines(report, args.includes("--dry-run"))) console.log(line);
    if (report.errors.length || report.failed.length) process.exitCode = 1;
}

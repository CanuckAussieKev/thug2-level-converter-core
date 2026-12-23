// NOT ORIGINAL - a game's archive (Data\pre\<name>.prx, a French / German .prf / .prd, or a patch .ppf / .ppd for the
// English archive) read whichever way it is there: the archive file, or - when an unpack soft-deleted it (moved it to
// <game>\thug2-decomp-backup, which nothing reads) - its files loose in Data by the list it left in Data\pre
// (<archive>.files.json: ArchiveFileList). The same files, in the same order, with the same bytes either way.
//
// A list: {"format": "archive-files 2", "archive", "language": "en" | "fr" | "de", "patch", "scripts", "suffix",
// "files": [{"name", "size"}, ...]} - the files in the archive's order, each name as the archive spells it; an English
// archive's file is at Data\<name>, a French / German one's at Data\<name>.<language> where that is there (the file
// as the language had it, other than English's: its scripts' text - qbts/game_files.ts languageCopy), else at
// Data\<name> (English's, the same bytes). Format 1 (round QBTS-DUAL part B) had no suffix and '\' in every name.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { findCaseless } from "../lib/install.ts";
import * as prx from "./prx.ts";
import { gameRoot, languageCopy } from "./qbts/game_files.ts";

export const FILE_LIST_SUFFIX = ".files.json";
export const FILE_LIST_FORMAT = "archive-files 2";

export type ArchiveFileList = {
    format: "archive-files 1" | "archive-files 2";
    archive: string; // its file name in Data\pre ("qb_scripts.prx")
    language: string; // "en", or the localised archive's ("fr", "de")
    patch: boolean; // a patch (.ppf / .ppd) for the English archive: its files are the patched archive's
    // (a localised archive's scripts in TypeScript: the English ones with its text, Data\lang\<language>.json)
    scripts: string | null;
    suffix?: string | null; // (format 2) a localised archive's own copies: Data\<name><suffix> (".fr"); null: English
    files: { name: string; size: number }[];
};

// An archive's list (the archive soft-deleted by an unpack): null when there is none.
export function archiveFileList(game: string, archive: string): ArchiveFileList | null {
    const path = join(gameRoot(game), "Data", "pre", `${archive}${FILE_LIST_SUFFIX}`);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as ArchiveFileList) : null;
}

// The list of an archive's files (`read`: the archive - a patch's: the patched archive).
export function fileListOf(archive: string, language: string, patch: boolean, read: prx.Archive): ArchiveFileList {
    return {
        format: FILE_LIST_FORMAT,
        archive,
        language,
        patch,
        scripts: language === "en" ? null : `Data\\lang\\${language}.json`,
        suffix: language === "en" ? null : `.${language}`,
        files: read.entries.map((entry) => ({ name: entry.name, size: prx.entryData(entry).length })),
    };
}

// Whether the folder is unpacked - by what the unpack makes in the game's own folders (the boot scripts' .ts), never
// by the backup: nothing reads that but --restore.
export function isUnpacked(game: string): boolean {
    return existsSync(join(gameRoot(game), "Data", "scripts", "game", "levels.ts"));
}

// A French / German patch (.ppf / .ppd: u32 the patched archive's size, u32 a count, then {u32 offset, u32 length,
// the bytes} each) applied to the English archive's bytes (the decomp's src/formats/pre_format.h apply_patch).
export function applyPatch(archive: Uint8Array, patch: Uint8Array): Buffer {
    const p = Buffer.from(patch.buffer, patch.byteOffset, patch.byteLength);
    const patchedSize = p.readUInt32LE(0);
    const count = p.readUInt32LE(4);
    const out = Buffer.alloc(Math.max(patchedSize, archive.length));
    out.set(archive);
    let at = 8;
    for (let k = 0; k < count; k++) {
        const offset = p.readUInt32LE(at);
        const length = p.readUInt32LE(at + 4);
        p.copy(out, offset, at + 8, at + 8 + length);
        at += 8 + length;
    }
    return out.subarray(0, out.readUInt32LE(0));
}

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

// --- an archive by its path (<root>\Data\pre\<name>) ---------------------------------------------------------------
// Every read of an archive goes through these (core's prx.entries / prx.find too): the archive file when it is there,
// else - an unpack soft-deleted it - its files loose in Data by the list beside where it was (<path>.files.json).
// Nothing ever looks in the backup.

// The list an unpack left where the archive was (`file`: the archive's path), or null.
export function fileListAt(file: string): ArchiveFileList | null {
    const path = `${file}${FILE_LIST_SUFFIX}`;
    return isFile(path) ? (JSON.parse(readFileSync(path, "utf8")) as ArchiveFileList) : null;
}

// Whether the archive at `file` is there either way: its file, or its list.
export const archiveExists = (file: string): boolean => isFile(file) || isFile(`${file}${FILE_LIST_SUFFIX}`);

// [name, data] of a soft-deleted archive's files (`file`: where it was), from Data by its list, in its order (or only
// those for which wanted(name) is true); null when there is no list.
export function looseEntriesAt(file: string, wanted?: (name: string) => boolean): [string, Buffer][] | null {
    const list = fileListAt(file);
    if (!list) return null;
    const data = dirname(dirname(file));
    const suffix = list.suffix ?? null;
    const out: [string, Buffer][] = [];
    for (const entry of list.files) {
        if (wanted !== undefined && !wanted(entry.name)) continue;
        const path = join(data, ...entry.name.split(/[\\/]/));
        const own = suffix ? languageCopy(path, suffix.slice(1)) : null;
        const at = own && isFile(own) ? own : path;
        if (!isFile(at)) throw Error(`${list.archive}: ${entry.name} isn't loose in Data (its list says it was in it)`);
        out.push([entry.name, readFileSync(at)]);
    }
    return out;
}

// The path of the archive `name` in the folder `folder`/`parts` (any case: findCaseless), either way it is there - its
// file, or the list where it was -, or null. (The path is then read with prx.entries / prx.find / archiveAt.)
export function findArchive(folder: string, ...parts: string[]): string | null {
    const file = findCaseless(folder, ...parts);
    if (file !== null && isFile(file)) return file;
    const name = parts.at(-1);
    if (name === undefined) return null;
    const list = findCaseless(folder, ...parts.slice(0, -1), `${name}${FILE_LIST_SUFFIX}`);
    return list === null ? null : list.slice(0, -FILE_LIST_SUFFIX.length);
}

// The archives in a folder (Data\pre), either way each is there - its file or its list -, by name in the folder's
// order; `ext` keeps those with that extension (".prx", any case).
export function archivesIn(folder: string, ext?: string): string[] {
    if (!existsSync(folder) || !statSync(folder).isDirectory()) return [];
    const names = new Set<string>();
    for (const f of readdirSync(folder).sort()) {
        const name = f.toLowerCase().endsWith(FILE_LIST_SUFFIX) ? f.slice(0, -FILE_LIST_SUFFIX.length) : f;
        if (!/\.(prx|pre|prf|prd|ppf|ppd)$/i.test(name)) continue;
        if (ext !== undefined && !name.toLowerCase().endsWith(ext.toLowerCase())) continue;
        if (name !== f || isFile(join(folder, f))) names.add(name);
    }
    return [...names];
}

// The archive at `file` as an Archive (prx.readArchive's), either way it is there; a soft-deleted one's files stored
// as they are (unpacked - prx.makeEntry without packing). Throws when it is there neither way.
export function archiveAt(file: string): prx.Archive {
    if (isFile(file)) return prx.readArchive(readFileSync(file));
    const loose = looseEntriesAt(file);
    if (loose === null) throw Error(`${file}: no such archive (no file, no list)`);
    return { version: prx.PRX_VERSION, entries: loose.map(([name, data]) => prx.makeEntry(name, data, false)) };
}

// The archive's bytes when its file is there (a patch: the English archive it patches, patched), else null.
export function archiveBytes(game: string, archive: string): Buffer | null {
    const pre = join(gameRoot(game), "Data", "pre");
    const path = join(pre, archive);
    if (!isFile(path)) return null;
    if (!/\.pp[fd]$/i.test(archive)) return readFileSync(path);
    const stem = archive.replace(/\.[^.]+$/, "");
    for (const english of [`${stem}.prx`, `${stem}.pre`])
        if (isFile(join(pre, english))) return applyPatch(readFileSync(join(pre, english)), readFileSync(path));
    throw Error(`${archive}: a patch with no English archive (${stem}.prx) to patch`);
}

// Whether the archive is there either way: its file, or its list.
export const archiveThere = (game: string, archive: string): boolean =>
    archiveBytes(game, archive) !== null || archiveFileList(game, archive) !== null;

// [name, data] for each file of the archive, in its order (or only those for which wanted(name) is true): from the
// archive file when it is there, else from its loose files by its list. Nothing when it is there neither way.
export function* archiveEntries(
    game: string,
    archive: string,
    wanted?: (name: string) => boolean,
): Generator<[string, Buffer]> {
    const bytes = archiveBytes(game, archive);
    if (bytes) {
        for (const entry of prx.readArchive(bytes).entries)
            if (wanted === undefined || wanted(entry.name)) yield [entry.name, prx.entryData(entry)];
        return;
    }
    yield* looseEntriesAt(join(gameRoot(game), "Data", "pre", archive), wanted) ?? [];
}

// One file of an archive by its name (any case, either slash), or null.
export function archiveFind(game: string, archive: string, name: string): Buffer | null {
    const key = name.toLowerCase().replaceAll("/", "\\");
    for (const [, data] of archiveEntries(game, archive, (n) => n.toLowerCase().replaceAll("/", "\\") === key))
        return data;
    return null;
}

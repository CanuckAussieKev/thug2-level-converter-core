// NOT ORIGINAL - a THUG2 game folder's script files as the tools see them: where its Data is, the folders the game reads
// .qb files from (Data and the thug2-decomp-* overlays), every version of each .qb the game may load (Data's, an
// archive's, an overlay's - QbVersion), the bytes the game runs for a file it loads with a binary patch applied
// (PartyMod's keyboard.qb: the patch is the caller's - ScriptPatches), the trigger data of the game's files
// (trigger_data.ts over every version), a cutscene's own script file inside its .cut, and the name of a file's copy in
// another language (<name>.fr / <name>.de beside it: what the French / German archive had where it isn't English's).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { applyBps, bpsMadeFor } from "../../lib/bps.ts";
import * as prx from "../prx.ts";
import { checksum } from "./checksum.ts";
import { type QbVersion, type TriggerData, triggerDataOf } from "./trigger_data.ts";

export type { QbVersion };

// The binary patches the game applies to a script file as it loads it (the decomp's src/engine/script/patched.cpp):
// the patch's bytes by the file's game name ("scripts\\engine\\menu\\keyboard.qb", lower case). A patch is applied only
// to the file it was made for (its source CRC); any other copy is loaded as it is.
export type ScriptPatches = Record<string, Uint8Array>;

// The folder with the game's Data (a stock install's root steps into its Game folder).
export function gameRoot(folder: string): string {
    if (existsSync(join(folder, "Data", "scripts"))) return folder;
    if (existsSync(join(folder, "Game", "Data", "scripts"))) return join(folder, "Game");
    throw Error(`${folder}: no Data\\scripts - not a game folder`);
}

// The game root's folder of the made files' backup (unpack's soft-deleted archives and replaced files): nothing reads
// it but the unpack's --restore.
export const BACKUP = "thug2-decomp-backup";

// The folders the game reads .qb files from, in the order it looks (after the data overlay): Data and the overlays -
// thug2-decomp-data and the ported levels' - not ours that hold no game files (the backup, the TypeScript cache, the
// editor's layouts and props, the script check's).
export function scriptFolders(root: string): string[] {
    const skip = new Set([
        BACKUP,
        "thug2-decomp-ts",
        "thug2-decomp-layouts",
        "thug2-decomp-previous",
        "thug2-decomp-props",
    ]);
    return [
        "Data",
        ...readdirSync(root)
            .filter(
                (name) =>
                    name.toLowerCase().startsWith("thug2-decomp-") &&
                    !skip.has(name.toLowerCase()) &&
                    !name.toLowerCase().startsWith("thug2-decomp-check") &&
                    statSync(join(root, name)).isDirectory(),
            )
            .sort(),
    ];
}

// The overlays alone (scriptFolders but Data).
export const overlayFolders = (root: string): string[] => scriptFolders(root).slice(1);

// Whether `file` (a .json) is a script's globals - the .json sync writes beside a .qb of the same name (qbts/sync.ts) -
// and not a data file of its own: a reader that takes a folder's .json files (a staging folder's careers) leaves these
// out, as they are there in an unpacked game and not in a packed one.
export function isScriptGlobals(file: string): boolean {
    if (!/\.json$/i.test(file)) return false;
    const base = basename(file).slice(0, -".json".length).toLowerCase();
    const folder = dirname(file);
    return existsSync(folder) && readdirSync(folder).some((name) => name.toLowerCase() === `${base}.qb`);
}

// (round BATCH7) The folders of a source game's own scripts a converter stages in its folder's careers for the content
// pipeline (each careers/<id>.json's source_scripts.scripts or trick_set.scripts): another game's .qb files the game
// never loads, so not THUG2 scripts. Lower case, each ending in the path separator.
export function careerSourceScripts(folder: string): string[] {
    const careers = join(folder, "careers");
    if (!existsSync(careers) || !statSync(careers).isDirectory()) return [];
    const out: string[] = [];
    for (const name of readdirSync(careers)) {
        if (!/\.json$/i.test(name) || isScriptGlobals(join(careers, name))) continue;
        let scripts: unknown;
        try {
            const entry = JSON.parse(readFileSync(join(careers, name), "utf8")) as {
                trick_set?: { scripts?: unknown };
                source_scripts?: { scripts?: unknown };
            };
            scripts = entry.source_scripts?.scripts ?? entry.trick_set?.scripts;
        } catch {
            continue; // (not a career's json)
        }
        if (typeof scripts === "string" && scripts) out.push(`${join(careers, scripts).toLowerCase()}${sep}`);
    }
    return out;
}

// Every file under `path` (none when it isn't there).
export const walkFiles = (path: string): string[] =>
    !existsSync(path)
        ? []
        : statSync(path).isDirectory()
          ? readdirSync(path).flatMap((name) => walkFiles(join(path, name)))
          : [path];

// A script folder's .qb files the game may load: Data's but its archives' folder (Data\pre) and a converter's staged
// source scripts.
export function folderScripts(root: string, folder: string): string[] {
    const base = join(root, folder);
    const pre = join(root, "Data", "pre").toLowerCase() + sep;
    const sources = careerSourceScripts(base);
    return walkFiles(base).filter((path) => {
        const lower = path.toLowerCase();
        return lower.endsWith(".qb") && !lower.startsWith(pre) && !sources.some((s) => lower.startsWith(s));
    });
}

// A file's game name: its path in its folder, lower case, '\' between the parts.
export const gameName = (folderPath: string, path: string): string =>
    relative(folderPath, path).replace(/\//g, "\\").toLowerCase();

// A loaded version's origin mark for a file the game patches as it loads it.
export const PATCHED = "+partymod";

// The bytes the game runs for game file `name` read as `bytes`: with its binary patch applied when it is the file the
// patch was made for, else as they are.
export function scriptBytes(name: string, bytes: Buffer, patches: ScriptPatches = {}): Buffer {
    const patch = patches[name.replace(/\//g, "\\").toLowerCase()];
    return patch && bpsMadeFor(patch, bytes) ? applyBps(patch, bytes) : bytes;
}

// A version's origin without its patch mark (the folder or archive it was read from).
export const unpatchedOrigin = (origin: string): string =>
    origin.endsWith(PATCHED) ? origin.slice(0, -PATCHED.length) : origin;

// Every version of each .qb file the game may load: Data's loose ones, those in the archives in Data\pre (an archive
// soft-deleted by an unpack has its files loose in Data: they are Data's), the overlays' - and for a file the game
// patches, the patched bytes as a version of their own ("<origin>+partymod"). The game looks in the data overlay first,
// then in the archives it has loaded, then in Data - which version runs depends on the archives loaded at the time.
export function qbVersions(root: string, patches: ScriptPatches = {}): QbVersion[] {
    const out: QbVersion[] = [];
    const data = join(root, "Data");
    for (const file of folderScripts(root, "Data"))
        out.push({ name: gameName(data, file), origin: "Data", bytes: readFileSync(file), path: file });
    const pre = join(data, "pre");
    if (existsSync(pre))
        for (const archive of readdirSync(pre).sort()) {
            if (!archive.toLowerCase().endsWith(".prx") || !statSync(join(pre, archive)).isFile()) continue;
            for (const [entry, bytes] of prx.entries(join(pre, archive), (n) => n.toLowerCase().endsWith(".qb")))
                out.push({ name: entry.replace(/\//g, "\\").toLowerCase(), origin: archive, bytes });
        }
    // (an overlay's every .qb - a converter's staged source scripts too: their nodes' TriggerScripts count)
    for (const overlay of overlayFolders(root))
        for (const file of walkFiles(join(root, overlay)).filter((f) => f.toLowerCase().endsWith(".qb")))
            out.push({
                name: gameName(join(root, overlay), file),
                origin: overlay,
                bytes: readFileSync(file),
                path: file,
            });
    for (const v of [...out]) {
        const patched = scriptBytes(v.name, v.bytes, patches);
        if (patched !== v.bytes) out.push({ name: v.name, origin: `${v.origin}${PATCHED}`, bytes: patched });
    }
    return out;
}

// The trigger data of a game folder's files (qbVersions): trigger_data.ts triggerDataOf.
export function gameTriggerData(folder: string, patches: ScriptPatches = {}): TriggerData {
    return triggerDataOf(qbVersions(gameRoot(folder), patches));
}

// A .cut's script file (type 0x2BBEA5C3 in its asset table: a version, a count, then {offset, size, name, type} each),
// null when it has none. The game loads it from memory as "<checksum of the cutscene's name>.qb" (cutsceneLabel).
export function cutsceneScript(bundle: Buffer): Buffer | null {
    if (bundle.length < 8) return null;
    const count = bundle.readUInt32LE(4);
    for (let i = 0; i < count && 8 + i * 16 + 16 <= bundle.length; i++) {
        const at = 8 + i * 16;
        if (bundle.readUInt32LE(at + 12) !== CUTSCENE_QB) continue;
        const offset = bundle.readUInt32LE(at);
        return bundle.subarray(offset, offset + bundle.readUInt32LE(at + 4));
    }
    return null;
}
const CUTSCENE_QB = 0x2bbea5c3;

// The .cut with its script file replaced by `script` (a cutscene's .ts edited, compiled - qbts/sync.ts): the assets
// after it moved by the difference (each starts on 4 bytes, as the game's packer lays them out), their table entries'
// offsets with them; everything else byte for byte. Throws on a .cut with no script file.
export function withCutsceneScript(bundle: Buffer, script: Uint8Array): Buffer {
    const count = bundle.readUInt32LE(4);
    let entry = -1;
    for (let i = 0; i < count; i++) if (bundle.readUInt32LE(8 + i * 16 + 12) === CUTSCENE_QB) entry = i;
    if (entry < 0) throw Error("the .cut has no script file");
    const at = 8 + entry * 16;
    const offset = bundle.readUInt32LE(at);
    const oldEnd = (offset + bundle.readUInt32LE(at + 4) + 3) & ~3;
    const newEnd = (offset + script.length + 3) & ~3;
    const out = Buffer.concat([
        bundle.subarray(0, offset),
        Buffer.from(script),
        Buffer.alloc(newEnd - offset - script.length),
        bundle.subarray(Math.min(oldEnd, bundle.length)),
    ]);
    out.writeUInt32LE(script.length, at + 4);
    for (let i = 0; i < count; i++) {
        const o = 8 + i * 16;
        const assetAt = out.readUInt32LE(o);
        if (i !== entry && assetAt >= oldEnd) out.writeUInt32LE(assetAt + newEnd - oldEnd, o);
    }
    return out;
}
// The cutscene's name's checksum (the game's, case-blind): the name of its script file.
export const cutsceneLabel = (name: string): number => checksum(name) >>> 0;

// The game's languages with archives of their own (the localised .prf / .prd, the patches .ppf / .ppd): the archive's
// kind by its extension.
export const ARCHIVE_LANGUAGES: Record<string, string> = { ".prf": "fr", ".ppf": "fr", ".prd": "de", ".ppd": "de" };
export const COPY_LANGUAGES = ["fr", "de"] as const;

// A file's copy in another language, beside it: "<path>.<language>" (levels.qb -> levels.qb.fr). An unpack writes one
// where the language's archive held the file other than English's (the French / German scripts: their text); the
// game reads it in place of the file in that language (the decomp's src/engine/file/language_copy.h - QB mode).
export const languageCopy = (path: string, language: string): string => `${path}.${language}`;

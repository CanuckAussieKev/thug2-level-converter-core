// NOT ORIGINAL - a source game's sound that has the name of one THUG2 loads at start-up (round GLOBALSFX2; moved here round GLOBALSFX3 from the
// THPS3 / THPS4 converters, which each had this text, for the careers' scripts the pipeline builds).
//
// THUG2's sound table is flat, keyed by the checksum of a sound's name without its folders, and the engine keeps the
// first wave loaded under a name (sfx.cpp ingest_sound returns when the name is there). THUG2 loads 77 sounds at start-up
// (LoadPermSounds -> LoadPermSFX); a source game's sound of the same name ("GoalDone", "foleymove01"...) loaded later
// never replaces it, and the source game's scripts - which play it by that name - played THUG2's file.
//
// The rule (as per the original: a ported script plays its own game's sound):
//   1. a LoadSound of the port whose name THUG2 has at start-up loads its file under a name of its own, the last part
//      of the path prefixed (SoundSet.target in the converters' *_sounds.ts: "Shared\Goals\GoalDone" ->
//      "Shared\Goals\thps4_GoalDone", the .snd written under that name);
//   2. every place a ported script names such a sound is rewritten to the new name (renameOutput, on the finished .qb
//      files). A name is a sound's when it is
//        - a name argument of a command that takes a sound's name (SOUND_COMMANDS: what the engine reads as the command's
//          first unnamed argument - PlaySound, Obj_PlaySound...), including the names of a RANDOM list there, or
//        - the value given to a parameter that its script hands to such a command: `Obj_PlaySound <Sound>` makes Sound
//          a sound parameter of that script, and `Other Sound = <Name>` makes Name one of its script when Other's
//          Sound is (to a fixed point, soundParams). Read from every ported script and from THUG2's own (the scripts
//          the ported ones call). The parameter is the callee's: `id = GoalFail` of a script that never plays its id
//          is not a sound.
//      A name used for another thing (`GotParam Cash`, `<Cash>`, `TextName = Cash`) is never a sound's.
// Engine code that plays a sound by name on its own is not a script and is not touched.

import * as fs from "node:fs";
import * as path from "node:path";
import { checksum, tokens } from "./qb.ts";
import { EOL } from "./script_port.ts";

export interface Word {
    t: number;
    p: Buffer;
}

const EQUALS = 0x07;
const PARAM = 0x2d; // `<name>`: a parameter's value
const COLON = 0x42; // object:command
const ENDS = [...EOL, 0x24, 0x04, 0x06]; // line ends, endscript, } and ]
// what may stand before a command's first unnamed argument besides the command: a RANDOM's choice list and its jumps
const CHOICE = [0x2e, 0x2f, 0x37, 0x40, 0x41, 0x47, 0x48, 0x49];
// what may stand before a statement's command
const STARTS = [...EOL, ...CHOICE, COLON, 0x25, 0x26, 0x27, 0x28, 0x23];

// The commands that take a sound's name as their first unnamed argument (sound_cfuncs.cpp: PlaySound, StopSound,
// SetSoundParams; sound_component.cpp: Obj_PlaySound, Obj_StopSound, Obj_AdjustSound, Obj_SetSound - read_hash_value(0)).
export const SOUND_COMMANDS: ReadonlySet<number> = new Set(
    [
        "PlaySound",
        "StopSound",
        "SetSoundParams",
        "Obj_PlaySound",
        "Obj_StopSound",
        "Obj_AdjustSound",
        "Obj_SetSound",
    ].map(checksum),
);

const LOAD_SOUND = checksum("LoadSound");
export const baseName = (file: string): string => file.split(/[\\/]/).filter(Boolean).pop() ?? file;
const nameOf = (w: Word): number => w.p.readUInt32LE(0);
const textOf = (w: Word): string => w.p.toString("latin1").replace(/\0+$/, "");

// The checksums of the names a game's start-up script loads (LoadSound's files without their folders), following the
// scripts it calls (each once). `body` gives a script's words, undefined for none.
export function startupNames(body: (script: number) => readonly Word[] | undefined, entry: string): Set<number> {
    const out = new Set<number>();
    const seen = new Set<number>();
    const visit = (script: number): void => {
        const words = body(script);
        if (words === undefined || seen.has(script)) return;
        seen.add(script);
        const statements: Word[][] = [[]];
        for (const w of words) {
            if (EOL.includes(w.t)) statements.push([]);
            else statements[statements.length - 1]!.push(w);
        }
        for (const st of statements) {
            const head = st[0];
            if (head === undefined || head.t !== 0x16) continue;
            if (nameOf(head) === LOAD_SOUND && st[1]?.t === 0x1b) out.add(checksum(baseName(textOf(st[1]))));
            else visit(nameOf(head));
        }
    };
    visit(checksum(entry));
    return out;
}

// The scripts of a file's words (a script inside a structure is that structure's, as Source reads a file).
export function scriptsOf(words: readonly Word[]): Map<number, readonly Word[]> {
    const out = new Map<number, readonly Word[]>();
    let depth = 0;
    for (let i = 0; i < words.length; i++) {
        const t = words[i]!.t;
        if (t === 0x03 || t === 0x05) depth++;
        else if (t === 0x04 || t === 0x06) depth--;
        else if (t === 0x23 && depth === 0 && words[i + 1]?.t === 0x16) {
            let end = i + 2;
            while (end < words.length && words[end]!.t !== 0x24) end++;
            out.set(nameOf(words[i + 1]!), words.slice(i + 2, end));
            i = end;
        }
    }
    return out;
}

// One statement's `key = value` pairs where the value is a name (`param` false) or a `<parameter>` (`param`).
interface Pair {
    key: number;
    at: number; // the index of the value's name token
    param: boolean;
}
interface Call {
    head: number; // the command or script called
    pairs: Pair[];
    forwards: number | null; // the script it is given all of this script's parameters (`params = <...>`)
    assigns: number | null; // `Head = <Name>`: the parameter it is set from
}

// The statements of `words` that start with a name, as calls.
function calls(words: readonly Word[], known: ReadonlySet<number>): Call[] {
    const out: Call[] = [];
    for (let i = 0; i < words.length; i++) {
        const w = words[i]!;
        if (w.t !== 0x16 || !(i === 0 || STARTS.includes(words[i - 1]!.t))) continue;
        const pairs: Pair[] = [];
        let forwards: number | null = null;
        for (let k = i + 1; k < words.length && !ENDS.includes(words[k]!.t); k++) {
            const key = words[k]!;
            if (key.t === 0x16 && words[k + 1]?.t === EQUALS && words[k + 2]?.t === 0x2c) {
                for (let m = i + 1; m < k && forwards === null; m++)
                    if (words[m]!.t === 0x16 && known.has(nameOf(words[m]!)) && words[m - 1]!.t !== EQUALS)
                        forwards = nameOf(words[m]!);
            }
            if (key.t !== 0x16 || words[k + 1]?.t !== EQUALS || words[k - 1]!.t === EQUALS) continue;
            const value = words[k + 2];
            if (value?.t === 0x16) pairs.push({ key: nameOf(key), at: k + 2, param: false });
            else if (value?.t === PARAM && words[k + 3]?.t === 0x16)
                pairs.push({ key: nameOf(key), at: k + 3, param: true });
        }
        const assigns =
            words[i + 1]?.t === EQUALS && words[i + 2]?.t === PARAM && words[i + 3]?.t === 0x16
                ? nameOf(words[i + 3]!)
                : null;
        out.push({ head: nameOf(w), pairs, forwards, assigns });
    }
    return out;
}

// The structures handed to a script - `SpawnScript S params = { Sound = X }`, `style = S params = { ... }`, a table's
// `script_name = S script_params = { ... }` - as calls of S: the nearest script named before the `key = {`, at the same
// level of the structure it is in (and, in a script's own statements, in the same statement stretch).
function structCalls(words: readonly Word[], known: ReadonlySet<number>): Call[] {
    const depth: number[] = [];
    let now = 0;
    for (const w of words) {
        if (w.t === 0x03 || w.t === 0x05) depth.push(now++);
        else if (w.t === 0x04 || w.t === 0x06) depth.push(--now);
        else depth.push(now);
    }
    const out: Call[] = [];
    for (let b = 2; b < words.length; b++) {
        if (words[b]!.t !== 0x03 || words[b - 1]!.t !== EQUALS || words[b - 2]!.t !== 0x16) continue;
        const d = depth[b]!;
        let callee: number | null = null;
        for (let k = b - 3; k >= 0 && callee === null; k--) {
            const t = words[k]!.t;
            if (depth[k]! < d || t === 0x23 || t === 0x24 || (d === 0 && EOL.includes(t))) break;
            if (depth[k] === d && t === 0x16 && known.has(nameOf(words[k]!))) callee = nameOf(words[k]!);
        }
        if (callee === null) continue;
        const pairs: Pair[] = [];
        for (let k = b + 1; k < words.length && depth[k]! > d; k++) {
            if (depth[k] !== d + 1 || words[k]!.t !== 0x16 || words[k + 1]?.t !== EQUALS) continue;
            const value = words[k + 2];
            if (value?.t === 0x16) pairs.push({ key: nameOf(words[k]!), at: k + 2, param: false });
            else if (value?.t === PARAM && words[k + 3]?.t === 0x16)
                pairs.push({ key: nameOf(words[k]!), at: k + 3, param: true });
        }
        out.push({ head: callee, pairs, forwards: null, assigns: null });
    }
    return out;
}

// Whether word j (after the command at i) is where the command's first unnamed argument stands: straight after the
// command or inside a RANDOM's choices (not the value of a key, nor a term of an expression).
function argument(words: readonly Word[], i: number, j: number): boolean {
    return j === i + 1 || CHOICE.includes(words[j - 1]!.t);
}

// The names of the sound parameters of each script (script -> its parameters' names): those it gives a sound command
// as the argument (`Obj_PlaySound <Sound>`), and those it hands on as a sound parameter of the script it calls
// (`Other Sound = <Name>`).
export function soundParams(scripts: readonly (readonly [number, readonly Word[]])[]): Map<number, Set<number>> {
    const known = new Set(scripts.map(([k]) => k));
    const found = new Map<number, Set<number>>();
    const add = (script: number, param: number): boolean => {
        const set = found.get(script) ?? new Set<number>();
        found.set(script, set);
        if (set.has(param)) return false;
        set.add(param);
        return true;
    };
    // a parameter's being a sound passes: callee's param -> this script's param (`Other Q = <P>`), all the callee's -> this
    // script's (`... Other params = <...>`), a parameter set from another (`Q = <P>`)
    const edges: { from: [number, number]; to: [number, number] }[] = [];
    const forwards: [number, number][] = []; // [this script, the callee]
    const assigns: [number, number, number][] = []; // [this script, the parameter set, its source]
    for (const [script, words] of scripts) {
        for (let i = 0; i < words.length; i++) {
            const w = words[i]!;
            if (w.t !== 0x16 || !SOUND_COMMANDS.has(nameOf(w))) continue;
            for (let j = i + 1; j < words.length && !ENDS.includes(words[j]!.t); j++)
                if (words[j]!.t === PARAM && words[j + 1]?.t === 0x16 && argument(words, i, j))
                    add(script, nameOf(words[j + 1]!));
        }
        for (const c of [...calls(words, known), ...structCalls(words, known)]) {
            for (const p of c.pairs)
                if (p.param) edges.push({ from: [c.head, p.key], to: [script, nameOf(words[p.at]!)] });
            if (c.forwards !== null) forwards.push([script, c.forwards]);
            if (c.assigns !== null) assigns.push([script, c.head, c.assigns]);
        }
    }
    for (let grew = true; grew; ) {
        grew = false;
        for (const e of edges) if (found.get(e.from[0])?.has(e.from[1]) && add(e.to[0], e.to[1])) grew = true;
        for (const [script, callee] of forwards)
            for (const q of [...(found.get(callee) ?? [])]) if (add(script, q)) grew = true;
        for (const [script, to, from] of assigns) if (found.get(script)?.has(to) && add(script, from)) grew = true;
    }
    return found;
}

// The indices of the words that name a sound: after a sound command (the names among its arguments that aren't keys,
// values of a key or `<parameters>`), or the value given to a sound parameter of the script a statement calls.
export function soundRefs(
    words: readonly Word[],
    params: ReadonlyMap<number, ReadonlySet<number>>,
    known: ReadonlySet<number>,
): number[] {
    const refs = new Set<number>();
    for (let i = 0; i < words.length; i++) {
        const w = words[i]!;
        if (w.t !== 0x16 || !SOUND_COMMANDS.has(nameOf(w))) continue;
        for (let j = i + 1; j < words.length && !ENDS.includes(words[j]!.t); j++)
            if (words[j]!.t === 0x16 && argument(words, i, j) && words[j + 1]?.t !== EQUALS) refs.add(j);
    }
    for (const c of [...calls(words, known), ...structCalls(words, known)]) {
        const mine = params.get(c.head);
        if (mine !== undefined) for (const p of c.pairs) if (!p.param && mine.has(p.key)) refs.add(p.at);
    }
    return [...refs].sort((a, b) => a - b);
}

// The scripts of a set of files' words and THUG2's, as soundParams takes them.
export function scriptList(
    files: Iterable<readonly Word[]>,
    thug2: Iterable<readonly [number, readonly Word[]]> = [],
): (readonly [number, readonly Word[]])[] {
    const out: (readonly [number, readonly Word[]])[] = [...thug2];
    for (const words of files) out.push(...scriptsOf(words));
    return out;
}

// A file's words (with the offsets of their tokens), read as THUG2 writes a .qb (random weights) or, failing that, without.
export function fileWords(data: Uint8Array): { words: Word[]; offsets: number[] } {
    for (const weights of [true, false]) {
        try {
            const words: Word[] = [];
            const offsets: number[] = [];
            for (const [off, t, p] of tokens(data, weights)) {
                offsets.push(off);
                words.push({ t, p });
            }
            return { words, offsets };
        } catch {
            // (the other reading)
        }
    }
    throw new RangeError("not a readable .qb");
}

export function* qbFiles(folder: string): Generator<string> {
    for (const e of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const p = path.join(folder, e.name);
        if (e.isDirectory()) yield* qbFiles(p);
        else if (e.name.toLowerCase().endsWith(".qb")) yield p;
    }
}

export interface RenameResult {
    files: number;
    refs: number; // names rewritten
    byFile: Map<string, number>;
}

// Every sound name `renamed` has (checksum of the old name -> the new name's text) in the .qb files under `folders`,
// rewritten in place to the new name (a name's checksum is four bytes: the file keeps its size; the new names are added
// to its name entries). `thug2` are THUG2's scripts (script name, words): what a sound parameter is also depends on them.
export function renameOutput(
    folders: readonly string[],
    renamed: ReadonlyMap<number, string>,
    thug2: Iterable<readonly [number, readonly Word[]]> = [],
): RenameResult {
    const result: RenameResult = { files: 0, refs: 0, byFile: new Map() };
    if (renamed.size === 0) return result;
    const files = folders
        .filter((folder) => fs.existsSync(folder))
        .flatMap((folder) => [...qbFiles(folder)])
        .map((file) => {
            const data = fs.readFileSync(file);
            return { file, data, ...fileWords(data) };
        });
    const scripts = scriptList(
        files.map((f) => f.words),
        thug2,
    );
    const params = soundParams(scripts);
    const known = new Set(scripts.map(([k]) => k));
    for (const f of files) {
        const edits: number[] = [];
        for (const j of soundRefs(f.words, params, known)) if (renamed.has(nameOf(f.words[j]!))) edits.push(j);
        if (edits.length === 0) continue;
        const data = Buffer.from(f.data);
        const added = new Map<number, string>();
        for (const j of edits) {
            const text = renamed.get(nameOf(f.words[j]!))!;
            data.writeUInt32LE(checksum(text), f.offsets[j]! + 1);
            added.set(checksum(text), text);
        }
        const named = new Set(f.words.filter((w) => w.t === 0x2b).map((w) => w.p.readUInt32LE(0)));
        const extra: Buffer[] = [];
        for (const [sum, text] of added)
            if (!named.has(sum)) {
                const head = Buffer.alloc(5);
                head[0] = 0x2b;
                head.writeUInt32LE(sum, 1);
                extra.push(head, Buffer.from(`${text}\0`, "latin1"));
            }
        // (the names at the file's end, before its closing 0x00)
        fs.writeFileSync(
            f.file,
            Buffer.concat([data.subarray(0, data.length - 1), ...extra, data.subarray(data.length - 1)]),
        );
        result.files += 1;
        result.refs += edits.length;
        result.byFile.set(f.file, edits.length);
    }
    return result;
}

export interface CodeRename {
    code: Buffer;
    refs: number; // names rewritten
    played: Set<number>; // the checksums of the sound names the code names, as they were
}

// A script's code (a body in THUG2's token bytes, as the pipeline holds the scripts it builds) with the sound names
// `renamed` has rewritten in place (the same length). `params` / `known` as renameOutput works them out of the scripts
// the code calls (soundParams(scriptList(...)) / their names).
export function renameCode(
    code: Uint8Array,
    renamed: ReadonlyMap<number, string>,
    params: ReadonlyMap<number, ReadonlySet<number>>,
    known: ReadonlySet<number>,
): CodeRename {
    const out = Buffer.from(code);
    const words: Word[] = [];
    const offsets: number[] = [];
    for (const [off, t, p] of tokens(Buffer.concat([out, Buffer.from([0])]), true)) {
        offsets.push(off);
        words.push({ t, p });
    }
    const played = new Set<number>();
    let refs = 0;
    for (const j of soundRefs(words, params, known)) {
        const name = nameOf(words[j]!);
        played.add(name);
        const to = renamed.get(name);
        if (to === undefined) continue;
        out.writeUInt32LE(checksum(to), offsets[j]! + 1);
        refs += 1;
    }
    return { code: out, refs, played };
}

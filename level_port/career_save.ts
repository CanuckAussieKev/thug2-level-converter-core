// NOT ORIGINAL (round SAVEIMPORT) - a source game's career save as its ported career imports it: the careers json's
// `save_import` (what the engine's game/skate/career_import.h reads - the same mapping, here for the converter's
// report and tests) and the mapping itself. The formats: the THUG2 decompilation's docs/careers/save-import.md.
// (Shared by the THPS3 and THPS4 converters - moved here from their two identical copies, round BATCH10.)

import { exitWith } from "../lib/cli.ts";
import * as qb from "./qb.ts";
import {
    bitSet,
    getInt,
    getName,
    getStruct,
    getWords,
    readStruct,
    SaveFormatError,
    type SaveStruct,
} from "./save_buffer.ts";

export interface SaveImport {
    game: string; // the menu's IMPORT <game> SAVE
    path: string; // the save, or (with `pattern`) its folder - the newest file of the pattern
    pattern?: string;
    container: "name_header" | "crc_header";
    version?: number; // crc_header: the version the header must carry
    names: string[]; // the short-name list
    career: "skater" | "top"; // the career's bit arrays: the current skater's `Career`, or the save's `career`
    level_words: number; // 32-bit words per level in GoalFlags / LevelFlags
    shared_flags_from?: number; // global flags from this one on are the first skater's career's
    global_flags: { bit: number; flag: string }[];
    goal_bits?: { level: number; bit: number; goal: string; medal?: number }[]; // a competition's: best medal first
    level_flag_bits?: { level: number; bit: number; flag: string }[];
    goal_records?: boolean; // the goal manager's records (GoalManagerParams.<goal id>)
    tier_goals?: string[]; // goals the career's tiers open: never imported open unless won
    params?: Record<string, string>; // the career's key -> GoalManager_Params' field
    source: string;
}

export interface ImportCareer {
    goals: readonly string[];
    stat_names: readonly string[];
    stat_floor: number;
    skaters?: readonly string[]; // skater names the report may show (the career profile's)
}

export interface Imported {
    won: Map<string, number>; // goal id -> its medal (0: none)
    open: string[]; // main goals imported open, not won
    flags: string[];
    params: Record<string, number>;
    stats: Record<string, number>;
    skater: string | null; // the current skater (its checksum's name when `names` knows it)
    bindings: number; // skaters with key bindings
}

const C = (text: string): number => qb.checksum(text);

// A converted level's open flag (the career's level flag: the content pipeline's ported_careers.ts).
export function openFlag(level: string): string {
    return `ported_career_open_${level.toLowerCase()}`;
}

const NAME_TABLE = "WriteToBuffer_CompressionLookupTable_8";
const FLAG_COMMANDS = ["SetGlobalFlag", "GetGlobalFlag"].map(qb.checksum);
const CLEAR_COMMAND = qb.checksum("UnSetGlobalFlag");

// The scripts' integer constants (name -> value), their names, and the global flags they use (flag= of the global
// flag commands) and clear.
export class SaveConstants {
    readonly ints = new Map<string, number>();
    readonly names = new Map<number, string>();
    readonly globalFlags = new Set<string>();
    readonly cleared = new Set<string>();
    readonly shortNames: string[] = [];
    constructor(files: readonly qb.QbFile[]) {
        for (const f of files) for (const [k, v] of f.names) if (!this.names.has(k)) this.names.set(k, v);
        const text = (v: number): string | undefined => this.names.get(v);
        for (const f of files)
            for (const [k, v] of f.globals) {
                const n = text(k.value);
                if (n === undefined) continue;
                if (typeof v === "number" && Number.isInteger(v)) this.ints.set(n, v);
                if (k.value === qb.checksum(NAME_TABLE) && Array.isArray(v))
                    for (const e of v) if (e instanceof qb.Name) this.shortNames.push(text(e.value) ?? "");
            }
        const flag = qb.checksum("flag");
        for (const f of files)
            for (const lines of f.scripts.values())
                for (const line of lines) {
                    const at = line.findIndex(
                        ([t, p]) => t === 0x16 && [...FLAG_COMMANDS, CLEAR_COMMAND].includes(p.readUInt32LE(0)),
                    );
                    if (at < 0) continue;
                    const into = line[at]![1].readUInt32LE(0) === CLEAR_COMMAND ? this.cleared : this.globalFlags;
                    for (let i = at + 1; i + 2 < line.length; i++) {
                        const [a, b, c] = [line[i]!, line[i + 1]!, line[i + 2]!];
                        if (a[0] === 0x16 && a[1].readUInt32LE(0) === flag && b[0] === 0x07 && c[0] === 0x16) {
                            const n = text(c[1].readUInt32LE(0));
                            if (n !== undefined && this.ints.has(n)) into.add(n);
                        }
                    }
                }
        if (this.shortNames.some((n) => n === "")) exitWith(`${NAME_TABLE}: a name without its text`);
    }
    int(name: string): number {
        const v = this.ints.get(name);
        if (v === undefined) exitWith(`the game's scripts: no constant ${name}`);
        return v!;
    }
}

let table: Uint32Array | undefined;
// THPS4's container CRC: CRC-32 (0xEDB88320, from 0xFFFFFFFF, no final xor) - the game's checksum without case folding.
export function crc(bytes: Uint8Array, start = 0xffffffff): number {
    if (table === undefined) {
        table = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            table[i] = c >>> 0;
        }
    }
    let c = start >>> 0;
    for (const b of bytes) c = (table[(c ^ b) & 0xff]! ^ (c >>> 8)) >>> 0;
    return c >>> 0;
}

// The structure's bytes inside the save's container (THPS3's: a C string first - 0x00414D50; THPS4's: a 20-byte header
// - its CRC with its own word zeroed, the summary's CRC, the summary's size, the size used, the version - 0x00512EE0).
export function contents(spec: SaveImport, bytes: Uint8Array): Uint8Array {
    if (spec.container === "name_header") {
        const end = bytes.indexOf(0);
        if (end < 0) throw new SaveFormatError("no title");
        return bytes.subarray(end + 1);
    }
    if (bytes.length < 20) throw new SaveFormatError("too short");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const [fileCrc, summaryCrc, summarySize, used, version] = [0, 4, 8, 12, 16].map((o) => view.getUint32(o, true)) as [
        number,
        number,
        number,
        number,
        number,
    ];
    if (spec.version !== undefined && version !== spec.version)
        throw new SaveFormatError(`version ${version}, not ${spec.version}`);
    if (used < 20 + summarySize || used > bytes.length) throw new SaveFormatError("sizes past the file");
    const zeroed = Uint8Array.from(bytes.subarray(0, used));
    zeroed.fill(0, 0, 4);
    if (crc(bytes.subarray(20, 20 + summarySize)) !== summaryCrc || crc(zeroed) !== fileCrc)
        throw new SaveFormatError("its checksum is wrong (damaged)");
    return bytes.subarray(20 + summarySize, used);
}

export function readSave(spec: SaveImport, bytes: Uint8Array): SaveStruct {
    return readStruct(contents(spec, bytes), spec.names.map(C));
}

// What the save gives the career - the engine's career_import::read, rule for rule.
export function importSave(spec: SaveImport, bytes: Uint8Array, career: ImportCareer): Imported {
    const top = readSave(spec, bytes);
    const current = getName(top, C("CurrentSkater"));
    if (current === undefined) throw new SaveFormatError("no current skater - not a career save");
    const skater = getStruct(top, current);
    const careerStruct = spec.career === "skater" ? getStruct(skater, C("Career")) : getStruct(top, C("career"));
    const firstCareer = top.map(([n]) => getStruct(getStruct(top, n), C("Career"))).find((c) => c !== undefined);
    const out: Imported = { won: new Map(), open: [], flags: [], params: {}, stats: {}, skater: null, bindings: 0 };
    const goals = new Set(career.goals.map((g) => g.toLowerCase()));
    for (const { bit, flag } of spec.global_flags) {
        const from =
            spec.shared_flags_from !== undefined && bit >= spec.shared_flags_from && firstCareer
                ? firstCareer
                : careerStruct;
        if (bitSet(getWords(from, C("GlobalFlags")), bit)) out.flags.push(flag);
    }
    const goalWords = getWords(careerStruct, C("GoalFlags"));
    for (const g of spec.goal_bits ?? [])
        if (
            bitSet(goalWords, g.level * spec.level_words * 32 + g.bit) &&
            goals.has(g.goal.toLowerCase()) &&
            !out.won.has(g.goal)
        )
            out.won.set(g.goal, g.medal ?? 0);
    const levelWords = getWords(careerStruct, C("LevelFlags"));
    for (const f of spec.level_flag_bits ?? [])
        if (bitSet(levelWords, f.level * spec.level_words * 32 + f.bit)) out.flags.push(f.flag);
    if (spec.goal_records) {
        const records = getStruct(top, C("GoalManagerParams"));
        const tiers = new Set((spec.tier_goals ?? []).map((g) => g.toLowerCase()));
        for (const goal of career.goals) {
            const r = getStruct(records, C(goal));
            if (r === undefined) continue;
            if (getInt(r, C("hasBeaten"))) {
                const medal = getName(r, C("gotGold"))
                    ? 1
                    : getName(r, C("gotSilver"))
                      ? 2
                      : getInt(r, C("gotBronze"))
                        ? 3
                        : 0;
                if (!out.won.has(goal)) out.won.set(goal, medal);
            } else if (getInt(r, C("isLocked")) === 0 && !tiers.has(goal.toLowerCase())) out.open.push(goal);
        }
    }
    const params = getStruct(getStruct(top, C("GoalManagerParams")), C("GoalManager_Params"));
    for (const [key, field] of Object.entries(spec.params ?? {})) {
        const v = getInt(params, C(field));
        if (v !== undefined) out.params[key] = v;
    }
    const info = getStruct(skater, C("info"));
    for (const stat of career.stat_names) {
        const v = getInt(info, C(stat));
        if (v !== undefined) out.stats[stat] = Math.max(v, career.stat_floor);
    }
    const points = getInt(info, C("points_available"));
    if (points !== undefined) out.stats.points_available = points;
    const byName = new Map([...spec.names, ...(career.skaters ?? [])].map((n) => [C(n), n]));
    out.skater = byName.get(current) ?? `#${current.toString(16)}`;
    out.bindings = top.filter(([n]) => getStruct(getStruct(getStruct(top, n), C("info")), C("trick_mapping"))).length;
    return out;
}

// What imports, as the converter's report and the CLI show it.
export function importText(i: Imported): string {
    const medals = [...i.won].filter(([, m]) => m > 0);
    return [
        `${i.won.size} goals won${medals.length ? ` (${medals.map(([g, m]) => `${g} place ${m}`).join(", ")})` : ""}`,
        `${i.open.length} open`,
        `flags: ${i.flags.join(" ") || "none"}`,
        `params: ${JSON.stringify(i.params)}`,
        `stats: ${JSON.stringify(i.stats)}`,
        `skater ${i.skater}, ${i.bindings} skaters' bindings`,
    ].join("\n");
}

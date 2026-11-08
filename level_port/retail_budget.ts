// NOT ORIGINAL - the retail budget: whether a converted level fits the original game's fixed limits - its script pools,
// its script heap, its node-name hash, its rail-name table and its 64 MB main memory block - which an unchanged
// THUG2.exe can't raise (this project's engine raises them: its [memory] settings). Used by the content pipeline's
// retail export (thug2-content-pipeline/retail) to refuse levels that would crash the original game, and meant for the
// level editor's budget meter too.
//
// A level's use of each limit is estimated from its compiled scripts (the .qb files it loads: its node array and
// scripts), counted as the game's script loader allocates while reading them (src/engine/script/load.cpp,
// token_reader.cpp):
//   - every top-level `name = value` and every script: a CSymbolTableEntry;
//   - every structure a CStruct, every entry of one a CComponent (an unnamed structure inside one adds its entries to
//     it), every array a CArray, every vector a CVector, every pair a CPair;
//   - the script heap: each script's code LZSS-packed (+ its 12-byte header), every string, every array's cells;
//   - the node array's nodes (the node manager's name hash, 0x4000 slots) and its rail nodes (RailNode /
//     ClimbingNode: the rail manager's name table, 0x4000 slots - full, the original's adding loops for ever);
// and from the size of its scene, textures and collision (with its sky's: `sceneBytes`) and, for a level loaded from a
// scene archive, what the archive holds while it loads (`archiveBytes`; the caller adds both).
// The estimate is what THUG2's own scripts take with a level up (`baseline`) plus what the installed levels add to
// THUG2's scripts (their level structures, signs and people: counted exactly when the caller gives them, `scripts`,
// else `perInstalled` per level) plus the level's counts times a factor per limit (the objects a level's nodes make at
// run time copy some of their structures: `factors`) - never less than the front end takes before any level
// (`frontEnd`, the pools' peaks there). All measured in this project's engine with the original's sizes
// (thug2-decomp.ini [memory] original_sizes=1) and no data overlay, a level up and settled - CALIBRATION says which
// levels. An estimate, not a promise: a level within MARGINS of a limit is reported as too big.

import { lzssEncode } from "./prx.ts";
import { checksum, tokens } from "./qb.ts";

// The limits, as the original game has them (its script pools' counts - CreateScriptPools; Main's HashItem pool;
// the script region less the pools; the node manager's and the rail manager's hash tables).
export const LIMIT_NAMES = [
    "CComponent",
    "CStruct",
    "CVector",
    "CPair",
    "CArray",
    "CSymbolTableEntry",
    "HashItem",
    "script heap",
    "node names",
    "rail names",
    "main block",
] as const;
export type LimitName = (typeof LIMIT_NAMES)[number];

export const RETAIL_LIMITS: Readonly<Record<LimitName, number>> = {
    CComponent: 86000,
    CStruct: 19800,
    CVector: 9500,
    CPair: 800,
    CArray: 7000,
    CSymbolTableEntry: 12500,
    HashItem: 10000,
    // (the script region, 0x434770 bytes, holds the pools - 2,364,800 bytes - and everything else the scripts take)
    "script heap": 0x434770,
    "node names": 0x4000,
    "rail names": 0x4000,
    // (Mem::Manager's block: the heaps a level's scene, collision and nodes load into)
    "main block": 0x4000000,
};

// The limits with the decomp's retail-limits patch (its src/retail_limits/limits.h, mirrored: kRaisedPools, the
// script heap's 16 MB more beside the pools - the pools' own growth comes with its own room -, kNodeHashSlots,
// kMostRailNodes; the main block grows only by what those raises take, so a level keeps the original's room there).
export const RAISED_LIMITS: Readonly<Record<LimitName, number>> = {
    CComponent: 360000,
    CStruct: 64000,
    CVector: 48000,
    CPair: 1600,
    CArray: 26000,
    CSymbolTableEntry: 45000,
    HashItem: 56000,
    "script heap": 0x434770 + (16 << 20),
    "node names": 0x10000,
    "rail names": 0x7fff,
    "main block": 0x4000000,
};

// What one level's compiled scripts hold, counted as the loader allocates.
export interface QbCounts {
    symbols: number;
    structs: number;
    components: number;
    arrays: number;
    vectors: number;
    pairs: number;
    heapBytes: number; // scripts (packed), strings, array cells
    nodes: number;
    railNodes: number;
    sceneBytes: number; // its .scn.xbx, .tex.xbx and .col.xbx files' and its sky's (not from the scripts: the caller's)
    archiveBytes: number; // loaded from a scene archive: the archive packed plus its biggest file unpacked (else 0)
}

export function emptyCounts(): QbCounts {
    return {
        symbols: 0,
        structs: 0,
        components: 0,
        arrays: 0,
        vectors: 0,
        pairs: 0,
        heapBytes: 0,
        nodes: 0,
        railNodes: 0,
        sceneBytes: 0,
        archiveBytes: 0,
    };
}

export function addCounts(a: QbCounts, b: QbCounts): QbCounts {
    const out = emptyCounts();
    for (const key of Object.keys(out) as (keyof QbCounts)[]) out[key] = a[key] + b[key];
    return out;
}

const T_STRUCT = 0x03;
const T_STRUCT_END = 0x04;
const T_ARRAY = 0x05;
const T_ARRAY_END = 0x06;
const T_EQUALS = 0x07;
const T_COMMA = 0x09;
const T_OPEN = 0x0e;
const T_CLOSE = 0x0f;
const T_NAME = 0x16;
const T_STRING = 0x1b;
const T_LOCAL_STRING = 0x1c;
const T_VECTOR = 0x1e;
const T_PAIR = 0x1f;
const T_SCRIPT = 0x23;
const T_END_SCRIPT = 0x24;
const T_END = 0x00;
const SKIPPED = new Set([0x01, 0x02, 0x2b]); // line ends, numbered line ends, checksum names
const ALLOCATION_BYTES = 16; // a heap block's header (an estimate: the factors absorb the rest)
const SCRIPT_HEADER_BYTES = 12;

const CLASS = checksum("Class");
const RAIL_CLASSES = new Set([checksum("RailNode"), checksum("ClimbingNode")]);

// The counts of one compiled .qb (THUG2's tokens). `nodeArray`: the name of its node array, if it has one (else any
// top-level array named *_NodeArray - or, where the file doesn't spell an array's name, one of structures that all
// have a Class).
export function countQb(data: Uint8Array, nodeArray?: string): QbCounts {
    const all = [...tokens(data, true)];
    const names = new Map<number, string>();
    for (const [, t, payload] of all) {
        if (t === 0x2b) names.set(payload.readUInt32LE(0), payload.subarray(4, payload.length - 1).toString("latin1"));
    }
    const toks = all.filter(([, t]) => !SKIPPED.has(t));
    const counts = emptyCounts();
    const tokenAt = (i: number): number => toks[i]?.[1] ?? T_END;
    const wanted = nodeArray === undefined ? null : checksum(nodeArray);
    const isNodeArray = (name: number): boolean =>
        wanted !== null ? name === wanted : /_nodearray$/i.test(names.get(name) ?? "");

    // a structure's entries from i (after its '{'); returns the index after its '}'. `classOf` gets the Class=.
    const structBody = (start: number, node: { cls: number } | null): number => {
        let i = start;
        for (;;) {
            const t = tokenAt(i);
            if (t === T_STRUCT_END || t === T_END) return i + 1;
            if (t === T_COMMA) {
                i++;
            } else if (t === T_STRUCT) {
                i = structBody(i + 1, node); // (an unnamed structure: its entries are this one's)
            } else if (t === T_NAME && tokenAt(i + 1) === T_EQUALS) {
                counts.components++;
                const key = toks[i]![2].readUInt32LE(0);
                if (node && key === CLASS && tokenAt(i + 2) === T_NAME) node.cls = toks[i + 2]![2].readUInt32LE(0);
                i = value(i + 2);
            } else {
                counts.components++;
                i = value(i);
            }
        }
    };
    // (`nodes`: a node array - "maybe": a top-level array whose name the file doesn't spell, a node array if its
    // structures have a Class)
    const arrayBody = (start: number, nodes: "yes" | "maybe" | "no"): number => {
        let i = start;
        const found = { nodes: 0, rails: 0, classes: 0 };
        for (;;) {
            const t = tokenAt(i);
            if (t === T_ARRAY_END || t === T_END) break;
            if (t === T_COMMA) {
                i++;
                continue;
            }
            counts.heapBytes += 4; // (its cell)
            if (t === T_STRUCT && nodes !== "no") {
                const node = { cls: 0 };
                counts.structs++;
                i = structBody(i + 1, node);
                found.nodes++;
                if (node.cls) found.classes++;
                if (RAIL_CLASSES.has(node.cls)) found.rails++;
            } else {
                i = value(i);
            }
        }
        if (nodes === "yes" || (nodes === "maybe" && found.nodes > 0 && found.classes === found.nodes)) {
            counts.nodes += found.nodes;
            counts.railNodes += found.rails;
        }
        return i + 1;
    };
    // a value from i; returns the index after it
    const value = (i: number, nodes: "yes" | "maybe" | "no" = "no"): number => {
        const t = tokenAt(i);
        switch (t) {
            case T_STRUCT:
                counts.structs++;
                return structBody(i + 1, null);
            case T_ARRAY:
                counts.arrays++;
                counts.heapBytes += ALLOCATION_BYTES;
                return arrayBody(i + 1, nodes);
            case T_VECTOR:
                counts.vectors++;
                return i + 1;
            case T_PAIR:
                counts.pairs++;
                return i + 1;
            case T_STRING:
            case T_LOCAL_STRING:
                counts.heapBytes += toks[i]![2].length + ALLOCATION_BYTES;
                return i + 1;
            case T_OPEN: {
                // an expression: to its ')' (what it makes is made when it's evaluated)
                let depth = 0;
                let j = i;
                do {
                    const k = tokenAt(j);
                    if (k === T_OPEN) depth++;
                    else if (k === T_CLOSE) depth--;
                    else if (k === T_END) return j;
                    j++;
                } while (depth > 0);
                return j;
            }
            default:
                return i + 1;
        }
    };

    let i = 0;
    while (i < toks.length) {
        const [offset, t] = toks[i]!;
        if (t === T_END) break;
        if (t === T_SCRIPT) {
            counts.symbols++;
            let j = i + 1;
            while (j < toks.length && toks[j]![1] !== T_END_SCRIPT) j++;
            // (the code after `script <name>`: 0x23, 0x16 and its checksum)
            const end = j < toks.length ? toks[j]![0] + 1 : data.length;
            const code = data.subarray(offset + 6, end);
            const packed = lzssEncode(code).length;
            counts.heapBytes += Math.min(packed, code.length) + SCRIPT_HEADER_BYTES + ALLOCATION_BYTES;
            i = j + 1;
        } else if (t === T_NAME && tokenAt(i + 1) === T_EQUALS) {
            counts.symbols++;
            const name = toks[i]![2].readUInt32LE(0);
            const nodes = isNodeArray(name) ? "yes" : wanted === null && !names.has(name) ? "maybe" : "no";
            i = value(i + 2, nodes);
        } else {
            i++; // (anything else at the top level: skipped, as the loader does)
        }
    }
    return counts;
}

// --- the estimate ------------------------------------------------------------------------------------------------

// A level measured with the original's sizes ([memory] original_sizes=1) in this project's engine (32-bit: the
// original's item and heap sizes), without its data overlay, up and settled: the "script pools in use" and "memory
// heap" log lines (in use; the main block: its size less its least free).
export interface Measurement {
    level: string;
    installed: string; // the levels of ours in the install with it
    archives?: boolean; // loaded from its archives (else loose)
    raised?: boolean; // at the retail-limits DLL's sizes (no script heap; the main block less what the raises take)
    used: Partial<Record<LimitName, number>>;
}

// What THUG2's own scripts take with a level up and no level of ours installed (`baseline`), what each installed level
// adds to that for every level when the additions aren't counted (its level structure and sign: `perInstalled`), what a
// level's counts take (`factors`: per counted item; HashItem per node; the script heap per byte; the main block per
// byte of the level's scene, textures and collision), and the least the front end takes before any level (`frontEnd`,
// with no level of ours installed). A scene archive's bytes beyond `archiveRoom` (what the main block's top-down heap
// already peaks at before any level) are the main block's too. `games`: a game's own factors where its levels were
// measured (the steepest of them from the same baseline; a level's `game` as its converter names it: THPS3,
// THUG1...) - the levels of one game make objects alike; others take `factors`. `measurements`: what they were fitted
// to.
export interface Calibration {
    baseline: Record<LimitName, number>;
    perInstalled: Record<LimitName, number>;
    factors: Record<LimitName, number>;
    games: Readonly<Record<string, Partial<Record<LimitName, number>>>>;
    frontEnd: Record<LimitName, number>;
    archiveRoom: number;
    measurements: readonly Measurement[];
}

// The count each limit is estimated from.
export function driver(counts: QbCounts, limit: LimitName): number {
    switch (limit) {
        case "CComponent":
            return counts.components;
        case "CStruct":
            return counts.structs;
        case "CVector":
            return counts.vectors;
        case "CPair":
            return counts.pairs;
        case "CArray":
            return counts.arrays;
        case "CSymbolTableEntry":
            return counts.symbols;
        case "HashItem":
            return counts.nodes;
        case "script heap":
            return counts.heapBytes;
        case "node names":
            return counts.nodes;
        case "rail names":
            return counts.railNodes;
        case "main block":
            return counts.sceneBytes;
    }
}

// Fitted 2026-11-08 (again: the installed levels' additions counted exactly - `scripts` - and levels loaded loose).
// Measured levels: THPS2's Chopper Drop, Bullring and Hangar, THPS3's Rio and Shipyard, THPS4's Junkyard, THUG1's
// Moscow and New York, THAW's Kyoto and Santa Monica, Project 8's Beaver Valley and Proving Ground's World (those two
// at the raised sizes: their pools, not their script heap) - in a workspace's copy of THUG2's data exported by the
// content pipeline's retail export, free skate, one skater, with `installed` levels of ours in.
// The pools and the script heap: a line per limit through Chopper Drop (the smallest level) and the steepest of the
// others, as they settle; a game's own factors from the same baseline through its steepest level - its peak where that
// rose above the front end's (Beaver Valley's and World's loads peak up to 11% above where they settle). The main
// block: the levels loaded loose, a line through the smallest and the biggest scene (Junkyard, World), a game's own
// factor where its levels lie above it (THUG1's people and cars, Project 8) - loaded loose, a level's use of it hardly
// follows its scene (the scene's textures and geometry aren't kept there). So the estimate errs on the safe side: each
// measured level is estimated at what was measured or above - the symbol table up to 2% over, the other pools and the
// script heap up to 7% (CVector and HashItem, which follow a level's people and objects more than its counts, up to
// 15%), the main block within 1% (Moscow 14% over).
// A level loaded from a scene archive holds the archive and its files unpacked beside it in the main block while it
// loads: THPS3's Rio ran out of it that way (archiveBytes).
// perInstalled (for a caller that doesn't count the additions) is what the export adds per level without people (2
// symbols, 2 structures with 24 entries, the sign's dot_pos pair, ~500 bytes of strings and script); the people of a
// converter's staging folder add more (THUG1's: 242 profiles - symbols - and their CAS parts).
export const CALIBRATION: Calibration = {
    baseline: {
        CComponent: 49067,
        CStruct: 12128,
        CVector: 772,
        CPair: 251,
        CArray: 2662,
        CSymbolTableEntry: 10437,
        HashItem: 1117,
        "script heap": 3435567,
        "node names": 0,
        "rail names": 0,
        "main block": 31180191,
    },
    perInstalled: {
        CComponent: 24,
        CStruct: 2,
        CVector: 0,
        CPair: 1,
        CArray: 0,
        CSymbolTableEntry: 2,
        HashItem: 0,
        "script heap": 500,
        "node names": 0,
        "rail names": 0,
        "main block": 0,
    },
    factors: {
        CComponent: 1.0642,
        CStruct: 1.1653,
        CVector: 0.9612,
        CPair: 1,
        CArray: 1.0452,
        CSymbolTableEntry: 1.0794,
        HashItem: 1.337,
        "script heap": 2.2052,
        "node names": 1,
        "rail names": 1,
        "main block": 0.0444,
    },
    games: {
        THAW: {
            CComponent: 0.8992,
            CStruct: 1.0628,
            CVector: 0.6608,
            CArray: 1.0307,
            CSymbolTableEntry: 1.0078,
            HashItem: 1.0614,
            "script heap": 4.6491,
        },
        THP8: {
            CComponent: 0.9182,
            CStruct: 1.0184,
            CVector: 0.6155,
            CArray: 1.0043,
            CSymbolTableEntry: 1.0153,
            HashItem: 1.337,
            "main block": 0.0946,
        },
        THPG: {
            CComponent: 0.9132,
            CStruct: 1.0286,
            CVector: 0.6289,
            CArray: 1.0007,
            CSymbolTableEntry: 1.0007,
            HashItem: 1.2119,
            "main block": 0.0444,
        },
        THPS3: {
            CComponent: 1.0305,
            CStruct: 1.1729,
            CVector: 0.6633,
            CArray: 1.0487,
            CSymbolTableEntry: 1.0283,
            HashItem: 0.9781,
            "script heap": 2.2052,
            "main block": 0.0549,
        },
        THPS4: {
            CComponent: 1.0686,
            CStruct: 1.1002,
            CVector: 0.9774,
            CArray: 1.0065,
            CSymbolTableEntry: 1.0054,
            HashItem: 1.0155,
            "script heap": 4.6532,
            "main block": 0.0444,
        },
        THUG1: {
            CComponent: 0.9879,
            CStruct: 1.112,
            CVector: 0.6796,
            CArray: 1.0359,
            CSymbolTableEntry: 1.082,
            HashItem: 1.0664,
            "script heap": 2.9334,
            "main block": 1.2662,
        },
    },
    frontEnd: {
        CComponent: 56494,
        CStruct: 13121,
        CVector: 1090,
        CPair: 301,
        CArray: 3243,
        CSymbolTableEntry: 11062,
        HashItem: 2372,
        "script heap": 3728280,
        "node names": 0,
        "rail names": 0,
        "main block": 0,
    },
    // (the top-down heap's peak before any level: every log's "name=Top Down" peak, 10,400,800)
    archiveRoom: 10400800,
    measurements: [
        {
            level: "thps2_chopperdrop",
            installed: "THPS2's ten",
            archives: true,
            used: {
                CComponent: 50128,
                CStruct: 12269,
                CVector: 972,
                CPair: 261,
                CArray: 2719,
                CSymbolTableEntry: 10509,
                HashItem: 1256,
                "script heap": 3455520,
                "main block": 29020160,
            },
        },
        {
            level: "thps2_bullring",
            installed: "THPS2's ten",
            archives: true,
            used: {
                CComponent: 55350,
                CStruct: 13140,
                CVector: 1893,
                CPair: 261,
                CArray: 3256,
                CSymbolTableEntry: 10907,
                HashItem: 1451,
                "script heap": 3505904,
                "main block": 34232320,
            },
        },
        {
            level: "thps2_hangar",
            installed: "THPS2's ten",
            archives: true,
            used: {
                CComponent: 51509,
                CStruct: 12530,
                CVector: 1230,
                CPair: 261,
                CArray: 2805,
                CSymbolTableEntry: 10763,
                HashItem: 1358,
                "script heap": 3486544,
                "main block": 38818816,
            },
        },
        {
            level: "kyoto",
            installed: "THPS2's ten, Kyoto, Moscow",
            archives: true,
            used: {
                CComponent: 71137,
                CStruct: 17057,
                CVector: 6244,
                CPair: 263,
                CArray: 5396,
                CSymbolTableEntry: 11291,
                HashItem: 5669,
                "script heap": 3606432,
                "main block": 33040384,
            },
        },
        {
            level: "ru",
            installed: "THPS2's ten, Kyoto, Moscow",
            archives: true,
            used: {
                CComponent: 76175,
                CStruct: 18493,
                CVector: 6812,
                CPair: 263,
                CArray: 5441,
                CSymbolTableEntry: 11951,
                HashItem: 6048,
                "script heap": 3666864,
                "main block": 40039424,
            },
        },
        {
            level: "rio",
            installed: "four",
            used: {
                CComponent: 60996,
                CStruct: 14851,
                CVector: 3272,
                CPair: 255,
                CArray: 3830,
                CSymbolTableEntry: 11415,
                HashItem: 3158,
                "script heap": 3607904,
                "main block": 32609280,
            },
        },
        {
            level: "shp",
            installed: "four",
            used: {
                CComponent: 65061,
                CStruct: 16005,
                CVector: 4369,
                CPair: 255,
                CArray: 4230,
                CSymbolTableEntry: 12095,
                HashItem: 3643,
                "script heap": 3662336,
                "main block": 32588800,
            },
        },
        {
            level: "jnk",
            installed: "four",
            used: {
                CComponent: 66144,
                CStruct: 16471,
                CVector: 4687,
                CPair: 255,
                CArray: 4603,
                CSymbolTableEntry: 11367,
                HashItem: 4779,
                "script heap": 3626976,
                "main block": 31617024,
            },
        },
        {
            level: "z_sm",
            installed: "four",
            archives: true,
            used: {
                CComponent: 66742,
                CStruct: 16385,
                CVector: 5132,
                CPair: 255,
                CArray: 5033,
                CSymbolTableEntry: 11105,
                HashItem: 4412,
                "script heap": 3627408,
                "main block": 32139264,
            },
        },
        {
            level: "ru",
            installed: "seven",
            used: {
                CComponent: 76879,
                CStruct: 18717,
                CVector: 6812,
                CPair: 258,
                CArray: 5448,
                CSymbolTableEntry: 11976,
                HashItem: 6048,
                "script heap": 3681184,
                "main block": 39169024,
            },
        },
        {
            level: "ny",
            installed: "seven",
            used: {
                CComponent: 81501,
                CStruct: 19756,
                CVector: 7278,
                CPair: 258,
                CArray: 5673,
                CSymbolTableEntry: 12077,
                HashItem: 6512,
                "script heap": 3708416,
                "main block": 44685312,
            },
        },
        {
            level: "thp8_net_beavervalley",
            installed: "seven",
            raised: true,
            used: {
                CComponent: 253428,
                CStruct: 43210,
                CVector: 36957,
                CPair: 258,
                CArray: 19683,
                CSymbolTableEntry: 14358,
                HashItem: 40316,
                "main block": 47704544,
            },
        },
        {
            level: "thpg_net_wholeworld",
            installed: "one",
            raised: true,
            used: {
                CComponent: 259423,
                CStruct: 43008,
                CVector: 39113,
                CPair: 252,
                CArray: 21358,
                CSymbolTableEntry: 17237,
                HashItem: 37544,
                "main block": 54239712,
            },
        },
    ],
};

// A level within this share of a limit counts as too big (the estimate's error, and what playing adds).
export const MARGIN = 0.05;
// Per limit: the symbol table's use doesn't grow while a level is played (measured: 3 entries at most), so only the
// estimate's error counts there.
export const MARGINS: Readonly<Record<LimitName, number>> = {
    ...(Object.fromEntries(LIMIT_NAMES.map((l) => [l, MARGIN])) as Record<LimitName, number>),
    CSymbolTableEntry: 0.02,
};

export interface BudgetLine {
    limit: LimitName;
    estimate: number;
    max: number;
    share: number; // estimate / max
    ok: boolean; // within max less the margin
}

export interface Budget {
    ok: boolean;
    lines: BudgetLine[];
    over: LimitName[];
}

// What the installed levels' additions to THUG2's own scripts take of a limit (`scripts`: their counts, as countQb
// gives them; HashItem, the names and the main block: nothing).
function added(scripts: QbCounts, limit: LimitName): number {
    return ["HashItem", "node names", "rail names", "main block"].includes(limit) ? 0 : driver(scripts, limit);
}

// A level's use of each limit with `installed` levels of ours in the install (this one among them) - or, given
// `scripts`, with what they add to THUG2's scripts counted (the export's); `game`: the level's (its own factors).
export function estimate(
    counts: QbCounts,
    installed = 1,
    calibration: Calibration = CALIBRATION,
    scripts?: QbCounts,
    game?: string,
): Record<LimitName, number> {
    const out = {} as Record<LimitName, number>;
    const own = game === undefined ? undefined : calibration.games[game.toUpperCase()];
    for (const limit of LIMIT_NAMES) {
        const ours = scripts ? added(scripts, limit) : calibration.perInstalled[limit] * Math.max(0, installed);
        const factor = own?.[limit] ?? calibration.factors[limit];
        let level = calibration.baseline[limit] + ours + factor * driver(counts, limit);
        if (limit === "main block") level += Math.max(0, counts.archiveBytes - calibration.archiveRoom);
        out[limit] = Math.round(Math.max(level, calibration.frontEnd[limit] + ours));
    }
    return out;
}

// A level's estimate against the limits (`installed`: the levels of ours in the install with it; `limits`: the
// original's; `margin`: one for every limit, else MARGINS'; `scripts`, `game`: estimate's).
export function checkBudget(
    counts: QbCounts,
    installed = 1,
    limits: Readonly<Record<LimitName, number>> = RETAIL_LIMITS,
    margin?: number,
    calibration: Calibration = CALIBRATION,
    scripts?: QbCounts,
    game?: string,
): Budget {
    const estimates = estimate(counts, installed, calibration, scripts, game);
    const lines = LIMIT_NAMES.map((limit): BudgetLine => {
        const max = limits[limit];
        const value = estimates[limit];
        const room = 1 - (margin ?? MARGINS[limit]);
        return { limit, estimate: value, max, share: value / max, ok: value <= max * room };
    });
    const over = lines.filter((l) => !l.ok).map((l) => l.limit);
    return { ok: over.length === 0, lines, over };
}

// "retail OK (closest: CComponent 81%)" / "too big for retail: CComponent 104% (89,440 of 86,000), ..."
export function budgetText(budget: Budget): string {
    const pct = (l: BudgetLine): string => `${Math.round(l.share * 100)}%`;
    if (budget.ok) {
        const closest = [...budget.lines].sort((a, b) => b.share - a.share)[0]!;
        return `retail OK (closest: ${closest.limit} ${pct(closest)} of ${closest.max})`;
    }
    return `too big for retail: ${budget.lines
        .filter((l) => !l.ok)
        .map((l) => `${l.limit} ${pct(l)} (${l.estimate} of ${l.max})`)
        .join(", ")}`;
}

// NOT ORIGINAL - what a port changed in a script, statement by statement (round SCRIPTDIFF): the source game's script
// against the one the port runs in its place, both as words, lined up by their statements. Every change is reduced to
// its pattern - a statement left out or added (by its command), or the words a statement has instead of the source's -
// so that each kind of change is looked at once, with every script it is in, instead of script by script. A
// converter's command (THPS4's thps4_levels/port_diff.ts) pairs the scripts and keeps the reviewed patterns with why
// each is the same as the source's, or isn't.

import type { Tok } from "./script_port.ts";
import { EOL } from "./script_port.ts";

const WORDS: Readonly<Record<number, string>> = {
    3: "{",
    4: "}",
    5: "[",
    6: "]",
    7: "=",
    8: ".",
    9: ",",
    10: "-",
    11: "+",
    12: "/",
    13: "*",
    14: "(",
    15: ")",
    17: "==",
    18: "<",
    19: "<=",
    20: ">",
    21: ">=",
    32: "while",
    33: "repeat",
    34: "break",
    36: "endscript",
    37: "if",
    38: "else",
    39: "elseif",
    40: "endif",
    41: "return",
    44: "<...>",
    46: "jump",
    47: "random",
    48: "random_range",
    50: "or",
    51: "and",
    57: "not",
    60: "switch",
    61: "endswitch",
    62: "case",
    63: "default",
    64: "random_no_repeat",
    65: "random_permute",
    66: ":",
    71: "if",
    72: "else",
    73: "break",
};
const NAME = 0x16;
const INT = 0x17;
const FLOAT = 0x1a;
const STRING = 0x1b;
const LOCAL_STRING = 0x1c;
const PARAM = 0x2d;
const SHORT_JUMP = 0x49;
const JUMP = 0x2e;
const RANDOMS = [0x2f, 0x30, 0x40, 0x41];
const NUMBER = /^-?\d+(\.\d+)?$/;

// A script's statements as lists of words: a name by `word` (the converter's: lower case, its own prefixes taken off),
// a number by its value, a string quoted, an operator by its spelling.
export function statements(body: readonly Tok[], word: (name: number) => string): string[][] {
    const out: string[][] = [];
    let line: string[] = [];
    // (a statement's structure or array written over several lines is one statement: how a compiler laid it out isn't
    // a change)
    let depth = 0;
    let last = -1;
    for (const [k, t] of body.entries()) {
        // (THUG2's switch writes a jump to the next case after each case - 0x49 -: the compiled form, not a statement)
        if (t.t === SHORT_JUMP) continue;
        if (t.t === 0x03 || t.t === 0x05 || t.t === 0x0e) depth += 1;
        else if (t.t === 0x04 || t.t === 0x06 || t.t === 0x0f) depth = Math.max(0, depth - 1);
        if (EOL.includes(t.t)) {
            // (a random's choices, one per line in THPS4's scripts - `random` / `jump` ahead of each -: one statement)
            if (depth > 0 || RANDOMS.includes(last) || body[k + 1]?.t === JUMP) continue;
            if (line.length) out.push(line);
            line = [];
            continue;
        }
        last = t.t;
        const name = t.name();
        if (t.t === NAME && name !== null) line.push(word(name));
        else if (t.t === PARAM) line.push("<>");
        else if (t.t === INT) line.push(String(t.p.readInt32LE(0)));
        else if (t.t === FLOAT) line.push(String(Math.round(t.p.readFloatLE(0) * 1000) / 1000));
        else if (t.t === STRING || t.t === LOCAL_STRING)
            line.push(JSON.stringify(t.p.toString("latin1").replace(/\0+$/, "")));
        else line.push(WORDS[t.t] ?? `#${t.t.toString(16)}`);
    }
    if (line.length) out.push(line);
    return out;
}

// The pairs [i, j] of a longest common subsequence of a and b.
function common(a: readonly string[], b: readonly string[]): [number, number][] {
    const n = a.length;
    const m = b.length;
    const len: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--)
            len[i]![j] = a[i] === b[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
    const out: [number, number][] = [];
    for (let i = 0, j = 0; i < n && j < m; )
        if (a[i] === b[j]) out.push([i++, j++]);
        else if (len[i + 1]![j]! >= len[i]![j + 1]!) i++;
        else j++;
    return out;
}

// The runs of a and b between the pairs `common` keeps: [a's run, b's run] each.
function gaps(a: readonly string[], b: readonly string[]): [string[], string[]][] {
    const out: [string[], string[]][] = [];
    let i = 0;
    let j = 0;
    for (const [ki, kj] of [...common(a, b), [a.length, b.length] as [number, number]]) {
        if (ki > i || kj > j) out.push([a.slice(i, ki), b.slice(j, kj)]);
        i = ki + 1;
        j = kj + 1;
    }
    return out;
}

// A statement's command: its first name (`if <command>`'s, `<object> : <command>`'s).
export function command(s: readonly string[]): string {
    const k = s.indexOf(":");
    const rest = k >= 0 && k < 3 ? s.slice(k + 1) : s;
    return rest.find((w) => !["if", "not", "elseif", "(", "<>", "=", "{"].includes(w)) ?? rest.join(" ");
}

export interface Hunk {
    before: string[]; // the source's statements here
    after: string[]; // the port's
    patterns: string[];
}

// A change's patterns: a statement left out ("- <command>") or added ("+ <command>"); in statements written another way,
// each run of words lost and gained ("~ <command>: <lost> => <gained>"), a literal - a number, a string - by its kind (the
// place's value, not the change's).
export function patterns(before: readonly string[][], after: readonly string[][]): string[] {
    if (after.length === 0) return before.map((s) => `- ${command(s)}`);
    if (before.length === 0) return after.map((s) => `+ ${command(s)}`);
    const kind = (w: string): string => (NUMBER.test(w) ? "<number>" : w.startsWith('"') ? "<text>" : w);
    // (numbers and the brackets around them, one run: a list of numbers is one value)
    const words = (run: readonly string[]): string =>
        run
            .map(kind)
            .join(" ")
            .replace(/(?:[[\]] |<number> )*(?:<number>|[[\]])(?: (?:<number>|[[\]]))*/g, (m) =>
                m.includes("<number>") ? "<numbers>" : m,
            )
            // (a list's items are the place's: the list, by its kind)
            .replace(/\[ [^[\]]* \]/g, "[...]");
    const out: string[] = [];
    if (before.length === after.length) {
        for (let k = 0; k < before.length; k++)
            for (const [lost, gained] of gaps(before[k]!, after[k]!))
                out.push(`~ ${command(before[k]!)}: ${words(lost)} => ${words(gained)}`);
        return out;
    }
    const a = before.flatMap((s) => [...s, "/"]);
    const b = after.flatMap((s) => [...s, "/"]);
    for (const [lost, gained] of gaps(a, b)) out.push(`~ ${command(before[0]!)}: ${words(lost)} => ${words(gained)}`);
    return out;
}

// The changes from the source's script to the port's, each with its patterns.
export function diff(source: readonly string[][], port: readonly string[][]): Hunk[] {
    const line = (s: readonly string[]): string => s.join(" ");
    const a = source.map(line);
    const b = port.map(line);
    const out: Hunk[] = [];
    let i = 0;
    let j = 0;
    for (const [ki, kj] of [...common(a, b), [a.length, b.length] as [number, number]]) {
        if (ki > i || kj > j)
            out.push({
                before: a.slice(i, ki),
                after: b.slice(j, kj),
                patterns: patterns(source.slice(i, ki), port.slice(j, kj)),
            });
        i = ki + 1;
        j = kj + 1;
    }
    return out;
}

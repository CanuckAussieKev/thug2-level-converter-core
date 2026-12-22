// NOT ORIGINAL - argument lists the games' script parser can't get past (round EMPTYPARAMS): a `=` where a value
// should be. THPS4's levels have them: a ParticleEmitter node's TriggerScript written by the level tool with its
// fields left empty - `CreateParticleSystem name=Particle_UnNamed max= emitscript= texture=particle_test01 ...`,
// compiled as name `=` name `=` name ... (THPS4's data\levels\Hof\Hof.qb, Jnk\jnk.qb, Sch\Sch.qb).
//
// What the parser does with one (the same in THPS4.exe and THUG2): parse_arguments (THPS4 0x0040F3B0, THUG2
// 0x00470F30) reads `max =` and hands the next token to add_parameter (THPS4 0x0040E940, THUG2 0x00470130), which
// takes it as max's value (the name emitscript). The next token is the second `=`: parse_arguments' table (THPS4
// 0x0040F898 / 0x0040F8B4: token 7 -> case 6, 0x0040F6B5 -> 0x0040F875) hands it to add_parameter as an unnamed value,
// whose default case returns the token it was given - the loop never moves on. A statement like that hangs the game
// the moment it runs; its command is never called. THPS4 never runs one: every such statement is in the TriggerScript
// of a ParticleEmitter node that nothing creates (no Create / CreatedAtStart / prefix of it in THPS4's scripts).
// parse_structure (THUG2 0x00471860) does the same inside a structure.
//
// The rule (core's script translation, script_port.ts Translator.command): such a statement is written as THPS4 runs
// it - its command never runs -, i.e. left out (noted, drop audit). `strandedEquals` finds them; `main` audits .qb
// files (a source game's, or a converted level's THUG2 ones) for any left.
//
//   node level_port/qb_arguments.ts [--game thps3|thps4|thug1|thug2] <folder or .qb> ...
//
// --game: the files' random-token layout (qb.RANDOM_WEIGHTS; default thug2 - converted output). Prints every
// statement found and the count; exit status 1 when there is one. Read only.

import * as fs from "node:fs";
import * as path from "node:path";
import { exitWith, helpFromHeader, isMain, print, runMain } from "../lib/cli.ts";
import { decodeLatin1 } from "../lib/text.ts";
import * as prx from "./prx.ts";
import * as qb from "./qb.ts";
import { randomFit } from "./qb_format_check.ts";

const EQUALS = 0x07;
const NAME = 0x16;
const EOLS: ReadonlySet<number> = new Set([0x01, 0x02]);
const OPEN_PAREN = 0x0e;
const CLOSE_PAREN = 0x0f;
const STRUCT_OPEN = 0x03;
const STRUCT_CLOSE = 0x04;
const ARRAY_OPEN = 0x05;
const ARRAY_CLOSE = 0x06;
const LOCAL = 0x2d; // <name>: a 0x2D then the name

// The indices of the `=` tokens in a statement's tokens (its token types, line ends inside brackets allowed) that the
// parser can't get past: a `=` where an argument should start - after a value (`max = emitscript =`) or another `=`.
// A `=` after a key name at an argument's start is the key's, and a parenthesised expression (a comparison) is skipped
// whole.
export function strandedEquals(types: readonly number[]): number[] {
    const out: number[] = [];
    let k = 0;
    const n = types.length;
    const skipParens = (at: number): number => {
        // from a `(`: past its `)`
        let depth = 0;
        for (let j = at; j < n; j++) {
            if (types[j] === OPEN_PAREN) depth++;
            else if (types[j] === CLOSE_PAREN && --depth === 0) return j + 1;
        }
        return n;
    };
    while (k < n) {
        const t = types[k]!;
        if (EOLS.has(t) || t === STRUCT_OPEN || t === STRUCT_CLOSE || t === ARRAY_OPEN || t === ARRAY_CLOSE) {
            k++;
            continue;
        }
        if (t === OPEN_PAREN) {
            k = skipParens(k);
            continue;
        }
        if (t === EQUALS) {
            // (`list[i] = value`: an element set - the interpreter's, not an argument)
            if (types[k - 1] !== ARRAY_CLOSE) out.push(k);
            k++;
            continue;
        }
        let e = k + 1;
        while (e < n && EOLS.has(types[e]!)) e++;
        if (t === NAME && types[e] === EQUALS) {
            // key = value: the `=` and the value may be on later lines inside a structure (parse_structure skips the
            // line ends - THUG2's cas_skater_m.qb has `v` / `= 30` on two lines)
            let v = e + 1;
            while (v < n && EOLS.has(types[v]!)) v++;
            if (v >= n) return out;
            const vt = types[v]!;
            if (vt === OPEN_PAREN) k = skipParens(v);
            else if (vt === EQUALS)
                k = v; // (`key = =`: the second is stranded - found on the next turn)
            else if (vt === STRUCT_OPEN || vt === ARRAY_OPEN)
                k = v; // (the structure's own arguments: walked on)
            else if (vt === LOCAL && types[v + 1] === NAME) k = v + 2;
            else k = v + 1;
            continue;
        }
        k++;
    }
    return out;
}

export interface Stranded {
    file: string;
    offset: number; // of the statement's first token
    text: string; // the statement, its names as the file's checksum table spells them
}

// The statements of a .qb's tokens: split at line ends outside brackets (a structure / array spanning lines is one).
function statementsOf(toks: readonly qb.Token[]): qb.Token[][] {
    const out: qb.Token[][] = [];
    let line: qb.Token[] = [];
    let depth = 0;
    for (const tok of toks) {
        const t = tok[1];
        if (t === 0x2b || t === 0x00) continue;
        if (EOLS.has(t) && depth === 0) {
            if (line.length) out.push(line);
            line = [];
            continue;
        }
        if (t === STRUCT_OPEN || t === ARRAY_OPEN) depth++;
        else if ((t === STRUCT_CLOSE || t === ARRAY_CLOSE) && depth > 0) depth--;
        // (script / endscript start and end a body's statements)
        if (t === 0x23 || t === 0x24) {
            if (line.length) out.push(line);
            line = [];
            depth = 0;
            continue;
        }
        line.push(tok);
    }
    if (line.length) out.push(line);
    return out;
}

function tokenText(tok: qb.Token, names: ReadonlyMap<number, string>): string {
    const [, t, p] = tok;
    if (t === NAME) return names.get(p.readUInt32LE(0)) ?? `#${p.readUInt32LE(0).toString(16)}`;
    if (t === EQUALS) return "=";
    if (t === 0x17) return String(p.readInt32LE(0));
    if (t === 0x1a) return String(p.readFloatLE(0));
    if (t === 0x1b) return JSON.stringify(decodeLatin1(qb.rstripNul(p)));
    return `<${t.toString(16)}>`;
}

// Every statement of a .qb's bytes the parser can't get past.
export function strandedIn(file: string, data: Uint8Array, weights: boolean): Stranded[] {
    const toks = [...qb.tokens(data, weights)];
    const names = new Map<number, string>();
    for (const [, t, p] of toks)
        if (t === 0x2b) names.set(p.readUInt32LE(0), decodeLatin1(p.subarray(4, p.length - 1)));
    const out: Stranded[] = [];
    for (const statement of statementsOf(toks)) {
        if (!strandedEquals(statement.map(([, t]) => t)).length) continue;
        const text = statement.map((tok) => tokenText(tok, names)).join(" ");
        out.push({ file, offset: statement[0]![0], text: text.length > 240 ? `${text.slice(0, 240)}...` : text });
    }
    return out;
}

// strandedIn over a .qb or every .qb under a folder (loose, and in .pre / .prx archives: "<archive>:<entry>"). Each
// file read in the random-token layout it fits (qb_format_check.ts randomFit: a converted game's overlay holds the
// source games' career scripts in their own layout beside THUG2 ones); `weights` when it fits both or neither.
export function strandedUnder(where: string, weights: boolean): { files: number; found: Stranded[] } {
    const result = { files: 0, found: [] as Stranded[] };
    const one = (label: string, data: Uint8Array): void => {
        result.files += 1;
        const withWeights = randomFit(data, true).fits;
        const without = randomFit(data, false).fits;
        result.found.push(...strandedIn(label, data, withWeights === without ? weights : withWeights));
    };
    const walk = (p: string): void => {
        if (fs.statSync(p).isDirectory()) {
            for (const name of fs.readdirSync(p)) walk(path.join(p, name));
            return;
        }
        const lower = p.toLowerCase();
        if (lower.endsWith(".qb")) one(p, fs.readFileSync(p));
        else if (lower.endsWith(".pre") || lower.endsWith(".prx")) {
            let entries: [string, Buffer][];
            try {
                entries = [...prx.entries(p, (name) => name.toLowerCase().endsWith(".qb"))];
            } catch {
                return; // (an archive of another kind: no scripts read from it)
            }
            for (const [name, data] of entries) one(`${p}:${name}`, data);
        }
    };
    walk(where);
    return result;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
    let game: qb.QbGame = "thug2";
    const wheres: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--game") {
            const g = argv[++i] ?? "";
            if (!Object.hasOwn(qb.RANDOM_WEIGHTS, g))
                exitWith(`--game: one of ${Object.keys(qb.RANDOM_WEIGHTS).join(", ")}`);
            game = g as qb.QbGame;
        } else wheres.push(argv[i]!);
    }
    if (!wheres.length) exitWith("no folder given (--help)");
    let total = 0;
    for (const where of wheres) {
        const { files, found } = strandedUnder(where, qb.RANDOM_WEIGHTS[game]);
        print(`${where}: ${files} .qb, ${found.length} statements with a "=" where a value should be`);
        for (const s of found) print(`    ${s.file} @0x${s.offset.toString(16)}: ${s.text}`);
        total += found.length;
    }
    return total ? 1 : 0;
}

if (isMain(import.meta.url)) {
    helpFromHeader(import.meta.url);
    await runMain(() => main());
}

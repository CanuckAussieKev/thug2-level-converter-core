// NOT ORIGINAL - which random-token layout a game's .qb files are written in (round RNDTOK): every .qb under the
// folders - loose, and inside .pre / .prx archives - read both ways, with the u16 weights in its random tokens (0x2F /
// 0x37 / 0x40 / 0x41: THUG1's, THUG2's) and without (THPS3's, THPS4's). A reading fits a file when it ends on the file's
// 0x00 token and every random's jump offsets land on token starts. Prints the counts; with --game it checks them
// against qb.RANDOM_WEIGHTS - exit status 1 when a file fits only the other layout, or fits neither.
//
//   node level_port/qb_format_check.ts [--game thps3|thps4|thug1|thug2] <data folder> ...
//
// e.g. node level_port/qb_format_check.ts --game thps4 C:\Games\THPS4\Game\data
// Read only.

import * as fs from "node:fs";
import * as path from "node:path";
import { exitWith, helpFromHeader, isMain, print, runMain } from "../lib/cli.ts";
import * as prx from "./prx.ts";
import * as qb from "./qb.ts";

const RANDOMS: ReadonlySet<number> = new Set([0x2f, 0x37, 0x40, 0x41]);

// A file's tokens read with / without the weights: whether the reading fits it, and how many random tokens it saw.
export function randomFit(data: Uint8Array, weights: boolean): { fits: boolean; randoms: number } {
    let toks: qb.Token[];
    try {
        toks = [...qb.tokens(data, weights)];
    } catch {
        return { fits: false, randoms: 0 };
    }
    const starts = new Set(toks.map(([offset]) => offset));
    let randoms = 0;
    let fits = true;
    for (const [offset, t, p] of toks) {
        if (!RANDOMS.has(t)) continue;
        randoms += 1;
        if (p.length < 4) {
            fits = false;
            continue;
        }
        const n = p.readUInt32LE(0);
        const base = 4 + (weights ? 2 * n : 0);
        if (p.length < base + 4 * n) {
            fits = false;
            continue;
        }
        for (let m = 0; m < n; m++)
            if (!starts.has(offset + 1 + base + 4 * m + 4 + p.readUInt32LE(base + 4 * m))) fits = false;
    }
    const last = toks[toks.length - 1];
    if (last === undefined || last[1] !== 0x00 || last[0] + 1 !== data.length) fits = false;
    return { fits, randoms };
}

export interface RandomAudit {
    files: number;
    withRandoms: number; // files with a random token in either reading
    onlyWeighted: string[]; // files only the reading with weights fits
    onlyUnweighted: string[]; // files only the reading without fits
    neither: string[];
}

// randomFit over every .qb under `folder` (loose, and in its .pre / .prx archives: "<archive>:<entry>").
export function randomWeightsAudit(folder: string): RandomAudit {
    const audit: RandomAudit = { files: 0, withRandoms: 0, onlyWeighted: [], onlyUnweighted: [], neither: [] };
    const one = (label: string, data: Uint8Array): void => {
        audit.files += 1;
        const w = randomFit(data, true);
        const n = randomFit(data, false);
        if (w.randoms || n.randoms) audit.withRandoms += 1;
        if (w.fits && !n.fits) audit.onlyWeighted.push(label);
        else if (n.fits && !w.fits) audit.onlyUnweighted.push(label);
        else if (!w.fits && !n.fits) audit.neither.push(label);
    };
    const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            const lower = e.name.toLowerCase();
            if (e.isDirectory()) walk(p);
            else if (lower.endsWith(".qb")) one(path.relative(folder, p), fs.readFileSync(p));
            else if (lower.endsWith(".pre") || lower.endsWith(".prx")) {
                let entries: [string, Buffer][];
                try {
                    entries = [...prx.entries(p, (name) => name.toLowerCase().endsWith(".qb"))];
                } catch {
                    continue; // (an archive of another kind: no scripts read from it)
                }
                for (const [name, data] of entries) one(`${path.relative(folder, p)}:${name}`, data);
            }
        }
    };
    walk(folder);
    return audit;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
    let game: qb.QbGame | null = null;
    const folders: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--game") {
            const g = argv[++i] ?? "";
            if (!Object.hasOwn(qb.RANDOM_WEIGHTS, g))
                exitWith(`--game: one of ${Object.keys(qb.RANDOM_WEIGHTS).join(", ")}`);
            game = g as qb.QbGame;
        } else folders.push(argv[i]!);
    }
    if (!folders.length) exitWith("no folder given (--help)");
    let bad = 0;
    for (const folder of folders) {
        const a = randomWeightsAudit(folder);
        print(
            `${folder}: ${a.files} .qb, ${a.withRandoms} with randoms; fit only with weights ${a.onlyWeighted.length}, ` +
                `only without ${a.onlyUnweighted.length}, neither ${a.neither.length}`,
        );
        for (const f of a.neither.slice(0, 5)) print(`    neither: ${f}`);
        if (game === null) continue;
        const wrong = qb.RANDOM_WEIGHTS[game] ? a.onlyUnweighted : a.onlyWeighted;
        for (const f of wrong.slice(0, 5)) print(`    not ${game}'s layout: ${f}`);
        if (wrong.length || a.neither.length) bad += 1;
        else print(`    ${game}: ${qb.RANDOM_WEIGHTS[game] ? "with" : "without"} weights - every file fits`);
    }
    return bad ? 1 : 0;
}

if (isMain(import.meta.url)) {
    helpFromHeader(import.meta.url);
    await runMain(() => main());
}

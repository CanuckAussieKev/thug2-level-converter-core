// NOT ORIGINAL - the proof that QB and TypeScript are interchangeable: every .qb under the folders given - loose, and
// inside every .prx there (the localised .prf / .prd too) - translated to TypeScript and data (qb_to_ts.ts) and
// compiled back (compile_qb.ts) gives the file's own bytes. Each distinct file once (by its bytes). With --localize
// each file's text is first given translation tokens (localize.ts, as the decomp's unpack does) and compiled back
// through the language table those tokens make (Data\lang\en.json's form) - the tr("...") path. --meaning also compiles
// each without its layout record (as an edited file is) and reads it back: every script the same code, every global
// the same value (emit_data.ts globalValue) - what a definition's edit keeps.
//
//   node level_port/qbts/roundtrip.ts <folder>... [--localize] [--meaning] [--list]
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { isMain } from "../../lib/cli.ts";
import { entries } from "../prx.ts";
import { compileQb } from "./compile_qb.ts";
import { globalValue } from "./emit_data.ts";
import type { ModuleIR } from "./ir.ts";
import { Localizer } from "./localize.ts";
import { translateQb } from "./qb_to_ts.ts";
import { definitionBytes } from "./qb_writer.ts";
import { readIR } from "./reader.ts";

export type QbFile = { where: string; name: string; bytes: Buffer };

const ARCHIVE = /\.(prx|prf|prd)$/i;

// Every .qb under `folder`: loose ones and the archives' (by their entry's name), with where each is.
export function* qbFiles(folder: string): Generator<QbFile> {
    if (!existsSync(folder)) return;
    const walk = function* (path: string): Generator<string> {
        if (statSync(path).isDirectory()) for (const name of readdirSync(path).sort()) yield* walk(join(path, name));
        else yield path;
    };
    for (const path of walk(folder)) {
        if (/\.qb$/i.test(path)) yield { where: relative(folder, path), name: path, bytes: readFileSync(path) };
        else if (ARCHIVE.test(path))
            for (const [name, bytes] of entries(path, (n) => /\.qb$/i.test(n)))
                yield { where: `${relative(folder, path)}:${name}`, name, bytes };
    }
}

export type RoundTrip = {
    files: number; // (every .qb found)
    distinct: number;
    identical: number;
    different: { where: string; fault: string }[];
    meaning?: { same: number; different: { where: string; fault: string }[] };
};

// Whether `back` (compiled without its layout) means what `original` does: the same canonical code for each script,
// the same value for each global.
function sameMeaning(original: ModuleIR, back: ModuleIR): string | undefined {
    if (original.definitions.length !== back.definitions.length)
        return `${back.definitions.length} definitions of ${original.definitions.length}`;
    for (let i = 0; i < original.definitions.length; i++) {
        const a = original.definitions[i]!;
        const b = back.definitions[i]!;
        if (a.kind !== b.kind || a.name !== b.name) return `definition ${i}: another kind or name`;
        if (a.kind === "script") {
            if (!definitionBytes(a).equals(definitionBytes(b))) return `script ${i}: other code`;
        } else if (b.kind === "global") {
            const key = (n: number) => `#${n}`;
            if (JSON.stringify(globalValue(a.value, key)) !== JSON.stringify(globalValue(b.value, key)))
                return `global ${i}: another value`;
        }
    }
    return undefined;
}

export function roundTrip(
    folders: string[],
    options: { localize?: boolean; meaning?: boolean; progress?: (done: number) => void } = {},
): RoundTrip {
    const seen = new Set<string>();
    const out: RoundTrip = { files: 0, distinct: 0, identical: 0, different: [] };
    if (options.meaning) out.meaning = { same: 0, different: [] };
    const localizer = new Localizer();
    for (const folder of folders)
        for (const file of qbFiles(folder)) {
            out.files++;
            const hash = createHash("sha1").update(file.bytes).digest("hex");
            if (seen.has(hash)) continue;
            seen.add(hash);
            out.distinct++;
            const source = file.name.replace(/\//g, "\\").toLowerCase();
            const where = `${folder}: ${file.where}`;
            let made: ReturnType<typeof translateQb>;
            try {
                made = translateQb(file.bytes, source, {
                    ...(options.localize
                        ? { localize: (ir: ModuleIR) => void localizer.localize(source, ir, {}) }
                        : {}),
                });
            } catch (e) {
                out.different.push({ where, fault: `doesn't translate: ${(e as Error).message}` });
                continue;
            }
            // (compiled back as a game folder would: the tokens' texts from the language table)
            const table = localizer.tables.en ?? {};
            const text = (token: string) => table[token];
            let back: Buffer | undefined;
            try {
                back = compileQb(made.ts, made.json, { file: where, text });
            } catch (e) {
                out.different.push({ where, fault: (e as Error).message });
            }
            if (back?.equals(file.bytes)) out.identical++;
            else if (back) out.different.push({ where, fault: made.fault ?? "compiled back to other bytes" });
            if (out.meaning) {
                try {
                    const plain = compileQb(made.ts, made.json, { file: where, text, layout: false });
                    const fault = sameMeaning(readIR(file.bytes, source), readIR(plain, source));
                    if (fault === undefined) out.meaning.same++;
                    else out.meaning.different.push({ where, fault });
                } catch (e) {
                    out.meaning.different.push({ where, fault: (e as Error).message });
                }
            }
            options.progress?.(out.distinct);
        }
    return out;
}

if (isMain(import.meta.url)) {
    const args = process.argv.slice(2);
    const folders = args.filter((a) => !a.startsWith("--"));
    if (!folders.length)
        throw Error("Usage: node level_port/qbts/roundtrip.ts <folder>... [--localize] [--meaning] [--list]");
    const result = roundTrip(folders, {
        localize: args.includes("--localize"),
        meaning: args.includes("--meaning"),
        progress: (n) => {
            if (n % 100 === 0) process.stderr.write(`${n} files...\n`);
        },
    });
    console.log(
        `${result.files} .qb files (${result.distinct} distinct): ${result.identical} compiled back byte for byte, ` +
            `${result.different.length} not`,
    );
    for (const d of result.different.slice(0, args.includes("--list") ? undefined : 20))
        console.log(`  ${d.where}: ${d.fault}`);
    if (result.meaning) {
        console.log(
            `without their layout: ${result.meaning.same} the same meaning, ${result.meaning.different.length} not`,
        );
        for (const d of result.meaning.different.slice(0, args.includes("--list") ? undefined : 20))
            console.log(`  ${d.where}: ${d.fault}`);
    }
    if (result.different.length || result.meaning?.different.length) process.exitCode = 1;
}

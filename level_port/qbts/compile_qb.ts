// NOT ORIGINAL - TypeScript -> QB: a script file's .ts (emit_ts.ts's form, hand edits within it - ts_to_ir.ts) and its
// .json (its globals - qb_data.ts) compiled back into the .qb file's bytes. Each definition is written canonically
// (qb_writer.ts) and then laid out as the file it was made from was, by the .ts's layout record (`// qb-layout {...}`,
// layout.ts) when the definition is the one the record was made for (its canonical bytes' fingerprint); the checksum
// names are the manifest's (`// qb-file {...}`), in its order, and a name spelled anew in the .ts is added after them.
// So a file nobody edited comes back byte for byte (qb_to_ts.ts makes the record; roundtrip.ts proves it on every
// .qb of the game), and an edited definition is written canonically - the same meaning, the game's layout.
//
//   node level_port/qbts/compile_qb.ts <file.ts> <out.qb> [--lang <Data\lang\en.json>]   (its .json: beside the .ts)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isMain } from "../../lib/cli.ts";
import { type QbDataValue, readQbData } from "../qb_data.ts";
import type { Definition, Expr, Field } from "./ir.ts";
import { applyLayout, type DefLayout } from "./layout.ts";
import { definitionBytes, nameRecords } from "./qb_writer.ts";
import { readTs, type TsDefinition, TsFault } from "./ts_to_ir.ts";

// The record of a file's layout (the .ts's `// qb-layout` line): the order of its definitions (g a global of the data,
// s one of the .ts's, each with its count), the bytes before the first, each laid-out definition's key (kind, name,
// which of that name) with its canonical bytes' fingerprint and layout, the name records' and the bytes after the end
// token (which the game never reads).
export type LayoutRecord = {
    v: 1;
    order?: string;
    head?: string;
    defs?: [string, string, DefLayout][];
    names?: [string, DefLayout];
    trail?: string;
};
export const LAYOUT_LINE = "// qb-layout ";
export const MANIFEST_LINE = "// qb-file ";

export type Manifest = {
    source?: string;
    from?: string;
    globals?: number;
    triggers?: number;
    names?: (number | string)[];
    // (sync.ts) the hash of the .qb's bytes on disk (`from` is the bytes the game runs: patched, for a file the game
    // patches as it loads it); a hash of the .ts above this line and the .json as they were made (an edit
    // since: the .qb is compiled from them); each language copy's hash (<name>.qb.fr...: made from this .ts and the
    // language's table); a cutscene's .cut (its script file is inside it)
    qb?: string;
    made?: string;
    langs?: Record<string, string>;
    cutscene?: string;
};

export const fingerprint = (bytes: Uint8Array): string => createHash("sha1").update(bytes).digest("hex").slice(0, 12);

// A .ts's trailing records (null: none).
export function trailingRecord<T>(ts: string, line: string): T | null {
    const at = ts.lastIndexOf(`\n${line}{`);
    const start = at >= 0 ? at + 1 : ts.startsWith(`${line}{`) ? 0 : -1;
    if (start < 0) return null;
    const end = ts.indexOf("\n", start);
    return JSON.parse(ts.slice(start + line.length, end < 0 ? undefined : end).trim()) as T;
}

// A data value (qb_data.ts) as the IR's literal tree; `scripts` the .ts's scriptValue(...) code by key.
function dataExpr(v: QbDataValue, scripts: Map<string, Extract<Expr, { kind: "inlineScript" }>>, name: number): Expr {
    const offset = 0;
    switch (v.type) {
        case 1:
        case 2:
        case 13:
            return { kind: "literal", offset, value: { type: v.type, bits: v.bits >>> 0 } };
        case 3:
        case 4:
            return {
                kind: "literal",
                offset,
                value: { type: v.type, bytes: [...v.bytes], ...(v.token !== undefined ? { token: v.token } : {}) },
            };
        case 5:
        case 6:
            return { kind: "literal", offset, value: { type: v.type, coordinates: [...v.coordinates] } };
        case 10:
            return {
                kind: "structure",
                offset,
                fields: v.members.map(([n, m]): Field => ({ name: n, value: dataExpr(m, scripts, n), offset })),
            };
        case 12:
            return { kind: "array", offset, items: v.elements.map((e) => dataExpr(e, scripts, 0)) };
        case 7: {
            const script = scripts.get(v.key);
            if (!script) throw Error(`the data names a script ${JSON.stringify(v.key)} the .ts doesn't define`);
            return { ...script, name };
        }
    }
    throw Error(`a data value of type ${(v as { type: number }).type}`);
}

export type Compiled = {
    definitions: Definition[];
    keys: string[]; // (each definition's layout key)
    names: [number, string][];
};

// The definitions a .ts and its .json define, in the file's order (`order`: the layout record's).
export function compileDefinitions(
    ts: string,
    json: string | null | undefined,
    options: { file?: string; text?: (token: string) => string | undefined; order?: string } = {},
): Compiled {
    const file = options.file ?? "input.ts";
    const module = readTs(ts, file, options.text);
    const manifest = trailingRecord<Manifest>(ts, MANIFEST_LINE) ?? {};
    const scripts = new Map<string, Extract<Expr, { kind: "inlineScript" }>>();
    const own: Exclude<TsDefinition, { kind: "scriptValue" }>[] = [];
    for (const d of module.definitions) {
        if (d.kind === "scriptValue") {
            if (scripts.has(d.key)) throw new TsFault(file, d.line, `scriptValue ${JSON.stringify(d.key)} twice`);
            scripts.set(d.key, d.script);
        } else own.push(d);
    }
    // (a $tr string's text: the table's, as the .ts's tr() - never its token's spelling, which qb_data falls back to)
    const dataText = (token: string) => {
        const t = options.text?.(token);
        if (t === undefined)
            throw Error(`${file} (its .json): no text for the token ${JSON.stringify(token)} in the language's table`);
        return t;
    };
    const data = json ? readQbData(json, dataText) : undefined;
    const globals: Definition[] = (data?.globals ?? []).map(([n, v]) => ({
        kind: "global",
        offset: 0,
        name: n,
        value: dataExpr(v, scripts, n),
    }));
    const defined: Definition[] = own.map((d) =>
        d.kind === "script"
            ? { kind: "script", offset: 0, name: d.name, defaults: d.defaults, body: d.body }
            : { kind: "global", offset: 0, name: d.name, value: d.value },
    );
    // The order: the record's runs, then whatever is left (the data's globals, then the .ts's).
    const definitions: Definition[] = [];
    let g = 0,
        s = 0;
    for (const run of (options.order ?? "").match(/[gs]\d+/g) ?? []) {
        const count = Number(run.slice(1));
        for (let k = 0; k < count; k++) {
            if (run[0] === "g" && g < globals.length) definitions.push(globals[g++]!);
            else if (run[0] === "s" && s < defined.length) definitions.push(defined[s++]!);
        }
    }
    definitions.push(...globals.slice(g), ...defined.slice(s));
    const seen = new Map<string, number>();
    const keys = definitions.map((d) => {
        const base = `${d.kind[0]}:${(d.name >>> 0).toString(16)}`;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        return `${base}:${n}`;
    });
    // The names: the manifest's, then the ones spelled anew.
    const listed = manifest.names ?? [];
    const names: [number, string][] = [];
    for (let i = 0; i + 1 < listed.length; i += 2) names.push([Number(listed[i]) >>> 0, String(listed[i + 1])]);
    const known = new Set(names.map(([n]) => n));
    for (const [n, text] of module.spellings) if (!known.has(n)) names.push([n, text]);
    for (const [n, text] of data?.names ?? []) if (!known.has(n) && !module.spellings.has(n)) names.push([n, text]);
    return { definitions, keys, names };
}

// A .ts (and its .json) as the .qb's bytes. `text`: a translation token's text (Data\lang\en.json).
export function compileQb(
    ts: string,
    json?: string | null,
    options: { file?: string; text?: (token: string) => string | undefined; layout?: boolean } = {},
): Buffer {
    // (layout: false - as though every definition were edited: each written canonically, in the file's order)
    const own = trailingRecord<LayoutRecord>(ts, LAYOUT_LINE);
    const compiled = compileDefinitions(ts, json, { ...options, ...(own?.order ? { order: own.order } : {}) });
    const record = options.layout === false ? null : own;
    const laid = new Map((record?.defs ?? []).map(([key, fp, layout]) => [key, { fp, layout }]));
    const parts: Buffer[] = [Buffer.from(record?.head ?? "", "hex")];
    compiled.definitions.forEach((d, i) => {
        const canonical = definitionBytes(d);
        const entry = laid.get(compiled.keys[i]!);
        parts.push(entry && entry.fp === fingerprint(canonical) ? applyLayout(canonical, entry.layout) : canonical);
    });
    const names = Buffer.concat([nameRecords(compiled.names), Buffer.from([0])]);
    const namesLayout = record?.names;
    parts.push(namesLayout && namesLayout[0] === fingerprint(names) ? applyLayout(names, namesLayout[1]) : names);
    parts.push(Buffer.from(record?.trail ?? "", "hex"));
    return Buffer.concat(parts);
}

// A language table (Data\lang\<language>.json) as compileQb's `text`.
export function textTable(path: string): (token: string) => string | undefined {
    const table = JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
    return (token) => table[token];
}

if (isMain(import.meta.url)) {
    const args = process.argv.slice(2);
    const lang = args.indexOf("--lang");
    const text = lang >= 0 ? textTable(args[lang + 1]!) : undefined;
    const [input, output] = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--lang");
    if (!input || !output)
        throw Error("Usage: node level_port/qbts/compile_qb.ts <file.ts> <out.qb> [--lang <en.json>]");
    const json = input.replace(/\.ts$/i, ".json");
    writeFileSync(
        output,
        compileQb(readFileSync(input, "utf8"), existsSync(json) ? readFileSync(json, "utf8") : null, {
            file: input,
            ...(text ? { text } : {}),
        }),
    );
}

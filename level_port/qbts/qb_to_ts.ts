// NOT ORIGINAL - QB -> TypeScript: a .qb file as its readable TypeScript (emit_ts.ts - its scripts) and its data
// (emit_data.ts - its globals: the .json beside the .ts), with the two trailing records the .ts ends with:
//   // qb-layout {...}   how the .qb was laid out (compile_qb.ts LayoutRecord): compile_qb.ts writes the same bytes back
//   // qb-file {...}     its manifest - the source's name, the hash of the .qb it was made from (`from`), how many
//                        globals and scripts' trigger data its .json holds, the checksum names in the file's order
// The game reads the manifest (the decomp's ts_bridge.cpp module_from_ts) and ignores the layout, a comment.
//
//   node level_port/qbts/qb_to_ts.ts <in.qb> <out.ts>      (its .json beside the .ts when it has globals)
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { isMain } from "../../lib/cli.ts";
import { tokens } from "../qb.ts";
import type { QbDataValue } from "../qb_data.ts";
import {
    compileDefinitions,
    compileQb,
    fingerprint,
    LAYOUT_LINE,
    type LayoutRecord,
    MANIFEST_LINE,
} from "./compile_qb.ts";
import { emitData } from "./emit_data.ts";
import { emitTS } from "./emit_ts.ts";
import { fileHash } from "./file_hash.ts";
import type { ModuleIR } from "./ir.ts";
import { layoutOf } from "./layout.ts";
import { definitionBytes, nameRecords } from "./qb_writer.ts";
import { readIR } from "./reader.ts";

export type Translation = {
    ts: string;
    json: string | null; // (null: no globals and no trigger data to come)
    ir: ModuleIR;
    // whether compile_qb.ts gives the .qb's bytes back from the .ts and .json (false: a fault of this tool - the
    // translation still runs in the game; `fault` says what differs)
    identical: boolean;
    fault?: string;
};

// The translation tokens' texts the module's literals hold (localize.ts gave them their tokens).
function moduleTexts(ir: ModuleIR): Map<string, string> {
    const out = new Map<string, string>();
    const walk = (node: unknown): void => {
        if (Array.isArray(node)) for (const item of node) walk(item);
        else if (node && typeof node === "object") {
            const lit = node as { type?: number; bytes?: number[]; token?: string };
            if ((lit.type === 3 || lit.type === 4) && lit.token !== undefined && lit.bytes)
                out.set(lit.token, String.fromCharCode(...lit.bytes));
            for (const v of Object.values(node)) if (v && typeof v === "object") walk(v);
        }
    };
    walk(ir.definitions);
    return out;
}

// Where the name records start (the first 0x2B, else the end token) from `from` on, and where the end token is.
function tailOf(bytes: Buffer, from: number): { names: number; end: number } {
    let names = -1;
    for (const [at, op] of tokens(bytes.subarray(from), true)) {
        if (op === 0x2b && names < 0) names = from + at;
        if (op === 0x00) return { names: names < 0 ? from + at : names, end: from + at + 1 };
    }
    return { names: names < 0 ? bytes.length : names, end: bytes.length };
}

// `localize`: the IR's text given tokens before it is written (localize.ts); `check`: the script check's translation
// (emit_ts.ts - never compiled back: no layout); `triggers`: its scripts' trigger data (trigger_data.ts triggersValue
// - added to the .json later, qb_data.ts addTriggers: counted in the manifest); `data`: the .json's file name.
export function translateQb(
    bytes: Buffer,
    source: string,
    options: {
        localize?: (ir: ModuleIR) => void;
        check?: boolean;
        data?: string;
        triggers?: [number, QbDataValue][];
    } = {},
): Translation {
    const ir = readIR(bytes, source);
    options.localize?.(ir);
    const from = fileHash(bytes);
    const declared = options.triggers ?? [];
    const json = emitData(ir, from, [], () => undefined, declared.length > 0);
    const data = options.data ?? basename(source.replace(/\\/g, "/")).replace(/\.qb$/i, ".json");
    const body = emitTS(ir, {}, { ...(options.check ? { check: true } : {}), data });
    const names = (ir.nameOrder ?? []).flat();
    const globals = ir.definitions.filter((d) => d.kind === "global").length;
    const manifest = `${MANIFEST_LINE}${JSON.stringify({ source, from, globals, triggers: declared.length, names })}\n`;
    const text = `${body.endsWith("\n") ? body : `${body}\n`}`;
    if (options.check) return { ts: text + manifest, json, ir, identical: false, fault: "the check's translation" };
    const texts = moduleTexts(ir);
    const lookup = (token: string) => texts.get(token);
    // (the proof of this file: compiled back, its own bytes; a translation the compiler refuses is still returned -
    // without its layout record - and says why)
    let ts = text + manifest;
    let back: Buffer | undefined;
    let fault: string | undefined;
    try {
        const record = layoutRecord(bytes, ir, text + manifest, json, lookup);
        ts = `${text}${LAYOUT_LINE}${JSON.stringify(record)}\n${manifest}`;
        back = compileQb(ts, json, { file: source, text: lookup });
    } catch (e) {
        fault = (e as Error).message;
    }
    const identical = back?.equals(bytes) === true;
    if (!identical && fault === undefined) fault = "compiled back to other bytes";
    return { ts, json, ir, identical, ...(fault === undefined ? {} : { fault }) };
}

// The layout record of `bytes` for its translation (`ts` without the record, `json`).
function layoutRecord(
    bytes: Buffer,
    ir: ModuleIR,
    ts: string,
    json: string | null,
    text: (token: string) => string | undefined,
): LayoutRecord {
    const order = ir.definitions.map((d) => (d.kind === "global" ? "g" : "s")).join("");
    const runs = order.replace(/(g+|s+)/g, (run) => `${run[0]}${run.length}`);
    const compiled = compileDefinitions(ts, json, { text, order: runs });
    if (compiled.definitions.length !== ir.definitions.length)
        throw Error(`${ir.source}: ${compiled.definitions.length} definitions compiled of ${ir.definitions.length}`);
    const record: LayoutRecord = { v: 1, order: runs };
    const first = ir.definitions[0]?.offset ?? tailOf(bytes, 0).names;
    if (first > 0) record.head = bytes.subarray(0, first).toString("hex");
    const last = ir.definitions.at(-1);
    const tail = tailOf(bytes, last ? last.offset : first);
    const defs: [string, string, ReturnType<typeof layoutOf> & object][] = [];
    ir.definitions.forEach((d, i) => {
        const end = i + 1 < ir.definitions.length ? ir.definitions[i + 1]!.offset : tail.names;
        const canonical = definitionBytes(compiled.definitions[i]!);
        const layout = layoutOf(canonical, bytes.subarray(d.offset, end));
        if (layout) defs.push([compiled.keys[i]!, fingerprint(canonical), layout]);
    });
    if (defs.length) record.defs = defs;
    const names = Buffer.concat([nameRecords(compiled.names), Buffer.from([0])]);
    const namesLayout = layoutOf(names, bytes.subarray(tail.names, tail.end));
    if (namesLayout) record.names = [fingerprint(names), namesLayout];
    if (tail.end < bytes.length) record.trail = bytes.subarray(tail.end).toString("hex");
    return record;
}

if (isMain(import.meta.url)) {
    const [input, output] = process.argv.slice(2);
    if (!input || !output) throw Error("Usage: node level_port/qbts/qb_to_ts.ts <in.qb> <out.ts>");
    const made = translateQb(readFileSync(input), input, { data: basename(output).replace(/\.ts$/i, ".json") });
    writeFileSync(output, made.ts);
    if (made.json !== null) writeFileSync(output.replace(/\.ts$/i, ".json"), made.json);
    if (!made.identical) console.log(`WARNING - not compiled back to the same bytes: ${made.fault}`);
}

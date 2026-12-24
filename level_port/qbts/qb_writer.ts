// NOT ORIGINAL - format-2 IR (ir.ts) -> a .qb file's bytes: the inverse of reader.ts. Every IR the reader makes is
// written as tokens the reader reads back to the same IR, laid out as the game's own compiler laid out its files (one
// statement a line, the jumps' targets where its jumps land - below). What the IR doesn't keep (blank lines, a
// statement's line breaks, commas, parentheses around a single value, the order of the checksum-name records...) is
// the file's layout: compile_qb.ts puts it back from the .ts's layout record (layout.ts), so a file that wasn't edited
// comes back byte for byte.
//
// The game compiler's conventions (its files: each `if` 47 <to>, an `else` 48 <to>, a `case` 3E 49 <to>, a case's exit
// 49 <to>, a `default` 3F 49 <to> - a 16-bit distance from the distance's own first byte; a Random's targets and its
// branches' 2E jumps 32-bit, from the end of the distance):
//   if c ... endif            47 -> the line end after the endif
//   if c ... else ... endif   47 -> the line end after the else; 48 -> the line end after the endif
//   switch: 3C <fields> <eol>, each case 3E 49 -> the next case / default / endswitch, its fields, <eol>, its statements,
//           then (but the last before the endswitch) 49 -> the line end after the endswitch; default 3F 49 -> that
//           line end too, then its statements; 3D <eol>
//   begin <eol> ... repeat <fields> <eol>
//   a Random: its table, then each branch, all but the last ending with 2E -> past the last branch
import { CFUNC_NAMES } from "../thug2_cfuncs.ts";
import { checksum } from "./checksum.ts";
import type { Call, Definition, Expr, Field, Literal, ModuleIR, NameRef, Statement } from "./ir.ts";

// The game's C functions: a name of one inside an expression is called there (push_name), and the arguments read after
// it run up to the ')' - an operator after it would be taken for one and never passed (parse_arguments spins on it).
const C_FUNCTIONS = new Set(CFUNC_NAMES.map((name) => checksum(name)));

// A piece of the output: bytes, a label (where a jump lands) or a jump to one.
type Label = { at: number };
type Piece =
    | { kind: "bytes"; bytes: number[] }
    | { kind: "label"; label: Label }
    | { kind: "jump16"; op: number; to: Label } // op, then a 16-bit distance from the distance's first byte
    | { kind: "jump32"; to: Label } // 2E, then a 32-bit distance from the distance's end
    | { kind: "random"; opcode: number; weights: number[]; to: Label[] };

// The precedence the reader's evaluator gives each operator (reader.ts expression - not C's).
const PRECEDENCE = new Map([
    [5, 100],
    [8, 100],
    [13, 100],
    [12, 99],
    [10, 98],
    [11, 98],
    [18, 80],
    [20, 78],
    [7, 76],
    [51, 60],
    [50, 58],
]);
const EOL = 0x01;
// (internal - the layout choices the measure of the game's files picked)
export const CONVENTIONS = { arraySeparator: 0 as number, structureLines: true, inlineScriptStructures: true };

class Writer {
    readonly pieces: Piece[] = [];
    script = false; // (writing a script's code: its structures on their statement's line)
    bytes(...bytes: number[]): void {
        const last = this.pieces.at(-1);
        if (last?.kind === "bytes") last.bytes.push(...bytes);
        else this.pieces.push({ kind: "bytes", bytes });
    }
    word(n: number): void {
        this.bytes(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
    }
    name(n: number): void {
        this.bytes(0x16);
        this.word(n >>> 0);
    }
    label(): Label {
        const label = { at: -1 };
        this.pieces.push({ kind: "label", label });
        return label;
    }
    place(label: Label): void {
        this.pieces.push({ kind: "label", label });
    }
    jump16(op: number, to: Label): void {
        this.pieces.push({ kind: "jump16", op, to });
    }
    jump32(to: Label): void {
        this.pieces.push({ kind: "jump32", to });
    }
    random(opcode: number, weights: number[], to: Label[]): void {
        this.pieces.push({ kind: "random", opcode, weights, to });
    }
}

const size = (p: Piece) =>
    p.kind === "bytes"
        ? p.bytes.length
        : p.kind === "label"
          ? 0
          : p.kind === "jump16"
            ? 3
            : p.kind === "jump32"
              ? 5
              : 5 + 6 * p.weights.length;

// The pieces as bytes: labels placed, then every jump's distance written.
export function resolve(pieces: Piece[]): Buffer {
    let at = 0;
    for (const p of pieces) {
        if (p.kind === "label") p.label.at = at;
        at += size(p);
    }
    const out = Buffer.alloc(at);
    at = 0;
    for (const p of pieces) {
        if (p.kind === "bytes") Buffer.from(p.bytes).copy(out, at);
        else if (p.kind === "jump16") {
            out[at] = p.op;
            const distance = p.to.at - (at + 1);
            if (distance < 0 || distance > 0xffff) throw Error(`a jump of ${distance} bytes doesn't fit 16 bits`);
            out.writeUInt16LE(distance, at + 1);
        } else if (p.kind === "jump32") {
            out[at] = 0x2e;
            out.writeInt32LE(p.to.at - (at + 5), at + 1);
        } else if (p.kind === "random") {
            out[at] = p.opcode;
            out.writeUInt32LE(p.weights.length, at + 1);
            p.weights.forEach((w, i) => {
                out.writeUInt16LE(w, at + 5 + 2 * i);
            });
            const table = at + 5 + 2 * p.weights.length;
            p.to.forEach((label, i) => {
                out.writeInt32LE(label.at - (table + 4 * i + 4), table + 4 * i);
            });
        }
        at += size(p);
    }
    return out;
}

function literal(w: Writer, v: Literal): void {
    switch (v.type) {
        case 1:
            w.bytes(0x17);
            w.word(v.bits >>> 0);
            return;
        case 2:
            w.bytes(0x1a);
            w.word(v.bits >>> 0);
            return;
        case 13:
            w.name(v.bits);
            return;
        case 3:
        case 4: {
            w.bytes(v.type === 3 ? 0x1b : 0x1c);
            w.word(v.bytes.length + 1);
            w.bytes(...v.bytes, 0);
            return;
        }
        case 5:
        case 6:
            w.bytes(v.type === 6 ? 0x1e : 0x1f);
            for (const c of v.coordinates) w.word(c >>> 0);
    }
}

// A value where the reader reads a value (parse_value: a field's, an array's element, an assignment's).
function value(w: Writer, x: Expr): void {
    switch (x.kind) {
        case "literal":
            literal(w, x.value);
            return;
        case "parameter":
            w.bytes(0x2d);
            w.name(x.name);
            return;
        case "allParameters":
            w.bytes(0x2c);
            return;
        case "expressionResult":
            w.bytes(0x0e);
            operand(w, x.value, 0, false);
            w.bytes(0x0f);
            return;
        case "randomRange":
            w.bytes(x.second ? 0x38 : 0x30, 0x1f);
            w.word(x.a);
            w.word(x.b);
            return;
        case "randomChoice":
            randomChoice(w, x, (c) => value(w, c));
            return;
        case "structure":
            w.bytes(0x03);
            fields(w, x.fields, !(w.script && CONVENTIONS.inlineScriptStructures));
            w.bytes(0x04);
            return;
        case "array": {
            w.bytes(0x05);
            // (an array of structures or arrays: each element on a line of its own; others on the array's line)
            const lined = x.items.some((item) => item.kind === "structure" || item.kind === "array");
            if (lined) w.bytes(EOL);
            x.items.forEach((item, i) => {
                if (i && !lined && CONVENTIONS.arraySeparator) w.bytes(CONVENTIONS.arraySeparator);
                value(w, item);
                if (lined) w.bytes(EOL);
            });
            w.bytes(0x06);
            return;
        }
        case "inlineScript": {
            const was = w.script;
            w.script = true;
            w.bytes(0x23);
            w.name(x.name);
            fields(w, x.defaults, false);
            w.bytes(EOL);
            block(w, x.body, []);
            w.bytes(0x24);
            w.script = was;
            return;
        }
        case "global":
        case "functionCall":
        case "binary":
            // (only inside an expression - reader.ts reads them there alone)
            w.bytes(0x0e);
            operand(w, x, 0, false);
            w.bytes(0x0f);
            return;
    }
}

// A Random's table and choices; the last choice runs on, the others jump past it.
function randomChoice(w: Writer, x: Extract<Expr, { kind: "randomChoice" }>, choice: (c: Expr) => void): void {
    const targets = x.choices.map(() => ({ at: -1 }));
    const join = { at: -1 };
    w.random(x.opcode, x.weights, targets);
    x.choices.forEach((c, i) => {
        w.place(targets[i]!);
        choice(c);
        if (i < x.choices.length - 1) w.jump32(join);
    });
    w.place(join);
}

// An operand inside an expression: `parent` the operator it is an operand of (0: none), `right` whether it is the
// right one - parentheses where the reader's precedence would group it otherwise.
function operand(w: Writer, x: Expr, parent: number, right: boolean): void {
    switch (x.kind) {
        case "binary": {
            const mine = PRECEDENCE.get(x.op)!;
            const outer = parent ? PRECEDENCE.get(parent)! : -1;
            // (the reader reduces left to right: a right operand of the same precedence, or a left one of a lower,
            // needs its own parentheses)
            const grouped = parent !== 0 && (right ? mine <= outer : mine < outer);
            if (grouped) w.bytes(0x0e);
            operand(w, x.left, x.op, false);
            w.bytes(x.op);
            operand(w, x.right, x.op, true);
            if (x.op === 5) w.bytes(0x06);
            if (grouped) w.bytes(0x0f);
            return;
        }
        case "global": {
            // (a C function's name as an operator's operand: in parentheses, as the game's own files write it -
            // `(InNetGame) AND (...)`; bare, the game reads the operator as its argument and never gets past it)
            const grouped = parent !== 0 && C_FUNCTIONS.has(x.name);
            if (grouped) w.bytes(0x0e);
            w.name(x.name);
            if (grouped) w.bytes(0x0f);
            return;
        }
        case "functionCall": {
            // (a call as an operator's operand: in parentheses - the reader takes the operator for another argument
            // otherwise; one without arguments too, as the global case above)
            const grouped = parent !== 0 && (x.fields.length > 0 || C_FUNCTIONS.has(x.name));
            if (grouped) w.bytes(0x0e);
            w.name(x.name);
            fields(w, x.fields, false);
            if (grouped) w.bytes(0x0f);
            return;
        }
        case "allParameters":
            w.bytes(0x2c);
            return;
        case "parameter":
            w.bytes(0x2d);
            w.name(x.name);
            return;
        case "literal":
            literal(w, x.value);
            return;
        case "randomChoice":
            randomChoice(w, x, (c) => operand(w, c, 0, false));
            return;
        case "expressionResult":
            // (an expression's own parentheses inside another's: the reader keeps the inner value only)
            w.bytes(0x0e);
            operand(w, x.value, 0, false);
            w.bytes(0x0f);
            return;
        default:
            value(w, x);
            return;
    }
}

// A field list: a call's arguments (on its line) or a structure's members (`structure`: each on a line of its own).
function fields(w: Writer, xs: Field[], lined: boolean): void {
    const structure = lined && CONVENTIONS.structureLines;
    if (structure && xs.length) w.bytes(EOL);
    for (const f of xs) {
        if ("spread" in f) w.bytes(0x2c);
        else if ("kind" in f) {
            const targets = f.branches.map(() => ({ at: -1 }));
            const join = { at: -1 };
            w.random(f.opcode, f.weights, targets);
            f.branches.forEach((branch, i) => {
                w.place(targets[i]!);
                fields(w, branch, false);
                if (i < f.branches.length - 1) w.jump32(join);
            });
            w.place(join);
        } else {
            if (f.name !== 0 && !(f.value.kind === "inlineScript" && f.value.name === f.name)) {
                w.name(f.name);
                w.bytes(0x07);
            }
            value(w, f.value);
        }
        if (structure) w.bytes(EOL);
    }
}

function nameRef(w: Writer, ref: NameRef): void {
    if ("via" in ref) {
        if (ref.via === 0) w.bytes(0x2c);
        else {
            w.bytes(0x2d);
            w.name(ref.via);
        }
    } else if (ref.name !== 0) w.name(ref.name);
}

function call(w: Writer, c: Call): void {
    const command: NameRef = c.via !== undefined ? { via: c.via } : { name: c.name };
    if (c.onExpr !== undefined) {
        value(w, c.onExpr);
        w.bytes(0x42);
        nameRef(w, command);
    } else if (c.byExpr !== undefined) value(w, c.byExpr);
    else {
        if (c.on !== undefined) {
            nameRef(w, c.on);
            w.bytes(0x42);
        }
        nameRef(w, command);
    }
    fields(w, c.fields, false);
}

function assign(w: Writer, a: Extract<Statement, { kind: "assign" }>): void {
    w.name(a.name);
    w.bytes(0x07);
    value(w, a.value);
}

function block(w: Writer, xs: Statement[], loops: number[]): void {
    for (const x of xs) statement(w, x, loops);
}

function statement(w: Writer, x: Statement, loops: number[]): void {
    switch (x.kind) {
        case "call":
            call(w, x);
            w.bytes(EOL);
            return;
        case "assign":
            assign(w, x);
            w.bytes(EOL);
            return;
        case "return":
            w.bytes(0x29);
            fields(w, x.fields, false);
            w.bytes(EOL);
            return;
        case "break":
            w.bytes(0x22, EOL);
            return;
        case "loop":
            w.bytes(0x20, EOL);
            block(w, x.body, [...loops, x.offset]);
            w.bytes(0x21);
            fields(w, x.repeatFields, false);
            w.bytes(EOL);
            return;
        case "if": {
            const no = { at: -1 };
            const end = { at: -1 };
            w.jump16(0x47, x.no.length ? no : end);
            if (x.negate) w.bytes(0x39);
            const c = x.condition;
            if (c.kind === "call") call(w, c);
            else if (c.kind === "assign") assign(w, c);
            else value(w, c);
            w.bytes(EOL);
            block(w, x.yes, loops);
            if (x.no.length) {
                w.jump16(0x48, end);
                w.place(no);
                w.bytes(EOL);
                block(w, x.no, loops);
            }
            w.bytes(0x28);
            w.place(end);
            w.bytes(EOL);
            return;
        }
        case "switch": {
            w.bytes(0x3c);
            fields(w, x.fields, false);
            w.bytes(EOL);
            const end = { at: -1 };
            const labels = x.cases.flatMap((c, i) =>
                c.labels.map((l, j) => ({ l, i, last: j === c.labels.length - 1 })),
            );
            let next: Label | undefined;
            labels.forEach(({ l, i, last }) => {
                if (next) w.place(next);
                next = { at: -1 };
                w.bytes(0x3e);
                w.jump16(0x49, next);
                fields(w, l.fields, false);
                w.bytes(EOL);
                // (a label grouped with the next: an empty case of its own, its exit jump too - as the files have it)
                if (last) block(w, x.cases[i]!.body, loops);
                const final = last && i === x.cases.length - 1 && x.fallback === undefined;
                if (!final) w.jump16(0x49, end);
            });
            if (next) w.place(next);
            if (x.fallback !== undefined) {
                w.bytes(0x3f);
                w.jump16(0x49, end);
                block(w, x.fallback, loops);
            }
            w.bytes(0x3d);
            w.place(end);
            w.bytes(EOL);
            return;
        }
        case "randomBlock": {
            const targets = x.branches.map(() => ({ at: -1 }));
            const join = { at: -1 };
            w.random(x.opcode, x.weights, targets);
            x.branches.forEach((branch, i) => {
                w.place(targets[i]!);
                block(w, branch, loops);
                if (i < x.branches.length - 1) w.jump32(join);
            });
            w.place(join);
            return;
        }
    }
}

// One definition's pieces (its line end included).
export function definitionPieces(d: Definition): Piece[] {
    const w = new Writer();
    if (d.kind === "global") {
        w.name(d.name);
        w.bytes(0x07);
        value(w, d.value);
        w.bytes(EOL);
    } else {
        w.script = true;
        w.bytes(0x23);
        w.name(d.name);
        fields(w, d.defaults, false);
        w.bytes(EOL);
        block(w, d.body, []);
        w.bytes(0x24, EOL);
    }
    return w.pieces;
}

// A definition's bytes.
export const definitionBytes = (d: Definition): Buffer => resolve(definitionPieces(d));

// The checksum-name records (0x2B <checksum> <text> 0) of `names` ([checksum, text] in order), each its own line.
export function nameRecords(names: [number, string][]): Buffer {
    return Buffer.concat(
        names.map(([n, text]) => {
            const head = Buffer.alloc(5);
            head[0] = 0x2b;
            head.writeUInt32LE(n >>> 0, 1);
            return Buffer.concat([head, Buffer.from(text, "latin1"), Buffer.from([0, EOL])]);
        }),
    );
}

// The module's bytes as the canonical layout writes them: its definitions in order, its name records, the end token.
export function writeModule(module: ModuleIR, names: [number, string][] = moduleNames(module)): Buffer {
    return Buffer.concat([...module.definitions.map(definitionBytes), nameRecords(names), Buffer.from([0])]);
}

// A module's name records in their file order (reader.ts keeps it: nameOrder), else by checksum.
export function moduleNames(module: ModuleIR): [number, string][] {
    if (module.nameOrder) return module.nameOrder.map((n) => [n[0], n[1]]);
    return Object.entries(module.names ?? {}).map(([n, text]) => [Number(n), text]);
}

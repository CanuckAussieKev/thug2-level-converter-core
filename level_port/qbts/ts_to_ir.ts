// NOT ORIGINAL - a script file's TypeScript (emit_ts.ts's form) read back into the IR (ir.ts): the inverse of the
// emitter. The forms it accepts are the emitter's (docs: README "QB and TypeScript"; qb-ts.md "Conventions" in the
// decomp) - hand edits within them: a changed literal or name, a statement added, moved or removed, a new script, a new
// global. Anything else is refused with the line it is on (TsFault).
import { checksum } from "./checksum.ts";
import type { Call, Expr, Field, Literal, NameRef, RandomFields, Statement, SwitchLabel } from "./ir.ts";
import { type Node, parseModule, type Statement as TsStatement } from "./ts_parse.ts";

export class TsFault extends Error {
    readonly file: string;
    readonly line: number;
    constructor(file: string, line: number, message: string) {
        super(`${file}:${line}: ${message}`);
        this.file = file;
        this.line = line;
    }
}

// What a module's TypeScript defines, in its order: scripts, globals (`global(...)`, the inline form) and the scripts
// its data's globals hold (`scriptValue("<global>#<n>", code(...))`).
export type TsDefinition =
    | { kind: "script"; name: number; defaults: Field[]; body: Statement[]; line: number }
    | { kind: "global"; name: number; value: Expr; line: number }
    | { kind: "scriptValue"; key: string; script: Extract<Expr, { kind: "inlineScript" }>; line: number };

export type TsModule = { definitions: TsDefinition[]; spellings: Map<number, string> };

const RANDOM_OPCODES: Record<string, number> = {
    random: 0x2f,
    random2: 0x37,
    randomNoRepeat: 0x40,
    randomPermute: 0x41,
};
const OPERATORS: Record<string, number> = {
    at: 5,
    eq: 7,
    dot: 8,
    sub: 10,
    add: 11,
    div: 12,
    mul: 13,
    lt: 18,
    gt: 20,
    or: 50,
    and: 51,
};
const floatBits = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;

// Where a value is read: as a value (parse_value - a field's, an element's, an assignment's) or inside an expression
// (parse_expression's operands); `raw`: right after a `.` operator, where a name is the name itself.
type Context = { expression: boolean; raw?: boolean };
const VALUE: Context = { expression: false };
const EXPRESSION: Context = { expression: true };

// `text`: a token's text in the file's language (Data\lang\en.json - localize.ts), for tr("<token>").
export function readTs(
    source: string,
    file = "input.ts",
    text: (token: string) => string | undefined = () => undefined,
): TsModule {
    const fault = (node: { line: number }, message: string) => new TsFault(file, node.line, message);
    const fail = (node: { line: number }, message: string): never => {
        throw fault(node, message);
    };
    let program: TsStatement[];
    try {
        program = parseModule(source, file);
    } catch (e) {
        const f = e as { line?: number; message: string };
        throw new TsFault(
            file,
            f.line ?? 0,
            `not JavaScript this compiler reads: ${f.message.replace(/^[^:]*:\d+: /, "")}`,
        );
    }
    const spellings = new Map<number, string>();
    // A name as the emitter writes it: its spelling (which checksums to it), or _0x<checksum>.
    const nameOf = (spelling: string): number => {
        const hex = /^_0x([0-9a-f]{8})$/.exec(spelling);
        if (hex) return Number.parseInt(hex[1]!, 16) >>> 0;
        const n = checksum(spelling) >>> 0;
        if (!spellings.has(n)) spellings.set(n, spelling);
        return n;
    };
    const commands = new Set<string>(); // (bound by `const { ... } = cmd;`)
    const helpers = new Set<string>(); // (imported from "qb")

    const isIdent = (n: Node, name: string) => n.type === "ident" && n.name === name;
    const helper = (n: Node): string | undefined => (n.type === "ident" && helpers.has(n.name) ? n.name : undefined);
    const callOf = (n: Node, name: string): Extract<Node, { type: "call" }> | undefined =>
        n.type === "call" && helper(n.callee) === name ? n : undefined;
    const memberOf = (n: Node, object: string): string | undefined =>
        n.type === "member" && isIdent(n.object, object) ? n.key : undefined;

    // Numbers.
    const numberValue = (n: Node): number | undefined => {
        if (n.type === "number") return Number(n.text);
        if (n.type === "unary" && n.op === "-" && n.operand.type === "number") return -Number(n.operand.text);
        return undefined;
    };
    const isFloatText = (n: Node) => {
        const t =
            n.type === "number" ? n.text : n.type === "unary" && n.operand.type === "number" ? n.operand.text : "";
        return /[.eE]/.test(t) && !/^0x/i.test(t);
    };
    // A float written where only a float can be (a vector's coordinate, a random range's bound): bits.
    const coordinate = (n: Node): number => {
        const fbits = callOf(n, "fbits");
        if (fbits) return hexWord(fbits.args[0], n);
        const f = callOf(n, "f");
        const x = f ? numberValue(f.args[0] ?? n) : numberValue(n);
        if (x === undefined || (f && f.args.length !== 1)) throw fault(n, "a coordinate that isn't a number");
        return floatBits(x);
    };
    const hexWord = (n: Node | undefined, at: Node): number => {
        if (n?.type !== "number" || !/^0x[0-9a-f]{1,8}$/i.test(n.text)) throw fault(at, "fbits takes 0x<bits>");
        return Number(n.text) >>> 0;
    };
    const stringBytes = (value: string, at: Node): number[] => {
        const out: number[] = [];
        for (const c of value) {
            const code = c.codePointAt(0)!;
            if (code > 0xff) fail(at, "a string with a character past \\xff (write bytes as \\xNN)");
            if (code === 0) fail(at, "a string with a NUL in it");
            out.push(code);
        }
        return out;
    };
    // tr("<token>"): the token's text in the language (its literal written with the token kept).
    const translated = (n: Node, type: 3 | 4): Literal => {
        const call = n as Extract<Node, { type: "call" }>;
        const token = call.args[0];
        if (call.args.length !== 1 || token?.type !== "string") throw fault(n, 'tr takes one string: tr("<token>")');
        const t = text(token.value);
        if (t === undefined)
            throw fault(n, `no text for the token ${JSON.stringify(token.value)} in the language's table`);
        return { type, bytes: stringBytes(t, n), token: token.value };
    };
    const literal = (n: Node): Literal | undefined => {
        const x = numberValue(n);
        if (x !== undefined) {
            if (isFloatText(n)) return { type: 2, bits: floatBits(x) };
            if (!Number.isInteger(x) || x < -0x80000000 || x > 0xffffffff)
                throw fault(n, `${x} isn't a 32-bit integer (a float is written with a point or f(...))`);
            return { type: 1, bits: x >>> 0 };
        }
        if (n.type === "string") return { type: 3, bytes: stringBytes(n.value, n) };
        if (callOf(n, "tr")) return translated(n, 3);
        const l = callOf(n, "L");
        if (l) {
            const inner = l.args[0];
            if (l.args.length !== 1 || !inner) throw fault(n, "L takes one string");
            if (callOf(inner, "tr")) return translated(inner, 4);
            if (inner.type !== "string") throw fault(n, "L takes one string");
            return { type: 4, bytes: stringBytes(inner.value, inner) };
        }
        const f = callOf(n, "f");
        if (f) {
            const v = numberValue(f.args[0] ?? n);
            if (f.args.length !== 1 || v === undefined) throw fault(n, "f takes one number");
            return { type: 2, bits: floatBits(v) };
        }
        const fbits = callOf(n, "fbits");
        if (fbits) return { type: 2, bits: hexWord(fbits.args[0], n) };
        const vec = callOf(n, "vec") ?? callOf(n, "pair");
        if (vec) {
            const count = helper(vec.callee) === "vec" ? 3 : 2;
            if (vec.args.length !== count) throw fault(n, `${helper(vec.callee)} takes ${count} coordinates`);
            return { type: count === 3 ? 6 : 5, coordinates: vec.args.map(coordinate) };
        }
        const name = memberOf(n, "N");
        if (name !== undefined && helpers.has("N")) return { type: 13, bits: nameOf(name) };
        return undefined;
    };

    // A value (VALUE) or an operand (EXPRESSION).
    const value = (n: Node, context: Context): Expr => {
        const offset = 0;
        const lit = literal(n);
        if (lit) {
            if (lit.type === 13 && context.expression && !context.raw)
                throw fault(n, "a name inside an expression is a global's value there: G.<name> (N.<name> after dot)");
            return { kind: "literal", offset, value: lit };
        }
        const param = memberOf(n, "p");
        if (param !== undefined)
            return {
                kind: "parameter",
                offset,
                name: nameOf(param),
                mode: context.expression ? "expression" : "value",
            };
        const global = memberOf(n, "G");
        if (global !== undefined && helpers.has("G")) {
            if (!context.expression || context.raw)
                throw fault(n, "G.<name> is a global read inside an expression - as a value, val(G.<name>)");
            return { kind: "global", offset, name: nameOf(global) };
        }
        if (n.type === "call") {
            const h = helper(n.callee);
            if (n.callee.type === "member" && isIdent(n.callee.object, "fn")) {
                if (!context.expression) throw fault(n, "fn.<name>(...) is a C function called inside an expression");
                return { kind: "functionCall", offset, name: nameOf(n.callee.key), fields: fields(n.args) };
            }
            if (h === "all" || h === "params") {
                if (n.args.length !== 1 || !isIdent(n.args[0]!, "p")) throw fault(n, `${h} takes p`);
                return h === "all" ? { kind: "allParameters", offset, copy: true } : { kind: "allParameters", offset };
            }
            if (h === "val") {
                if (n.args.length !== 1) throw fault(n, "val takes one value");
                const inner = value(n.args[0]!, EXPRESSION);
                return context.expression ? inner : { kind: "expressionResult", offset, value: inner };
            }
            if (h !== undefined && h in OPERATORS) {
                if (n.args.length !== 2) throw fault(n, `${h} takes two operands`);
                const op = OPERATORS[h]!;
                const binary: Expr = {
                    kind: "binary",
                    offset,
                    op,
                    left: value(n.args[0]!, EXPRESSION),
                    right: value(n.args[1]!, op === 8 ? { expression: true, raw: true } : EXPRESSION),
                };
                return context.expression ? binary : { kind: "expressionResult", offset, value: binary };
            }
            if (h === "randomRange" || h === "randomRange2") {
                if (n.args.length !== 2) throw fault(n, `${h} takes two bounds`);
                return {
                    kind: "randomRange",
                    offset,
                    a: coordinate(n.args[0]!),
                    b: coordinate(n.args[1]!),
                    second: h === "randomRange2",
                };
            }
            const random = randomCall(n);
            if (random) {
                const choices = random.choices.items.map((c) => {
                    if (c.type === "spread") throw fault(c, "a Random's choice spread");
                    return value(unarrow(c), context);
                });
                return {
                    kind: "randomChoice",
                    offset,
                    opcode: random.opcode,
                    weights: random.weights,
                    choices,
                    ...(random.twice ? { twice: true as const } : {}),
                };
            }
            if (h === "s") return { kind: "structure", offset, fields: fields(n.args) };
            if (h === "code") return inlineScript(n, 0);
        }
        if (n.type === "object") return { kind: "structure", offset, fields: fields([n]) };
        if (n.type === "array")
            return {
                kind: "array",
                offset,
                items: n.items.map((item) =>
                    item.type === "spread" ? fail(item, "an array's element spread") : value(item, VALUE),
                ),
            };
        throw fault(n, `not a value a .qb can hold: ${describe(n)}`);
    };
    const unarrow = (n: Node): Node => (n.type === "arrow" && n.params.length === 0 ? n.body : n);
    const describe = (n: Node): string =>
        n.type === "ident"
            ? n.name
            : n.type === "call"
              ? `${describe(n.callee)}(...)`
              : n.type === "member"
                ? `${describe(n.object)}.${n.key}`
                : n.type;

    // random(k, [weights,] [choices]) / random.twice(...): its opcode, weights and choices.
    const randomCall = (n: Node) => {
        if (n.type !== "call") return undefined;
        let callee = n.callee,
            twice = false;
        if (callee.type === "member" && callee.key === "twice" && !callee.computed) {
            callee = callee.object;
            twice = true;
        }
        const h = helper(callee);
        if (h === undefined || !(h in RANDOM_OPCODES)) return undefined;
        const [site, a, b] = n.args;
        if (site?.type !== "number" || n.args.length < 2 || n.args.length > 3)
            throw fault(n, `${h}(<site>, [weights,] [choices])`);
        const choices = (b ?? a)!;
        if (choices.type !== "array") throw fault(n, `${h}'s choices are an array`);
        const count = choices.items.length;
        let weights = Array.from({ length: count }, () => 1);
        if (b) {
            if (a!.type !== "array" || a!.items.length !== count) throw fault(n, `${h}'s weights: one a choice`);
            weights = a!.items.map((w) => {
                const x = numberValue(w);
                if (x === undefined || !Number.isInteger(x) || x < 0 || x > 0xffff)
                    throw fault(w, "a weight is 0..65535");
                return x;
            });
        }
        if (count < 1) throw fault(n, `${h} with no choices`);
        return { opcode: RANDOM_OPCODES[h]!, weights, choices, twice };
    };

    // A field list: call arguments, a structure's s(...) groups, defaults, a return's values.
    const fields = (args: Node[]): Field[] => {
        const out: Field[] = [];
        for (const a of args) {
            if (a.type === "object") {
                for (const prop of a.properties) {
                    const name = nameOf(prop.key);
                    const v = value(prop.value, VALUE);
                    // (a script as a value is named by its own name: the field's)
                    if (v.kind === "inlineScript") out.push({ name, value: { ...v, name }, offset: 0 });
                    else out.push({ name, value: v, offset: 0 });
                }
                continue;
            }
            if (a.type === "spread") {
                const random = randomCall(a.argument);
                if (!random) throw fault(a, "only a Random's fields are spread into a field list: ...random(...)");
                const branches = random.choices.items.map((branch) => {
                    const items = unarrow(branch);
                    if (items.type !== "array") throw fault(branch, "a Random's fields: each branch an array");
                    return fields(items.items);
                });
                out.push({
                    kind: "randomFields",
                    offset: 0,
                    opcode: random.opcode,
                    weights: random.weights,
                    branches,
                    ...(random.twice ? { twice: true as const } : {}),
                } satisfies RandomFields);
                continue;
            }
            if (callOf(a, "all")) {
                if (a.type === "call" && (a.args.length !== 1 || !isIdent(a.args[0]!, "p"))) fail(a, "all takes p");
                out.push({ spread: true, offset: 0 });
                continue;
            }
            const v = value(a, VALUE);
            if (v.kind === "structure") fail(a, "a structure among the fields is its members: write them in {...}");
            out.push({
                name: 0,
                value: v,
                offset: 0,
                ...(["parameter", "binary", "randomChoice", "expressionResult"].includes(v.kind)
                    ? { flattenStructure: true as const }
                    : {}),
            });
        }
        return out;
    };
    // A structure doc (defaults, a return's values): {...}, s(...) or {}.
    const structureFields = (n: Node): Field[] => {
        if (n.type === "object") return fields([n]);
        const s = callOf(n, "s");
        if (s) return fields(s.args);
        throw fault(n, "expected a structure: {...} or s(...)");
    };
    // Defaults: a structure, or a function of p giving one.
    const defaults = (n: Node): Field[] =>
        n.type === "arrow" && n.params.length === 1 && n.params[0] === "p"
            ? structureFields(n.body)
            : structureFields(n);

    // code([defaults,] function* (p) {...}): a script as a value.
    const inlineScript = (
        n: Extract<Node, { type: "call" }>,
        name: number,
    ): Extract<Expr, { kind: "inlineScript" }> => {
        const fn = n.args.at(-1);
        if (fn?.type !== "function" || !fn.generator || n.args.length > 2)
            throw fault(n, "code([defaults,] function* (p) { ... })");
        return {
            kind: "inlineScript",
            offset: 0,
            name,
            defaults: n.args.length === 2 ? defaults(n.args[0]!) : [],
            body: scriptBody(fn),
        };
    };
    const scriptBody = (fn: Extract<Node, { type: "function" }>): Statement[] => {
        if (fn.params.length !== 1 || fn.params[0] !== "p") throw fault(fn, "a script's function takes p");
        return block(fn.body, new Scope());
    };

    // The names a script's code declares: its loops' repeat(), its Randoms' picks, its switches' selectors.
    class Scope {
        readonly loops = new Set<string>();
        readonly picks = new Map<string, Extract<Statement, { kind: "randomBlock" }>>();
        readonly selectors = new Map<string, Field[]>();
    }

    // A command's object: N.x, p.x, all(p) or () => expression.
    const objectRef = (n: Node): { on?: NameRef; onExpr?: Expr } => {
        const name = memberOf(n, "N");
        if (name !== undefined) return { on: { name: nameOf(name) } };
        const param = memberOf(n, "p");
        if (param !== undefined) return { on: { via: nameOf(param) } };
        if (callOf(n, "all")) return { on: { via: 0 } };
        if (n.type === "arrow" && n.params.length === 0)
            return { onExpr: { kind: "expressionResult", offset: 0, value: value(n.body, EXPRESSION) } };
        throw fault(n, "an object is N.<name>, p.<name>, all(p) or () => <expression>");
    };
    // A command named by a parameter: p.x (its value names it) or all(p) (the parameters' unnamed name).
    const viaRef = (n: Node): number => {
        const param = memberOf(n, "p");
        if (param !== undefined) return nameOf(param);
        if (callOf(n, "all")) return 0;
        throw fault(n, "a command named by a parameter: p.<name> or all(p)");
    };
    // A command call, `yield* ...`'s argument.
    const commandCall = (n: Node): Call => {
        if (n.type !== "call") throw fault(n, `not a command call: ${describe(n)}`);
        const base = { kind: "call" as const, offset: 0 };
        const h = helper(n.callee);
        if (h === "call") {
            const [first, ...rest] = n.args;
            if (!first) throw fault(n, "call(<p.x | all(p) | 0>, ...)");
            if (numberValue(first) === 0) return { ...base, name: 0, fields: fields(rest) };
            return { ...base, name: 0, via: viaRef(first), fields: fields(rest) };
        }
        if (h === "run") {
            const [first, ...rest] = n.args;
            if (!first) throw fault(n, "run(<expression>, ...)");
            return {
                ...base,
                name: 0,
                byExpr: { kind: "expressionResult", offset: 0, value: value(first, EXPRESSION) },
                fields: fields(rest),
            };
        }
        if (h === "callOn") {
            const [object, via, ...rest] = n.args;
            if (!object || !via) throw fault(n, "callOn(<object>, <p.x | all(p)>, ...)");
            return { ...base, name: 0, via: viaRef(via), ...objectRef(object), fields: fields(rest) };
        }
        const callee = n.callee;
        if (callee.type === "ident") {
            if (!commands.has(callee.name))
                throw fault(n, `${callee.name} isn't a command this file binds (const { ${callee.name} } = cmd;)`);
            return { ...base, name: nameOf(callee.name), fields: fields(n.args) };
        }
        if (callee.type === "member") {
            if (isIdent(callee.object, "cmd")) return { ...base, name: nameOf(callee.key), fields: fields(n.args) };
            const on = callOf(callee.object, "on");
            if (on) {
                if (on.args.length !== 1) throw fault(n, "on(<object>).<command>(...)");
                return { ...base, name: nameOf(callee.key), ...objectRef(on.args[0]!), fields: fields(n.args) };
            }
        }
        throw fault(n, `not a command call: ${describe(n)}`);
    };
    const yielded = (n: Node): Node | undefined => (n.type === "yield" && n.delegate ? n.argument : undefined);

    // An if's condition: a command's result, an expression's truth, `!` for NOT.
    type Condition = { condition: Call | Expr; negate: boolean };
    const condition = (n: Node): Condition => {
        if (n.type === "unary" && n.op === "!") {
            const inner = condition(n.operand);
            if (inner.negate) throw fault(n, "NOT NOT: a condition is negated once");
            return { ...inner, negate: true };
        }
        const y = yielded(n);
        if (y) {
            const run = callOf(y, "run");
            if (run && run.args.length === 1)
                return {
                    condition: { kind: "expressionResult", offset: 0, value: value(run.args[0]!, EXPRESSION) },
                    negate: false,
                };
            return { condition: commandCall(y), negate: false };
        }
        const test = callOf(n, "test");
        if (test) {
            if (test.args.length !== 1) throw fault(n, "test takes one value");
            const v = value(test.args[0]!, VALUE);
            if (v.kind !== "expressionResult")
                throw fault(n, "test's value is an expression: test(add(...)), test(val(...))");
            return { condition: v, negate: false };
        }
        throw fault(n, "a condition is yield* <command>(...), yield* run(...), test(...) or !<one of those>");
    };

    const block = (xs: TsStatement[], scope: Scope): Statement[] => {
        const out: Statement[] = [];
        for (const x of xs) statement(x, scope, out);
        return out;
    };
    const statement = (x: TsStatement, scope: Scope, out: Statement[]): void => {
        const base = { offset: 0 };
        switch (x.type) {
            case "expression": {
                const e = x.expression;
                const y = yielded(e);
                if (y) {
                    out.push(commandCall(y));
                    return;
                }
                if (e.type === "assign") {
                    const name = memberOf(e.target, "p");
                    if (name === undefined) throw fault(e, "only a parameter is assigned: p.<name> = <value>");
                    out.push({ kind: "assign", ...base, name: nameOf(name), value: value(e.value, VALUE) });
                    return;
                }
                const random = randomCall(e);
                if (random) {
                    if (random.choices.items.length !== 1 || numberValue(random.choices.items[0]!) !== 0)
                        throw fault(e, "a Random as a statement has one branch: random(k, [0])");
                    out.push({
                        kind: "randomBlock",
                        ...base,
                        opcode: random.opcode,
                        weights: random.weights,
                        branches: [[]],
                    });
                    return;
                }
                throw fault(e, `not a statement a .qb can hold: ${describe(e)}`);
            }
            case "return":
                out.push({ kind: "return", ...base, fields: x.argument ? structureFields(x.argument) : [] });
                return;
            case "break":
                out.push({ kind: "break", ...base, target: 0 });
                return;
            case "const": {
                if (x.name === null) throw fault(x, "a destructuring const inside a script");
                if (/^loop\d*$/.test(x.name)) {
                    if (!callOf(x.init, "repeat")) throw fault(x, `${x.name} = repeat()`);
                    scope.loops.add(x.name);
                    return;
                }
                const random = randomCall(x.init);
                if (random && /^pick\d+$/.test(x.name)) {
                    const block: Extract<Statement, { kind: "randomBlock" }> = {
                        kind: "randomBlock",
                        ...base,
                        opcode: random.opcode,
                        weights: random.weights,
                        branches: random.choices.items.map(() => []),
                    };
                    random.choices.items.forEach((c, i) => {
                        if (numberValue(c) !== i) fail(c, "a Random among statements: its choices are 0, 1, 2...");
                    });
                    scope.picks.set(x.name, block);
                    out.push(block);
                    return;
                }
                const select = callOf(x.init, "select");
                if (select && /^on\d+$/.test(x.name)) {
                    const fs = fields(select.args);
                    scope.selectors.set(x.name, fs);
                    out.push({ kind: "switch", ...base, fields: fs, cases: [] });
                    return;
                }
                throw fault(x, `not a declaration a .qb can hold: const ${x.name}`);
            }
            case "while": {
                if (x.test.type !== "true")
                    throw fault(x, "while (true) { ... } - a loop with a count is do { } while");
                out.push({ kind: "loop", ...base, body: block(x.body, scope), repeatOffset: 0, repeatFields: [] });
                return;
            }
            case "doWhile": {
                const t = x.test;
                if (
                    t.type !== "call" ||
                    t.callee.type !== "member" ||
                    t.callee.key !== "again" ||
                    t.callee.object.type !== "ident" ||
                    !scope.loops.has(t.callee.object.name)
                )
                    throw fault(x, "do { ... } while (<loop>.again(<count>)) with const <loop> = repeat() before it");
                const groups = t.args.map(unarrow);
                out.push({
                    kind: "loop",
                    ...base,
                    body: block(x.body, scope),
                    repeatOffset: 0,
                    repeatFields: fields(groups),
                });
                return;
            }
            case "if":
                ifStatement(x, scope, out);
                return;
            case "block": {
                // (a switch with only a default: its selector declared before it)
                const last = out.at(-1);
                if (last?.kind === "switch" && last.cases.length === 0 && last.fallback === undefined) {
                    last.fallback = block(x.body, scope);
                    return;
                }
                throw fault(x, "a block on its own (only a switch's default after const on<n> = select(...))");
            }
            case "import":
                throw fault(x, "an import inside a script");
        }
    };
    // if: a switch's cases (is(...)), a Random's branches (pickN === i) or a condition.
    const ifStatement = (x: Extract<TsStatement, { type: "if" }>, scope: Scope, out: Statement[]): void => {
        // The chain: each test with its statements, and the last else.
        const chain: { test: Node; yes: TsStatement[]; line: number }[] = [];
        let rest: TsStatement[] | null = null;
        for (let y: Extract<TsStatement, { type: "if" }> | undefined = x; y; ) {
            chain.push({ test: y.test, yes: y.yes, line: y.line });
            const no = y.no;
            if (y.elseIf) y = no![0] as Extract<TsStatement, { type: "if" }>;
            else {
                rest = no;
                y = undefined;
            }
        }
        const first = chain[0]!.test;
        // A Random among statements: if (pickN === 0) ... else ...
        if (
            first.type === "binary" &&
            first.op === "===" &&
            first.left.type === "ident" &&
            scope.picks.has(first.left.name)
        ) {
            const random = scope.picks.get(first.left.name)!;
            const branches = random.branches.length;
            chain.forEach((c, i) => {
                if (
                    c.test.type !== "binary" ||
                    c.test.op !== "===" ||
                    !isIdent(c.test.left, first.left.type === "ident" ? first.left.name : "") ||
                    numberValue(c.test.right) !== i
                )
                    fail(c, "a Random's branches: if (pick === 0) ... else if (pick === 1) ... else ...");
                random.branches[i] = block(c.yes, scope);
            });
            if (chain.length !== branches - 1 || rest === null)
                throw fault(x, `this Random has ${branches} branches: ${branches - 1} tests and an else`);
            random.branches[branches - 1] = block(rest, scope);
            return;
        }
        // A switch: if (is(selector, ...labels) || is(...)) ... else ...
        const labelsOf = (test: Node): Node[] | undefined => {
            const out: Node[] = [];
            const walk = (t: Node): boolean => {
                if (t.type === "binary" && t.op === "||") return walk(t.left) && walk(t.right);
                if (callOf(t, "is")) {
                    out.push(t);
                    return true;
                }
                return false;
            };
            return walk(test) ? out : undefined;
        };
        if (labelsOf(first)) {
            const selectorNode = (labelsOf(first)![0] as Extract<Node, { type: "call" }>).args[0];
            if (!selectorNode) throw fault(x, "is(<selector>, <label>...)");
            const declared = out.at(-1);
            let sw: Extract<Statement, { kind: "switch" }>;
            const selectorName = selectorNode.type === "ident" ? selectorNode.name : undefined;
            if (selectorName !== undefined && scope.selectors.has(selectorName)) {
                if (declared?.kind !== "switch" || declared.fields !== scope.selectors.get(selectorName))
                    throw fault(x, `${selectorName}'s switch comes right after its select(...)`);
                sw = declared;
            } else {
                sw = { kind: "switch", offset: 0, fields: fields([selectorNode]), cases: [] };
                out.push(sw);
            }
            const same = (a: Node, b: Node) => JSON.stringify(strip(a)) === JSON.stringify(strip(b));
            for (const c of chain) {
                const labels = labelsOf(c.test);
                if (!labels) throw fault(c, "a switch's case: if (is(<selector>, ...)) / else if (is(...) || is(...))");
                const parsed: SwitchLabel[] = labels.map((l) => {
                    const call = l as Extract<Node, { type: "call" }>;
                    if (!call.args[0] || !same(call.args[0], selectorNode))
                        fail(l, "every case reads the same selector");
                    return { offset: 0, fields: fields(call.args.slice(1)) };
                });
                sw.cases.push({ labels: parsed, body: block(c.yes, scope) });
            }
            if (rest !== null) sw.fallback = block(rest, scope);
            return;
        }
        // An if (else ifs nested in its else).
        const build = (i: number): Statement => {
            const c = chain[i]!;
            let assign: Extract<Statement, { kind: "assign" }> | undefined;
            let cond: Condition;
            if (c.test.type === "true") {
                // (`if <x> = <value>`: the assignment just before, its result true)
                const before = i === 0 ? out.at(-1) : undefined;
                if (before?.kind !== "assign")
                    throw fault(c, "if (true) is an assignment's condition: p.<name> = <value>; right before it");
                out.pop();
                assign = before;
                cond = { condition: { kind: "literal", offset: 0, value: { type: 1, bits: 1 } }, negate: false };
            } else cond = condition(c.test);
            const yes = block(c.yes, scope);
            const no = i + 1 < chain.length ? [build(i + 1)] : rest ? block(rest, scope) : [];
            return {
                kind: "if",
                offset: 0,
                condition: assign ?? (cond.condition as Call | Expr),
                ...(cond.negate ? { negate: true as const } : {}),
                yes,
                no,
            };
        };
        out.push(build(0));
    };
    const strip = (n: Node): unknown => JSON.parse(JSON.stringify(n, (k, v) => (k === "line" ? undefined : v)));

    // The module: its imports and bindings first - wherever they stand, as in TypeScript a module's top-level names
    // are seen by every function in it (a script above the line that binds its command is fine) - then its
    // definitions. A name bound twice from cmd (or imported twice) is the same command (or helper) both times and is
    // accepted - unlike tsc, which refuses a block-scoped name declared again: the level editor's file binds a command
    // on the modder's own line and in its commands region alike. A name both imported and bound is refused: it would
    // be two things.
    const imported = new Map<string, number>(); // (name -> its line)
    const bound = new Map<string, number>();
    for (const x of program) {
        if (x.type === "import") {
            if (x.from !== "qb") throw fault(x, `an import from ${JSON.stringify(x.from)} (only "qb")`);
            for (const n of x.names) if (!imported.has(n)) imported.set(n, x.line);
        } else if (x.type === "const" && x.name === null) {
            if (!isIdent(x.init, "cmd")) throw fault(x, "const { ... } = cmd; binds commands");
            for (const n of x.names) if (!bound.has(n)) bound.set(n, x.line);
        }
    }
    for (const [n, line] of bound) {
        const at = imported.get(n);
        if (at !== undefined)
            throw fault(
                { line: Math.max(line, at) },
                `${n} is imported from "qb" (line ${at}) and bound from cmd (line ${line})`,
            );
    }
    for (const n of imported.keys()) helpers.add(n);
    for (const n of bound.keys()) commands.add(n);
    const definitions: TsDefinition[] = [];
    for (const x of program) {
        if (x.type === "import" || (x.type === "const" && x.name === null)) continue;
        if (x.type !== "expression" || x.expression.type !== "call")
            throw fault(x, "a file defines scripts: script(...), global(...), scriptValue(...)");
        const call = x.expression;
        const h = helper(call.callee);
        const nameArg = call.args[0];
        if (nameArg?.type !== "string") throw fault(x, `${h ?? "a definition"}'s name is a string`);
        if (h === "script") {
            const fn = call.args.at(-1);
            if (fn?.type !== "function" || !fn.generator || call.args.length > 3)
                throw fault(x, 'script("<name>", [defaults,] function* (p) { ... })');
            definitions.push({
                kind: "script",
                name: nameOf(nameArg.value),
                defaults: call.args.length === 3 ? defaults(call.args[1]!) : [],
                body: scriptBody(fn),
                line: x.line,
            });
        } else if (h === "global") {
            if (call.args.length !== 2) throw fault(x, 'global("<name>", <value>)');
            definitions.push({
                kind: "global",
                name: nameOf(nameArg.value),
                value: value(call.args[1]!, VALUE),
                line: x.line,
            });
        } else if (h === "scriptValue") {
            const code = call.args[1];
            if (call.args.length !== 2 || !code || !callOf(code, "code"))
                throw fault(x, 'scriptValue("<global>#<n>", code(...))');
            definitions.push({
                kind: "scriptValue",
                key: nameArg.value,
                script: inlineScript(code as Extract<Node, { type: "call" }>, 0),
                line: x.line,
            });
        } else throw fault(x, "a file defines scripts: script(...), global(...), scriptValue(...)");
    }
    return { definitions, spellings };
}

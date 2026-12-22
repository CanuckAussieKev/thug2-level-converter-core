// NOT ORIGINAL - a parser for the JavaScript a script file's TypeScript is written in (emit_ts.ts): its tokens and its
// syntax tree, each node with its line. A recursive-descent parser of the part of JavaScript the emitted files use -
// expressions (calls, members, object and array literals, arrows, generator functions, unary - and !, ===, ||, yield*,
// spread), and the statements const, if / else, do ... while, while, break, return, blocks and expression statements;
// `import { ... } from "..."` at the top. Anything else is a syntax error naming its line (compile_qb.ts says which of
// these forms a .qb can hold). No dependencies: the level editor ships it.

export type Node =
    | { type: "ident"; line: number; name: string }
    | { type: "number"; line: number; text: string }
    | { type: "string"; line: number; value: string }
    | { type: "member"; line: number; object: Node; key: string; computed: boolean }
    | { type: "call"; line: number; callee: Node; args: Node[] }
    | { type: "object"; line: number; properties: { key: string; keyKind: "ident" | "string"; value: Node }[] }
    | { type: "array"; line: number; items: Node[] }
    | { type: "arrow"; line: number; params: string[]; body: Node }
    | { type: "function"; line: number; generator: boolean; params: string[]; body: Statement[] }
    | { type: "unary"; line: number; op: "-" | "!"; operand: Node }
    | { type: "binary"; line: number; op: "===" | "||"; left: Node; right: Node }
    | { type: "yield"; line: number; delegate: boolean; argument: Node }
    | { type: "spread"; line: number; argument: Node }
    | { type: "assign"; line: number; target: Node; value: Node }
    | { type: "true"; line: number }
    | { type: "false"; line: number };

export type Statement =
    | { type: "expression"; line: number; expression: Node }
    | { type: "const"; line: number; name: string | null; names: string[]; init: Node }
    // (elseIf: `else if (...)`, not `else { if (...) }` - a switch's or a Random's chain goes on only through the former)
    | { type: "if"; line: number; test: Node; yes: Statement[]; no: Statement[] | null; elseIf: boolean }
    | { type: "doWhile"; line: number; body: Statement[]; test: Node }
    | { type: "while"; line: number; test: Node; body: Statement[] }
    | { type: "break"; line: number }
    | { type: "return"; line: number; argument: Node | null }
    | { type: "block"; line: number; body: Statement[] }
    | { type: "import"; line: number; names: string[]; from: string };

type Token = { kind: "ident" | "number" | "string" | "punct" | "end"; text: string; line: number; value?: string };

export class SyntaxFault extends Error {
    readonly file: string;
    readonly line: number;
    constructor(file: string, line: number, message: string) {
        super(`${file}:${line}: ${message}`);
        this.file = file;
        this.line = line;
    }
}

const PUNCTUATION = ["...", "===", "=>", "||", "(", ")", "{", "}", "[", "]", ",", ";", ":", ".", "=", "*", "-", "!"];

function tokenize(text: string, file: string): Token[] {
    const out: Token[] = [];
    let i = 0,
        line = 1;
    const fail = (message: string): never => {
        throw new SyntaxFault(file, line, message);
    };
    while (i < text.length) {
        const c = text[i]!;
        if (c === "\n") {
            line++;
            i++;
            continue;
        }
        if (c === " " || c === "\t" || c === "\r" || c === "\uFEFF") {
            i++;
            continue;
        }
        if (text.startsWith("//", i)) {
            while (i < text.length && text[i] !== "\n") i++;
            continue;
        }
        if (text.startsWith("/*", i)) {
            const end = text.indexOf("*/", i + 2);
            if (end < 0) fail("a comment that doesn't end");
            for (let j = i; j < end; j++) if (text[j] === "\n") line++;
            i = end + 2;
            continue;
        }
        if (/[A-Za-z_$]/.test(c)) {
            let j = i + 1;
            while (j < text.length && /[\w$]/.test(text[j]!)) j++;
            out.push({ kind: "ident", text: text.slice(i, j), line });
            i = j;
            continue;
        }
        if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(text[i + 1] ?? ""))) {
            let j = i;
            if (text.startsWith("0x", i) || text.startsWith("0X", i)) {
                j += 2;
                while (j < text.length && /[0-9a-fA-F]/.test(text[j]!)) j++;
            } else {
                while (j < text.length && /[0-9.]/.test(text[j]!)) j++;
                if (/[eE]/.test(text[j] ?? "")) {
                    j++;
                    if (/[+-]/.test(text[j] ?? "")) j++;
                    while (j < text.length && /[0-9]/.test(text[j]!)) j++;
                }
            }
            if (/[\w$]/.test(text[j] ?? "")) fail(`a number written ${text.slice(i, j + 1)}`);
            out.push({ kind: "number", text: text.slice(i, j), line });
            i = j;
            continue;
        }
        if (c === '"' || c === "'") {
            let j = i + 1,
                value = "";
            while (true) {
                const d = text[j];
                if (d === undefined || d === "\n") fail("a string that doesn't end on its line");
                if (d === c) break;
                if (d === "\\") {
                    const e = text[j + 1];
                    const simple: Record<string, string> = {
                        n: "\n",
                        t: "\t",
                        r: "\r",
                        b: "\b",
                        f: "\f",
                        v: "\v",
                        "0": "\0",
                        '"': '"',
                        "'": "'",
                        "\\": "\\",
                    };
                    if (e !== undefined && e in simple && !(e === "0" && /[0-9]/.test(text[j + 2] ?? ""))) {
                        value += simple[e];
                        j += 2;
                    } else if (e === "x" && /^[0-9a-fA-F]{2}$/.test(text.slice(j + 2, j + 4))) {
                        value += String.fromCharCode(Number.parseInt(text.slice(j + 2, j + 4), 16));
                        j += 4;
                    } else if (e === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6))) {
                        value += String.fromCharCode(Number.parseInt(text.slice(j + 2, j + 6), 16));
                        j += 6;
                    } else fail(`a string escape \\${e ?? ""} this compiler doesn't read`);
                    continue;
                }
                value += d;
                j++;
            }
            out.push({ kind: "string", text: text.slice(i, j + 1), line, value });
            i = j + 1;
            continue;
        }
        const p = PUNCTUATION.find((x) => text.startsWith(x, i));
        if (!p) fail(`unexpected character ${JSON.stringify(c)}`);
        out.push({ kind: "punct", text: p!, line });
        i += p!.length;
    }
    out.push({ kind: "end", text: "", line });
    return out;
}

export function parseModule(text: string, file = "input.ts"): Statement[] {
    const tokens = tokenize(text, file);
    let at = 0;
    const peek = (k = 0) => tokens[Math.min(at + k, tokens.length - 1)]!;
    const fail = (message: string, line = peek().line): never => {
        throw new SyntaxFault(file, line, message);
    };
    const is = (text: string, k = 0) => {
        const t = peek(k);
        return (t.kind === "punct" || t.kind === "ident") && t.text === text;
    };
    const take = (text: string): Token => {
        if (!is(text)) fail(`expected ${text}, found ${peek().text || "the end of the file"}`);
        return tokens[at++]!;
    };
    const eat = (text: string) => {
        if (!is(text)) return false;
        at++;
        return true;
    };
    const identifier = (): string => {
        const t = peek();
        if (t.kind !== "ident") fail(`expected a name, found ${t.text || "the end of the file"}`);
        at++;
        return t.text;
    };
    // (an arrow's parameters: `(` names `)` `=>` or a name `=>`)
    const arrowAhead = (): boolean => {
        if (peek().kind === "ident" && is("=>", 1)) return true;
        if (!is("(")) return false;
        let k = 1;
        while (peek(k).kind === "ident" || is(",", k)) k++;
        return is(")", k) && is("=>", k + 1);
    };
    const primary = (): Node => {
        const t = peek();
        if (t.kind === "number") {
            at++;
            return { type: "number", line: t.line, text: t.text };
        }
        if (t.kind === "string") {
            at++;
            return { type: "string", line: t.line, value: t.value! };
        }
        if (arrowAhead()) {
            const params: string[] = [];
            if (eat("(")) {
                while (!is(")")) {
                    params.push(identifier());
                    if (!eat(",")) break;
                }
                take(")");
            } else params.push(identifier());
            take("=>");
            if (is("{")) fail("an arrow function with a block body");
            return { type: "arrow", line: t.line, params, body: assignment() };
        }
        if (t.kind === "ident") {
            if (t.text === "function") {
                at++;
                const generator = eat("*");
                take("(");
                const params: string[] = [];
                while (!is(")")) {
                    params.push(identifier());
                    if (!eat(",")) break;
                }
                take(")");
                return { type: "function", line: t.line, generator, params, body: block() };
            }
            if (t.text === "true" || t.text === "false") {
                at++;
                return { type: t.text, line: t.line };
            }
            at++;
            return { type: "ident", line: t.line, name: t.text };
        }
        if (eat("(")) {
            const inner = assignment();
            take(")");
            return inner;
        }
        if (is("[")) {
            at++;
            const items: Node[] = [];
            while (!is("]")) {
                items.push(element());
                if (!eat(",")) break;
            }
            take("]");
            return { type: "array", line: t.line, items };
        }
        if (is("{")) {
            at++;
            const properties: { key: string; keyKind: "ident" | "string"; value: Node }[] = [];
            while (!is("}")) {
                const k = peek();
                if (k.kind !== "ident" && k.kind !== "string") fail("an object's key that isn't a name or a string");
                at++;
                take(":");
                properties.push({
                    key: k.kind === "string" ? k.value! : k.text,
                    keyKind: k.kind === "string" ? "string" : "ident",
                    value: assignment(),
                });
                if (!eat(",")) break;
            }
            take("}");
            return { type: "object", line: t.line, properties };
        }
        return fail(`unexpected ${t.text || "end of the file"}`);
    };
    const element = (): Node => {
        const line = peek().line;
        if (eat("...")) return { type: "spread", line, argument: assignment() };
        return assignment();
    };
    const postfix = (): Node => {
        let node = primary();
        while (true) {
            const line = peek().line;
            if (eat(".")) node = { type: "member", line, object: node, key: identifier(), computed: false };
            else if (is("[")) {
                at++;
                const k = peek();
                if (k.kind !== "string") fail("a computed member that isn't a string");
                at++;
                take("]");
                node = { type: "member", line, object: node, key: k.value!, computed: true };
            } else if (eat("(")) {
                const args: Node[] = [];
                while (!is(")")) {
                    args.push(element());
                    if (!eat(",")) break;
                }
                take(")");
                node = { type: "call", line, callee: node, args };
            } else return node;
        }
    };
    const unary = (): Node => {
        const line = peek().line;
        if (eat("-")) return { type: "unary", line, op: "-", operand: unary() };
        if (eat("!")) return { type: "unary", line, op: "!", operand: unary() };
        if (is("yield")) {
            at++;
            const delegate = eat("*");
            return { type: "yield", line, delegate, argument: unary() };
        }
        return postfix();
    };
    const equality = (): Node => {
        let left = unary();
        while (is("===")) {
            const line = tokens[at++]!.line;
            left = { type: "binary", line, op: "===", left, right: unary() };
        }
        return left;
    };
    const or = (): Node => {
        let left = equality();
        while (is("||")) {
            const line = tokens[at++]!.line;
            left = { type: "binary", line, op: "||", left, right: equality() };
        }
        return left;
    };
    const assignment = (): Node => {
        const left = or();
        if (is("=")) {
            const line = tokens[at++]!.line;
            return { type: "assign", line, target: left, value: assignment() };
        }
        return left;
    };
    const statement = (): Statement => {
        const t = peek();
        const line = t.line;
        if (is("{")) return { type: "block", line, body: block() };
        if (t.kind === "ident") {
            switch (t.text) {
                case "const":
                case "let": {
                    at++;
                    if (eat("{")) {
                        const names: string[] = [];
                        while (!is("}")) {
                            names.push(identifier());
                            if (!eat(",")) break;
                        }
                        take("}");
                        take("=");
                        const init = assignment();
                        eat(";");
                        return { type: "const", line, name: null, names, init };
                    }
                    const name = identifier();
                    take("=");
                    const init = assignment();
                    eat(";");
                    return { type: "const", line, name, names: [], init };
                }
                case "if": {
                    at++;
                    take("(");
                    const test = assignment();
                    take(")");
                    const yes = body();
                    let no: Statement[] | null = null;
                    let elseIf = false;
                    if (eat("else")) {
                        elseIf = is("if");
                        no = elseIf ? [statement()] : body();
                    }
                    return { type: "if", line, test, yes, no, elseIf };
                }
                case "do": {
                    at++;
                    const loop = body();
                    take("while");
                    take("(");
                    const test = assignment();
                    take(")");
                    eat(";");
                    return { type: "doWhile", line, body: loop, test };
                }
                case "while": {
                    at++;
                    take("(");
                    const test = assignment();
                    take(")");
                    return { type: "while", line, test, body: body() };
                }
                case "break":
                    at++;
                    eat(";");
                    return { type: "break", line };
                case "return": {
                    at++;
                    if (eat(";") || is("}")) return { type: "return", line, argument: null };
                    const argument = assignment();
                    eat(";");
                    return { type: "return", line, argument };
                }
                case "import": {
                    at++;
                    take("{");
                    const names: string[] = [];
                    while (!is("}")) {
                        names.push(identifier());
                        if (!eat(",")) break;
                    }
                    take("}");
                    take("from");
                    const from = peek();
                    if (from.kind !== "string") fail("an import from something that isn't a string");
                    at++;
                    eat(";");
                    return { type: "import", line, names, from: from.value! };
                }
            }
        }
        const expression = assignment();
        eat(";");
        return { type: "expression", line, expression };
    };
    const body = (): Statement[] => (is("{") ? block() : [statement()]);
    const block = (): Statement[] => {
        take("{");
        const out: Statement[] = [];
        while (!is("}")) {
            if (peek().kind === "end") fail("a block that doesn't end");
            if (eat(";")) continue;
            out.push(statement());
        }
        take("}");
        return out;
    };
    const out: Statement[] = [];
    while (peek().kind !== "end") {
        if (eat(";")) continue;
        out.push(statement());
    }
    return out;
}

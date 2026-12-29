// NOT ORIGINAL - QB <-> TypeScript (qb_to_ts.ts, compile_qb.ts): synthetic files compiled back byte for byte - laid
// out as the game's compiler does and otherwise -, hand edits of the TypeScript and its data compiled into the .qb
// they mean, and the forms refused. The game's own files: QBTS_GAME (folders, ; between them) runs the whole proof
// (roundtrip.ts); without it a few of an installed THUG2's files.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { member, readQbData } from "../qb_data.ts";
import { checksum } from "./checksum.ts";
import { compileQb, LAYOUT_LINE } from "./compile_qb.ts";
import type { Definition, Expr, Field, ModuleIR, Statement } from "./ir.ts";
import { Localizer } from "./localize.ts";
import { translateQb } from "./qb_to_ts.ts";
import { writeModule } from "./qb_writer.ts";
import { readIR } from "./reader.ts";
import { roundTrip } from "./roundtrip.ts";
import { TsFault } from "./ts_to_ir.ts";

// --- QB bytes by hand ------------------------------------------------------------------------------------------------
const word = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n >>> 0);
    return [...b];
};
const name = (text: string) => [0x16, ...word(checksum(text))];
const int = (n: number) => [0x17, ...word(n)];
const records = (...texts: string[]) =>
    texts.flatMap((t) => [0x2b, ...word(checksum(t)), ...Buffer.from(t, "latin1"), 0, 0x01]);
const EOL = 0x01;

// A module of each kind of statement and value, from the IR (laid out canonically).
const lit = (value: Extract<Expr, { kind: "literal" }>["value"]): Expr => ({ kind: "literal", offset: 0, value });
const n = (text: string): Expr => lit({ type: 13, bits: checksum(text) });
const i = (x: number): Expr => lit({ type: 1, bits: x >>> 0 });
const field = (key: string, value: Expr): Field => ({ name: key ? checksum(key) : 0, value, offset: 0 });
const param = (key: string, mode: "value" | "expression" = "value"): Expr => ({
    kind: "parameter",
    offset: 0,
    name: checksum(key),
    mode,
});
const call = (command: string, ...fields: Field[]): Statement => ({
    kind: "call",
    offset: 0,
    name: checksum(command),
    fields,
});
const NAMES = [
    "Test_Script",
    "Other",
    "Wait",
    "Foo",
    "Bar",
    "count",
    "speed",
    "Flag",
    "Table",
    "Pos",
    "Name",
    "Thing",
    "Seconds",
    "x",
    "Up",
];
function syntheticIR(): ModuleIR {
    const body: Statement[] = [
        call("Foo", field("count", i(3)), field("", n("Flag"))),
        {
            kind: "assign",
            offset: 0,
            name: checksum("x"),
            value: {
                kind: "expressionResult",
                offset: 0,
                value: { kind: "binary", offset: 0, op: 11, left: param("count", "expression"), right: i(1) },
            },
        },
        {
            kind: "if",
            offset: 0,
            condition: call("Bar") as Extract<Statement, { kind: "call" }>,
            yes: [call("Wait", field("", i(1)), field("", n("Seconds")))],
            no: [call("Other")],
        },
        {
            kind: "loop",
            offset: 0,
            body: [call("Foo"), { kind: "break", offset: 0, target: 0 }],
            repeatOffset: 0,
            repeatFields: [field("", i(5))],
        },
        {
            kind: "switch",
            offset: 0,
            fields: [{ name: 0, value: param("count"), offset: 0, flattenStructure: true }],
            cases: [
                { labels: [{ offset: 0, fields: [field("", i(1))] }], body: [call("Foo")] },
                {
                    labels: [
                        { offset: 0, fields: [field("", i(2))] },
                        { offset: 0, fields: [field("", i(3))] },
                    ],
                    body: [call("Bar")],
                },
            ],
            fallback: [call("Other")],
        },
        { kind: "randomBlock", offset: 0, opcode: 0x2f, weights: [1, 2], branches: [[call("Foo")], [call("Bar")]] },
        { kind: "return", offset: 0, fields: [field("speed", lit({ type: 2, bits: 0x3fc00000 }))] },
    ];
    const definitions: Definition[] = [
        {
            kind: "global",
            offset: 0,
            name: checksum("Table"),
            value: {
                kind: "array",
                offset: 0,
                items: [
                    {
                        kind: "structure",
                        offset: 0,
                        fields: [
                            field("Pos", lit({ type: 6, coordinates: [0x3f800000, 0, 0xbf800000] })),
                            field("Name", lit({ type: 3, bytes: [...Buffer.from("Boston")] })),
                            field("", n("Up")),
                        ],
                    },
                ],
            },
        },
        { kind: "script", offset: 0, name: checksum("Test_Script"), defaults: [field("speed", i(2))], body },
        { kind: "global", offset: 0, name: checksum("Thing"), value: i(-7) },
    ];
    return {
        format: 2,
        source: "test.qb",
        definitions,
        names: Object.fromEntries(NAMES.map((t) => [checksum(t), t])),
        nameOrder: NAMES.map((t) => [checksum(t), t]),
    };
}

test("a canonical module: QB -> TypeScript -> QB, byte for byte", () => {
    const bytes = writeModule(syntheticIR());
    const made = translateQb(bytes, "test.qb");
    assert.ok(made.identical, made.fault);
    assert.deepEqual(compileQb(made.ts, made.json), bytes);
    // (canonical: nothing to lay out but the order)
    assert.doesNotMatch(made.ts, /"defs"/);
});

test("a file laid out its own way comes back the same: blank lines, commas, <x> =, numbered lines, padding", () => {
    const bytes = Buffer.from([
        EOL,
        EOL,
        // Thing = [1, 2 3]  (commas and spaces)
        ...name("Thing"),
        0x07,
        0x05,
        ...int(1),
        0x09,
        ...int(2),
        ...int(3),
        0x06,
        EOL,
        // script Test_Script / <x> = 1 / Foo {count = 3} Flag / (blank line) / endscript
        0x23,
        ...name("Test_Script"),
        EOL,
        0x2d,
        ...name("x"),
        0x07,
        ...int(1),
        0x02,
        ...word(7),
        ...name("Foo"),
        0x03,
        ...name("count"),
        0x07,
        ...int(3),
        0x04,
        ...name("Flag"),
        EOL,
        EOL,
        0x24,
        EOL,
        ...records("Thing", "Test_Script", "x", "Foo", "count", "Flag"),
        0x00,
        0xcd,
        0xcd,
    ]);
    const made = translateQb(bytes, "test.qb");
    assert.ok(made.identical, made.fault);
    assert.match(made.ts, new RegExp(`^${LAYOUT_LINE}`, "m"));
    assert.deepEqual(compileQb(made.ts, made.json), bytes);
});

test("localised text: tr() tokens compiled back through the language's table", () => {
    const bytes = writeModule(syntheticIR());
    const localizer = new Localizer();
    const made = translateQb(bytes, "test.qb", { localize: (ir) => void localizer.localize("test.qb", ir, {}) });
    assert.match(made.json ?? "", /"\$tr"/);
    const table = localizer.tables.en!;
    assert.deepEqual(compileQb(made.ts, made.json, { text: (t) => table[t] }), bytes);
    assert.throws(() => compileQb(made.ts, made.json), /no text for the token/);
});

// Hand edits: the .ts and .json edited as text, compiled, read back by the reader.
test("hand edits: a literal, a statement, a new script, a new global", () => {
    const made = translateQb(writeModule(syntheticIR()), "test.qb");
    let ts = made.ts;
    // (a literal: Foo's count 3 -> 4)
    assert.match(ts, /yield\* Foo\(\{ count: 3 \}, N\.Flag\);/);
    ts = ts.replace("yield* Foo({ count: 3 }, N.Flag);", "yield* Foo({ count: 4 }, N.Flag);");
    // (a statement: Wait 2 before the return; the command bound)
    ts = ts.replace("    return { speed: 1.5 };", "    yield* Wait(2.5, N.Seconds);\n    return { speed: 1.5 };");
    // (a new script, with a command no other script calls)
    ts = ts.replace(
        `\n${LAYOUT_LINE}`,
        '\nscript("New_Script", function* (p) {\n    yield* cmd.Brand_New({ speed: p.speed });\n});\n' + LAYOUT_LINE,
    );
    // (a new global, in the data)
    const json = made.json!.replace('"Thing": -7', '"Thing": -7,\n        "Added": {"Count": 2, "Up": true}');
    const qb = compileQb(ts, json);
    const ir = readIR(qb, "test.qb");
    const def = (text: string) => ir.definitions.find((d) => d.name === checksum(text))!;
    const script = def("Test_Script") as Extract<Definition, { kind: "script" }>;
    const foo = script.body[0] as Extract<Statement, { kind: "call" }>;
    assert.equal(foo.name, checksum("Foo"));
    assert.deepEqual(((foo.fields[0] as { value: Expr }).value as Extract<Expr, { kind: "literal" }>).value, {
        type: 1,
        bits: 4,
    });
    const wait = script.body.at(-2) as Extract<Statement, { kind: "call" }>;
    assert.equal(wait.name, checksum("Wait"));
    assert.equal((wait.fields[0] as { value: Extract<Expr, { kind: "literal" }> }).value.value.type, 2);
    const added = def("New_Script") as Extract<Definition, { kind: "script" }>;
    assert.equal((added.body[0] as { name: number }).name, checksum("Brand_New"));
    const global = def("Added") as Extract<Definition, { kind: "global" }>;
    assert.equal(global.value.kind, "structure");
    // (the new names are in the file's names: the game's debug text spells them)
    assert.equal(ir.names?.[checksum("Brand_New")], "Brand_New");
    assert.equal(ir.names?.[checksum("Added")], "Added");
    // (the untouched global is still laid out as before; the edited script canonically - read back the same meaning)
    const back = readQbData(translateQb(qb, "test.qb").json!);
    assert.equal(member(back.globals.find(([k]) => k === checksum("Added"))![1], "Count")?.type, 1);
});

test("a module's imports and bindings are seen from every script, wherever they stand (TypeScript's module scope)", () => {
    const made = translateQb(writeModule(syntheticIR()), "test.qb");
    const canonical = compileQb(made.ts, made.json);
    const lines = made.ts.split("\n");
    const top = lines.filter((line) => /^import .* from "qb";$/.test(line) || /^const \{.*\} = cmd;$/.test(line));
    assert.equal(top.length, 2, "the emitted file has its import and its binding line");
    const rest = lines.filter((line) => !top.includes(line));
    // (the import and the binding after every script: the same file)
    assert.deepEqual(compileQb([...rest, ...top].join("\n"), made.json), canonical);
    // (the binding alone moved below)
    const importLine = top.find((line) => line.startsWith("import "))!;
    const bindLine = top.find((line) => line.startsWith("const "))!;
    assert.deepEqual(compileQb([importLine, ...rest, bindLine].join("\n"), made.json), canonical);
    // (each command bound on a line of its own, some above and some below the scripts)
    const names = /^const \{ (.*) \} = cmd;$/.exec(bindLine)![1]!.split(", ");
    assert.ok(names.length >= 2);
    const split = [
        importLine,
        `const { ${names[0]} } = cmd;`,
        ...rest,
        ...names.slice(1).map((n) => `const { ${n} } = cmd;`),
    ];
    assert.deepEqual(compileQb(split.join("\n"), made.json), canonical);
    // (a command bound twice - the editor's own line and its commands region - is the same command)
    assert.deepEqual(compileQb([...top, ...rest, bindLine].join("\n"), made.json), canonical);
    // (a name both imported and bound is two things: refused with the later line)
    const clash = [...top, `const { ${importLine.match(/\{ (\w+)/)![1]} } = cmd;`, ...rest].join("\n");
    assert.throws(
        () => compileQb(clash, made.json),
        (e: unknown) =>
            e instanceof TsFault &&
            e.line === 3 &&
            /is imported from "qb" \(line 1\) and bound from cmd/.test(e.message),
    );
    // (a command no line binds is still refused, at its call)
    const unbound = [importLine, ...rest].join("\n");
    assert.throws(
        () => compileQb(unbound, made.json),
        (e: unknown) => e instanceof TsFault && e.line > 1 && /isn't a command this file binds/.test(e.message),
    );
});

test("hand edits outside the form are refused with their line", () => {
    const made = translateQb(writeModule(syntheticIR()), "test.qb");
    const bad = (from: string, to: string, message: RegExp) => {
        const ts = made.ts.replace(from, to);
        assert.notEqual(ts, made.ts);
        assert.throws(
            () => compileQb(ts, made.json),
            (e: unknown) => e instanceof TsFault && e.line > 0 && message.test(e.message),
        );
    };
    bad("yield* Foo({ count: 3 }, N.Flag);", "console.log(1);", /not a statement|not a command/);
    bad("yield* Foo({ count: 3 }, N.Flag);", "yield* Unbound();", /isn't a command this file binds/);
    bad("yield* Foo({ count: 3 }, N.Flag);", "for (;;) {}", /not JavaScript this compiler reads/);
    bad("yield* Foo({ count: 3 }, N.Flag);", "p.x = add(N.Flag, 1);", /a name inside an expression/);
    bad("yield* Foo({ count: 3 }, N.Flag);", "yield* Foo({ count: 2 ** 3 });", /not JavaScript/);
});

// --- the game's files ------------------------------------------------------------------------------------------------
const GAME = process.env.QBTS_GAME?.split(";").filter(Boolean);
test("every .qb of the game folders in QBTS_GAME compiles back byte for byte", { skip: !GAME?.length }, () => {
    const result = roundTrip(GAME!, { localize: true, meaning: true });
    assert.deepEqual(result.different, []);
    assert.deepEqual(result.meaning?.different, []);
    assert.ok(result.identical > 0);
});
// (an installed THUG2's game scripts - none in a game unpacked to TypeScript)
const SCRIPTS = "C:\\Games\\THUG2\\Game\\Data\\scripts\\game";
const files = existsSync(SCRIPTS) ? readdirSync(SCRIPTS).filter((f) => /\.qb$/i.test(f)) : [];
test("an installed THUG2's game scripts compile back byte for byte", { skip: !files.length }, () => {
    for (const file of files) {
        const bytes = readFileSync(join(SCRIPTS, file));
        const made = translateQb(bytes, file);
        assert.ok(made.identical, `${file}: ${made.fault}`);
    }
});

test("a C function's name as an operator's operand is written in parentheses - the game reads no operator as its argument", () => {
    // `if NOT ((InNetGame) AND (GetGlobalFlag flag=X))`, as the game's files write it: bare, the game's argument reader
    // (parse_arguments after push_name) never gets past the AND - the game hangs
    const bytes = Buffer.from([
        0x23,
        0x16,
        ...u32(checksum("t")),
        0x01,
        0x47,
        0x1b,
        0x00,
        0x39,
        0x0e,
        0x0e,
        0x16,
        ...u32(checksum("InNetGame")),
        0x0f,
        0x33,
        0x0e,
        0x16,
        ...u32(checksum("GetGlobalFlag")),
        0x16,
        ...u32(checksum("flag")),
        0x07,
        0x16,
        ...u32(checksum("X")),
        0x0f,
        0x0f,
        0x01,
        0x16,
        ...u32(checksum("a")),
        0x01,
        0x28,
        0x01,
        0x24,
        0x01,
        0x00,
    ]);
    bytes.writeUInt16LE(bytes.lastIndexOf(0x28) + 1 - 8, 8); // (the if's distance: to the line end after the endif)
    const written = writeModule(readIR(bytes, "t.qb"));
    const name = Buffer.from([0x16, ...u32(checksum("InNetGame"))]);
    const at = written.indexOf(name);
    assert.ok(at > 0, "the call is there");
    assert.equal(written[at - 1], 0x0e, "opened before the name");
    assert.equal(written[at + 5], 0x0f, "closed after it, before the AND");
    // a global that is no C function stays bare
    const plain = Buffer.from(bytes);
    plain.writeUInt32LE(checksum("some_global_value"), 14);
    const out = writeModule(readIR(plain, "t.qb"));
    const value = out.indexOf(Buffer.from([0x16, ...u32(checksum("some_global_value"))]));
    assert.equal(out[value + 5], 0x33, "a value's name: no parentheses of its own");
});

function u32(value: number): number[] {
    return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

// `begin / if <test> / ... / repeat / endif / <after>`: the if's false jump lands on its endif past the repeat (THAW's
// EL_Spring in z_el_scripts.qb). `outer`: the loop inside another; `late`: the jump lands past <after>'s first line.
function loopExitScript(outer = false, late = false): Buffer {
    const line = (...tokens: number[]) => [...tokens, 0x01];
    const call = (text: string) => line(0x16, ...u32(checksum(text)));
    const body = [
        ...line(0x20),
        0x47,
        0,
        0,
        ...call("OnRail"),
        ...call("a"),
        ...line(0x21),
        ...line(0x28),
        ...call("b"),
        ...call("c"),
    ];
    const bytes = Buffer.from([
        ...line(0x23, 0x16, ...u32(checksum("t"))),
        ...(outer ? line(0x20) : []),
        ...body,
        ...(outer ? line(0x21) : []),
        ...line(0x24),
        0x00,
    ]);
    const field = bytes.indexOf(0x47) + 1;
    const endif = bytes.indexOf(Buffer.from([0x01, 0x28, 0x01])) + 1;
    const target = late ? bytes.indexOf(Buffer.from(call("c"))) : endif;
    bytes.writeUInt16LE(target - field, field);
    return bytes;
}

test("an if that runs on into its loop's repeat, its endif past the repeat: `else break`, compiled back byte for byte", () => {
    const made = translateQb(loopExitScript(), "test.qb");
    assert.ok(made.identical, made.fault);
    assert.match(
        made.ts,
        /while \(true\) \{\s+if \(yield\* [^)]+\(\)\) \{\s+yield\* [^;]+;\s+\} else \{\s+break;\s+\}\s+\}\s+yield\* [^;]+;\s+yield\* [^;]+;\s+\}\);/,
    );
    // in another loop the jump leaves a frame the outer repeat would take for its own; landing past <after> skips it
    assert.throws(() => readIR(loopExitScript(true), "t.qb"), /expected endif/);
    assert.throws(() => readIR(loopExitScript(false, true), "t.qb"), /does not target the end of its loop/);
});

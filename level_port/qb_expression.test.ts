// NOT ORIGINAL (round T1PHYS) - QbFile reads a global whose value is a parenthesised expression (THUG1's physics.qb:
// `Physics_Wallplant_Duration = (0.16 * 1000)`), its operators grouped as the game's evaluator runs them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Float } from "../lib/numbers.ts";
import { pack } from "../lib/struct.ts";
import { checksum, Expr, QbFile, toNs } from "./qb.ts";
import { encodeValue } from "./qb_write.ts";

const NAME = checksum("A_Value");
const nameToken = (): Buffer => Buffer.concat([Buffer.from([0x16]), pack("<I", NAME)]);
const int = (n: number): Buffer => Buffer.concat([Buffer.from([0x17]), pack("<i", n)]);
const float = (f: number): Buffer => Buffer.concat([Buffer.from([0x1a]), pack("<f", f)]);
const op = (t: number): Buffer => Buffer.from([t]);
const file = (...value: Buffer[]): Buffer =>
    Buffer.concat([Buffer.from([0x01]), nameToken(), Buffer.from([0x07]), ...value, Buffer.from([0x01, 0x00])]);
const read = (data: Buffer) => new QbFile(data, "test.qb").globals[0]![1];
const names = new Map([[NAME, "A_Value"]]);

test("QbFile: a parenthesised global value is an expression", () => {
    const value = read(file(op(0x0e), float(0.16), op(0x0d), int(1000), op(0x0f)));
    assert.ok(value instanceof Expr);
    assert.equal(value.op, "*");
    assert.ok(value.left instanceof Float);
    assert.equal(value.right, 1000);
    assert.match(toNs(value, names), /^\(0\.1599\d* \* 1000\)$/);
});

test("QbFile: an expression's operators grouped as the game's evaluator runs them", () => {
    // 1 + 2 * 3 -> 1 + (2 * 3); 8 / 2 * 2 -> 8 / (2 * 2) (`*` above `/`); 6 - 2 + 1 -> (6 - 2) + 1; (5) -> 5
    const plus = read(file(op(0x0e), int(1), op(0x0b), int(2), op(0x0d), int(3), op(0x0f)));
    assert.equal(toNs(plus, names), "(1 + (2 * 3))");
    const divide = read(file(op(0x0e), int(8), op(0x0c), int(2), op(0x0d), int(2), op(0x0f)));
    assert.equal(toNs(divide, names), "(8 / (2 * 2))");
    const times = read(file(op(0x0e), int(8), op(0x0d), int(2), op(0x0c), int(2), op(0x0f)));
    assert.equal(toNs(times, names), "((8 * 2) / 2)");
    const minus = read(file(op(0x0e), int(6), op(0x0a), int(2), op(0x0b), int(1), op(0x0f)));
    assert.equal(toNs(minus, names), "((6 - 2) + 1)");
    assert.equal(read(file(op(0x0e), int(5), op(0x0f))), 5);
});

test("qb_write: an expression's `*` and `/` written as their tokens", () => {
    const value = read(file(op(0x0e), int(8), op(0x0d), int(2), op(0x0c), int(4), op(0x0f)));
    assert.deepEqual(
        [...encodeValue(value)],
        [...Buffer.concat([op(0x0e), op(0x0e), int(8), op(0x0d), int(2), op(0x0f), op(0x0c), int(4), op(0x0f)])],
    );
});

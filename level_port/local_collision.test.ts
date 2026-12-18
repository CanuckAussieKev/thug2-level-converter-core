// NOT ORIGINAL - tests of level_port/local_collision.ts (a collision-only LevelObject's collision at its node: round ZOOWALLS).

import assert from "node:assert/strict";
import { test } from "node:test";
import { placeLocalCollision } from "./local_collision.ts";
import { checksum, Name, type QbValue, Struct, Vector } from "./qb.ts";

const names = new Map(["LevelObject", "LevelGeometry", "LionCollision", "Sectored"].map((t) => [checksum(t), t]));
const n = (text: string): Name => new Name(checksum(text));
const node = (entries: [string | null, QbValue][]): Struct =>
    new Struct(entries.map(([k, v]) => [k === null ? null : n(k), v]));
const object = (name: string) => ({
    checksum: checksum(name),
    verts: [
        [0, 0, 0],
        [10, 0, 0],
        [0, 10, 5],
    ],
    faces: [[0, 0, 0, 1, 2]],
    bbox: [0, 0, 0, 1, 10, 10, 5, 1],
});

test("a sector-less LevelObject's collision moves to its node (Position: z negated)", () => {
    const o = object("LionCollision");
    const placed = placeLocalCollision(
        [o],
        [
            node([
                ["Position", new Vector("vector", [100, -50, 700])],
                ["Name", n("LionCollision")],
                ["Class", n("LevelObject")],
            ]),
        ],
        new Set(),
        names,
    );
    assert.deepEqual(
        placed.map((p) => p.at),
        [[100, -50, -700]],
    );
    assert.deepEqual(o.verts[1], [110, -50, -700]);
    assert.deepEqual(o.bbox, [100, -50, -700, 1, 110, -40, -695, 1]);
});

test("an object with a sector, a LevelGeometry, and one without faces are left alone", () => {
    const a = object("Sectored");
    const b = object("LionCollision");
    const empty = { ...object("Empty"), faces: [] };
    const at = new Vector("vector", [1, 2, 3]);
    const placed = placeLocalCollision(
        [a, b, empty],
        [
            node([
                ["Position", at],
                ["Name", n("Sectored")],
                ["Class", n("LevelObject")],
            ]),
            node([
                ["Position", at],
                ["Name", n("LionCollision")],
                ["Class", n("LevelGeometry")],
            ]),
            node([
                ["Position", at],
                ["Name", n("Empty")],
                ["Class", n("LevelObject")],
            ]),
        ],
        new Set([checksum("Sectored")]),
        names,
    );
    assert.equal(placed.length, 0);
    assert.deepEqual(a.verts[1], [10, 0, 0]);
    assert.deepEqual(b.verts[1], [10, 0, 0]);
});

test("Angles are refused", () => {
    assert.throws(
        () =>
            placeLocalCollision(
                [object("LionCollision")],
                [
                    node([
                        ["Position", new Vector("vector", [0, 0, 0])],
                        ["Angles", new Vector("vector", [0, 1, 0])],
                        ["Name", n("LionCollision")],
                        ["Class", n("LevelObject")],
                    ]),
                ],
                new Set(),
                names,
            ),
        /rotation/,
    );
});

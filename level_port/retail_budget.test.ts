// NOT ORIGINAL - tests of level_port/retail_budget.ts: compiled scripts counted as the game's loader allocates, and
// the estimate against the original game's limits.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum } from "./qb.ts";
import {
    budgetText,
    CALIBRATION,
    checkBudget,
    countQb,
    emptyCounts,
    estimate,
    LIMIT_NAMES,
    MARGINS,
    RETAIL_LIMITS,
} from "./retail_budget.ts";

// A tiny compiled .qb, token by token (THUG2's: src/engine/script/qb.h).
class Qb {
    private readonly parts: Buffer[] = [];
    private byte(...values: number[]): this {
        this.parts.push(Buffer.from(values));
        return this;
    }
    private word(token: number, value: number): this {
        const b = Buffer.alloc(5);
        b[0] = token;
        b.writeUInt32LE(value >>> 0, 1);
        this.parts.push(b);
        return this;
    }
    name(text: string): this {
        return this.word(0x16, checksum(text));
    }
    int(value: number): this {
        return this.word(0x17, value);
    }
    equals(): this {
        return this.byte(0x07);
    }
    open(): this {
        return this.byte(0x03);
    }
    close(): this {
        return this.byte(0x04);
    }
    array(): this {
        return this.byte(0x05);
    }
    arrayEnd(): this {
        return this.byte(0x06);
    }
    line(): this {
        return this.byte(0x01);
    }
    vector(): this {
        const b = Buffer.alloc(13);
        b[0] = 0x1e;
        this.parts.push(b);
        return this;
    }
    string(text: string): this {
        const b = Buffer.alloc(5 + text.length + 1);
        b[0] = 0x1b;
        b.writeUInt32LE(text.length + 1, 1);
        b.write(text, 5, "latin1");
        this.parts.push(b);
        return this;
    }
    script(name: string, body: (q: Qb) => void): this {
        this.byte(0x23).name(name);
        body(this);
        return this.byte(0x24);
    }
    bytes(): Buffer {
        return Buffer.concat([...this.parts, Buffer.from([0x00])]);
    }
}

const node = (q: Qb, cls: string, name: string): Qb =>
    q
        .open()
        .name("Position")
        .equals()
        .vector()
        .name("Class")
        .equals()
        .name(cls)
        .name("Name")
        .equals()
        .name(name)
        .close();

test("a level's scripts counted as the loader allocates", () => {
    const q = new Qb();
    // x = {a=1 b=(vector) {c=2}} : one structure (the unnamed one inside adds its entry to it), 3 entries, a vector
    q.name("x")
        .equals()
        .open()
        .name("a")
        .equals()
        .int(1)
        .name("b")
        .equals()
        .vector()
        .open()
        .name("c")
        .equals()
        .int(2)
        .close()
        .close()
        .line();
    // lvl_NodeArray = [three nodes, two of them rails]
    q.name("lvl_NodeArray").equals().array();
    node(q, "RailNode", "r1");
    node(q, "Restart", "p1");
    node(q, "ClimbingNode", "r2");
    q.arrayEnd().line();
    // words = ["a" "b"] (an array of strings: two strings on the script heap)
    q.name("words").equals().array().string("a").string("b").arrayEnd().line();
    q.script("lvl_setup", (s) => s.name("wait").int(1).line());
    const c = countQb(q.bytes());
    assert.equal(c.symbols, 4);
    assert.equal(c.structs, 1 + 3);
    assert.equal(c.components, 3 + 3 * 3);
    assert.equal(c.vectors, 1 + 3);
    assert.equal(c.arrays, 2);
    assert.equal(c.nodes, 3);
    assert.equal(c.railNodes, 2);
    assert.ok(c.heapBytes > 0);
    assert.equal(c.sceneBytes, 0);
});

test("the calibration's levels are estimated within a few percent of what was measured", () => {
    // (the counts of THPS2's Chopper Drop, as countQb gives them - with ten levels installed, as measured)
    const chopper = {
        ...emptyCounts(),
        symbols: 48,
        structs: 104,
        components: 770,
        arrays: 55,
        vectors: 208,
        heapBytes: 7223,
        nodes: 104,
        railNodes: 66,
        sceneBytes: 8572981,
    };
    // (without the front end's floor: what was measured is the level's own use, which is less there)
    const zero = Object.fromEntries(LIMIT_NAMES.map((l) => [l, 0])) as typeof CALIBRATION.frontEnd;
    const e = estimate(chopper, 10, { ...CALIBRATION, frontEnd: zero });
    const run = CALIBRATION.measurements.find((m) => m.level === "thps2_chopperdrop")!;
    const measured = run.used;
    for (const limit of LIMIT_NAMES) {
        const m = measured[limit];
        // (measured from its archives: the main block's estimate is for a level loaded loose)
        if (m === undefined || (limit === "main block" && run.archives)) continue;
        assert.ok(Math.abs(e[limit] - m) <= m * 0.03, `${limit}: estimated ${e[limit]}, measured ${m}`);
    }
});

test("a small level fits; one with too many nodes or symbols doesn't", () => {
    const small = { ...emptyCounts(), symbols: 100, structs: 300, components: 2000, nodes: 300, railNodes: 100 };
    const ok = checkBudget(small);
    assert.equal(ok.ok, true);
    assert.match(budgetText(ok), /^retail OK \(closest: /);
    const big = { ...small, symbols: 3000, nodes: 20000, railNodes: 17000 };
    const over = checkBudget(big);
    assert.equal(over.ok, false);
    assert.deepEqual(new Set(over.over), new Set(["CSymbolTableEntry", "HashItem", "node names", "rail names"]));
    assert.match(budgetText(over), /^too big for retail: /);
    // (raised limits: the same level fits)
    const raised = Object.fromEntries(
        Object.entries(RETAIL_LIMITS).map(([k, v]) => [k, v * 4]),
    ) as typeof RETAIL_LIMITS;
    assert.equal(checkBudget(big, 1, raised).ok, true);
});

test("the installed levels' additions counted, in place of perInstalled", () => {
    const level = { ...emptyCounts(), symbols: 500, structs: 800, components: 9000 };
    const people = { ...emptyCounts(), symbols: 250, structs: 1200, components: 2400 };
    const plain = estimate(level, 3);
    const counted = estimate(level, 3, CALIBRATION, people);
    assert.equal(
        counted.CSymbolTableEntry - plain.CSymbolTableEntry,
        250 - CALIBRATION.perInstalled.CSymbolTableEntry * 3,
    );
    assert.equal(counted.CStruct - plain.CStruct, 1200 - CALIBRATION.perInstalled.CStruct * 3);
    assert.equal(counted["main block"], plain["main block"]);
});

test("a scene archive's bytes beyond the top-down room are the main block's", () => {
    const loose = { ...emptyCounts(), sceneBytes: 30e6 };
    const packed = { ...loose, archiveBytes: CALIBRATION.archiveRoom + 20e6 };
    assert.equal(estimate(packed)["main block"] - estimate(loose)["main block"], 20e6);
    assert.equal(estimate({ ...loose, archiveBytes: 1e6 })["main block"], estimate(loose)["main block"]);
});

test("a game measured has its own factors; another takes the shared ones", () => {
    const level = { ...emptyCounts(), vectors: 5000 };
    const own = CALIBRATION.games.THUG1?.CVector;
    assert.ok(own !== undefined);
    const shared = estimate(level).CVector;
    const thug1 = estimate(level, 1, CALIBRATION, undefined, "thug1").CVector;
    assert.ok(Math.abs(thug1 - shared - (own - CALIBRATION.factors.CVector) * 5000) <= 1);
    assert.equal(estimate(level, 1, CALIBRATION, undefined, "not a game").CVector, shared);
});

test("the symbol table's margin is the estimate's error alone", () => {
    assert.ok(MARGINS.CSymbolTableEntry < MARGINS.CComponent);
    // (a level the estimate puts at 97% of the symbol table: in with the table's margin, out with one of 5%)
    const target = RETAIL_LIMITS.CSymbolTableEntry * 0.97;
    const symbols = Math.ceil(
        (target - CALIBRATION.baseline.CSymbolTableEntry - 2) / CALIBRATION.factors.CSymbolTableEntry,
    );
    const level = { ...emptyCounts(), symbols };
    assert.ok(!checkBudget(level).over.includes("CSymbolTableEntry"));
    assert.ok(checkBudget(level, 1, RETAIL_LIMITS, 0.05).over.includes("CSymbolTableEntry"));
});

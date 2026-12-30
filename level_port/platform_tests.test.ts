// NOT ORIGINAL - tests for platform_tests.ts and the translator's platform tests (node --test; round PLATFORMTESTS).

import assert from "node:assert/strict";
import { test } from "node:test";
import { type PlatformAnswers, platformConstants, platformRewrites, THUG2_PLATFORM } from "./platform_tests.ts";
import { checksum } from "./qb.ts";
import * as sp from "./script_port.ts";
import { CFUNC_NAMES } from "./thug2_cfuncs.ts";

const tok = (t: number, p: Buffer = Buffer.alloc(0)): sp.Tok => new sp.Tok(t, p, 0);
const name = (n: string): sp.Tok => sp.nameTok(checksum(n), 0);

// (a source game answering as THPS4 PC: IsXBOX true like THUG2's, IsPal a constant false where THUG2's asks the
// language; and as THAW PC: IsXBOX false, IsPC true - a command THUG2 hasn't -, GetPlatform pc)
const LIKE_THPS4: PlatformAnswers = { IsPS2: false, IsXBOX: true, GetPlatform: { platform: "xbox" }, IsPal: false };
const LIKE_THAW: PlatformAnswers = { IsXBOX: false, IsPC: true, GetPlatform: { platform: "pc" }, IsPal: "thug2" };

test("platformRewrites: only the answers THUG2's command of the name doesn't give", () => {
    assert.deepEqual([...platformRewrites(LIKE_THPS4)], [[checksum("IsPal"), false]]);
    assert.deepEqual(
        [...platformRewrites(LIKE_THAW)],
        [
            [checksum("IsXBOX"), false],
            [checksum("IsPC"), true],
            [checksum("GetPlatform"), { platform: "pc" }],
        ],
    );
    assert.equal(platformRewrites(THUG2_PLATFORM).size, 0);
    // (by checksum: the scripts' own spelling - THPS4's `isXbox`)
    assert.deepEqual([...platformRewrites({ isXbox: false })], [[checksum("IsXBOX"), false]]);
    assert.deepEqual(
        [...platformConstants(LIKE_THAW)],
        [
            [checksum("IsXBOX"), false],
            [checksum("IsPC"), true],
        ],
    );
});

function translator(platform?: PlatformAnswers): sp.Translator {
    const [members, tableMembers] = sp.Thug2.memberTable();
    const thug2 = Object.assign(Object.create(sp.Thug2.prototype) as sp.Thug2, {
        startScripts: new Set<number>(),
        startGlobals: new Set<number>(),
        cfuncs: new Set(CFUNC_NAMES.map(checksum)),
        members,
        tableMembers,
        scripts: new Set<number>(),
        globals: new Set(),
        uses: new Map(),
        needs: new Map(),
    });
    return new sp.Translator([], thug2, () => true, [], [], new Map(), platform === undefined ? {} : { platform });
}

const words = (toks: readonly sp.Tok[] | null): (number | string)[] =>
    (toks ?? []).map((t) => (t.t === 0x16 ? t.name()! : t.t === 0x17 ? `int ${t.p.readInt32LE(0)}` : `t${t.t}`));

test("the translator writes a test THUG2 answers otherwise as the source's answer; the branches stay", () => {
    const none = new Set([sp.NONE]) as ReadonlySet<sp.Context>;
    const tr = translator(LIKE_THAW);
    // `if isXbox` -> `if IsTrue 0`; `if NOT IsPC` -> `if NOT IsTrue 1`
    assert.deepEqual(words(tr.condition([name("isXbox")], none, false)), [checksum("IsTrue"), "int 0"]);
    assert.deepEqual(words(tr.condition([tok(0x39), name("IsPC")], none, false)), ["t57", checksum("IsTrue"), "int 1"]);
    // GetPlatform -> AddParams platform=pc
    assert.deepEqual(words(tr.command([name("GetPlatform")], none, false)), [
        checksum("AddParams"),
        checksum("platform"),
        "t7",
        checksum("pc"),
    ]);
    assert.equal(tr.names.get(checksum("pc")), "pc");
    // a test whose answer is THUG2's own stays THUG2's command
    assert.deepEqual(words(tr.condition([name("IsPal")], none, false)), [checksum("IsPal")]);
    assert.deepEqual(words(tr.condition([name("IsPS2")], none, false)), [checksum("IsPS2")]);
    // without the source's answers: THUG2's commands
    assert.deepEqual(words(translator().condition([name("isXbox")], none, false)), [checksum("IsXBOX")]);
});

// (round PORTGAP) a call inside a condition's expression of a name nothing defines for THUG2: answered as its statement
test("missingCalls: a call in an expression THUG2 has nothing for is its answer - the platform's, else false", () => {
    const none = new Set([sp.NONE]) as ReadonlySet<sp.Context>;
    const tr = translator(LIKE_THAW);
    const paren = (...t: sp.Tok[]): sp.Tok[] => [tok(0x0e), ...t, tok(0x0f)];
    // `if ((IsXbox) or (IsPC))`: IsPC THAW PC's true
    const or = tr.condition(paren(...paren(name("IsXbox")), tok(0x32), ...paren(name("IsPC"))), none, false);
    assert.deepEqual(words(or).slice(-4), [checksum("IsTrue"), "int 1", "t15", "t15"]);
    // `if (GMan_IsFlagSet goal=x flag=y)`: false, its arguments gone, counted
    const flag = tr.condition(
        paren(name("GMan_IsFlagSet"), name("goal"), tok(0x07), name("x"), name("flag"), tok(0x07), name("y")),
        none,
        false,
    );
    assert.deepEqual(words(flag), ["t14", checksum("IsTrue"), "int 0", "t15"]);
    assert.equal([...tr.leftOut.keys()].filter((k) => k.startsWith("not in THUG2")).length, 1);
});

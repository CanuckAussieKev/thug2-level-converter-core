// NOT ORIGINAL - (round T3TUT4) script_port.ts endlessLoops / endlessLoopsIn: the loops of a translated script that can
// never end - every way out of them in a branch the port decided false - and NEGATED_TESTS, a source engine's negated
// test translated as THUG2's test negated.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pack } from "../lib/struct.ts";
import { checksum } from "./qb.ts";
import * as sp from "./script_port.ts";

const T = (t: number, p: Buffer = Buffer.alloc(0)): sp.Tok => new sp.Tok(t, p, 0);
const N = (n: string): sp.Tok => sp.nameTok(checksum(n), 0);
const EOL = T(0x01);
const IF = T(0x47, pack("<H", 0));
const ELSE = T(0x48, pack("<H", 0));
const ENDIF = T(0x28);
const WHILE = T(0x20);
const LOOP_END = T(0x21);
const BREAK = T(0x22);
const RETURN = T(0x29);
const NOT = T(0x39);
const never = [N("GotParam"), N(sp.NEVER)];
const wait = [N("Wait"), T(0x17, pack("<i", 1)), N("gameframe"), EOL];

test("endlessLoops: THPS3's wait on IntroScriptFinished once the command was left out - for ever", () => {
    // while { if <never> { break } wait 1 gameframe }
    const body = [WHILE, EOL, IF, ...never, EOL, BREAK, EOL, ENDIF, EOL, ...wait, LOOP_END, EOL];
    assert.deepEqual(sp.endlessLoopsIn(body), [0]);
    // (the same as a script's bytes: 0x23 <name>, the body, 0x24)
    const bytes = Buffer.concat([
        Buffer.from([0x23, 0x16]),
        pack("<I", checksum("GameFlow_Startup")),
        ...body.map((t) => Buffer.concat([Buffer.from([t.t]), t.p])),
        Buffer.from([0x24]),
    ]);
    assert.deepEqual(sp.endlessLoops(bytes), [0]);
});

test("endlessLoops: a loop with a live way out, the source's own endless wait, a counted loop - none", () => {
    // while { if SkatersAreReady { break } wait }
    assert.deepEqual(
        sp.endlessLoopsIn([WHILE, EOL, IF, N("SkatersAreReady"), EOL, BREAK, EOL, ENDIF, EOL, ...wait, LOOP_END]),
        [],
    );
    // WaitFrameLoop: while { wait 1 gameframe } - no way out, as the source meant
    assert.deepEqual(sp.endlessLoopsIn([WHILE, EOL, ...wait, LOOP_END, EOL]), []);
    // while { if <never> { break } wait } 120
    assert.deepEqual(
        sp.endlessLoopsIn([
            WHILE,
            EOL,
            IF,
            ...never,
            EOL,
            BREAK,
            EOL,
            ENDIF,
            EOL,
            ...wait,
            LOOP_END,
            T(0x17, pack("<i", 120)),
            EOL,
        ]),
        [],
    );
    // the else of a never: live
    assert.deepEqual(
        sp.endlessLoopsIn([WHILE, EOL, IF, ...never, EOL, ...wait, ELSE, EOL, BREAK, EOL, ENDIF, EOL, LOOP_END, EOL]),
        [],
    );
    // `if not <never>`: decided true - its break is live, its else's dead
    assert.deepEqual(
        sp.endlessLoopsIn([WHILE, EOL, IF, NOT, ...never, EOL, BREAK, EOL, ENDIF, EOL, LOOP_END, EOL]),
        [],
    );
    assert.deepEqual(
        sp.endlessLoopsIn([
            WHILE,
            EOL,
            IF,
            NOT,
            ...never,
            EOL,
            ...wait,
            ELSE,
            EOL,
            BREAK,
            EOL,
            ENDIF,
            EOL,
            LOOP_END,
            EOL,
        ]),
        [0],
    );
    // a live return leaves it
    assert.deepEqual(
        sp.endlessLoopsIn([
            WHILE,
            EOL,
            IF,
            ...never,
            EOL,
            BREAK,
            EOL,
            ENDIF,
            EOL,
            IF,
            N("A"),
            EOL,
            RETURN,
            EOL,
            ENDIF,
            LOOP_END,
        ]),
        [],
    );
});

test("endlessLoops: an inner loop's break isn't the outer's; a loop in a dead branch never runs", () => {
    // while { while { if A { break } } if <never> { break } }  - the outer loop: index 0
    assert.deepEqual(
        sp.endlessLoopsIn([
            WHILE,
            EOL,
            WHILE,
            EOL,
            IF,
            N("A"),
            EOL,
            BREAK,
            EOL,
            ENDIF,
            EOL,
            LOOP_END,
            EOL,
            IF,
            ...never,
            EOL,
            BREAK,
            EOL,
            ENDIF,
            EOL,
            LOOP_END,
            EOL,
        ]),
        [0],
    );
    // if <never> { while { if <never> { break } } }
    assert.deepEqual(
        sp.endlessLoopsIn([
            IF,
            ...never,
            EOL,
            WHILE,
            EOL,
            IF,
            ...never,
            EOL,
            BREAK,
            EOL,
            ENDIF,
            EOL,
            LOOP_END,
            EOL,
            ENDIF,
        ]),
        [],
    );
});

test("NEGATED_TESTS: a source engine's negated test THUG2 has without its negation", () => {
    assert.equal(sp.NEGATED_TESTS.Obj_ObjectNotInRect, "Obj_ObjectInRect");
});

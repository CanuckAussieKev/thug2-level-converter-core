// NOT ORIGINAL - (round DROPROWS) left_out_tests.ts: recorded per scope and part, written into a converter's output
// folder - a partial convert keeps the other levels' tests.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import {
    clearLeftOutTests,
    LEFT_OUT_TESTS_FILE,
    leftOutTests,
    leftOutTestText,
    readLeftOutTests,
    recordLeftOutTests,
    writeLeftOutTests,
} from "./left_out_tests.ts";

test("left-out tests: a later translation of the same scope and part replaces the earlier", () => {
    clearLeftOutTests();
    recordLeftOutTests("free skate", [{ script: "A", command: "X" }], "thug1/fl");
    recordLeftOutTests("free skate", [{ script: "B", command: "Y" }], "thug1/fl");
    recordLeftOutTests("career", [{ script: "C", command: "Z" }], "thug1/fl");
    assert.deepEqual(
        leftOutTests().map((t) => `${t.part} ${t.script} ${t.command}`),
        ["career C Z", "free skate B Y"],
    );
    clearLeftOutTests();
});

test("left-out tests: written into the output folder, the levels not converted now kept, a level now without any cleared", () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "left-out-tests-"));
    try {
        fs.writeFileSync(
            path.join(out, LEFT_OUT_TESTS_FILE),
            JSON.stringify([
                { scope: "thug1/fl", part: "scripts", script: "Old", command: "X" },
                { scope: "thug1/ru", part: "scripts", script: "Kept", command: "Y" },
            ]),
        );
        clearLeftOutTests();
        recordLeftOutTests("scripts", [], "thug1/fl"); // (fl converted again: none now)
        recordLeftOutTests("scripts", [{ script: "New", command: "Z" }], "thug1/sd");
        assert.equal(writeLeftOutTests(out), 2);
        assert.deepEqual(
            readLeftOutTests(out).map((t) => `${t.scope} ${t.script}`),
            ["thug1/ru Kept", "thug1/sd New"],
        );
    } finally {
        clearLeftOutTests();
        fs.rmSync(out, { recursive: true, force: true });
    }
});

test("left-out tests: the reason a command was left out is kept and shown (round LEFTOUTNX)", () => {
    clearLeftOutTests();
    recordLeftOutTests(
        "free skate",
        [
            { script: "A", command: "X", reason: "not in THUG2: X" },
            { script: "B", command: "Y" },
        ],
        "thaw/z_sr",
    );
    const [a, b] = leftOutTests();
    assert.equal(a!.reason, "not in THUG2: X");
    assert.equal("reason" in b!, false);
    assert.match(leftOutTestText(a!), /decided false - not in THUG2: X\)$/);
    clearLeftOutTests();
});

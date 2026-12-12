import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { readDrops, reasonClass, summary } from "./drop_audit.ts";

test("a reason's class is the reason without the name it is about", () => {
    assert.deepEqual(reasonClass("left out: StopStream"), ["left out", "StopStream"]);
    assert.deepEqual(reasonClass("waypoints nothing uses"), ["waypoints nothing uses", ""]);
});

test("the audit's lines summed by game, part and class - before and after", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drop-audit-"));
    const file = path.join(dir, "a.jsonl");
    const line = (scope: string, part: string, reason: string, count: number): string =>
        JSON.stringify({ scope, part, reason, count });
    fs.writeFileSync(
        file,
        [
            line("thps4/sch", "career", "left out: StopStream", 2),
            line("thps4/sch", "career", "left out: StopStream", 1),
            line("thps4/alc", "career", "left out: Vibrate", 4),
            line("thps3/can", "free skate", "not in THUG2: BouncyObj_Go", 5),
        ].join("\n"),
    );
    const after = readDrops(file);
    assert.equal(after.find((d) => d.scope === "thps4/sch")!.count, 3);
    const before = [{ scope: "thps4/sch", part: "career", reason: "left out: StopStream", count: 9 }];
    assert.deepEqual(summary(after, before), [
        "game\tpart\tclass\tbefore\tafter",
        "thps3\tfree skate\tnot in THUG2\t0\t5",
        "thps4\tcareer\tleft out\t9\t7",
        "total\t\t\t9\t12",
    ]);
    fs.rmSync(dir, { recursive: true });
});

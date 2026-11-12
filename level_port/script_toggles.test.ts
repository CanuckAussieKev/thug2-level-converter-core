// NOT ORIGINAL - toggles read from a script file's TypeScript and data (a game unpacked: script_toggles.ts
// addTogglesFromTs) as from its .qb: the commands that show and hide, in runs; a Random's later branches; anything else
// naming a sector unknown.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checksum } from "./qb.ts";
import { addTogglesFromTs, emptyToggles, thereWhenever, tsManifestNames } from "./script_toggles.ts";

const [A, B, C, D, E, F] = ["Sec_A", "Sec_B", "Sec_C", "Sec_D", "Sec_E", "Sec_F"].map(checksum) as number[];
const sectors = new Set([A!, B!, C!, D!, E!, F!]);
const names = [A, "Sec_A", B, "Sec_B", C, "Sec_C", D, "Sec_D", E, "Sec_E", F, "Sec_F"];
const ts = `// levels/x/x.qb - translated from QB.
import { script, N, random, tr } from "qb";
const { Create, Invisible, Kill, Visible, Wait } = cmd;

script("States", function* (p) {
    if (yield* IsOn()) {
        yield* Visible({ name: N.Sec_A });
        yield* Invisible({ name: N.Sec_B });
    } else {
        yield* Invisible({ name: N.Sec_A });
        yield* Visible({ name: N.Sec_B });
    }
});

script("Pieces", function* (p) {
    yield* Kill({ prefix: tr("x.sec_c") });
    yield* Kill({
        name: N.Sec_D,
    });
    const pick1 = random(1, [0, 1]);
    if (pick1 === 0) {
        yield* Create({ name: N.Sec_E });
    } else {
        yield* Create({ name: N.Sec_F });
    }
});
// qb-file {"source":"levels\\\\x\\\\x.qb","from":"00000000","globals":1,"names":${JSON.stringify(names)}}
`;
const data = JSON.stringify({ format: "qb-data 1", source: "x", from: "0", globals: { Walked: ["Sec_F"] } });

test("toggles from a script file's TypeScript and data", () => {
    const t = emptyToggles();
    addTogglesFromTs(t, ts, null, sectors, (token) => (token === "x.sec_c" ? "Sec_C" : undefined));
    // (A and B alternate: shown and hidden in different runs)
    assert.ok(!thereWhenever(t, A!, B!) && !thereWhenever(t, B!, A!));
    // (C and D hidden in one run: they come and go together)
    assert.deepEqual([...t.hides.get(C!)!], [...t.hides.get(D!)!]);
    // (a Random's first branch's first statement is a command's; the later branches' aren't - unknown, as in the .qb)
    assert.ok(t.shows.has(E!));
    assert.ok(t.unknown.has(F!));
    assert.equal(tsManifestNames(ts).get(A!), "Sec_A");
});

test("a global naming a sector: unknown", () => {
    const t = emptyToggles();
    addTogglesFromTs(t, "", data, sectors);
    assert.deepEqual([...t.unknown], [F]);
});

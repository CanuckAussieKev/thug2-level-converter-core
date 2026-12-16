// NOT ORIGINAL - toggles read from a script file's TypeScript and data (a game unpacked: script_toggles.ts
// addTogglesFromTs) as from its .qb: the commands that show and hide, in runs; a Random's later branches; anything else
// naming a sector unknown.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { checksum } from "./qb.ts";
import {
    addTogglesFromTs,
    emptyToggles,
    levelToggles,
    named,
    thereWhenever,
    tsManifestNames,
} from "./script_toggles.ts";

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

// (round SHOPCAM4) The source game's own scripts show and hide a level's sectors too: THPS3's cassette menu names its
// skate shop's TV pictures (`createmenu {... TVImageName = ss_go_TV_can LockedTVImageName = ss_go_TV_can_l}`,
// mainmenu.qb) and its engine shows them. A sector they name is not one that is always there.
test("the source game's scripts name a level's sectors: toggled", () => {
    const tok = (t: number, value?: number): Buffer => {
        if (value === undefined) return Buffer.from([t]);
        const b = Buffer.alloc(5);
        b[0] = t;
        b.writeUInt32LE(value >>> 0, 1);
        return b;
    };
    const name = (n: string): Buffer => tok(0x16, checksum(n));
    // script menu
    //     createmenu {TVImageName = Sec_A}
    // endscript
    const game = Buffer.concat([
        tok(0x23),
        name("menu"),
        tok(0x01),
        name("createmenu"),
        tok(0x03),
        name("TVImageName"),
        tok(0x07),
        name("Sec_A"),
        tok(0x04),
        tok(0x01),
        tok(0x24),
        tok(0x01),
        tok(0x00),
    ]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toggles-"));
    try {
        const scene = { sectors: [{ checksum: A! }, { checksum: B! }] };
        const none = () => undefined;
        const level = levelToggles(dir, scene, none);
        assert.ok(!named(level, A!), "the level's own scripts don't name it");
        const withGame = levelToggles(dir, scene, none, [{ file: "mainmenu.qb", data: game }]);
        assert.ok(withGame.unknown.has(A!));
        assert.ok(!thereWhenever(withGame, A!, B!), "named by the game's scripts: not always there");
        assert.ok(!named(withGame, B!));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// (round SHOPCAM4) A sector hidden by a prefix is not there whenever one named in some other use is (that one may be
// shown where the other isn't): THPS3's shop TVs - `Invisible prefix="ss_go_TV_"`, then one shown by the cassette menu.
test("hidden by a prefix, the other named elsewhere: neither there whenever the other", () => {
    const t = emptyToggles();
    t.hides.set(B!, new Set([1]));
    t.hides.set(A!, new Set([1]));
    t.unknown.add(A!);
    assert.ok(!thereWhenever(t, B!, A!), "B (hidden with A) isn't there whenever A is: A is also shown elsewhere");
    assert.ok(!thereWhenever(t, A!, B!));
});

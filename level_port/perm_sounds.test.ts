// NOT ORIGINAL (round GLOBALSFX3) - perm_sounds.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { loadableSounds, permSounds } from "./perm_sounds.ts";
import { checksum } from "./qb.ts";
import { type Source, Tok } from "./script_port.ts";

const name = (n: string): Tok => new Tok(0x16, Buffer.from(new Uint32Array([checksum(n)]).buffer), 0);
const text = (s: string): Tok => new Tok(0x1b, Buffer.from(`${s}\0`, "latin1"), 0);
const src = (scripts: [string, Tok[]][]): Source =>
    ({ scripts: new Map(scripts.map(([n, b]) => [checksum(n), b])) }) as unknown as Source;

test("permSounds follows the start-up script's calls; FLAG_PERM is not a parameter", () => {
    const eol = new Tok(0x01, Buffer.alloc(0), 0);
    const sfx = src([
        ["Start", [name("LoadSound"), text("Skater\\bail04"), name("FLAG_PERM"), eol, name("More"), eol]],
        ["More", [name("LoadSound"), text("Shared\\GoalDone"), name("vol"), eol]],
    ]);
    const got = permSounds(sfx, "Start");
    assert.deepEqual(
        got.map((s) => [s.path, s.name, s.params.length]),
        [
            ["Skater\\bail04", checksum("bail04"), 0],
            ["Shared\\GoalDone", checksum("GoalDone"), 1],
        ],
    );
});

test("loadableSounds: a LoadSound with a folder wins over a bare one", () => {
    const got = loadableSounds([
        src([["A", [name("LoadSound"), text("FallPungee")]]]),
        src([["B", [name("LoadSound"), text("Shared\\FallPungee"), name("vol")]]]),
        src([["C", [name("LoadSound"), text("Other\\FallPungee")]]]),
    ]).get(checksum("fallpungee"));
    assert.equal(got?.path, "Shared\\FallPungee");
    assert.equal(got?.params.length, 1);
});

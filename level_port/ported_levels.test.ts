// Tests of ported_levels.ts: the staging folders' files installed into the data overlay.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { addStateGlobals, installFiles, levelsQbText, type Manifest, mergeManifest } from "./ported_levels.ts";

test("installFiles - a staging's movies merged into the overlay's movies folder (round T3CHEATS3)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "install-"));
    try {
        const game = path.join(dir, "game");
        const overlay = path.join(dir, "overlay");
        const bik = path.join(game, "thug2-decomp-thps3", "movies", "bik");
        fs.mkdirSync(bik, { recursive: true });
        fs.mkdirSync(path.join(game, "thug2-decomp-thps3", "levels")); // (a staging's files go with its levels)
        fs.writeFileSync(path.join(bik, "thps3_tony.mpg"), "a");
        // (another staging's movie in the same folder stays)
        fs.mkdirSync(path.join(overlay, "movies", "bik"), { recursive: true });
        fs.writeFileSync(path.join(overlay, "movies", "bik", "thps4_intro.bik"), "b");
        assert.deepEqual(installFiles(game, overlay), ["movies\\bik"]);
        assert.deepEqual(fs.readdirSync(path.join(overlay, "movies", "bik")).sort(), [
            "thps3_tony.mpg",
            "thps4_intro.bik",
        ]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("levelsQbText - a level's intro scripts named in its level structure (round T3INTRO)", () => {
    const entry = {
        level: "foun",
        display: "THPS3 FOUNDRY",
        name: "Foundry",
        level_num: 60,
        default_stats: 6,
        lighting: {},
    };
    const text = levelsQbText({
        levels: [
            {
                ...entry,
                once_on_startup: "StartRunScript",
                once_on_exit: "EndRunScript",
                source_career_level: 1,
            },
            { ...entry, level: "ware" },
        ],
    });
    const [foun, ware] = text.split("script Load_ware");
    assert.match(foun!, /\n {4}once_on_startup=StartRunScript \n {4}once_on_exit=EndRunScript \n/);
    // (round T3INTRO2: the source's career level its load script starts)
    assert.match(foun!, /\n {4}source_career_level=1 \n/);
    assert.doesNotMatch(ware!, /once_on_|source_career_level/);
});

test("(round T3INTRO3) a source structure's career level: its level_number, a number or a global of its Levels.qb", async () => {
    const { structureCareerLevel } = await import("./ported_levels.ts");
    const { Name, QbFile, Struct, checksum } = await import("./qb.ts");
    const levels = Object.create(QbFile.prototype) as InstanceType<typeof QbFile>;
    Object.defineProperty(levels, "globals", { value: [[new Name(checksum("LevelNum_Alc")), 3]] });
    const struct = (v: unknown): InstanceType<typeof Struct> =>
        new Struct([[new Name(checksum("level_number")), v as never]]);
    assert.equal(structureCareerLevel(struct(new Name(checksum("LevelNum_Alc"))), levels), 3);
    assert.equal(structureCareerLevel(struct(7), levels), 7);
    assert.equal(structureCareerLevel(struct(new Name(checksum("LevelNum_None"))), levels), null);
    assert.equal(structureCareerLevel(undefined, levels), null);
});

test("state globals: kept across a partial convert, written once into Levels.qb (round PORTGAP 4)", () => {
    const old: Manifest = { levels: [], state_globals: { thps3_global_a: "thps3_global_a = 1" } };
    const fresh: Manifest = { levels: [] };
    addStateGlobals(fresh, new Map([["thps3_global_b", "thps3_global_b = 2"]]));
    const merged = mergeManifest(old, fresh);
    assert.deepEqual(merged.state_globals, {
        thps3_global_a: "thps3_global_a = 1",
        thps3_global_b: "thps3_global_b = 2",
    });
    assert.equal(levelsQbText(merged), "thps3_global_a = 1\nthps3_global_b = 2\n");
});

test("levelsQbText: a state global spelt two ways is declared once (round PORTGAP 4)", () => {
    const text = levelsQbText({
        levels: [],
        state_globals: {
            thug1_global_Current_TOD: "thug1_global_Current_TOD = Day",
            thug1_global_current_tod: "thug1_global_current_tod = day",
        },
    } as unknown as Manifest);
    assert.equal(text.match(/current_tod =/gi)?.length, 1);
});

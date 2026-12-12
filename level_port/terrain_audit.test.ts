import assert from "node:assert/strict";
import { test } from "node:test";
import * as nodes from "./nodes.ts";
import { auditLevel, loadedTerrains, thug2Sounds } from "./terrain_audit.ts";
import { THUG2_TERRAIN_TABLE } from "./thug2_material.ts";

const TERRAIN_NS = `
STANDARD_TERRAIN_DIRT = {
    SoundActions={
        TA_ROLL={sound="Terrains\\\\RollDirt" maxPitch=100}
        TA_LAND={sound="Terrains\\\\LandDirt"}
    }
}
STANDARD_TERRAIN_WOOD = {
    SoundActions={
        TA_ROLL={sound="Terrains\\\\RollWood"}
    }
}
`;

test("the terrain table: THPS4's numbers, in terrain.qb's order", () => {
    assert.equal(THUG2_TERRAIN_TABLE.length, 60);
    assert.equal(THUG2_TERRAIN_TABLE[22], "DIRT"); // THPS4's TERRAIN_DIRT = 22
    assert.equal(THUG2_TERRAIN_TABLE[37], "WETCONC");
    assert.equal(THUG2_TERRAIN_TABLE[40], "GRINDROPE");
});

test("thug2Sounds reads a table's actions and their files", () => {
    const sounds = thug2Sounds(TERRAIN_NS);
    assert.deepEqual([...sounds.keys()], ["DIRT", "WOOD"]);
    assert.equal(sounds.get("DIRT")!.get("ROLL"), "Terrains\\RollDirt");
});

test("loadedTerrains reads .ns and .ts forms", () => {
    const ns = "script LoadTerrain {\n    LoadTerrainSounds terrain=TERRAIN_WOOD \n}";
    const ts = "yield* LoadTerrainSounds({ terrain: N.TERRAIN_DIRT });";
    assert.deepEqual([...loadedTerrains(ns)], ["WOOD"]);
    assert.deepEqual([...loadedTerrains(ts)], ["DIRT"]);
});

test("a face of a terrain the level doesn't load is silent", () => {
    const col = {
        objects: [
            {
                faces: [
                    [0, 22, 0, 1, 2],
                    [0, 22, 0, 1, 2],
                    [0, 8, 0, 1, 2],
                ],
            },
        ],
    };
    const r = auditLevel(col, new Set(["WOOD"]), thug2Sounds(TERRAIN_NS));
    assert.equal(r.faces, 3);
    assert.equal(r.silent.get("DIRT"), 2);
    assert.equal(r.silent.has("WOOD"), false);
});

test("withLoadTerrain adds the collision's terrains to LoadTerrain, once, and not a terrain without sounds", () => {
    const text = `Level_NodeArray = [\n]\n${nodes.loadTerrainNs()}\nscript Other {\n    Wait 1 \n}\n`;
    const faces = nodes.terrainNames(
        nodes.colTerrains({
            objects: [
                {
                    faces: [
                        [0, 22, 0, 1, 2],
                        [0, 36, 0, 1, 2],
                        [0, 22, 0, 1, 2],
                    ],
                },
            ],
        }),
    );
    assert.deepEqual(faces, ["DIRT", "WHEELS"]);
    const out = nodes.withLoadTerrain(text, faces);
    assert.equal(out.split("terrain=TERRAIN_DIRT").length - 1, 1);
    assert.equal(out.includes("TERRAIN_WHEELS"), false); // (THUG2 has no sound table for it)
    assert.equal(out.includes("script Other {"), true);
    assert.equal(nodes.withLoadTerrain(out, faces), out); // (and again: the same)
});

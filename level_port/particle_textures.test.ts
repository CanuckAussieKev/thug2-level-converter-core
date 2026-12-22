// NOT ORIGINAL - tests for particle_textures.ts (node --test).

import assert from "node:assert/strict";
import { test } from "node:test";
import { ownParticleTexture, ownParticleTextureRenames } from "./particle_textures.ts";

test("a source game's particle texture is named after its game", () => {
    assert.equal(ownParticleTexture("THPS4", "particle_test02"), "thps4_particle_test02");
    assert.equal(ownParticleTexture("thps3", "JS_Fire_32"), "thps3_JS_Fire_32");
});

test("the renames cover every texture of the list", () => {
    assert.deepEqual(ownParticleTextureRenames("thps4", ["water_spray", "blood_01"]), {
        water_spray: "thps4_water_spray",
        blood_01: "thps4_blood_01",
    });
});

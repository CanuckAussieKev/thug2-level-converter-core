// NOT ORIGINAL - tests for particle_textures.ts (node --test).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
    ENGINE_PARTICLE_TEXTURES,
    ownParticleTexture,
    ownParticleTextureFiles,
    ownParticleTextureNames,
    ownParticleTextureRenames,
    particlePicture,
    particleTextureLoads,
    particleTextureReferences,
    particleTextureStrings,
} from "./particle_textures.ts";
import { checksum, Name, Struct } from "./qb.ts";
import { renamedValue } from "./script_port.ts";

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

const nameTok = (n: string): { t: number; p: Uint8Array } => {
    const p = Buffer.alloc(4);
    p.writeUInt32LE(checksum(n));
    return { t: 0x16, p };
};
const strTok = (s: string): { t: number; p: Uint8Array } => ({ t: 0x1b, p: Buffer.from(`${s}\0`, "latin1") });
const eq = { t: 0x07, p: Buffer.alloc(0) };
const eol = { t: 0x01, p: Buffer.alloc(0) };

test("the loads are every LoadParticleTexture's string, once", () => {
    const body = [
        nameTok("LoadParticleTexture"),
        strTok("particles\\dt_flametest01"),
        nameTok("perm"),
        eol,
        nameTok("LoadParticleTexture"),
        strTok("bits\\snow"),
        eol,
        nameTok("LoadParticleTexture"),
        strTok("particles\\dt_flametest01"),
        eol,
    ];
    assert.deepEqual(particleTextureLoads([body]), ["particles\\dt_flametest01", "bits\\snow"]);
});

test("a game's own textures are those it loads and names as a texture", () => {
    const script = [nameTok("CreateParticleSystem"), nameTok("texture"), eq, nameTok("dt_flametest01"), eol];
    const other = [nameTok("GotParam"), nameTok("snow"), eol];
    const node = new Struct([
        [new Name(checksum("Class")), new Name(checksum("ParticleObject"))],
        [new Name(checksum("Texture")), new Name(checksum("water_spray"))],
    ]);
    const source = {
        scripts: new Map([
            [1, script],
            [2, other],
        ]),
        globals: new Map([[3, [node]]]),
    };
    const refs = particleTextureReferences([source], new Set([checksum("snow")]));
    assert.equal(refs.textures.get(checksum("dt_flametest01")), 1);
    assert.equal(refs.textures.get(checksum("water_spray")), 1);
    assert.equal(refs.other.get(checksum("snow")), 1);
    assert.deepEqual(
        ownParticleTextureNames(["particles\\dt_flametest01", "bits\\snow", "particles\\water_spray"], [source]),
        ["dt_flametest01", "water_spray"],
    );
});

test("a picture is THUG2's: its header, its rows (flipped when asked), swizzled", () => {
    const at = (b: Buffer): number[] => [...b.subarray(32)].filter((_, i) => i % 4 === 0);
    // 2 x 2 rows 0 1 / 2 3: swizzled (x bit first) as they are; flipped 2 3 0 1
    const bgra = Buffer.from([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
    const out = particlePicture(2, 2, bgra);
    assert.equal(out.length, 32 + 16);
    assert.deepEqual(
        [out.readUInt32LE(0), out.readUInt32LE(4), out.readUInt32LE(8), out.readUInt32LE(16)],
        [2, 8, 2, 0],
    );
    assert.deepEqual(at(out), [0, 1, 2, 3]);
    assert.deepEqual(at(particlePicture(2, 2, bgra, true)), [2, 3, 0, 1]);
    // 4 x 2: the swizzled index of (x, y) is x0 y0 x1 -> stored 0 1 4 5 2 3 6 7
    const wide = Buffer.from(Array.from({ length: 32 }, (_, i) => i >> 2));
    assert.deepEqual(at(particlePicture(4, 2, wide)), [0, 1, 4, 5, 2, 3, 6, 7]);
});

test("a brought global's names renamed, its keys kept (script_port renamedValue)", () => {
    const renames = new Map([[checksum("particle_test02"), checksum("thug1_particle_test02")]]);
    const v = new Struct([
        [new Name(checksum("texture")), new Name(checksum("particle_test02"))],
        [new Name(checksum("particle_test02")), [new Name(checksum("particle_test02")), 3]],
    ]);
    const out = renamedValue(v, renames) as Struct;
    assert.equal((out.entries[0]![1] as Name).value, checksum("thug1_particle_test02"));
    assert.equal(out.entries[1]![0]!.value, checksum("particle_test02"));
    assert.equal(((out.entries[1]![1] as unknown[])[0] as Name).value, checksum("thug1_particle_test02"));
});

// (round ENGINEPARTICLES, D-155)
test("a string given as a texture names one: TextureSplat's name=, a texture= string", () => {
    const splat = [nameTok("TextureSplat"), nameTok("name"), eq, strTok("blood_01"), eol];
    const trail = [nameTok("TextureSplat"), nameTok("Name"), eq, strTok("SkidTrail"), eol];
    const text = [nameTok("CreateScreenElement"), nameTok("text"), eq, strTok("snow"), eol];
    const node = new Struct([[new Name(checksum("texture")), "particles\\water_spray"]]);
    const source = {
        scripts: new Map([
            [1, splat],
            [2, trail],
            [3, text],
        ]),
        globals: new Map([[4, node]]),
    };
    const refs = particleTextureReferences([source]);
    assert.equal(refs.textures.get(checksum("blood_01")), 1);
    assert.equal(refs.textures.get(checksum("skidtrail")), 1);
    assert.equal(refs.textures.get(checksum("water_spray")), 1);
    assert.equal(refs.textures.has(checksum("snow")), false);
    assert.deepEqual(ownParticleTextureNames(["bits\\blood_01", "bits\\skidtrail", "bits\\snow"], [source]), [
        "blood_01",
        "skidtrail",
    ]);
});

test("the renames carry their textures for strings, unseen by the record's entries", () => {
    const renames = ownParticleTextureRenames("thug1", ["blood_01"]);
    assert.deepEqual(Object.entries(renames), [["blood_01", "thug1_blood_01"]]);
    assert.deepEqual([...particleTextureStrings(renames)], [["blood_01", "thug1_blood_01"]]);
    assert.equal(particleTextureStrings({ blood_01: "thug1_blood_01" }).size, 0);
    assert.equal(particleTextureStrings(null).size, 0);
});

test("a structure's texture string renamed, other strings kept (renamedValue)", () => {
    const strings = particleTextureStrings(ownParticleTextureRenames("thps4", ["blood_01"]));
    const v = new Struct([
        [new Name(checksum("name")), "Blood_01"],
        [new Name(checksum("text")), "blood_01"],
    ]);
    const out = renamedValue(v, new Map(), strings) as Struct;
    assert.equal(out.entries[0]![1], "thps4_blood_01");
    assert.equal(out.entries[1]![1], "blood_01");
});

test("the files a port writes: its own textures and the engine's of its loads, once", () => {
    assert.deepEqual(ENGINE_PARTICLE_TEXTURES, ["snow", "splash"]);
    assert.deepEqual(
        ownParticleTextureFiles(["bits\\snow", "particles\\fire", "bits\\splash", "bits\\snow"], ["fire"]),
        ["fire", "snow", "splash"],
    );
    assert.deepEqual(ownParticleTextureFiles(["particles\\fire"], ["fire"]), ["fire"]);
});

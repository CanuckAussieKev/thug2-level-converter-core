// NOT ORIGINAL - tests of untableAnim (thug2_skeleton.ts): another game's standard-key table keys written out in
// their explicit form, every other key and the header's counts kept.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as pedRigs from "./ped_rigs.ts";
import { checksum, Name, Struct } from "./qb.ts";
import { untableAnim } from "./thug2_skeleton.ts";

// One bone: a table rotation key (h 0x4005, index 2) and a plain one; a table translation key (b 0xC1: time 1 in
// the head, index 3) and a plain one with a u16 time.
function oneBone(): Buffer {
    const q = Buffer.from([0x05, 0x40, 0x02, 0x0a, 0x00, 0x01, 0x00, 0x02, 0x00, 0x03, 0x00]);
    const t = Buffer.from([0xc1, 0x03, 0x00, 0x0a, 0x00, 0x04, 0x00, 0x05, 0x00, 0x06, 0x00]);
    const head = Buffer.alloc(0x28);
    head.writeUInt32LE(1, 0);
    head.writeUInt32LE(0x06800000, 4); // (THPS4's ped animations' flags)
    head.writeFloatLE(1, 8);
    head.writeUInt32LE(1, 0xc);
    head.writeUInt32LE(2, 0x10);
    head.writeUInt32LE(2, 0x14);
    head.writeUInt32LE(q.length, 0x1c);
    head.writeUInt32LE(t.length, 0x20);
    head.writeUInt16LE(q.length, 0x24);
    head.writeUInt16LE(t.length, 0x26);
    const body = Buffer.concat([q, t]);
    return Buffer.concat([head, body, Buffer.alloc(((body.length + 3) & ~3) - body.length)]);
}

test("untableAnim: table keys written out with the game's own table values", () => {
    const qTable = Buffer.alloc(2048);
    const tTable = Buffer.alloc(2048);
    qTable.writeInt16LE(111, 16); // entry 2: x y z
    qTable.writeInt16LE(222, 18);
    qTable.writeInt16LE(333, 20);
    tTable.writeInt16LE(-7, 24); // entry 3
    tTable.writeInt16LE(8, 26);
    tTable.writeInt16LE(-9, 28);
    const out = untableAnim(oneBone(), qTable, tTable, "test");
    const q = out.readUInt32LE(0x1c);
    const t = out.readUInt32LE(0x20);
    assert.equal(q, 16); // (8 + 8: the table key now a plain one)
    assert.equal(t, 7 + 9); // (the table key: its head byte and the three values)
    assert.equal(out.readUInt16LE(0x24), q);
    assert.equal(out.readUInt16LE(0x26), t);
    const keys = out.subarray(0x28);
    assert.deepEqual([...keys.subarray(0, 8)], [0x05, 0x00, 111, 0, 222, 0, 333 & 0xff, 333 >> 8]);
    assert.deepEqual([...keys.subarray(8, 16)], [0x0a, 0x00, 0x01, 0x00, 0x02, 0x00, 0x03, 0x00]);
    assert.equal(keys.readUInt8(16), 0x41); // (time 1, no table)
    assert.deepEqual([keys.readInt16LE(17), keys.readInt16LE(19), keys.readInt16LE(21)], [-7, 8, -9]);
    assert.equal(out.length % 4, 0);
});

test("untableAnim: an animation of a form THUG2 doesn't read refused", () => {
    const anim = oneBone();
    anim.writeUInt32LE(0x06800000 | 0x2000, 4); // (its own table)
    assert.throws(() => untableAnim(anim, Buffer.alloc(2048), Buffer.alloc(2048), "test"), /flags/);
});

test("fixPedRigs: THPS4's people - one skeleton, the women's animations under their own reference", () => {
    const names = new Map<number, string>();
    const ped = (profile: string): Struct =>
        new Struct([
            [new Name(checksum("Class")), new Name(checksum("Pedestrian"))],
            [new Name(checksum("Type")), new Name(checksum("Ped_From_Profile"))],
            [new Name(checksum("skeletonName")), new Name(checksum("THPS6_human"))],
            [new Name(checksum("profile")), new Name(checksum(profile))],
        ]);
    const man = ped("THPS4_Ped_FratGuy_a");
    const woman = ped("THPS4_random_female_profile_sch_1");
    const own = (profile: number): pedRigs.Rig | undefined =>
        profile === checksum("THPS4_Ped_FratGuy_a") ? pedRigs.THPS4_MALE : pedRigs.THPS4_FEMALE;
    assert.equal(pedRigs.fixPedRigs([man, woman], names, () => false, own).changed.length, 2);
    assert.equal((man.get("skeletonName") as Name).value, checksum("THPS4_human"));
    assert.equal((woman.get("skeletonName") as Name).value, checksum("THPS4_human"));
    assert.equal(man.get("ReferenceChecksum"), undefined);
    assert.equal((woman.get("ReferenceChecksum") as Name).value, checksum("THPS4_Ped_F"));
    assert.equal((woman.get("Type") as Name).value, checksum("Ped_F_From_Profile"));
    // (run again: nothing to change - THPS4_human is a human skeleton)
    assert.equal(pedRigs.fixPedRigs([man, woman], names, () => false, own).changed.length, 0);
});

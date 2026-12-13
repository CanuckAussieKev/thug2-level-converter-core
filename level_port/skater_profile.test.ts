// NOT ORIGINAL - tests of skater_profile.ts: the career profile's default bindings from a game's skater profiles and
// the staging of its scripts (round BATCH7).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { pack } from "../lib/struct.ts";
import * as qb from "./qb.ts";
import { Name, type QbValue, Struct } from "./qb.ts";
import { encodeValue } from "./qb_write.ts";
import { readScripts, SCRIPTS_FOLDER, skaterProfile, stageScripts } from "./skater_profile.ts";

const c = qb.checksum;
const n = (text: string): Name => new Name(c(text));
const global = (name: string, value: QbValue): Buffer =>
    Buffer.concat([Buffer.from([0x01, 0x16]), pack("<I", c(name) >>> 0), Buffer.from([0x07]), encodeValue(value)]);
const names = (...texts: string[]): Buffer =>
    Buffer.concat(
        texts.map((t) => Buffer.concat([Buffer.from([0x2b]), pack("<I", c(t) >>> 0), Buffer.from(`${t}\0`, "latin1")])),
    );
const struct = (...entries: [string | null, QbValue][]): Struct =>
    new Struct(entries.map(([k, v]): [Name | null, QbValue] => [k === null ? null : n(k), v]));
const special = (slot: string, trick: string): Struct => struct(["trickslot", n(slot)], ["trickname", n(trick)]);

const NAMES = [
    "master_skater_list",
    "name",
    "default_trick_mapping",
    "specials",
    "trickslot",
    "trickname",
    "custom",
    "hawk",
    "custom_mapping",
    "custom_alias",
    "hawk_mapping",
    "VertLip",
    "Air_SquareU",
    "Trick_Kickflip",
    "Air_CircleL",
    "Trick_Indy",
    "Lip_TriangleU",
    "Trick_Invert",
    "SpAir_U_D_Circle",
    "Trick_900",
    "Unassigned",
];

// A game's scripts: the skater list (the custom skater and one pro), a key map reached through an alias that merges a
// key-map group (VertLip) in, and specials both as a plain array and as a structure holding one.
function profileFile(): qb.QbFile {
    const data = Buffer.concat([
        global("VertLip", struct(["Lip_TriangleU", n("Trick_Invert")])),
        global("custom_mapping", struct(["Air_SquareU", n("Trick_Kickflip")], [null, n("VertLip")])),
        global("custom_alias", n("custom_mapping")),
        global("hawk_mapping", struct(["Air_CircleL", n("Trick_Indy")])),
        global("master_skater_list", [
            struct(
                ["name", n("custom")],
                ["default_trick_mapping", n("custom_alias")],
                ["specials", [special("SpAir_U_D_Circle", "Trick_900"), special("Unassigned", "Unassigned")]],
            ),
            struct(
                ["name", n("hawk")],
                ["default_trick_mapping", n("hawk_mapping")],
                ["specials", struct([null, [special("SpAir_U_D_Circle", "Trick_900")]])],
            ),
        ]),
        names(...NAMES),
        Buffer.from([0x01, 0x00]),
    ]);
    return new qb.QbFile(data, "skater_profile.qb");
}

test("the custom skater's bindings are every skater's, each pro's its own", () => {
    const p = skaterProfile([profileFile()], "THPS3 Data\\Scripts");
    assert.ok(p !== undefined);
    assert.deepEqual(p.trick_mapping, { Air_SquareU: "Trick_Kickflip", Lip_TriangleU: "Trick_Invert" });
    assert.deepEqual(p.specials, [
        { trickslot: "SpAir_U_D_Circle", trickname: "Trick_900" },
        { trickslot: "Unassigned", trickname: "Unassigned" },
    ]);
    assert.deepEqual(Object.keys(p.skaters), ["hawk"]);
    assert.deepEqual(p.skaters.hawk, {
        trick_mapping: { Air_CircleL: "Trick_Indy" },
        specials: [{ trickslot: "SpAir_U_D_Circle", trickname: "Trick_900" }],
    });
    assert.equal(p.source, "THPS3 Data\\Scripts");
});

test("no custom skater: no profile", () => {
    const data = Buffer.concat([
        global("master_skater_list", [struct(["name", n("hawk")], ["default_trick_mapping", n("hawk_mapping")])]),
        global("hawk_mapping", struct(["Air_CircleL", n("Trick_Indy")])),
        names(...NAMES),
        Buffer.from([0x01, 0x00]),
    ]);
    assert.equal(skaterProfile([new qb.QbFile(data, "x.qb")], "x"), undefined);
});

test("readScripts reads what it can and names the rest", () => {
    // a value of a token no value has (0x23, a script's start) where a global's value should be
    const bad = Buffer.concat([
        Buffer.from([0x01, 0x16]),
        pack("<I", c("x") >>> 0),
        Buffer.from([0x07, 0x23, 0x01, 0x00]),
    ]);
    const good = Buffer.concat([global("x", 1), names("x"), Buffer.from([0x01, 0x00])]);
    const r = readScripts([
        { data: good, label: "good.qb" },
        { data: bad, label: "bad.qb" },
    ]);
    assert.deepEqual(
        r.files.map((f) => f.name),
        ["good.qb"],
    );
    assert.deepEqual(r.unread, ["bad.qb"]);
});

test("stageScripts copies the folder's .qb files only", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "skater-profile-"));
    try {
        const from = path.join(root, "scripts");
        fs.mkdirSync(path.join(from, "sub"), { recursive: true });
        fs.writeFileSync(path.join(from, "a.qb"), "a");
        fs.writeFileSync(path.join(from, "B.QB"), "b");
        fs.writeFileSync(path.join(from, "c.txt"), "c");
        fs.writeFileSync(path.join(from, ".hidden.qb"), "h");
        fs.writeFileSync(path.join(from, "sub", "d.qb"), "d");
        const out = path.join(root, "careers", SCRIPTS_FOLDER("thps3"));
        assert.equal(stageScripts(from, out), 2);
        assert.deepEqual(fs.readdirSync(out).sort(), ["B.QB", "a.qb"]);
        assert.equal(SCRIPTS_FOLDER("thps4"), "thps4_scripts");
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

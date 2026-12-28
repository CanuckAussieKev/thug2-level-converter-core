// NOT ORIGINAL - tests of level_port against values its Python twin gave. The game-data ones are skipped when
// the game isn't installed.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Float } from "../lib/numbers.ts";
import * as nodesModule from "./nodes.ts";
import {
    absentInNetGames,
    addKillRestarts,
    codeNames,
    fixProfiles,
    killCommands,
    killScripts,
    nameValue,
    netRunningText,
    supportStreams,
    useModelLights,
} from "./nodes.ts";
import * as pedRigs from "./ped_rigs.ts";
import { Thug2Assets } from "./peds_cars.ts";
import { lzssDecode } from "./prx.ts";
import {
    checksum,
    fmtFloat,
    holdsScript,
    Name,
    nameText,
    QbFile,
    type Statement,
    Struct,
    StructScript,
    toNs,
    Vector,
} from "./qb.ts";
import { encodeValue } from "./qb_write.ts";
import { type Thug2, Translator } from "./script_port.ts";
import * as tex from "./tex.ts";
import * as thug2Col from "./thug2_col.ts";
import * as thug2Scene from "./thug2_scene.ts";

const THUG2_TR = "C:\\Games\\THUG2\\Game\\Data\\levels\\TR";

test("a checksum counts / as \\, as the game's does", () => {
    assert.equal(checksum("levels/foo/foo.qb"), checksum("levels\\foo\\foo.qb"));
    assert.equal(checksum("Scripts/Game/Levels.qb"), checksum("scripts\\game\\levels.qb"));
});

test("checksums are unsigned CRC-32s of the lower case name", () => {
    assert.deepEqual(
        ["Wait", "NodeArray", "TerrainType", "Links", ""].map((n) =>
            checksum(n).toString(16).toUpperCase().padStart(8, "0"),
        ),
        ["82117C1A", "C472ECC5", "54CF8532", "2E7D5EE7", "FFFFFFFF"],
    );
    assert.equal(checksum("WAIT"), checksum("wait"));
    assert.throws(() => checksum("caf\u00e9")); // (Python's encode("ascii") raises)
});

test("fmtFloat writes the float32's repr, fixed-point for exponents", () => {
    const expected = [
        "0.10000000149011612",
        "1.0",
        "-0.0",
        "0.000010000",
        "300000000000000012135895401846682943488.000000000",
        "10000000000000000.000000000",
        "123456.7890625",
        "inf.0",
        "0.000000250",
    ];
    assert.deepEqual(
        [0.1, 1.0, -0, 1e-5, 3e38, 1e16, 123456.789, Number.POSITIVE_INFINITY, 2.5e-7].map(fmtFloat),
        expected,
    );
});

test("toNs: ints, Floats, vectors, flags, names", () => {
    const names = new Map([
        [checksum("Pos"), "Pos"],
        [checksum("TrickObject"), "TrickObject"],
        [checksum("Links"), "Links"],
    ]);
    const s = new Struct([
        [new Name(checksum("Pos")), new Vector("vector", [1.0, 2.5, -3.0])],
        [null, new Name(checksum("TrickObject"))],
        [new Name(checksum("Links")), [1, 2]],
        [new Name(checksum("x")), new Float(1.0)],
        [new Name(checksum("s")), 'a"b'],
    ]);
    assert.equal(
        toNs(s, names),
        '{\n    Pos=(1.0, 2.5, -3.0)\n    TrickObject\n    Links=[1, 2]\n    #7CE92373=1.0\n    #F430F1E4="a\\"b"\n}',
    );
    // (a keyword as a name is written as its checksum - NeverScript's #: the bytes in file order)
    assert.equal(nameText(checksum("script"), new Map([[checksum("script"), "script"]])), "#C5787EE3");
    // (and nodes.nameValue reads it back the same: an unnamed Name= / TriggerScript= in the node text)
    assert.equal(nameValue(nameText(0x1ca1ff20, new Map())), 0x1ca1ff20);
    assert.equal(nameValue("script"), checksum("script"));
});

test("QbFile reads globals, negative numbers and floats", () => {
    // NodeArray = [ { x=-3 y=-1.5 } ] then the end
    const name = (n: string): Buffer => {
        const b = Buffer.alloc(5);
        b[0] = 0x16;
        b.writeUInt32LE(checksum(n), 1);
        return b;
    };
    const int = (v: number): Buffer => {
        const b = Buffer.alloc(5);
        b[0] = 0x17;
        b.writeInt32LE(v, 1);
        return b;
    };
    const float = (v: number): Buffer => {
        const b = Buffer.alloc(5);
        b[0] = 0x1a;
        b.writeFloatLE(v, 1);
        return b;
    };
    const data = Buffer.concat([
        name("NodeArray"),
        Buffer.from([0x07, 0x05, 0x03]),
        name("x"),
        Buffer.from([0x07, 0x0a]),
        int(3),
        name("y"),
        Buffer.from([0x07, 0x0a]),
        float(1.5),
        Buffer.from([0x04, 0x06, 0x01, 0x00]),
    ]);
    const q = new QbFile(data);
    const array = q.get("NodeArray") as Struct[];
    assert.equal(array[0]!.get("x"), -3);
    const y = array[0]!.get("y");
    assert.ok(y instanceof Float && y.value === -1.5);
});

test("QbFile: a script held in a structure is that structure's entry, not a global script; written back unchanged", () => {
    // parts = [ { desc_id=A script disqualify_script SetPart part=body endscript } ] then script Top endscript - the
    // layout of THUG2's / THPS4's Create-a-Skater part lists
    const name = (n: string): Buffer => {
        const b = Buffer.alloc(5);
        b[0] = 0x16;
        b.writeUInt32LE(checksum(n), 1);
        return b;
    };
    const part = Buffer.concat([
        Buffer.from([0x03, 0x01]),
        name("desc_id"),
        Buffer.from([0x07]),
        name("A"),
        Buffer.from([0x01, 0x23]),
        name("disqualify_script"),
        Buffer.from([0x01]),
        name("SetPart"),
        name("part"),
        Buffer.from([0x07]),
        name("body"),
        Buffer.from([0x01, 0x24, 0x01, 0x04]),
    ]);
    const data = Buffer.concat([
        name("parts"),
        Buffer.from([0x07, 0x05, 0x01]),
        part,
        Buffer.from([0x01, 0x06, 0x01, 0x23]),
        name("Top"),
        Buffer.from([0x01, 0x24, 0x01, 0x00]),
    ]);
    const q = new QbFile(data);
    const parts = q.get("parts") as Struct[];
    const held = parts[0]!.get("disqualify_script");
    assert.ok(held instanceof StructScript);
    assert.equal(held.statements.length, 1);
    assert.equal(held.statements[0]![0]![1].readUInt32LE(0), checksum("SetPart"));
    assert.ok(holdsScript(parts) && !holdsScript(parts[0]!.get("desc_id")!));
    assert.deepEqual([...q.scripts.keys()], [checksum("Top")]);
    assert.throws(() => toNs(parts, new Map()), TypeError);
    assert.deepEqual(encodeValue(parts[0]!), part);
});

test("LZSS: a literal run and a back reference", () => {
    // flags 0b01 -> literal "a", then a reference to window position 4078 (the "a") of 4 bytes: 5 bytes out, as
    // Python's (the last reference isn't cut at the size)
    const out = lzssDecode(Buffer.from([0x01, 0x61, 0xee, 0xf1]), 4);
    assert.equal(out.toString("latin1"), "aaaaa");
});

test("THUG2's own TR level read and written again is byte-identical", { skip: !fs.existsSync(THUG2_TR) }, () => {
    const scn = fs.readFileSync(path.join(THUG2_TR, "TR.scn.xbx"));
    assert.ok(thug2Scene.writeScene(thug2Scene.readScene(scn)).equals(scn));
    const col = fs.readFileSync(path.join(THUG2_TR, "TR.col.xbx"));
    assert.ok(thug2Col.writeCol(thug2Col.readCol(col)).equals(col));
    const t = fs.readFileSync(path.join(THUG2_TR, "TR.tex.xbx"));
    assert.ok(tex.writeTex(tex.readTex(t)).equals(t));
});

test("fixProfiles: a ped profile THUG2 hasn't becomes THUG2's random one (a woman's female)", () => {
    const names = new Map<number, string>();
    const k = (t: string): Name => {
        names.set(checksum(t), t);
        return new Name(checksum(t));
    };
    const ped = (name: string, type: string, profile: string): Struct =>
        new Struct([
            [k("Name"), k(name)],
            [k("Type"), k(type)],
            [k("profile"), k(profile)],
        ]);
    const array = [
        ped("A", "Ped_From_Profile", "random_sk3_male_profile"),
        ped("B", "Ped_F_From_Profile", "unknown_profile"),
        ped("C", "Ped_From_Profile", "PedPro_Muska"),
        new Struct([[k("Name"), k("D")]]),
    ];
    const known = new Set([checksum("PedPro_Muska")]);
    const changed = fixProfiles(array, names, (v) => known.has(v));
    assert.equal(changed.length, 2);
    assert.equal((array[0]!.get("profile") as Name).value, checksum("random_male_profile"));
    assert.equal((array[1]!.get("profile") as Name).value, checksum("random_female_profile"));
    assert.equal((array[2]!.get("profile") as Name).value, checksum("PedPro_Muska"));
    assert.equal(array[3]!.get("profile"), undefined);
    assert.ok(changed[0]!.startsWith("A: random_sk3_male_profile -> random_male_profile"));
});

test("useModelLights: objects whose scripts set their model's lights get UseModelLights", () => {
    const text = [
        "cnv_NodeArray = [",
        "    {",
        "        Name=Car01 ",
        "        Class=LevelObject ",
        "        CreatedAtStart ",
        "        TriggerScript=Car01Script ",
        "    } ",
        "    {",
        "        Name=Car02 ",
        "        Class=LevelObject ",
        "        TriggerScript=Car02Script ",
        "    } ",
        "    {",
        "        Name=Car03 ",
        "        Class=LevelObject UseModelLights ",
        "        TriggerScript=Car01Script ",
        "    } ",
        "]",
        "script Car01Script {",
        "    Mdl_NoDynLighting ",
        "} ",
        "script Car02Script {",
        "    Obj_RotY speed=10 ",
        "} ",
        "script Mdl_NoDynLighting {",
        "    Obj_EnableAmbientLight ",
        "} ",
        "",
    ].join("\n");
    const [out, marked] = useModelLights(text);
    assert.equal(marked, 1);
    assert.ok(out.includes("Name=Car01 \n        Class=LevelObject UseModelLights \n        CreatedAtStart"));
    assert.ok(out.includes("Name=Car02 \n        Class=LevelObject \n"));
    assert.equal(out.match(/UseModelLights/g)!.length, 2);
    // a compiled script brought along (script_port.appendScripts) counts too: 0x16 <checksum> is a name
    const code = Buffer.alloc(5);
    code[0] = 0x16;
    code.writeUInt32LE(checksum("Obj_SetLightAmbientColor"), 1);
    const [, viaCode] = useModelLights(text, new Map([[checksum("Car02Script"), code]]));
    assert.equal(viaCode, 2);
});

test("supportStreams: objects whose scripts play streams (through THUG2's scripts too) get SupportStreams", () => {
    const text = [
        "alc_NodeArray = [",
        "    {",
        "        Name=Tram01 ",
        "        Class=LevelObject ",
        "        TriggerScript=Tram01Script ",
        "    } ",
        "    {",
        "        Name=Ped01 ",
        "        Class=Pedestrian ",
        "        TriggerScript=Tram01Script ",
        "    } ",
        "    {",
        "        Name=Ghost01 ",
        "        Class=GameObject ",
        "        TriggerScript=Ghost01Script ",
        "    } ",
        "]",
        "script Tram01Script {",
        "    Car_Generic01 PathNum=1 ",
        "} ",
        "script Ghost01Script {",
        "    Obj_RotY ",
        "} ",
        "",
    ].join("\n");
    // (THUG2's Car_Generic01 -> SpawnSound Auto_SFX_Car_Tire_Squeal -> Obj_PlayStream)
    const more = new Map([
        [checksum("Car_Generic01"), new Set([checksum("SpawnSound"), checksum("Auto_SFX_Car_Tire_Squeal")])],
        [checksum("Auto_SFX_Car_Tire_Squeal"), new Set([checksum("Obj_PlayStream")])],
    ]);
    const [out, marked] = supportStreams(text, null, more);
    assert.equal(marked, 1);
    assert.ok(out.includes("Name=Tram01 \n        Class=LevelObject SupportStreams \n"));
    assert.ok(out.includes("Class=Pedestrian \n")); // (peds have a stream component anyway)
    assert.equal(supportStreams(text)[1], 0);
});

test("ped rigs: otherAnims names the animals' animation sets for load_level_anims", () => {
    const names = new Map<number, string>();
    const k = (t: string): Name => {
        names.set(checksum(t), t);
        return new Name(checksum(t));
    };
    const ped = (anims: string): Struct =>
        new Struct([
            [k("Class"), k("Pedestrian")],
            [k("AnimName"), k(anims)],
        ]);
    const nodes = [
        ped("animload_THPS6_human"),
        ped("animload_anl_pigeon"),
        ped("animload_ped_female"),
        ped("animload_anl_pigeon"),
        new Struct([
            [k("Class"), k("LevelObject")],
            [k("AnimName"), k("animload_anl_dog")],
        ]),
    ];
    const animals = pedRigs.otherAnims(nodes, names);
    assert.deepEqual(animals, ["animload_anl_pigeon"]);
    assert.equal(
        pedRigs.loadLevelAnimsNs(false, animals),
        "script load_level_anims {\n    animload_THPS6_human \n    animload_anl_pigeon \n}\n",
    );
});

test("ped rigs: a woman's profile gets Ped_Female, a man's THPS6_human; animals are left alone", () => {
    const names = new Map<number, string>();
    const k = (t: string): Name => {
        names.set(checksum(t), t);
        return new Name(checksum(t));
    };
    const parts = (...keys: string[]): Struct => new Struct(keys.map((p) => [k(p), new Struct([])]));
    const body = (id: string): Struct => new Struct([[k("ped_body"), new Struct([[k("desc_id"), k(id)]])]]);
    const female = pedRigs.femaleRigProfiles([
        [k("random_male_profile"), parts("ped_m_head", "ped_m_torso")],
        [k("random_female_profile"), parts("ped_f_head", "ped_f_torso")],
        [k("randomized_pedestrian_profile"), k("random_female_profile")],
        [k("Ped_Nurse_01"), body("Nurse 01")],
        [k("Ped_zombiefem01"), body("zombie female 01")],
    ]);
    assert.deepEqual(
        [...female].sort(),
        ["random_female_profile", "randomized_pedestrian_profile", "Ped_Nurse_01"].map(checksum).sort(),
    );
    const ped = (name: string, type: string, profile: string, skeleton: string, anims: string): Struct =>
        new Struct([
            [k("Name"), k(name)],
            [k("Class"), k("Pedestrian")],
            [k("Type"), k(type)],
            [k("SkeletonName"), k(skeleton)],
            [k("AnimName"), k(anims)],
            [k("profile"), k(profile)],
        ]);
    const array = [
        ped("A", "Ped_From_Profile", "random_female_profile", "THPS6_human", "animload_THPS6_human"),
        ped("B", "Ped_F_From_Profile", "random_male_profile", "Ped_Female", "animload_ped_female"),
        ped("C", "Nurse", "Ped_Nurse_01", "THPS6_human", "animload_THPS6_human"),
        ped("D", "Ped_From_Profile", "Ped_zombiefem01", "THPS6_human", "animload_THPS6_human"),
        ped("E", "Anl_Pigeon", "random_female_profile", "Anl_Pigeon", "animload_anl_pigeon"),
    ];
    const fix = pedRigs.fixPedRigs(array, names, (v) => female.has(v));
    assert.equal(fix.human, 4);
    assert.equal(fix.female, 2);
    assert.deepEqual(
        fix.changed.map((c) => c.slice(0, 1)),
        ["A", "B", "C"],
    );
    const text = (s: Struct, key: string): string => names.get((s.get(key) as Name).value)!;
    assert.deepEqual(
        array.map((s) => [text(s, "Type"), text(s, "skeletonName"), text(s, "AnimName")]),
        [
            ["Ped_F_From_Profile", "Ped_Female", "animload_ped_female"],
            ["Ped_From_Profile", "THPS6_human", "animload_THPS6_human"],
            ["Nurse", "Ped_Female", "animload_ped_female"], // (a level's own Type kept)
            ["Ped_From_Profile", "THPS6_human", "animload_THPS6_human"],
            ["Anl_Pigeon", "Anl_Pigeon", "animload_anl_pigeon"],
        ],
    );
    // (the node's own key spelling kept, no second skeleton entry)
    assert.equal(array[0]!.entries.filter(([n]) => n !== null && n.value === checksum("skeletonName")).length, 1);
    const game = "C:\\Games\\THUG2\\Game";
    if (fs.existsSync(path.join(game, "Data", "pre", "qb_scripts.prx"))) {
        // (THUG2's own profiles: its levels put these on Ped_Female - ped_rigs.ts - and Ped_zombiefem01 not)
        const assets = new Thug2Assets(game);
        const on = (p: string): string => assets.rig(p).skeleton;
        assert.deepEqual(
            [
                "random_female_profile",
                "Ped_Nurse_01",
                "Ped_Sun_Bather_01",
                "Ped_zombiefem01",
                "random_male_profile",
            ].map(on),
            ["Ped_Female", "Ped_Female", "Ped_Female", "THPS6_human", "THPS6_human"],
        );
    }
    assert.equal(
        pedRigs.loadLevelAnimsNs(true),
        "script load_level_anims {\n    animload_THPS6_human \n    animload_ped_female \n}\n",
    );
});

test("mergeManifest: a partial convert keeps the other levels", async () => {
    const { mergeManifest } = await import("./ported_levels.ts");
    const e = (level: string, n: number) => ({
        folder: level,
        level,
        sky: null,
        display: level,
        name: level,
        level_num: n,
        default_stats: 6,
        lighting: {},
    });
    const old = { levels: [e("foun", 1), e("can", 2), e("rio", 3)] };
    const merged = mergeManifest(old, { levels: [{ ...e("can", 2), display: "new" }, e("tok", 9)] });
    assert.deepEqual(
        merged.levels.map((l) => [l.level, l.display]),
        [
            ["foun", "foun"],
            ["can", "new"],
            ["rio", "rio"],
            ["tok", "tok"],
        ],
    );
    assert.equal(mergeManifest(null, old), old);
});

test("killCommands: a kill only while a goal is on isn't a kill zone (THAW Downtown's Line03)", () => {
    const word = (name: string): [number, Buffer] => {
        const payload = Buffer.alloc(4);
        payload.writeUInt32LE(checksum(name));
        return [0x16, payload];
    };
    const op = (t: number): [number, Buffer] => [t, Buffer.alloc(0)];
    const names = new Map(
        ["GoalManager_GoalIsActive", "Name", "KillSkater", "Bell_Kill", "Line03Script", "Edge_Kill", "Goal1"].map(
            (n) => [checksum(n), n] as const,
        ),
    );
    const goalIf = [op(0x47), word("GoalManager_GoalIsActive"), word("Name"), op(0x07), word("Goal1")];
    const scripts = new Map<number, Statement[]>([
        // if GoalManager_GoalIsActive Name=Goal1 KillSkater endif - only while the goal is on
        [checksum("Bell_Kill"), [goalIf, [word("KillSkater")], [op(0x28)]]],
        [checksum("Line03Script"), [[word("Bell_Kill")]]],
        // if GoalManager_GoalIsActive Name=Goal1 else KillSkater endif - with no goal on
        [checksum("Edge_Kill"), [goalIf, [op(0x48)], [word("KillSkater")], [op(0x28)]]],
    ]);
    const q = {
        scripts,
        calls: (s: number): [number, Statement][] =>
            (scripts.get(s) ?? []).filter((l) => l[0]?.[0] === 0x16).map((l) => [l[0]![1].readUInt32LE(0), l]),
    };
    const sorted = (keys: Iterable<number>): number[] => [...keys].sort((a, b) => a - b);
    assert.deepEqual(
        sorted(killCommands([q], new Set(), names, { skipGoalOnly: false }).keys()),
        sorted(["Bell_Kill", "Line03Script", "Edge_Kill"].map(checksum)),
    );
    assert.deepEqual([...killCommands([q], new Set(), names).keys()], [checksum("Edge_Kill")]);
    // THPS4's killScripts: a script's calls with "kill" in the name, a level script's followed to its own kill
    // (Line03Script's call of Bell_Kill: a kill only while the goal is on - none; Junkyard's Jnk_Kill_Shck_G breaks
    // wood and kills no skater)
    const nodeQ = { ...q, names } as unknown as QbFile;
    assert.deepEqual(sorted(killScripts(nodeQ, null).keys()), sorted(["Edge_Kill"].map(checksum)));
    assert.deepEqual(
        sorted(killScripts(nodeQ, null, { skipGoalOnly: false }).keys()),
        sorted(["Bell_Kill", "Line03Script", "Edge_Kill"].map(checksum)),
    );
});

test("killCommands: a wrapper's kill under `if NOT GotParam X` is no kill for a call passing X (THUG1 NY DontKill)", () => {
    const word = (name: string): [number, Buffer] => {
        const payload = Buffer.alloc(4);
        payload.writeUInt32LE(checksum(name));
        return [0x16, payload];
    };
    const op = (t: number): [number, Buffer] => [t, Buffer.alloc(0)];
    const names = new Map(
        ["GotParam", "DontKill", "Sk3_Killskater", "Leaving", "TunnelScript", "ExitScript", "bail"].map(
            (n) => [checksum(n), n] as const,
        ),
    );
    const scripts = new Map<number, Statement[]>([
        // script Leaving: if NOT GotParam DontKill  Sk3_Killskater bail  endif
        [
            checksum("Leaving"),
            [
                [op(0x47), op(0x39), word("GotParam"), word("DontKill")],
                [word("Sk3_Killskater"), word("bail")],
                [op(0x28)],
            ],
        ],
        [checksum("TunnelScript"), [[word("Leaving"), word("DontKill")]]],
        [checksum("ExitScript"), [[word("Leaving")]]],
    ]);
    const q = {
        scripts,
        calls: (s: number): [number, Statement][] =>
            (scripts.get(s) ?? []).filter((l) => l[0]?.[0] === 0x16).map((l) => [l[0]![1].readUInt32LE(0), l]),
    };
    const found = killCommands([q], new Set(), names);
    assert.equal(found.has(checksum("TunnelScript")), false);
    assert.equal(found.get(checksum("ExitScript")), "SK3_KillSkater Bail");
});

test("readCol: a looping BSP tree is a format error; { tree: false } reads the geometry without it", () => {
    const verts = [
        [0, 0, 0],
        [16, 0, 0],
        [0, 0, 16],
    ];
    const faces: thug2Col.Face[] = [[thug2Col.FACE_SKATABLE, 0, 0, 1, 2]];
    const o: thug2Col.ColObject = {
        checksum: checksum("Loop"),
        flags: 0,
        smallFaces: 0,
        fixedVerts: 0,
        bbox: [0, 0, 0, 1, 16, 0, 16, 1],
        value: Buffer.alloc(4),
        verts,
        intensities: Buffer.alloc(3, 0x80),
        faces,
        reach: Buffer.alloc(1),
        bsp: thug2Col.buildTree(verts, faces),
    };
    thug2Col.setReaches(o);
    const data = thug2Col.writeCol({ objects: [o] });
    const read = thug2Col.readCol(data);
    const nodeBase = data.length - read.indexCount! * 2 - read.nodeSize!;
    // (the root a split whose children start at itself: the offsets loop)
    data.writeInt32LE(0, nodeBase);
    data.writeUInt32LE(0, nodeBase + 4);
    assert.throws(() => thug2Col.readCol(data), /BSP tree deeper than 256/);
    const geometry = thug2Col.readCol(data, "col", [thug2Col.VERSION], { tree: false });
    assert.deepEqual(geometry.objects[0]!.faces, faces);
    assert.equal(geometry.objects[0]!.bsp.kind, "leaf");
});

test("absentInNetGames: a path followed only where a network game doesn't run it keeps the object in network games", () => {
    const w = (n: string) => {
        const b = Buffer.alloc(5);
        b[0] = 0x16;
        b.writeUInt32LE(checksum(n), 1);
        return b;
    };
    // if NOT InNetGame / Obj_FollowPathLinked / endif (compiled), and the same path followed outside any condition
    const guarded = Buffer.concat([
        Buffer.from([0x47, 0, 0, 0x39]),
        w("InNetGame"),
        Buffer.from([0x01]),
        w("Obj_FollowPathLinked"),
        Buffer.from([0x01, 0x28, 0x01]),
    ]);
    assert.equal(codeNames(guarded, true).has(checksum("Obj_FollowPathLinked")), false);
    assert.equal(codeNames(guarded, false).has(checksum("Obj_FollowPathLinked")), true);
    // if InNetGame / (nothing) / else / the path / endif
    const elseBranch = Buffer.concat([
        Buffer.from([0x47, 0, 0]),
        w("InNetGame"),
        Buffer.from([0x01, 0x48, 0, 0, 0x01]),
        w("Obj_FollowPathLinked"),
        Buffer.from([0x01, 0x28, 0x01]),
    ]);
    assert.equal(codeNames(elseBranch, true).has(checksum("Obj_FollowPathLinked")), false);
    const text = [
        "script Bar {",
        "    if ! InNetGame {",
        "        Obj_FollowPathLinked ",
        "    }",
        "}",
        "script Ball {",
        "    if InNetGame {",
        "    } else {",
        "        Obj_FollowPath ",
        "    }",
        "}",
        "script Tram {",
        "    if GotParam x {",
        "        Obj_FollowPathLinked ",
        "    }",
        "}",
        "",
    ].join("\n");
    assert.doesNotMatch(
        netRunningText("    if ! InNetGame {\n        Obj_FollowPathLinked \n    }\n    Wait 1"),
        /Obj_Follow/,
    );
    const nodes = (s: string) =>
        `${s}x_NodeArray = [\n    {\n        Name=A CreatedAtStart TriggerScript=Bar\n    }\n    {\n        Name=B CreatedAtStart TriggerScript=Ball\n    }\n    {\n        Name=C CreatedAtStart TriggerScript=Tram\n    }\n]\n`;
    const [out, marked] = absentInNetGames(nodes(text));
    assert.equal(marked, 1);
    assert.match(out, /Name=C CreatedAtStart AbsentInNetGames/);
    assert.doesNotMatch(out, /Name=A CreatedAtStart AbsentInNetGames/);
    const [compiledOut, compiledMarked] = absentInNetGames(
        nodes(""),
        new Map([
            [checksum("Bar"), guarded],
            [checksum("Ball"), elseBranch],
            [checksum("Tram"), Buffer.concat([w("Obj_FollowPathLinked"), Buffer.from([0x01])])],
        ]),
    );
    assert.equal(compiledMarked, 1);
    assert.match(compiledOut, /Name=C CreatedAtStart AbsentInNetGames/);
});

test("absentInNetGames: a vehicle that follows no path stays in network games, skeleton or not (round FIX, VEH2)", () => {
    // THUG1 Hollywood's TRG_SE_JO_Qp_Ghost (THUG1's SE.pre Levels\SE\SE.qb, read with NeverScript): Class=Vehicle
    // Type=SkitchNode CreatedAtStart NoCollision NoRail NoSkitch, no AbsentInNetGames (THUGPRO's HH_scripts.prx hh.qb
    // the same); its TriggerScript only locks it to the moving quarter pipe (Obj_LockToObject objectname=QP_Move_Up).
    // Taxi: THPS4 London's TRG_Lon_Car_ParkGarage01 (THPS4's Data\levels\Lon\Lon.qb lines 4428-4440: Class=Vehicle
    // type=Taxi CreatedAtStart, skeletonName=car, TriggerScript=TRG_Lon_Car_ParkGarage01Script, whose only statement is
    // Lon_GarageLighting - model lights, no path), its AbsentInNetGames taken off as THUGPRO's has it (TP-24): THUG2's
    // car_add_components makes no animation component, so a car skeleton doesn't keep it out (round VEH2).
    const text = [
        "script GhostScript {",
        "    Obj_LockToObject objectname=QP_Move_Up (0.0, 0.0, 0.0) ",
        "}",
        "script TaxiScript {",
        "    Lon_GarageLighting ",
        "}",
        "x_NodeArray = [",
        "    {",
        "        Name=Ghost Class=Vehicle Type=SkitchNode CreatedAtStart NoCollision TriggerScript=GhostScript",
        "    }",
        "    {",
        "        Name=Taxi Class=Vehicle Type=Taxi CreatedAtStart skeletonName=car TriggerScript=TaxiScript",
        "    }",
        "    {",
        "        Name=Walker Class=Pedestrian CreatedAtStart",
        "    }",
        "]",
        "",
    ].join("\n");
    const [out, marked] = absentInNetGames(text);
    assert.equal(marked, 1);
    assert.match(out, /Name=Ghost Class=Vehicle Type=SkitchNode CreatedAtStart NoCollision/);
    assert.doesNotMatch(out, /Name=Ghost[^\n]*AbsentInNetGames/);
    assert.doesNotMatch(out, /Name=Taxi[^\n]*AbsentInNetGames/);
    assert.match(out, /Name=Walker Class=Pedestrian CreatedAtStart AbsentInNetGames/);
});

test("convertNodes keeps the node flags and keys THUG2 reads: rail flags, Occluder, LightGroup (round FIX)", () => {
    // Values as THUG1's NJ.pre Levels\NJ\NJ.qb has them (NeverScript, round AUDIT-C set 1): a RailNode with
    // NoClimbing / HangRight / LipOverride / DefaultLine, a LevelGeometry occluder, a LevelGeometry with LightGroup=Indoor.
    const names = new Map<number, string>();
    for (const n of ["Class", "RailNode", "LevelGeometry", "Name", "LightGroup", "Indoor", "Model"])
        names.set(checksum(n), n);
    const k = (n: string) => new Name(checksum(n));
    const rail = new Struct([
        [k("Class"), k("RailNode")],
        [k("Name"), k("R1")],
        [null, k("CreatedAtStart")],
        [null, k("NoClimbing")],
        [null, k("HangRight")],
        [null, k("HangLeft")],
        [null, k("LipOverride")],
        [null, k("DefaultLine")],
        [null, k("SomeFlagThug2DoesntRead")],
    ]);
    const occluder = new Struct([
        [k("Class"), k("LevelGeometry")],
        [k("Name"), k("Occ")],
        [null, k("Occluder")],
        [null, k("CreatedAtStart")],
    ]);
    const lit = new Struct([
        [k("Class"), k("LevelGeometry")],
        [k("Name"), k("Lit")],
        [k("LightGroup"), k("Indoor")],
        [k("Model"), "x.mdl"],
    ]);
    const [out] = nodesModule.convertNodes([rail, occluder, lit], names);
    const flags = (s: Struct) =>
        s.entries.filter(([key]) => key === null).map(([, v]) => (v instanceof Name ? v.value : 0));
    assert.deepEqual(
        flags(out[0]!),
        ["CreatedAtStart", "NoClimbing", "HangRight", "HangLeft", "LipOverride", "DefaultLine"].map(checksum),
    );
    assert.deepEqual(flags(out[1]!), ["Occluder", "CreatedAtStart"].map(checksum));
    assert.deepEqual(out[2]!.get("LightGroup"), k("Indoor"));
    assert.equal(out[2]!.get("Model"), undefined);
});

test("Translator ownKills: a script no node triggers keeps its own skater kill, no other script does (round FIX)", () => {
    // THUG1's SE.pre SE_scripts.qb SE_SqushPlayer (NeverScript): `while { wait 15 frames; if obj_objectinrect {...}
    // { skater:sk3_killskater nodename=TRG_02 } }` - spawned by SE_QP_Move, triggered by no node.
    const tr = new Translator(
        [],
        { startScripts: new Set<number>() } as unknown as Thug2,
        () => false,
        [],
        [],
        new Map(),
        {
            ownKills: [checksum("SE_SqushPlayer")],
        },
    );
    tr.translating = checksum("SE_SqushPlayer");
    assert.equal(tr.isLeftOut("sk3_killskater"), false);
    assert.equal(tr.isLeftOut("killskater"), false);
    assert.equal(tr.isLeftOut("pausegame"), true);
    tr.translating = checksum("SE_QP_Move");
    assert.equal(tr.isLeftOut("sk3_killskater"), true);
});

test("addKillRestarts: a kill zone's restart is the one its node links (KillSkater's own choice), the nearest only without one", () => {
    const names = new Map<number, string>();
    for (const n of [
        "Name",
        "Class",
        "Restart",
        "LevelGeometry",
        "Pos",
        "Links",
        "TriggerScript",
        "R_Far",
        "R_Near",
        "Zone",
        "Zone2",
        "ZoneScript",
        "Zone2Script",
    ])
        names.set(checksum(n), n);
    const n = (x: string) => new Name(checksum(x));
    const restart = (name: string, x: number) =>
        new Struct([
            [n("Pos"), new Vector("vector", [x, 0, 0])],
            [n("Name"), n(name)],
            [n("Class"), n("Restart")],
        ]);
    const zone = (name: string, script: string, links: number[]) =>
        new Struct([
            [n("Pos"), new Vector("vector", [0, 0, 0])],
            [n("Name"), n(name)],
            [n("Class"), n("LevelGeometry")],
            [n("TriggerScript"), n(script)],
            ...(links.length ? ([[n("Links"), links]] as [Name, number[]][]) : []),
        ]);
    // (Zone links the far restart; Zone2 links none)
    const nodes = [
        restart("R_Far", 1000),
        restart("R_Near", 10),
        zone("Zone", "ZoneScript", [0]),
        zone("Zone2", "Zone2Script", []),
    ];
    const kills = new Map([
        [checksum("ZoneScript"), "SK3_KillSkater"],
        [checksum("Zone2Script"), "SK3_KillSkater Bail"],
    ]);
    const out = addKillRestarts(nodes, kills, names);
    // (Zone still links R_Far: KillSkater picks it itself - no nodename, as the source game and THUGPRO; round TPRULES)
    assert.equal(out.get(checksum("ZoneScript")), "SK3_KillSkater");
    assert.equal(out.get(checksum("Zone2Script")), "SK3_KillSkater nodename=R_Near Bail");
    // (a node the converted level hasn't: its name dropped, the restart chosen as for none)
    const missing = new Map([[checksum("Zone2Script"), "SK3_KillSkater nodename=Gone Bail"]]);
    assert.equal(
        addKillRestarts(nodes, missing, names).get(checksum("Zone2Script")),
        "SK3_KillSkater nodename=R_Near Bail",
    );
    // (links read from the source array when the converter drops them: THPS3's sector nodes)
    const unlinked = [nodes[0]!, nodes[1]!, zone("Zone", "ZoneScript", []), nodes[3]!];
    assert.equal(
        addKillRestarts(unlinked, kills, names, nodes).get(checksum("ZoneScript")),
        "SK3_KillSkater nodename=R_Far",
    );
});

// (statements for the kill tests: names, = and values)
function line(...parts: (string | [number, Buffer])[]): Statement {
    return parts.map((p) => {
        if (typeof p !== "string") return p;
        if (p === "=") return [0x07, Buffer.alloc(0)] as [number, Buffer];
        const payload = Buffer.alloc(4);
        payload.writeUInt32LE(checksum(p));
        return [0x16, payload] as [number, Buffer];
    });
}
const str = (text: string): [number, Buffer] => [0x1b, Buffer.from(`${text}\0`, "latin1")];
const tok = (t: number): [number, Buffer] => [t, Buffer.alloc(0)];
const int = (v: number): [number, Buffer] => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v);
    return [0x17, b];
};
function scriptQb(scripts: [string, Statement[]][], words: string[]) {
    const map = new Map(scripts.map(([n, l]) => [checksum(n), l]));
    const names = new Map(words.map((w) => [checksum(w), w] as const));
    for (const [n] of scripts) names.set(checksum(n), n);
    return { q: { scripts: map }, names };
}

test("killCommands: a global wrapper's sound and death message are the kill's (THPS3 Tokyo's JS_KillSkater_Tok)", () => {
    const { useThug2Sounds } = nodesModule;
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? process.env.TMPDIR ?? ".", "sounds-"));
    try {
        fs.mkdirSync(path.join(dir, "Data", "sounds", "Shared", "Hits"), { recursive: true });
        fs.writeFileSync(path.join(dir, "Data", "sounds", "Shared", "Hits", "FallPungee_11.snd"), "");
        useThug2Sounds(dir);
        const { q, names } = scriptQb(
            [
                [
                    "JS_KillSkater_Tok",
                    [
                        [tok(0x25), ...line("Obj_FlagNotSet", "FLAG_SKATER_KILLING")],
                        line("PlaySound", "FallPungee"),
                        line("LaunchPanelMessage", "properties", "=", "panel_message_death", "t2f"),
                        [str("&c1WRONG WAY!")],
                        [tok(0x2e), str("&c1FOCUS!")],
                        [...line("SK3_Killskater_Finish", "poopoo", "r", "="), int(150)],
                        [tok(0x28)],
                    ],
                ],
                ["StreetScript", [line("JS_KillSkater_Tok")]],
            ],
            [
                "Obj_FlagNotSet",
                "FLAG_SKATER_KILLING",
                "PlaySound",
                "FallPungee",
                "LaunchPanelMessage",
                "properties",
                "panel_message_death",
                "t2f",
                "SK3_Killskater_Finish",
                "poopoo",
                "r",
            ],
        );
        assert.equal(
            killCommands([q], new Set(), names).get(checksum("StreetScript")),
            'SK3_KillSkater DeathSound=FallPungee_11 message1="WRONG WAY!" message2="FOCUS!" message3="WRONG WAY!" ' +
                'message4="FOCUS!" r=150',
        );
    } finally {
        useThug2Sounds(null);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("killCommands: a sound the source ships is the kill's DeathSound as it is, THUG2's only where it ships none (round GLOBALSFX3)", () => {
    const { useThug2Sounds, useSourceSounds } = nodesModule;
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? process.env.TMPDIR ?? ".", "sounds-"));
    try {
        fs.mkdirSync(path.join(dir, "Data", "sounds", "Shared", "Hits"), { recursive: true });
        fs.writeFileSync(path.join(dir, "Data", "sounds", "Shared", "Hits", "FallPungee_11.snd"), "");
        useThug2Sounds(dir);
        useSourceSounds(["fallpungee"]);
        const { q, names } = scriptQb(
            [
                [
                    "JS_KillSkater_Tok",
                    [
                        [tok(0x25), ...line("Obj_FlagNotSet", "FLAG_SKATER_KILLING")],
                        line("PlaySound", "FallPungee"),
                        line("LaunchPanelMessage", "properties", "=", "panel_message_death", "t2f"),
                        [str("&c1WRONG WAY!")],
                        [tok(0x2e), str("&c1FOCUS!")],
                        [...line("SK3_Killskater_Finish", "poopoo", "r", "="), int(150)],
                        [tok(0x28)],
                    ],
                ],
                ["StreetScript", [line("JS_KillSkater_Tok")]],
            ],
            [
                "Obj_FlagNotSet",
                "FLAG_SKATER_KILLING",
                "PlaySound",
                "FallPungee",
                "LaunchPanelMessage",
                "properties",
                "panel_message_death",
                "t2f",
                "SK3_Killskater_Finish",
                "poopoo",
                "r",
            ],
        );
        assert.equal(
            killCommands([q], new Set(), names).get(checksum("StreetScript")),
            'SK3_KillSkater DeathSound=FallPungee message1="WRONG WAY!" message2="FOCUS!" message3="WRONG WAY!" ' +
                'message4="FOCUS!" r=150',
        );
    } finally {
        useSourceSounds(null);
        useThug2Sounds(null);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("killScripts: the source's restart, Bail and GotParam branch kept; a kill on one side of an unknown condition is none", () => {
    const { q, names } = scriptQb(
        [
            // London: SK3_KillSkater_Water bail nodename=TRG_RE_SBWaterKill01
            ["Water06Script", [line("SK3_KillSkater_Water", "bail", "nodename", "=", "TRG_RE_SBWaterKill01")]],
            // Lon_LeavingMessage: if GotParam AdArch Sk3_KillSkater Bail nodename=R_Arch else Sk3_KillSkater endif
            [
                "Leaving",
                [
                    [tok(0x47), ...line("GotParam", "AdArch")],
                    line("Sk3_KillSkater", "Bail", "nodename", "=", "R_Arch"),
                    [tok(0x48)],
                    line("Sk3_KillSkater"),
                    [tok(0x28)],
                ],
            ],
            ["ArchKillScript", [line("Leaving", "AdArch")]],
            ["BridgeKillScript", [line("Leaving")]],
            // Zoo_Tram_Script: if InMultiplayerGame Sk3_Killskater else TeleportSkaterToNode endif
            [
                "Tram_Kill",
                [
                    [tok(0x47), ...line("InMultiplayerGame")],
                    line("Sk3_Killskater", "nodename", "=", "R_Arch"),
                    [tok(0x48)],
                    line("TeleportSkaterToNode", "nodename", "=", "R_Arch"),
                    [tok(0x28)],
                ],
            ],
            ["TramScript", [line("Tram_Kill")]],
        ],
        [
            "SK3_KillSkater_Water",
            "bail",
            "Bail",
            "nodename",
            "TRG_RE_SBWaterKill01",
            "GotParam",
            "AdArch",
            "R_Arch",
            "Sk3_KillSkater",
            "InMultiplayerGame",
            "TeleportSkaterToNode",
        ],
    );
    const array = [NAME_NODE("TRG_RE_SBWaterKill01"), NAME_NODE("R_Arch")];
    const nodeQ = { ...q, names, get: (k: string) => (k === "NodeArray" ? array : undefined) } as unknown as QbFile;
    const found = killScripts(nodeQ, null);
    assert.equal(found.get(checksum("Water06Script")), "SK3_KillSkater_Water nodename=TRG_RE_SBWaterKill01 Bail");
    assert.equal(found.get(checksum("ArchKillScript")), "SK3_KillSkater nodename=R_Arch Bail");
    assert.equal(found.get(checksum("BridgeKillScript")), "SK3_KillSkater");
    assert.equal(found.has(checksum("TramScript")), false);
});

function NAME_NODE(name: string): Struct {
    return new Struct([[new Name(checksum("Name")), new Name(checksum(name))]]);
}

test("killCommands: a script that does other work besides killing is no kill zone (THUG1 Florida's FL_Special_MissedCones)", () => {
    const { q, names } = scriptQb(
        [
            [
                "MissedCones",
                [
                    line("Kill", "prefix", "=", "G_SpecialCone"),
                    line("skater", "KillSkater", "Node", "=", "R_Cones"),
                    line("Create", "prefix", "=", "G_SpecialCone"),
                ],
            ],
            ["MissedScript", [line("MissedCones")]],
            ["PlainScript", [line("skater", "KillSkater", "Node", "=", "R_Cones")]],
        ],
        ["Kill", "prefix", "G_SpecialCone", "skater", "KillSkater", "Node", "R_Cones", "Create"],
    );
    // (`skater:` - a member call: the colon token between)
    for (const lines of q.scripts.values())
        for (const l of lines)
            if (l[0]?.[0] === 0x16 && l[0][1].readUInt32LE(0) === checksum("skater")) l.splice(1, 0, tok(0x42));
    const kills = killCommands([q], new Set([checksum("R_Cones")]), names);
    assert.equal(kills.has(checksum("MissedScript")), false);
    assert.equal(kills.get(checksum("PlainScript")), "KillSkater node=R_Cones");
});

test("levelsQbText: a level's extranetanimsscript in its level structure (round NETPEDS)", async () => {
    const { levelsQbText } = await import("./ported_levels.ts");
    const entry = { level: "kon", display: "THPS4 KONA", name: "Kona", level_num: 1, default_stats: 6, lighting: {} };
    const text = levelsQbText({ levels: [{ ...entry, extranetanimsscript: "kon_net_anims" }] });
    assert.match(text, /^ {4}extranetanimsscript=kon_net_anims $/m);
    assert.doesNotMatch(levelsQbText({ levels: [entry] }), /extranetanimsscript/);
});

test("levelsQbText: a level's source game in its level structure (round ENGINEPARTICLES)", async () => {
    const { levelsQbText } = await import("./ported_levels.ts");
    const entry = {
        level: "nj",
        display: "THUG1 NEW JERSEY",
        name: "New Jersey",
        level_num: 1,
        default_stats: 6,
        lighting: {},
    };
    assert.match(levelsQbText({ levels: [{ ...entry, game: "THUG1" }] }), /^ {4}source_game="thug1" $/m);
    assert.doesNotMatch(levelsQbText({ levels: [entry] }), /source_game/);
});

test("nodeArrayNs: a kill script a brought script calls is written too, not only a node's TriggerScript's (round TPCALLEES)", () => {
    // (THP8's Z_Inschool_g_school_ghetto_ditch_waterScript calls the kill Z_Inschool_Ditch_block; no node names it)
    const names = new Map<number, string>([
        [checksum("Water_Kill"), "Water_Kill"],
        [checksum("Node_Kill"), "Node_Kill"],
    ]);
    const node = new Struct([
        [new Name(checksum("Name")), new Name(checksum("TRG_A"))],
        [new Name(checksum("Class")), new Name(checksum("LevelGeometry"))],
        [new Name(checksum("TriggerScript")), new Name(checksum("Node_Kill"))],
    ]);
    const kills = new Map([
        [checksum("Water_Kill"), "SK3_KillSkater"],
        [checksum("Node_Kill"), "SK3_KillSkater"],
    ]);
    const caller = Buffer.alloc(7);
    caller[0] = 0x16;
    caller.writeUInt32LE(checksum("Water_Kill"), 1);
    caller[5] = 0x01;
    caller[6] = 0x24;
    const without = nodesModule.nodeArrayNs("L_NodeArray", [node], names, kills);
    const with_ = nodesModule.nodeArrayNs("L_NodeArray", [node], names, kills, [caller]);
    assert.doesNotMatch(without, /script Water_Kill/);
    assert.match(with_, /script Water_Kill \{/);
    assert.match(with_, /script Node_Kill \{/);
});

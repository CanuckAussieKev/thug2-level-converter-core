// NOT ORIGINAL - sync.ts on a small synthetic game folder: a .qb with no .ts made, nothing to do when nothing changed,
// a hand edit of the .ts compiled into its .qb (and its French copy made from it with French text), a .qb changed
// made into its .ts again (its text keeping its tokens), both changed refused, a .ts with no .qb compiled, a language
// copy edited refused; and archive_files.ts reading an archive the same way from its file and from its loose files.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
    archiveAt,
    archiveEntries,
    archiveExists,
    archiveFind,
    archivesIn,
    FILE_LIST_SUFFIX,
    fileListOf,
    findArchive,
} from "../archive_files.ts";
import * as prx from "../prx.ts";
import { checksum } from "./checksum.ts";
import { MANIFEST_LINE, type Manifest, trailingRecord } from "./compile_qb.ts";
import { cutsceneLabel, cutsceneScript, isScriptGlobals, languageCopy } from "./game_files.ts";
import type { Definition, Expr, ModuleIR, Statement } from "./ir.ts";
import { writeModule } from "./qb_writer.ts";
import { readIR } from "./reader.ts";
import { syncScripts, syncWritten, TABLES_SEEN } from "./sync.ts";

const lit = (value: Extract<Expr, { kind: "literal" }>["value"]): Expr => ({ kind: "literal", offset: 0, value });
const call = (command: string, key: string, value: Expr): Statement => ({
    kind: "call",
    offset: 0,
    name: checksum(command),
    fields: [{ name: checksum(key), value, offset: 0 }],
});
// A module: a script that calls Foo count=<count> and Say text="<text>".
function module(source: string, count: number, text: string): Buffer {
    const names = ["Level_Script", "Foo", "Say", "count", "text"];
    const definitions: Definition[] = [
        {
            kind: "script",
            offset: 0,
            name: checksum("Level_Script"),
            defaults: [],
            body: [
                call("Foo", "count", lit({ type: 1, bits: count })),
                call("Say", "text", lit({ type: 3, bytes: [...Buffer.from(text, "latin1")] })),
            ],
        },
    ];
    const ir: ModuleIR = {
        format: 2,
        source,
        definitions,
        names: Object.fromEntries(names.map((t) => [checksum(t), t])),
        nameOrder: names.map((t) => [checksum(t), t]),
    };
    return writeModule(ir);
}
// The script's count and text as the .qb has them.
function values(qb: Buffer): { count: number; text: string } {
    const script = readIR(qb, "x.qb").definitions[0] as Extract<Definition, { kind: "script" }>;
    const field = (i: number) =>
        (
            ((script.body[i] as Extract<Statement, { kind: "call" }>).fields[0] as { value: Expr }).value as Extract<
                Expr,
                { kind: "literal" }
            >
        ).value;
    const count = field(0) as { bits: number };
    const text = field(1) as { bytes: number[] };
    return { count: count.bits, text: String.fromCharCode(...text.bytes) };
}

function game(): string {
    const root = mkdtempSync(join(tmpdir(), "qbts-sync-"));
    const file = (path: string, data: Buffer | string) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), data);
    };
    file("Data/scripts/game/levels.qb", module("levels.qb", 1, "Boston"));
    file("Data/levels/bo/bo_scripts.qb", module("bo_scripts.qb", 3, "Smash 5 tea barrels"));
    // (the French archive's copy: the same code, its text)
    file("Data/levels/bo/bo_scripts.qb.fr", module("bo_scripts.qb", 3, "Casse 5 tonneaux de the"));
    return root;
}

const manifest = (path: string) => trailingRecord<Manifest>(readFileSync(path, "utf8"), MANIFEST_LINE)!;

test("sync: made, left alone, the .ts edited -> .qb, the .qb edited -> .ts, both refused", () => {
    const root = game();
    try {
        const bo = join(root, "Data/levels/bo/bo_scripts");
        // (a .qb with no .ts: made - its text a token with English's and French's text)
        let report = syncScripts(root, { localise: true });
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.failed, []);
        assert.equal(report.translated.length, 2);
        const ts = readFileSync(`${bo}.ts`, "utf8");
        const token = /tr\("([^"]+)"\)/.exec(ts)?.[1];
        assert.ok(token, "the text is a token");
        const en = JSON.parse(readFileSync(join(root, "Data/lang/en.json"), "utf8"));
        const fr = JSON.parse(readFileSync(join(root, "Data/lang/fr.json"), "utf8"));
        assert.equal(en[token], "Smash 5 tea barrels");
        assert.equal(fr[token], "Casse 5 tonneaux de the");
        const m = manifest(`${bo}.ts`);
        assert.ok(m.qb && m.made && m.langs?.fr);
        // (the French copy as the archive had it: not made again)
        assert.deepEqual(readFileSync(`${bo}.qb.fr`), module("bo_scripts.qb", 3, "Casse 5 tonneaux de the"));

        // (nothing changed: nothing written)
        report = syncScripts(root);
        assert.deepEqual([report.made, report.changed, report.translated, report.compiled], [[], [], [], []]);
        assert.equal(report.unchanged, 2);

        // (the .ts edited by hand: the .qb compiled from it - the new value -, the French copy made from it)
        writeFileSync(`${bo}.ts`, ts.replace("count: 3", "count: 4"));
        report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        assert.equal(report.compiled.length, 1);
        assert.deepEqual(values(readFileSync(`${bo}.qb`)), { count: 4, text: "Smash 5 tea barrels" });
        assert.deepEqual(values(readFileSync(`${bo}.qb.fr`)), { count: 4, text: "Casse 5 tonneaux de the" });
        assert.match(readFileSync(`${bo}.ts`, "utf8"), /count: 4/);
        assert.equal(syncScripts(root).unchanged, 2);

        // (the .qb changed: its .ts made again - the text keeps its token; the French copy made from the .ts)
        writeFileSync(`${bo}.qb`, module("bo_scripts.qb", 7, "Smash 5 tea barrels"));
        report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        assert.equal(report.translated.length, 1);
        const again = readFileSync(`${bo}.ts`, "utf8");
        assert.match(again, /count: 7/);
        assert.equal(/tr\("([^"]+)"\)/.exec(again)?.[1], token);
        assert.deepEqual(values(readFileSync(`${bo}.qb.fr`)), { count: 7, text: "Casse 5 tonneaux de the" });
        // (new text: a new token, English's only - French reads it in English)
        writeFileSync(`${bo}.qb`, module("bo_scripts.qb", 7, "Grind the rail"));
        syncScripts(root);
        assert.deepEqual(values(readFileSync(`${bo}.qb.fr`)), { count: 7, text: "Grind the rail" });

        // (both changed: refused, nothing written)
        const qbBefore = module("bo_scripts.qb", 8, "Grind the rail");
        writeFileSync(`${bo}.qb`, qbBefore);
        const tsBefore = readFileSync(`${bo}.ts`, "utf8").replace("count: 7", "count: 9");
        writeFileSync(`${bo}.ts`, tsBefore);
        report = syncScripts(root);
        assert.equal(report.errors.length, 1);
        assert.match(report.errors[0]!, /both/);
        assert.deepEqual(readFileSync(`${bo}.qb`), qbBefore);
        assert.equal(readFileSync(`${bo}.ts`, "utf8"), tsBefore);
        // (the .ts removed: made from the .qb)
        rmSync(`${bo}.ts`);
        report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        assert.match(readFileSync(`${bo}.ts`, "utf8"), /count: 8/);

        // (a language copy edited by hand: refused)
        writeFileSync(`${bo}.qb.fr`, module("bo_scripts.qb", 8, "Autre"));
        report = syncScripts(root);
        assert.equal(report.errors.length, 1);
        assert.match(report.errors[0]!, /bo_scripts\.qb\.fr/);
        rmSync(`${bo}.qb.fr`); // (removed: made again from the .ts)
        report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        assert.equal(values(readFileSync(`${bo}.qb.fr`)).count, 8);

        // (a .ts with no .qb: compiled)
        const levels = join(root, "Data/scripts/game/levels");
        renameSync(`${levels}.qb`, join(root, "levels.qb.saved"));
        report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        assert.deepEqual(readFileSync(`${levels}.qb`), readFileSync(join(root, "levels.qb.saved")));
        // (one folder only: the others not looked at)
        writeFileSync(`${bo}.qb`, module("bo_scripts.qb", 10, "Grind the rail"));
        assert.equal(syncScripts(root, { folders: ["data"] }).translated.length, 1);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("an overlay alone; a .ts and .qb of a folder with no text tables stay text", () => {
    const root = game();
    try {
        mkdirSync(join(root, "thug2-decomp-test/levels/x"), { recursive: true });
        writeFileSync(join(root, "thug2-decomp-test/levels/x/x_scripts.qb"), module("x_scripts.qb", 2, "Hello"));
        const report = syncScripts(root, { folders: ["thug2-decomp-test"] });
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.translated, [join("thug2-decomp-test", "levels", "x", "x_scripts.qb")]);
        assert.ok(!existsSync(join(root, "Data/levels/bo/bo_scripts.ts")));
        assert.ok(!existsSync(join(root, "Data/lang/en.json")));
        assert.match(readFileSync(join(root, "thug2-decomp-test/levels/x/x_scripts.ts"), "utf8"), /"Hello"/);
        assert.throws(() => syncScripts(root, { folders: ["thug2-decomp-other"] }), /not a script folder/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("an archive read from its file and from its loose files: the same files, order and bytes", () => {
    const root = game();
    try {
        const pre = join(root, "Data/pre");
        mkdirSync(pre, { recursive: true });
        const files: [string, Buffer][] = [
            ["levels\\bo\\bo_scripts.qb", module("bo_scripts.qb", 3, "Smash 5 tea barrels")],
            ["levels\\bo\\BO.scn.xbx", Buffer.from("scene")],
            ["sounds\\only_here.bin", Buffer.from("sound")],
        ];
        const english = prx.writeArchive({
            version: prx.PRX_VERSION,
            entries: files.map(([n, d]) => prx.makeEntry(n, d)),
        });
        writeFileSync(join(pre, "bo_scripts.prx"), english);
        const french = prx.writeArchive({
            version: prx.PRX_VERSION,
            entries: [
                prx.makeEntry(files[0]![0], module("bo_scripts.qb", 3, "Casse 5 tonneaux de the")),
                ...files.slice(1).map(([n, d]) => prx.makeEntry(n, d)),
            ],
        });
        writeFileSync(join(pre, "bo_scripts.prf"), french);
        const read = (archive: string) => [...archiveEntries(root, archive)];
        const fromFiles = { en: read("bo_scripts.prx"), fr: read("bo_scripts.prf") };
        assert.equal(fromFiles.en.length, 3);
        assert.deepEqual(archiveFind(root, "bo_scripts.prx", "SOUNDS/only_here.bin"), Buffer.from("sound"));
        // (soft-deleted: each file loose - French's other than English's at <name>.fr -, the list left)
        for (const [archive, bytes, language] of [
            ["bo_scripts.prx", english, "en"],
            ["bo_scripts.prf", french, "fr"],
        ] as const) {
            const read = prx.readArchive(bytes);
            for (const entry of read.entries) {
                const path = join(root, "Data", ...entry.name.split("\\"));
                const data = prx.entryData(entry);
                mkdirSync(dirname(path), { recursive: true });
                if (language === "en") writeFileSync(path, data);
                else if (!readFileSync(path).equals(data)) writeFileSync(languageCopy(path, language), data);
            }
            writeFileSync(
                join(pre, `${archive}${FILE_LIST_SUFFIX}`),
                JSON.stringify(fileListOf(archive, language, false, read)),
            );
            rmSync(join(pre, archive));
        }
        assert.deepEqual(read("bo_scripts.prx"), fromFiles.en);
        assert.deepEqual(read("bo_scripts.prf"), fromFiles.fr);
        assert.deepEqual(read("none.prx"), []);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("an archive soft-deleted: prx.entries / prx.find, findArchive, archivesIn, archiveAt read it by its list", () => {
    const root = game();
    try {
        const pre = join(root, "Data/pre");
        mkdirSync(pre, { recursive: true });
        const files: [string, Buffer][] = [
            ["levels\\bo\\bo_scripts.qb", module("bo_scripts.qb", 3, "Smash 5 tea barrels")],
            ["sounds\\only_here.bin", Buffer.from("sound")],
        ];
        const archive = prx.writeArchive({
            version: prx.PRX_VERSION,
            entries: files.map(([n, d]) => prx.makeEntry(n, d)),
        });
        const file = join(pre, "bo_scripts.prx");
        writeFileSync(file, archive);
        const packed = [...prx.entries(file)];
        assert.equal(findArchive(root, "data", "PRE", "BO_Scripts.prx"), file);
        // (soft-deleted as an unpack does: its files loose, its list in its place)
        const read = prx.readArchive(archive);
        for (const entry of read.entries) {
            const path = join(root, "Data", ...entry.name.split("\\"));
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, prx.entryData(entry));
        }
        writeFileSync(`${file}${FILE_LIST_SUFFIX}`, JSON.stringify(fileListOf("bo_scripts.prx", "en", false, read)));
        rmSync(file);
        assert.deepEqual([...prx.entries(file)], packed);
        assert.deepEqual(prx.find(file, "SOUNDS/only_here.bin"), Buffer.from("sound"));
        assert.ok(archiveExists(file));
        assert.ok(!archiveExists(join(pre, "none.prx")));
        assert.equal(findArchive(root, "data", "PRE", "BO_Scripts.prx")?.toLowerCase(), file.toLowerCase());
        assert.equal(findArchive(root, "Data", "pre", "none.prx"), null);
        writeFileSync(join(pre, "other.prx"), archive);
        assert.deepEqual(archivesIn(pre), ["bo_scripts.prx", "other.prx"]);
        assert.deepEqual(
            archiveAt(file).entries.map((e) => [e.name, prx.entryData(e)]),
            packed,
        );
        // (no file, no list: the file's own error, as before)
        assert.throws(() => [...prx.entries(join(pre, "none.prx"))], /ENOENT/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("Data\\lang edited by hand: the .qb (English) and the language copy using the token made again", () => {
    const root = game();
    try {
        const bo = join(root, "Data/levels/bo/bo_scripts");
        assert.deepEqual(syncScripts(root, { localise: true }).errors, []);
        assert.ok(existsSync(join(root, "Data/lang", TABLES_SEEN)));
        const token = /tr\("([^"]+)"\)/.exec(readFileSync(`${bo}.ts`, "utf8"))![1]!;
        const levelsQb = readFileSync(join(root, "Data/scripts/game/levels.qb"));
        const edit = (language: string, text: string) => {
            const file = join(root, "Data/lang", `${language}.json`);
            const table = JSON.parse(readFileSync(file, "utf8"));
            table[token] = text;
            writeFileSync(file, JSON.stringify(table, null, 4));
        };
        // (English's text: the .qb made again with it; the French copy keeps its French)
        edit("en", "Smash 6 tea barrels");
        let report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.retexted, [join("Data", "levels", "bo", "bo_scripts.ts")]);
        assert.deepEqual(values(readFileSync(`${bo}.qb`)), { count: 3, text: "Smash 6 tea barrels" });
        assert.deepEqual(values(readFileSync(`${bo}.qb.fr`)), { count: 3, text: "Casse 5 tonneaux de the" });
        assert.deepEqual(readFileSync(join(root, "Data/scripts/game/levels.qb")), levelsQb); // (no token of it)
        // (in step: nothing more to do)
        report = syncScripts(root);
        assert.deepEqual([report.retexted, report.changed, report.compiled, report.translated], [[], [], [], []]);
        // (French's text: the French copy made again, the .qb as it was)
        const qbBefore = readFileSync(`${bo}.qb`);
        edit("fr", "Casse 6 tonneaux de the");
        report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        assert.equal(report.retexted.length, 1);
        assert.deepEqual(values(readFileSync(`${bo}.qb.fr`)), { count: 3, text: "Casse 6 tonneaux de the" });
        assert.deepEqual(readFileSync(`${bo}.qb`), qbBefore);
        assert.equal(syncScripts(root).unchanged, 2);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("tables made again without an overlay's tokens (an unpack redone after it): its .ts made again from its .qb", () => {
    const root = game();
    try {
        const x = join(root, "thug2-decomp-test/levels/x/x_scripts");
        mkdirSync(dirname(x), { recursive: true });
        // (text only the overlay has: a token of its own in en.json)
        writeFileSync(`${x}.qb`, module("x_scripts.qb", 2, "Ride the overlay rail"));
        assert.deepEqual(syncScripts(root, { localise: true }).errors, []);
        const tokenOf = () => /tr\("([^"]+)"\)/.exec(readFileSync(`${x}.ts`, "utf8"))![1]!;
        const en = () => JSON.parse(readFileSync(join(root, "Data/lang/en.json"), "utf8")) as Record<string, string>;
        assert.equal(en()[tokenOf()], "Ride the overlay rail");
        // (unpack_game --refresh: the made files removed - the tables and Data's .ts -, the game's own made again; the
        // overlay's .ts, in step with its .qb, kept)
        rmSync(join(root, "Data/lang"), { recursive: true });
        for (const f of ["Data/scripts/game/levels", "Data/levels/bo/bo_scripts"]) {
            rmSync(join(root, `${f}.ts`));
            if (existsSync(join(root, `${f}.json`))) rmSync(join(root, `${f}.json`));
        }
        const report = syncScripts(root, { localise: true });
        assert.deepEqual(report.errors, []);
        // (every token a script uses has its text; the overlay's made again from its .qb, its text unchanged)
        assert.equal(en()[tokenOf()], "Ride the overlay rail");
        assert.deepEqual(report.untexted, [join("thug2-decomp-test", "levels", "x", "x_scripts.ts")]);
        assert.deepEqual(values(readFileSync(`${x}.qb`)), { count: 2, text: "Ride the overlay rail" });
        assert.equal(syncScripts(root).unchanged, 3);

        // (an edited .ts whose token has no text: refused - its .qb can't say what the text was meant to be)
        const table = en();
        delete table[tokenOf()];
        writeFileSync(join(root, "Data/lang/en.json"), JSON.stringify(table));
        writeFileSync(`${x}.ts`, readFileSync(`${x}.ts`, "utf8").replace("count: 2", "count: 5"));
        const refused = syncScripts(root);
        assert.equal(refused.errors.length, 1);
        assert.match(refused.errors[0]!, /no text in Data\\lang\\en\.json/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

// A .cut with its script file and another asset after it: {version, count}, {offset, size, name, type} each, the
// assets each on 4 bytes.
function cut(script: Buffer, other: Buffer): Buffer {
    const head = Buffer.alloc(8 + 2 * 16);
    head.writeUInt32LE(1, 0);
    head.writeUInt32LE(2, 4);
    const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc(((b.length + 3) & ~3) - b.length)]);
    const entry = (i: number, offset: number, size: number, name: number, type: number) => {
        head.writeUInt32LE(offset, 8 + i * 16);
        head.writeUInt32LE(size, 12 + i * 16);
        head.writeUInt32LE(name, 16 + i * 16);
        head.writeUInt32LE(type, 20 + i * 16);
    };
    entry(0, head.length, script.length, 0, 0x2bbea5c3);
    entry(1, head.length + pad(script).length, other.length, 7, 0x12345678);
    return Buffer.concat([head, pad(script), pad(other)]);
}

test("a cutscene's .ts edited: compiled into its .cut, the assets after it moved with their offsets", () => {
    const root = game();
    try {
        const other = Buffer.from("camera keys and the rest of the cutscene");
        const file = join(root, "Data/cutscenes/bo_intro.cut.xbx");
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, cut(module("intro.qb", 1, "Intro"), other));
        let report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        const label = cutsceneLabel("bo_intro").toString(16).padStart(8, "0");
        const ts = join(root, "Data", `${label}.ts`);
        assert.match(readFileSync(ts, "utf8"), /count: 1/);
        // (the .ts edited - a longer script: more text)
        writeFileSync(
            ts,
            readFileSync(ts, "utf8").replace("count: 1", "count: 2").replace('"Intro"', '"Intro, longer"'),
        );
        report = syncScripts(root);
        assert.deepEqual(report.errors, []);
        assert.equal(report.compiled.length, 1);
        const bundle = readFileSync(file);
        assert.deepEqual(values(cutsceneScript(bundle)!), { count: 2, text: "Intro, longer" });
        const at = bundle.readUInt32LE(8 + 16);
        assert.equal(at % 4, 0);
        assert.equal(bundle.readUInt32LE(8 + 16 + 4), other.length);
        assert.deepEqual(bundle.subarray(at, at + other.length), other);
        assert.equal(syncScripts(root).unchanged, 3);
        // (the same layout as made from scratch)
        assert.deepEqual(bundle, cut(cutsceneScript(bundle)!, other));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("syncWritten: an unpacked game's script folder brought into step; a packed game's left alone", () => {
    const root = game();
    try {
        const overlay = join(root, "thug2-decomp-test");
        mkdirSync(join(overlay, "levels/x"), { recursive: true });
        writeFileSync(join(overlay, "levels/x/x_scripts.qb"), module("x_scripts.qb", 2, "Hello"));
        assert.equal(syncWritten(overlay), null); // (packed: no .ts of the boot scripts)
        assert.ok(!existsSync(join(overlay, "levels/x/x_scripts.ts")));
        syncScripts(root, { folders: ["Data"] }); // (unpacked: Data's .ts made)
        const report = syncWritten(overlay);
        assert.deepEqual(report?.translated, [join("thug2-decomp-test", "levels", "x", "x_scripts.qb")]);
        assert.ok(existsSync(join(overlay, "levels/x/x_scripts.ts")));
        assert.equal(syncWritten(join(root, "elsewhere")), null);
        assert.equal(syncWritten(root)?.unchanged, 2); // (the game root itself: its Data)
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("isScriptGlobals: a .json beside a .qb of its name is a script's globals; a folder's other .json files are data", () => {
    const folder = mkdtempSync(join(tmpdir(), "qbts-globals-"));
    try {
        writeFileSync(join(folder, "game.json"), "{}");
        writeFileSync(join(folder, "Game_Physics.QB"), Buffer.alloc(4));
        writeFileSync(join(folder, "game_physics.json"), "{}");
        assert.equal(isScriptGlobals(join(folder, "game.json")), false);
        assert.equal(isScriptGlobals(join(folder, "game_physics.json")), true);
        assert.equal(isScriptGlobals(join(folder, "Game_Physics.QB")), false);
        assert.equal(isScriptGlobals(join(folder, "missing", "x.json")), false);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});

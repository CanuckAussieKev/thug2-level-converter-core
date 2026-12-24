import assert from "node:assert/strict";
import { test } from "node:test";
import * as pause from "./level_pause.ts";
import { checksum, Name, type QbValue, Struct } from "./qb.ts";
import * as scriptPort from "./script_port.ts";

// (a script's tokens from words: `name`, `=`, "string", 12 an integer, `(` `)`, `if` / `else` / `endif`, `!`, `return`,
// `;` a line end)
const NAMES = new Map<number, string>();
function toks(text: string): scriptPort.Tok[] {
    const out: scriptPort.Tok[] = [];
    const t = (k: number, p: Buffer = Buffer.alloc(0)): scriptPort.Tok => new scriptPort.Tok(k, p, out.length);
    const words: Record<string, number> = { ";": 0x01, "=": 0x07, "(": 0x0e, ")": 0x0f, if: 0x25, else: 0x26 };
    Object.assign(words, { endif: 0x28, "!": 0x39, return: 0x29 });
    for (const word of text.match(/"[^"]*"|\S+/g) ?? []) {
        if (word in words) out.push(t(words[word]!));
        else if (/^\d+$/.test(word)) {
            const p = Buffer.alloc(4);
            p.writeInt32LE(Number(word));
            out.push(t(0x17, p));
        } else if (word.startsWith('"')) out.push(t(0x1b, Buffer.from(`${word.slice(1, -1)}\0`, "latin1")));
        else {
            NAMES.set(checksum(word), word);
            out.push(scriptPort.nameTok(checksum(word), out.length));
        }
    }
    return out;
}
const nameText = (n: number): string => NAMES.get(n) ?? `#${n}`;
const c = checksum;
const item = (id: string): string => `make_sprite_menu_item text = "x" id = ${id} ; `;
const shared = (entries: readonly pause.Entry[]): string[] =>
    entries.map((e) => ("shared" in e ? `${e.shared}${e.tests.length ? `[${e.tests.join(",")}]` : ""}` : "own"));

const MODE = new Map([
    [c("is_freeskate"), 1],
    [c("is_career"), 0],
]);
const GLOBALS = new Map<number, unknown>([
    [c("bootstrap_build"), 0],
    [c("in_preview"), 0],
]);
const rules = (extra: Partial<pause.MenuRules> = {}): pause.MenuRules => ({
    source: "gamemenu.qb",
    itemId: pause.itemOf(new Set([c("make_sprite_menu_item")])),
    shared: new Map([
        [c("menu_continue"), "continue"],
        [c("menu_level_select"), "change_level"],
        [c("menu_cas"), "your_options"],
        [c("menu_quit"), "leave_game"],
    ]),
    unmapped: new Map([
        [c("menu_save_game"), "no memory card"],
        [c("debug_menu"), "the tools' DEBUG OPTIONS"],
    ]),
    test: pause.commonTest(new Map([[c("InNetGame"), false]]), MODE, (n) => GLOBALS.get(n), "gamemenu.qb"),
    ...extra,
});

test("a source's menu evaluated for free skate: modes, globals, a return, CD kept, unmapped named (round FSPAUSE)", () => {
    const script = toks(
        "if ObjectExists id = current_menu_anchor ; DestroyScreenElement id = current_menu_anchor ; endif ; " +
            "if InNetGame ; return ; endif ; " +
            "if ( in_preview = 1 ) ; return ; endif ; " +
            "if GameModeEquals is_career ; make_sprite_menu_item id = menu_career ; else ; " +
            item("menu_continue") +
            "endif ; " +
            "if ! InNetGame ; " +
            item("menu_level_select") +
            item("menu_cas") +
            "if ! IsTrue bootstrap_build ; " +
            item("menu_save_game") +
            "endif ; endif ; " +
            "if ! CD ; " +
            item("debug_menu") +
            "endif ; " +
            "if Skater : SetCustomRestart ; " +
            item("menu_save_game") +
            "endif ; " +
            item("menu_quit"),
    );
    const got = pause.evaluateMenu(script, "create_pause_menu", rules(), nameText);
    assert.deepEqual(shared(got.entries), ["continue", "change_level", "your_options", "leave_game"]);
    assert.deepEqual(got.unmapped.sort(), ["debug_menu", "menu_save_game"]);
    // (our items before the way out; YOUR OPTIONS where the source had its equivalent)
    const listed = pause.withOurItems(got.entries, new Set(["leave_game"]));
    assert.deepEqual(shared(listed), ["continue", "change_level", "your_options", "tools", "leave_game"]);
});

test("a made item under a test the rules can't answer fails; a kept test is carried; a live return ends the menu", () => {
    assert.throws(
        () =>
            pause.evaluateMenu(
                toks(`if Skater : SetCustomRestart ; ${item("menu_continue")}endif ;`),
                "create_pause_menu",
                rules(),
                nameText,
            ),
        /under a test it can't decide \(Skater\)/,
    );
    assert.throws(
        () =>
            pause.evaluateMenu(
                toks(`if ObjectExists ; return ; endif ; ${item("menu_continue")}`),
                "create_pause_menu",
                rules(),
                nameText,
            ),
        /a return under a test it can't decide/,
    );
    const kept = pause.evaluateMenu(toks(`if ! CD ; ${item("menu_continue")}endif ;`), "x", rules(), nameText);
    assert.deepEqual(shared(kept.entries), ["continue[! CD]"]);
    const ends = pause.evaluateMenu(
        toks(`${item("menu_continue")}if ! InNetGame ; return ; endif ; ${item("menu_quit")}`),
        "x",
        rules(),
        nameText,
    );
    assert.deepEqual(shared(ends.entries), ["continue"]);
    assert.throws(
        () => pause.evaluateMenu(toks(item("menu_unknown")), "x", rules(), nameText),
        /item menu_unknown isn't a shared item or a script's/,
    );
});

test("the lists as NeverScript: a kept test wraps its item's script; the level's own items made where their script runs", () => {
    const list: pause.LevelPause = {
        entries: [
            { shared: "continue", tests: [] },
            { shared: "change_level", tests: ["! CD"] },
            { own: { id: c("own_item"), idText: "own_item", text: "Own Item", target: c("OwnScript"), tests: [] } },
        ],
        endRun: null,
        unmapped: [],
    };
    NAMES.set(c("OwnScript"), "OwnScript");
    const ns = pause.levelPauseNs(list, "thps4_pause_", () => true, nameText);
    assert.match(ns, /script thps4_pause_change_level \{\n {4}if ! CD \{\n {8}ported_pause_change_level\n {4}\}\n\}/);
    assert.match(ns, /ported_level_pause_item text="OWN ITEM" id=own_item target=OwnScript/);
    assert.match(
        ns,
        /script ported_level_pause_list \{\n {4}return items=\[ported_pause_continue thps4_pause_change_level thps4_pause_own_item\]/,
    );
    assert.ok(!pause.levelPauseNs(list, "p_", () => false, nameText).includes("own_item"));
});

test("the free-skate mode is the source's mode_freeskate structure; a global's start value its first file's", () => {
    const src = Object.assign(Object.create(scriptPort.Source.prototype) as scriptPort.Source, {
        label: "gamemode.qb",
        names: NAMES,
        scripts: new Map(),
        globals: new Map<number, QbValue>([
            [
                c("mode_freeskate"),
                new Struct([
                    [new Name(c("is_freeskate")), 1],
                    [new Name(c("name")), new Name(c("freeskate"))],
                ]),
            ],
            [c("bootstrap_build"), 0],
        ]),
    });
    assert.deepEqual([...pause.freeSkateMode([src])], [[c("is_freeskate"), 1]]);
    assert.equal(pause.globalValueIn([src])(c("bootstrap_build")), 0);
});

test("(round T3INTRO3) SwitchToMenu of a level's list: LEVEL_SWITCH_TO_MENU with its flags; another menu or more flags left out", () => {
    const rewrite = pause.switchToMenuRewrite(
        new Map<number, readonly string[]>([
            [c("game_menu"), []],
            [c("end_run_menu"), ["end_run"]],
        ]),
    );
    const words = (t: scriptPort.Tok[] | null): string =>
        (t ?? []).map((k) => (k.t === 0x16 ? nameText(k.name()!) : ";")).join(" ");
    NAMES.set(c(pause.LEVEL_SWITCH_TO_MENU), pause.LEVEL_SWITCH_TO_MENU);
    NAMES.set(c("end_run"), "end_run");
    assert.equal(words(rewrite(toks("SwitchToMenu menu = end_run_menu ;"))), `${pause.LEVEL_SWITCH_TO_MENU} end_run ;`);
    assert.equal(words(rewrite(toks("SwitchToMenu menu = game_menu ;"))), `${pause.LEVEL_SWITCH_TO_MENU} ;`);
    assert.equal(rewrite(toks("SwitchToMenu menu = stats_menu ;")), null);
    assert.equal(rewrite(toks("SwitchToMenu menu = end_run_menu DontPauseWhenActive ;")), null);
});

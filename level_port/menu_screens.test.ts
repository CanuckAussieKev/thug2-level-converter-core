import assert from "node:assert/strict";
import { test } from "node:test";
import * as menus from "./menu_screens.ts";
import { checksum } from "./qb.ts";
import * as scriptPort from "./script_port.ts";

// (a script's tokens from words: `name`, `=`, `{` `}` `[` `]`, `;` a line end)
const NAMES = new Map<number, string>();
function toks(text: string): scriptPort.Tok[] {
    const out: scriptPort.Tok[] = [];
    const words: Record<string, number> = { ";": 0x01, "=": 0x07, "{": 0x03, "}": 0x04, "[": 0x05, "]": 0x06 };
    for (const word of text.match(/\S+/g) ?? []) {
        if (word in words) out.push(new scriptPort.Tok(words[word]!, Buffer.alloc(0), out.length));
        else {
            NAMES.set(checksum(word), word);
            out.push(scriptPort.nameTok(checksum(word), out.length));
        }
    }
    return out;
}
const MENU = "scripts\\game\\menu\\gamemenu.qb";
function defs(scripts: Record<string, [string, string]>): menus.MenuDefinitions {
    const files = new Map<number, string>();
    const bodies = new Map<number, readonly scriptPort.Tok[]>();
    for (const [name, [file, body]] of Object.entries(scripts)) {
        NAMES.set(checksum(name), name);
        files.set(checksum(name), file);
        bodies.set(checksum(name), toks(`${body} ;`));
    }
    return { files, bodies, names: NAMES };
}
const named = (set: Iterable<number>): string[] => [...set].map((n) => NAMES.get(n)!).sort();

const GAME = defs({
    create_pause_menu: [MENU, "make_new_menu ; create_panel_block ; restore_start_key_binding ; open_keyboard"],
    // a screen: a menu element
    make_new_menu: [MENU, "CreateScreenElement type = VMenu id = pause_vmenu ; fade_it"],
    // a helper: a panel (no menu, no focus)
    create_panel_block: [MENU, "CreateScreenElement type = TextBlockElement id = panel"],
    // the start key: pad buttons on the root give no screen; its handler is the pad's to run, not this script's
    restore_start_key_binding: [
        "scripts\\game\\skutils.qb",
        "SetScreenElementProps id = root_window event_handlers = [ { pad_start create_pause_menu } ]",
    ],
    // a screen: a focusable item (a focus handler); and its closer, which works on the element only screens make
    open_keyboard: [
        MENU,
        "CreateScreenElement id = kb_anchor event_handlers = [ { focus kb_focus } ] ; close_keyboard",
    ],
    close_keyboard: [MENU, "DestroyScreenElement id = kb_anchor"],
    // a helper: a fade a screen runs (runs no screen)
    fade_it: [MENU, "DoScreenElementMorph id = panel alpha = 0"],
    // outside the menu files: never part of the pause menu
    other_menu: ["scripts\\game\\goals.qb", "CreateScreenElement type = VMenu"],
});

test("pauseMenuScripts: what create_pause_menu reaches through the menu files", () => {
    assert.deepEqual(named(menus.pauseMenuScripts(GAME)), [
        "close_keyboard",
        "create_panel_block",
        "create_pause_menu",
        "fade_it",
        "make_new_menu",
        "open_keyboard",
    ]);
});

test("menuScreens: makes a menu, runs a screen, works on what only screens make", () => {
    const screens = menus.menuScreens(GAME);
    assert.deepEqual(named(screens.keys()), ["close_keyboard", "create_pause_menu", "make_new_menu", "open_keyboard"]);
    assert.equal(screens.get(checksum("make_new_menu")), "makes a menu");
    assert.equal(screens.get(checksum("open_keyboard")), "makes a menu");
    assert.match(screens.get(checksum("close_keyboard"))!, /^works on kb_anchor/);
    assert.match(screens.get(checksum("create_pause_menu"))!, /^runs /);
    assert.deepEqual(named(menus.menuHelpers(GAME)), ["create_panel_block", "fade_it"]);
});

test("a helper that works on an element a helper makes too stays a helper", () => {
    // (panel is made by create_panel_block, a helper: fade_it's morph of it makes fade_it no screen)
    assert.ok(menus.menuHelpers(GAME).has(checksum("fade_it")));
});

test("runNames: event handlers are not run", () => {
    const body = toks("SetScreenElementProps id = x event_handlers = [ { pad_choose chosen } ] ; after");
    assert.deepEqual(
        menus.runNames(body).map((n) => NAMES.get(n)),
        ["SetScreenElementProps", "x", "after"],
    );
});

test("ownHelperRenames: the helpers the source defines, under <id>_src_<name>", () => {
    const renames = menus.ownHelperRenames("thps4", GAME, (n) => n !== checksum("fade_it"));
    assert.deepEqual(renames, { create_panel_block: "thps4_src_create_panel_block" });
    assert.equal(menus.ownHelperName("thug1", "fadetoblack"), "thug1_src_fadetoblack");
});

test("menuScreens: an element a script outside the pause menu makes; an alias; an event's target", () => {
    const d = defs({
        create_pause_menu: [MENU, "close_chat ; poke_alias ; nudge_panel"],
        // works on the chat window, which only a screen outside the pause menu makes
        close_chat: [MENU, "DestroyScreenElement id = chat_vmenu"],
        make_chat: ["scripts\\engine\\menu\\chat.qb", "CreateScreenElement type = VMenu id = chat_vmenu"],
        // sends to an alias only a screen gives
        poke_alias: [MENU, "FireEvent type = unfocus target = sub_alias"],
        give_alias: [
            "scripts\\game\\goals.qb",
            "AssignAlias id = x alias = sub_alias ; CreateScreenElement type = VMenu",
        ],
        // a panel nobody's screen makes stays a helper
        nudge_panel: [MENU, "FireEvent type = pulse target = plain_panel"],
        make_panel: [MENU, "CreateScreenElement type = TextBlockElement id = plain_panel"],
    });
    const screens = menus.menuScreens(d);
    assert.match(screens.get(checksum("close_chat"))!, /^works on chat_vmenu/);
    assert.match(screens.get(checksum("poke_alias"))!, /^works on sub_alias/);
    assert.equal(screens.has(checksum("nudge_panel")), false);
    // only the pause menu's scripts are returned
    assert.equal(screens.has(checksum("make_chat")), false);
});

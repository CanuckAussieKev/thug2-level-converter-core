import assert from "node:assert/strict";
import { test } from "node:test";
import * as menus from "./menu_screens.ts";
import { checksum } from "./qb.ts";
import * as scriptPort from "./script_port.ts";

// (a script's tokens from words: `name`, `=`, `:` an object's command, `{` `}` `[` `]`, `;` a line end, `<name>` a
// parameter, `<...>` all of them)
const NAMES = new Map<number, string>();
function toks(text: string): scriptPort.Tok[] {
    const out: scriptPort.Tok[] = [];
    const words: Record<string, number> = {
        ";": 0x01,
        ":": 0x42,
        "=": 0x07,
        "{": 0x03,
        "}": 0x04,
        "[": 0x05,
        "]": 0x06,
    };
    for (const word of text.match(/\S+/g) ?? []) {
        if (word in words) out.push(new scriptPort.Tok(words[word]!, Buffer.alloc(0), out.length));
        else if (word === "<...>") out.push(new scriptPort.Tok(0x2c, Buffer.alloc(0), out.length));
        else if (/^<\w+>$/.test(word)) {
            // (a parameter: `<` then its name)
            out.push(new scriptPort.Tok(0x2d, Buffer.alloc(0), out.length));
            NAMES.set(checksum(word.slice(1, -1)), word.slice(1, -1));
            out.push(scriptPort.nameTok(checksum(word.slice(1, -1)), out.length));
        } else {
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

test("menuScreens: a script a screen installs as an event handler belongs to that screen (round FSMENUS3)", () => {
    const d = defs({
        create_pause_menu: [MENU, "make_items ; unfocus_it ; ring"],
        // a screen: it makes focusable items; their handlers come through a parameter (its default, a caller's value)
        add_item: [
            MENU,
            "{ focus_script = focus_it unfocus_script = unfocus_it } ; " +
                "CreateScreenElement id = <id> event_handlers = [ { focus <focus_script> } { unfocus <unfocus_script> } { pad_choose ring } ]",
        ],
        // hands its own parameter on, and all of them
        make_item: [MENU, "add_item pad_script = <pad_script> <...>"],
        make_items: [MENU, "make_item unfocus_script = unfocus_other ; add_item focus_script = focus_other"],
        focus_it: [MENU, "DoScreenElementMorph id = <id> scale = 1.1"],
        unfocus_it: [MENU, "DoScreenElementMorph id = <id> scale = 1"],
        unfocus_other: [MENU, "DoScreenElementMorph id = <id> scale = 1"],
        focus_other: [MENU, "DoScreenElementMorph id = <id> scale = 1.2"],
        ring: [MENU, "PlaySound menu_ring"],
        // runs a handler: no screen by that (running a handler opens no screen)
        play_ring: [MENU, "ring"],
        // a handler a helper installs (a speech box's pad button) stays a helper
        speech: [
            MENU,
            "CreateScreenElement type = TextBlockElement id = box event_handlers = [ { pad_choose close_box } ]",
        ],
        close_box: [MENU, "DestroyScreenElement id = box"],
    });
    const menuSet = new Set([...d.bodies.keys()]);
    const screens = menus.menuScreens(d, menuSet);
    for (const n of ["focus_it", "unfocus_it", "focus_other"])
        assert.match(screens.get(checksum(n)) ?? "", /^a handler add_item installs/, n);
    // (through make_item, which hands its parameters on to add_item)
    assert.match(screens.get(checksum("unfocus_other")) ?? "", /^a handler make_item installs/);
    // (round FSMENUS3b) a handler that only plays a sound works on no element: it stays a helper
    assert.equal(screens.has(checksum("ring")), false);
    assert.equal(screens.has(checksum("play_ring")), false);
    assert.equal(screens.has(checksum("close_box")), false);
    const installs = menus.installedHandlers(d);
    assert.deepEqual(named(installs.get(checksum("add_item"))!), ["focus_it", "focus_other", "ring", "unfocus_it"]);
    assert.deepEqual(named(installs.get(checksum("make_item"))!), ["unfocus_other"]);
});

test("worksOnOwnElement: what works on the element whose event it handles (round FSMENUS3b)", () => {
    const d = defs({
        // changes its own object (a member function with no object before it)
        pulse: [MENU, "DoMorph scale = 0.9 ; DoMorph scale = 1"],
        tag_it: [MENU, "SetTags arrow_id = <arrow>"],
        // another object's member: not its own
        cam: [MENU, "menu_cam : DoMorph scale = 1"],
        // hands its element on, or one within it
        hilite: [MENU, "GetTags ; SetScreenElementProps id = { <id> child = 1 } rgba = <c>"],
        nested: [MENU, "DoScreenElementMorph id = { current_menu child = { <id> child = bg } } alpha = 1"],
        // runs one that does: on the same object (inline), or its <id> with all its parameters
        toggled: [MENU, "ToggleRails ; pulse"],
        special_unfocus: [MENU, "hilite ; PauseMusic 1"],
        handed_on: [MENU, "nested <...>"],
        not_handed: [MENU, "nested"],
        // a sound, a read of the tags alone, a callback handed in, another element by name
        ring: [MENU, "StopSound beep ; PlaySound beep id = beep"],
        read_tags: [MENU, "GetTags ; ring"],
        pad_back: [MENU, "ring ; <callback> <...>"],
        other_el: [MENU, "SetScreenElementProps id = { menu_hud child = 3 } text = On"],
    });
    assert.deepEqual(named(menus.worksOnOwnElement(d)), [
        "handed_on",
        "hilite",
        "nested",
        "pulse",
        "special_unfocus",
        "tag_it",
        "toggled",
    ]);
});

test("sourceMenus: a menu, its openers on any path, never a script nothing runs or a dialog box (D-197)", () => {
    const game = defs({
        make_shop: [MENU, "CreateScreenElement type = VMenu id = shop"],
        create_dialog_box: [MENU, "CreateScreenElement type = VMenu id = dialog"],
        initial_menus: [MENU, "Something ; make_shop"],
        launch_shop: [MENU, "set_cam ; initial_menus"],
        set_cam: [MENU, "PlayCam"],
        Shop_Startup: [MENU, "Randomize ; launch_shop"],
        Tape_Got: [MENU, "PlaySound ; ask_movie"],
        ask_movie: [MENU, "create_dialog_box"],
        Trigger: [MENU, "Tape_Got ; set_cam"],
    });
    assert.deepEqual(named(menus.sourceMenus(game.bodies).keys()), ["initial_menus", "launch_shop", "make_shop"]);
});

test("sourceMenus: a name that is only a value runs nothing - no chain through a goal's kind, a default or a callback", () => {
    const game = defs({
        make_shop: [MENU, "CreateScreenElement type = VMenu id = shop"],
        load_shop: [MENU, "make_shop"],
        tricks: [MENU, "SetLights level = load_shop"], // (a default's value)
        add_goal: [MENU, "AddGoal { type = tricks } ; Add params = { exit = make_shop }"], // (a kind, a callback)
        goals: [MENU, "add_goal ; tricks"],
        opens: [MENU, "SpawnScript load_shop"], // (a script-running command's script is run)
        user: [MENU, "opens"],
        root: [MENU, "user ; goals"],
    });
    assert.deepEqual(named(menus.sourceMenus(game.bodies).keys()), ["load_shop", "make_shop", "opens", "user"]);
});

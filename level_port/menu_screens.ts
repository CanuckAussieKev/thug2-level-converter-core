// NOT ORIGINAL - (round FSMENUS2, port decision D-189) THUG2's pause menu as a ported level meets it: its screens and
// its helpers.
//
// The user, 2026-12-26 (D-189): every menu in free skate is THUG2's, unchanged; menu changes are only for the careers;
// everything else in a ported level - its content and its scripts - stays the source game's. THUG2's pause menu is the
// scripts its create_pause_menu reaches through the scripts THUG2 defines in its menu files (Data\pre qb_scripts.prx
// scripts\game\menu\ and scripts\engine\menu\ - pauseMenuScripts, round FSMENUS). A ported level's own scripts call
// some of those names too, and the two kinds of them are told apart by what THUG2's script does:
//   - a SCREEN (menuScreens) is what a player navigates - it makes a menu: a screen element of one of the engine's menu
//     types (VMenu, HMenu, VScrollingMenu, HScrollingMenu - the decomp's src/engine/ui/menu_reading.cpp,
//     scrolling_menu.cpp) or a focusable one (an element given a `focus` handler - the engine's focus event); or it
//     runs a screen; or it works on an element only screens make (the keyboard's destroy_onscreen_keyboard: the
//     keyboard's anchor); or a screen installs it as an event handler of its elements and it works on the element
//     whose event it handles (round FSMENUS3 / 3b: an item's focus / unfocus / pad scripts that highlight, change or
//     destroy the item belong to the screen that makes the item - installedHandlers, worksOnOwnElement; a handler that
//     only plays a sound or runs a callback stays a helper). Pad buttons alone (a speech box's accept, the start key)
//     make no screen. A screen stays
//     THUG2's under its own name whoever calls it (D-189: the levels' calls of THUG2's options, keyboard, confirm
//     dialogs open THUG2's screens);
//   - a HELPER (menuHelpers) is every other script of the pause menu - a panel, a speech box's close, a fade, a sound,
//     the rain's pause: the level's content calls it, and the level's call is the source game's own definition under
//     its own name `<id>_src_<name>` (ownHelperName - the name the content pipeline's source layers give the source's
//     scripts), while THUG2's pause menu keeps calling THUG2's under THUG2's name. A converter renames its levels'
//     calls (ownHelperRenames, given to the script port's Translator as renames); the content pipeline's level layer
//     brings the source's definition under that name and installs nothing over THUG2's.
// One rule over THUG2's data; no script is named.

import * as path from "node:path";
import * as prx from "./prx.ts";
import { checksum } from "./qb.ts";
import { argsOf, EOL, RANDOMS, SCRIPT_COMMANDS, Source, scriptArgument, statements, type Tok } from "./script_port.ts";

// A game's scripts as the rule reads them: each script's body, the file defining it (the first file that does), the
// names its files spell.
export interface MenuDefinitions {
    readonly files: ReadonlyMap<number, string>;
    readonly bodies: ReadonlyMap<number, readonly Tok[]>;
    readonly names: ReadonlyMap<number, string>;
}

// THUG2's pause menu's builder, and its menu files (qb_scripts.prx entry names).
export const PAUSE_MENU_ROOT = "create_pause_menu";
export const MENU_FILES = /^scripts\\(?:game|engine)\\menu\\/i;
// The engine's menu element types (a screen element the pad moves through: src/engine/ui/menu_reading.cpp kVMenu,
// kHMenu, scrolling_menu.cpp kVScrollingMenu / kHScrollingMenu).
export const MENU_ELEMENT_TYPES: readonly string[] = ["VMenu", "HMenu", "VScrollingMenu", "HScrollingMenu"];

const KEY = 0x07; // (`name =`)
const OPEN = [0x03, 0x05]; // ({ [)
const CLOSE = [0x04, 0x06]; // (} ])
const MENU_TYPES = new Set(MENU_ELEMENT_TYPES.map(checksum));
const ELEMENT_MAKERS = new Set(["CreateScreenElement", "SetScreenElementProps"].map(checksum));
const CREATE = checksum("CreateScreenElement");
const TYPE = checksum("type");
const HANDLERS = checksum("event_handlers");
const FOCUS = checksum("focus");
const ID = checksum("id");

// Every name a body mentions but a key (`name = value`'s name is the parameter's).
export function mentions(body: readonly Tok[]): number[] {
    const out: number[] = [];
    body.forEach((t, k) => {
        if (t.t === 0x16 && body[k + 1]?.t !== KEY) out.push(t.name()!);
    });
    return out;
}

// The names a body runs: its mentions but the handlers it gives screen elements (`event_handlers=[...]` - the pad's to
// run, not this script's).
export function runNames(body: readonly Tok[]): number[] {
    const out: number[] = [];
    let depth = -1; // (inside an event_handlers value: its bracket depth)
    body.forEach((t, k) => {
        if (depth >= 0) {
            if (OPEN.includes(t.t)) depth += 1;
            else if (CLOSE.includes(t.t) && --depth === 0) depth = -1;
            return;
        }
        if (t.t !== 0x16) return;
        if (body[k + 1]?.t === KEY) {
            if (t.name() === HANDLERS) depth = 0;
            return;
        }
        out.push(t.name()!);
    });
    return out;
}

// Whether a statement makes a menu: a CreateScreenElement / SetScreenElementProps giving an element one of the menu
// types, or a `focus` handler (an entry `{focus <script> ...}` of its event_handlers).
export function makesMenu(st: readonly Tok[]): boolean {
    const head = st.find((t) => t.t === 0x16)?.name();
    if (head == null || !ELEMENT_MAKERS.has(head)) return false;
    for (let k = 0; k + 2 < st.length; k++) {
        const n = st[k]!.name();
        if (st[k + 1]!.t !== KEY) continue;
        if (n === TYPE && MENU_TYPES.has(st[k + 2]!.name() ?? -1)) return true;
        if (n !== HANDLERS) continue;
        let depth = 0;
        for (let j = k + 2; j < st.length; j++) {
            const t = st[j]!;
            if (OPEN.includes(t.t)) depth += 1;
            else if (CLOSE.includes(t.t)) {
                if (--depth <= 0) break;
            } else if (t.t === 0x16 && t.name() === FOCUS && st[j - 1]!.t === 0x03) return true;
        }
    }
    return false;
}

// The elements a body makes (CreateScreenElement's `id=<name>`, AssignAlias's `alias=<name>` - a name the element is
// known by) and those its other statements name (`id=<name>`, an event's `target=<name>`: works on, tests, destroys,
// sends to).
const ASSIGN_ALIAS = checksum("AssignAlias");
const ALIAS = checksum("alias");
const TARGET = checksum("target");
export function elementIds(body: readonly Tok[]): { made: Set<number>; named: Set<number> } {
    const made = new Set<number>();
    const named = new Set<number>();
    for (const st of statements(body)) {
        const head = st.find((t) => t.t === 0x16)?.name();
        for (let k = 0; k + 2 < st.length; k++) {
            const key = st[k]!.name();
            if (st[k + 1]!.t !== KEY || st[k + 2]!.t !== 0x16) continue;
            const x = st[k + 2]!.name()!;
            if ((key === ID && head === CREATE) || (key === ALIAS && head === ASSIGN_ALIAS)) made.add(x);
            else if (key === ID || key === TARGET) named.add(x);
        }
    }
    return { made, named };
}

// (round FSMENUS3) The event handlers a script installs on the screen elements it makes or changes - the scripts its
// CreateScreenElement / SetScreenElementProps give an `event_handlers=[{<event> <script> ...}]` entry. A handler is a
// script's name, or one of its parameters (`{focus <focus_script>}`), and then the script is what fills that parameter:
// the script's own default or assignment (`focus_script = main_theme_focus`), or a caller's argument
// (`theme_menu_add_item focus_script = main_theme_focus` - the handler is the callee's: its elements get it). A script
// handing its own parameter on (`q = <p>`) or all of them (`<...>`) to a script that installs it installs it too.
// Returns, per installing script, the scripts it installs as handlers.
const ALL_PARAMS = 0x2c; // (`<...>`)
const PARAM = 0x2d; // (`<name>`)
function handlerTokens(st: readonly Tok[]): { names: number[]; params: number[] } {
    const names: number[] = [];
    const params: number[] = [];
    const head = st.find((t) => t.t === 0x16)?.name();
    if (head == null || !ELEMENT_MAKERS.has(head)) return { names, params };
    const content = st.filter((t) => !EOL.includes(t.t));
    for (let k = 0; k + 2 < content.length; k++) {
        if (content[k]!.name() !== HANDLERS || content[k + 1]!.t !== KEY) continue;
        let depth = 0;
        for (let j = k + 2; j < content.length; j++) {
            const t = content[j]!;
            if (OPEN.includes(t.t)) {
                depth += 1;
                // (an entry: `{` the event, then its handler)
                if (t.t === 0x03 && content[j + 1]?.t === 0x16) {
                    const h = content[j + 2];
                    if (h?.t === 0x16 && content[j + 3]?.t !== KEY) names.push(h.name()!);
                    else if (h?.t === PARAM && content[j + 3]?.t === 0x16) params.push(content[j + 3]!.name()!);
                }
            } else if (CLOSE.includes(t.t) && --depth <= 0) break;
        }
    }
    return { names, params };
}
// A statement's called script (its first token, a name that is no key), or null (an assignment, the defaults).
function callee(st: readonly Tok[]): number | null {
    const content = st.filter((t) => !EOL.includes(t.t));
    return content[0]?.t === 0x16 && content[1]?.t !== KEY ? content[0].name() : null;
}
// A statement's `key = value` pairs at any depth (the value's first token).
function keyValues(st: readonly Tok[]): [number, Tok, Tok | undefined][] {
    const content = st.filter((t) => !EOL.includes(t.t));
    const out: [number, Tok, Tok | undefined][] = [];
    for (let k = 0; k + 2 < content.length; k++)
        if (content[k]!.t === 0x16 && content[k + 1]!.t === KEY)
            out.push([content[k]!.name()!, content[k + 2]!, content[k + 3]]);
    return out;
}
export function installedHandlers(d: MenuDefinitions): Map<number, Set<number>> {
    const all = [...d.bodies.keys()].sort((a, b) => a - b);
    const sts = new Map(all.map((n) => [n, statements(d.bodies.get(n)!)]));
    // (the parameters a script installs as handlers, closed over the scripts it hands them on to)
    const params = new Map<number, Set<number>>(all.map((n) => [n, new Set<number>()]));
    for (const n of all) for (const st of sts.get(n)!) for (const p of handlerTokens(st).params) params.get(n)!.add(p);
    for (let changed = true; changed; ) {
        changed = false;
        for (const n of all) {
            const own = params.get(n)!;
            for (const st of sts.get(n)!) {
                const r = callee(st);
                const theirs = r == null ? undefined : params.get(r);
                if (theirs === undefined || r === n || theirs.size === 0) continue;
                const add = (p: number): void => {
                    if (!own.has(p)) {
                        own.add(p);
                        changed = true;
                    }
                };
                if (st.some((t) => t.t === ALL_PARAMS)) theirs.forEach(add);
                for (const [q, v, next] of keyValues(st))
                    if (theirs.has(q) && v.t === PARAM && next?.t === 0x16) add(next.name()!);
            }
        }
    }
    const out = new Map<number, Set<number>>();
    const install = (by: number, h: number): void => {
        if (d.bodies.has(h)) out.set(by, (out.get(by) ?? new Set()).add(h));
    };
    for (const n of all)
        for (const st of sts.get(n)!) {
            for (const h of handlerTokens(st).names) install(n, h);
            const r = callee(st);
            const by = r != null && d.bodies.has(r) ? r : n;
            const filled = r != null && d.bodies.has(r) ? params.get(r)! : params.get(n)!;
            for (const [q, v] of keyValues(st)) if (filled.has(q) && v.t === 0x16) install(by, v.name()!);
        }
    return out;
}

// (round FSMENUS3b) The scripts that work on the element whose event they handle. The engine runs an element's event
// handler in the element's own script (src/engine/objects/entity.cpp change_traits installs the event_handlers on it,
// pass_event_to_script runs them there): the element is the script's object, and its id is one of its tags
// (Entity::change_serial puts `id`), which GetTags gives the script as `<id>` (THUG2's own handlers read it so:
// main_theme_unfocus, theme_item_focus). A script works on its element when it
//   - changes its own object: a statement running one of the element's member functions that change it
//     (ELEMENT_MEMBERS) with no object before it (`x:cmd` works on x);
//   - hands its element on: `id = <id>` / `target = <id>`, or one within it (`id = {<id> child = 0}`) - with its own
//     object's id (GetTags) that is its object too;
//   - runs a script that does: one working on its object (an inline call runs on the same object), or one working on
//     its `<id>` given all its parameters (`<...>`).
// A sound (PlaySound, StopSound), a read of the element's tags alone, or a callback handed in as a parameter works on no
// element.
// The member functions that change a screen element - facts about THUG2's engine: UiWidget::invoke_method_by_name
// (0x004A89B0, src/engine/ui/screen_element.cpp) handles SetProps, DoMorph, Die (and GetProps, which only reads); every
// object's member table (src/engine/objects/compositemgr.cpp object_member_functions) has SetTags, RemoveTags (and
// GetTags / GetSingleTag, which only read).
export const ELEMENT_MEMBERS: readonly string[] = ["SetProps", "DoMorph", "Die", "SetTags", "RemoveTags"];
// (if / else / endif / not / loops / break / return: the words before a statement's command)
const CONTROL_WORDS = new Set([...EOL, 0x47, 0x48, 0x49, 0x25, 0x26, 0x27, 0x28, 0x20, 0x21, 0x22, 0x29, 0x39]);
const CHANGES_ELEMENT = new Set(ELEMENT_MEMBERS.map(checksum));
const GET_TAGS = checksum("GetTags");
const ELEMENT_KEYS = new Set([ID, TARGET]);
// A statement's command: its first name after the control words (if / else / not / loops), unless it is a key, an
// object's (`x:cmd`), or a parameter's call.
function command(st: readonly Tok[]): number | null {
    const k = st.findIndex((t) => !CONTROL_WORDS.has(t.t));
    const t = st[k];
    if (t?.t !== 0x16) return null;
    const next = st.slice(k + 1).find((x) => !EOL.includes(x.t));
    return next?.t === KEY || next?.t === 0x42 ? null : t.name();
}
// Whether a statement names the script's `<id>` in an element key's value: the element (`id = <id>`) or one within it
// (`id = {<id> child = 0}`, `id = {current_menu child = {<id> child = bg}}`).
function handsOnId(st: readonly Tok[]): boolean {
    const content = st.filter((t) => !EOL.includes(t.t));
    for (let k = 0; k + 3 < content.length; k++) {
        if (content[k]!.t !== 0x16 || !ELEMENT_KEYS.has(content[k]!.name()!) || content[k + 1]!.t !== KEY) continue;
        let depth = 0;
        for (let j = k + 2; j + 1 < content.length; j++) {
            const t = content[j]!;
            if (t.t === PARAM && content[j + 1]!.name() === ID) return true;
            if (t.t === 0x03) depth += 1;
            else if (t.t === 0x04) depth -= 1;
            if (depth <= 0 && t.t !== PARAM) break;
        }
    }
    return false;
}
export function worksOnOwnElement(d: MenuDefinitions): Set<number> {
    const all = [...d.bodies.keys()].sort((a, b) => a - b);
    const sts = new Map(all.map((n) => [n, statements(d.bodies.get(n)!)]));
    const onObject = new Set<number>();
    const onId = new Set<number>();
    for (const n of all)
        for (const st of sts.get(n)!) {
            const c = command(st);
            if (c != null && CHANGES_ELEMENT.has(c)) onObject.add(n);
            if (handsOnId(st)) onId.add(n);
        }
    // (`<id>` from its own object's tags: the object)
    for (const n of onId) if (sts.get(n)!.some((st) => command(st) === GET_TAGS)) onObject.add(n);
    for (let changed = true; changed; ) {
        changed = false;
        for (const n of all)
            for (const st of sts.get(n)!) {
                const c = command(st);
                if (c == null || c === n || !d.bodies.has(c)) continue;
                if (onObject.has(c) && !onObject.has(n)) {
                    onObject.add(n);
                    changed = true;
                }
                if (onId.has(c) && !onId.has(n) && st.some((t) => t.t === ALL_PARAMS)) {
                    onId.add(n);
                    changed = true;
                }
            }
    }
    return new Set([...onObject, ...onId]);
}

// THUG2's pause menu and every screen it opens: the scripts its create_pause_menu reaches through the scripts THUG2
// defines in its menu files.
export function pauseMenuScripts(d: MenuDefinitions): Set<number> {
    const out = new Set<number>();
    const todo = [checksum(PAUSE_MENU_ROOT)];
    while (todo.length) {
        const n = todo.pop()!;
        if (out.has(n) || !d.bodies.has(n) || !MENU_FILES.test(d.files.get(n) ?? "")) continue;
        out.add(n);
        for (const m of mentions(d.bodies.get(n)!)) todo.push(m);
    }
    return out;
}

// The pause menu's screens (`menus`: pauseMenuScripts), each with why. A script of the game is a screen when it makes a
// menu, runs a screen of the menu files (a script MENU_FILES define - what it runs elsewhere, the skater's set-up, a
// goal's end, is no screen of its own), or works on an element only screens make (every script of the game that makes
// it - CreateScreenElement's id, AssignAlias's alias - a screen), or a screen installs it as an event handler of its
// elements and it works on the element whose event it handles (installedHandlers, worksOnOwnElement - round FSMENUS3b:
// a sound or a callback a screen installs stays a helper; such a handler's elements are a screen's, but a script
// running it is no screen by that).
// Closed over every script of the game; the pause menu's returned.
export function menuScreens(d: MenuDefinitions, menus: ReadonlySet<number> = pauseMenuScripts(d)): Map<number, string> {
    const why = new Map<number, string>();
    const text = (n: number): string => d.names.get(n) ?? `#${n.toString(16).padStart(8, "0")}`;
    const all = [...d.bodies.keys()].sort((a, b) => a - b);
    const inMenuFiles = (n: number): boolean => MENU_FILES.test(d.files.get(n) ?? "");
    for (const n of all) if (statements(d.bodies.get(n)!).some(makesMenu)) why.set(n, "makes a menu");
    const makers = new Map<number, number[]>();
    const named = new Map<number, Set<number>>();
    const runs = new Map<number, number[]>();
    for (const n of all) {
        const body = d.bodies.get(n)!;
        const e = elementIds(body);
        for (const x of e.made) makers.set(x, [...(makers.get(x) ?? []), n]);
        named.set(n, e.named);
        runs.set(n, runNames(body).filter(inMenuFiles));
    }
    // (round FSMENUS3 / 3b) a script a screen installs as an event handler of the elements it makes, working on the
    // element whose event it handles, belongs to that screen (`handler`): it is THUG2's with the screen, and the
    // elements it makes are a screen's; running it opens no screen of its own, so a script that runs it (an item's
    // highlight) isn't one by that
    const handler = new Map<number, string>();
    const isScreen = (n: number): boolean => why.has(n) || handler.has(n);
    const onlyScreens = (x: number): boolean => (makers.get(x) ?? [-1]).every(isScreen);
    const installs = installedHandlers(d);
    const onElement = worksOnOwnElement(d);
    for (let changed = true; changed; ) {
        changed = false;
        for (const n of all) {
            if (why.has(n)) continue;
            const ran = runs.get(n)!.find((m) => why.has(m));
            const el = ran === undefined ? [...named.get(n)!].find(onlyScreens) : undefined;
            if (ran !== undefined) why.set(n, `runs ${text(ran)}`);
            else if (el !== undefined) why.set(n, `works on ${text(el)}, which only screens make`);
            else continue;
            changed = true;
        }
        for (const [by, handlers] of installs) {
            if (!isScreen(by)) continue;
            for (const h of handlers)
                if (!isScreen(h) && onElement.has(h)) {
                    handler.set(h, `a handler ${text(by)} installs`);
                    changed = true;
                }
        }
    }
    for (const [n, reason] of handler) if (!why.has(n)) why.set(n, reason);
    return new Map([...why].filter(([n]) => menus.has(n)));
}

// The pause menu's helpers: its scripts that are no screen.
export function menuHelpers(d: MenuDefinitions, menus: ReadonlySet<number> = pauseMenuScripts(d)): Set<number> {
    const screens = menuScreens(d, menus);
    return new Set([...menus].filter((n) => !screens.has(n)));
}

// The name a level's call of a helper runs the source game's definition under (the content pipeline's source layers'
// name of a source script: `<id>_src_<name>`).
export const ownHelperName = (id: string, name: string): string => `${id}_src_${name}`;

// THUG2's scripts (Data\pre qb_scripts.prx under `thug2`, a THUG2 game folder), read once per folder.
const read = new Map<string, MenuDefinitions>();
export function thug2MenuDefinitions(thug2: string): MenuDefinitions {
    const known = read.get(thug2);
    if (known !== undefined) return known;
    const files = new Map<number, string>();
    const bodies = new Map<number, readonly Tok[]>();
    const names = new Map<number, string>();
    for (const [file, data] of prx.entries(path.join(thug2, "Data", "pre", "qb_scripts.prx"), (n) =>
        n.toLowerCase().endsWith(".qb"),
    )) {
        try {
            const s = new Source(data, file, true);
            for (const [k, v] of s.scripts)
                if (!bodies.has(k)) {
                    bodies.set(k, v);
                    files.set(k, file);
                }
            for (const [k, v] of s.names) if (!names.has(k)) names.set(k, v);
        } catch {
            // (a file whose scripts the reader can't take)
        }
    }
    const out = { files, bodies, names };
    read.set(thug2, out);
    return out;
}

// A converter's renames of its levels' calls (the script port's TranslatorOptions.renames): every helper of THUG2's
// pause menu (`thug2`: its scripts) that the source game defines (`sourceDefines`) -> ownHelperName.
export function ownHelperRenames(
    id: string,
    thug2: MenuDefinitions,
    sourceDefines: (name: number) => boolean,
): Record<string, string> {
    const out: Record<string, string> = {};
    for (const n of [...menuHelpers(thug2)].sort((a, b) => a - b)) {
        const text = thug2.names.get(n);
        // (a name THUG2's files don't spell has no text to rename by: its call stays THUG2's)
        if (!sourceDefines(n) || text === undefined) continue;
        out[text] = ownHelperName(id, text);
    }
    return out;
}

// A renames record (TranslatorOptions.renames) with more renames: a new record, its own symbol-keyed parts kept (a
// particle texture record's string pairs - particle_textures.ts PARTICLE_TEXTURE_RENAMES - are one).
export function addedRenames(
    base: Readonly<Record<string, string>> | null | undefined,
    more: Readonly<Record<string, string>>,
): Record<string, string> {
    const out: Record<string, string> = { ...(base ?? {}), ...more };
    for (const s of Object.getOwnPropertySymbols(base ?? {}))
        Object.defineProperty(out, s, Object.getOwnPropertyDescriptor(base!, s)!);
    return out;
}

// (round PORTGAP 6, port decision D-197 - the user, 2026-12-31: a source game's own menus stay out of free skate;
// careers keep theirs) The dialog boxes are no menus here: a message or a question the level's script waits on the
// answer of, shown by THUG2's own dialog box (THUG2 defines them all).
export const DIALOG_BOXES: ReadonlySet<number> = new Set(
    ["create_dialog_box", "create_snazzy_dialog_box", "create_error_box"].map(checksum),
);

// The scripts a body runs itself: the command of each of its statements, conditions and calls inside expressions, and
// the script a script-running command (SCRIPT_COMMANDS: SpawnScript, goto...) is given. A name that is only a value - a
// goal's kind (`type = Grind`), a default (`level = load_Default`), a screen's callback - is none.
const COMMANDS_BY_NAME = new Map([...SCRIPT_COMMANDS.keys()].map((c) => [checksum(c), c]));
const BEFORE_COMMAND = new Set([0x0e, 0x25, 0x26, 0x2e, 0x32, 0x33, 0x39, 0x42, 0x47, 0x48]); // (`(` if else jump or and not : if else)
export function ranScripts(body: readonly Tok[]): Set<number> {
    const out = new Set<number>();
    for (const st of statements(body)) {
        let depth = 0; // (inside a structure or an array: values)
        st.forEach((t, k) => {
            if (OPEN.includes(t.t)) depth += 1;
            else if (CLOSE.includes(t.t)) depth -= 1;
            if (t.t !== 0x16 || depth > 0 || st[k + 1]?.t === KEY || st[k + 1]?.t === 0x42) return;
            const before = st[k - 1];
            if (
                before !== undefined &&
                !EOL.includes(before.t) &&
                !BEFORE_COMMAND.has(before.t) &&
                !RANDOMS.includes(before.t)
            )
                return;
            const name = t.name()!;
            out.add(name);
            const command = COMMANDS_BY_NAME.get(name);
            if (command === undefined) return;
            const args = argsOf(st.slice(k + 1).filter((x) => !EOL.includes(x.t)));
            const at = scriptArgument(
                command,
                args.length,
                (i) => args[i]![0] === null,
                (i) => args[i]![1].name(),
            );
            const script = at < 0 ? null : args[at]![1].name();
            if (script !== null) out.add(script);
        });
    }
    return out;
}

// A source game's menus (`bodies`: its scripts), each with why: the scripts that make a menu, and every script that runs
// one of them on any path - its opener (the cameras, textures and locks an opener sets up are the menu's, and nothing
// would undo them without it: THUG1's launch_boardshop_menu, launch_pre_cas_menu). A script no script of the game
// mentions is started by the engine, a level's structure or a node: the level's own, never a menu (THUG1's
// cas_bedroom_Startup keeps all it does but the opener's call), unless it makes the menu itself.
export function sourceMenus(bodies: ReadonlyMap<number, readonly Tok[]>): Map<number, string> {
    const why = new Map<number, string>();
    const callers = new Map<number, Set<number>>();
    const mentioned = new Set<number>();
    for (const [n, body] of bodies) {
        for (const m of mentions(body)) if (m !== n) mentioned.add(m);
        for (const m of ranScripts(body)) {
            const by = callers.get(m) ?? new Set();
            by.add(n);
            callers.set(m, by);
        }
        if (!DIALOG_BOXES.has(n) && statements(body).some(makesMenu)) why.set(n, "makes a menu");
    }
    const todo = [...why.keys()];
    while (todo.length) {
        const n = todo.pop()!;
        for (const c of callers.get(n) ?? []) {
            if (why.has(c) || DIALOG_BOXES.has(c) || !mentioned.has(c)) continue;
            why.set(c, `runs #${n.toString(16).padStart(8, "0")}`);
            todo.push(c);
        }
    }
    return why;
}

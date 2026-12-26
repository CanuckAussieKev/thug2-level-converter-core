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
//     keyboard's anchor). Pad buttons alone (a speech box's accept, the start key) make no screen. A screen stays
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
import { Source, statements, type Tok } from "./script_port.ts";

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
// it - CreateScreenElement's id, AssignAlias's alias - a screen). Closed over every script of the game; the pause menu's
// returned.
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
    const onlyScreens = (x: number): boolean => (makers.get(x) ?? [-1]).every((m) => why.has(m));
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
    }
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

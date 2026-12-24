// NOT ORIGINAL - a ported level's own pause menu in free skate (round T3TUT2).
//
// A source game whose free-skate pause menu is its own - THPS3's RefreshGameMenu (round T3TUT3: every THPS3 level's;
// round T3TUT2 only the levels with a branch of their own: `if CareerLevelIs LevelNum_Tutorials` adds "Tutorials Menu"
// while a tutorial runs and takes Edit Tricks, Retry, End Run, Cheats and the debug items away), (round FSPAUSE) THPS4's
// and THUG1's gamemenu.qb create_pause_menu - has its list in the port: its converter reads it from the source's scripts
// (evaluateMenu: the one evaluation every converter's list goes through, its game's rules given as data - MenuRules) and
// writes, in the level's own .qb (loaded with the level, gone with it), a script of the name LEVEL_PAUSE_LIST that
// returns `items=[<script> ...]`: the scripts that make the items, in the source's order (levelPauseNs). The content
// pipeline's pause menu (menu_level/career_pause.ts) builds that list when the level has one, outside a ported career
// and a network game - the new front end draws it like every pause menu; a level without one keeps THUG2's free-skate
// pause menu.
//
// The items: the ones every ported pause list shares, by their name (pauseItemScript - the pipeline's ITEMS: continue,
// sound_options...), and the level's own, made by scripts the converter writes into the level's .qb that call
// LEVEL_PAUSE_ITEM text="..." id=<id> target=<script>: chosen, the pause menu closes and the level's script runs, as a
// source game's `kill_menu` item ran its target.

import { decodeLatin1 } from "../lib/text.ts";
import { checksum, type QbValue, Struct } from "./qb.ts";
import * as scriptPort from "./script_port.ts";

export const LEVEL_PAUSE_LIST = "ported_level_pause_list";
export const LEVEL_PAUSE_ITEM = "ported_level_pause_item";
// (round T3TUT3) The level's list at the end of a run, where the source game's free skate has one (THPS3's End Run ->
// Refresh_EndofRunMenu: Retry, Change Level, Edit Stats, Edit Tricks, Quit...): a script of this name in the level's .qb,
// written as LEVEL_PAUSE_LIST is; the pipeline's pause menu builds it once the run has been ended (the shared item
// level_end_run - the pause menu with no way back into the run, as THUG2's classic end of run).
export const LEVEL_END_RUN_LIST = "ported_level_end_run_list";
// (round T3INTRO2) A source script's own "show that menu" of a menu the port has a list for - THPS3's `SwitchToMenu
// menu=game_menu` (its pause menu, RefreshGameMenu's) and `menu=end_run_menu` (its end of a run's,
// Refresh_EndofRunMenu's): THPS3's SwitchToMenu (THPS3.exe 0x00421A40) makes the menu the root and opens the front end
// with the game paused (no DoNotPause / DontPauseWhenActive flag given). The port's: the pipeline's script of this name
// (career_pause.ts levelPauseScripts) - the game paused as Start pauses it (outside a network game), then the pause menu
// with the level's list, or with `end_run` its end-of-run list (the pause menu with no way back into the run). The new
// front end draws it; no original screen is shown.
export const LEVEL_SWITCH_TO_MENU = "ported_level_switch_to_menu";
// (round T3INTRO3) The rewrite of a source's `SwitchToMenu menu=<menu>` for the menus a level's lists are (`switched`:
// the menu's name -> LEVEL_SWITCH_TO_MENU's flags - THPS3's thps3_pause.ts SWITCHED_MENUS): LEVEL_SWITCH_TO_MENU with
// those flags. One rule for every script that shows them - the THPS3 converter's level and intro scripts, the
// pipeline's THPS3 level layer (gameflow.qb GameFlow_End's `SwitchToMenu menu=end_run_menu`, the end of a run). Null (left
// out, the convert report names it) for another menu or a statement with more than `menu=` (THPS3's DoNotPause /
// DontPauseWhenActive...: a network game's).
export function switchToMenuRewrite(
    switched: ReadonlyMap<number, readonly string[]>,
): (toks: readonly scriptPort.Tok[]) => scriptPort.Tok[] | null {
    return (toks) => {
        const words = toks.filter((t) => !scriptPort.EOL.includes(t.t));
        const at = words.findIndex((t, k) => t.t === 0x16 && t.name() === checksum("menu") && words[k + 1]?.t === 0x07);
        const menu = at < 0 ? undefined : words[at + 2];
        const flags = menu?.t === 0x16 ? switched.get(menu.name()!) : undefined;
        if (flags === undefined || words.length !== 4) return null;
        const i = toks[0]!.i;
        return [
            scriptPort.nameTok(checksum(LEVEL_SWITCH_TO_MENU), i),
            ...flags.map((f) => scriptPort.nameTok(checksum(f), i)),
            ...toks.filter((t) => scriptPort.EOL.includes(t.t)),
        ];
    };
}
// (round T3TUT3) The items of ours a level's list carries, as every free-skate pause menu has them (the
// career-menus-no-tools rule keeps tools out of careers only): YOUR OPTIONS (the shared hub, as the ported careers'
// lists carry it) and the tools (the pipeline's one gate for them - DEMOS, PHOTO MODE, RIDE BMX, DEBUG OPTIONS -, in the
// pause menu's own place for them). The converter puts them before the source's way out of the list (its End Run /
// Quit), as the careers' lists do, else at the end - (round FSPAUSE) one the list has already (a source item whose
// equivalent is YOUR OPTIONS: THUG1's Edit Skater/Tricks) stays where the source had it.
export const OUR_ITEMS: readonly string[] = ["your_options", "tools"];

// The script that makes one of the shared items (the pipeline's career_pause.ts ITEMS key).
export function pauseItemScript(item: string): string {
    return `ported_pause_${item}`;
}

// LEVEL_PAUSE_LIST's script as NeverScript: `items` the item scripts' names (`list`: the script's name - LEVEL_END_RUN_LIST
// for the end of a run's).
export function levelPauseListNs(items: readonly string[], list: string = LEVEL_PAUSE_LIST): string {
    return `script ${list} {\n    return items=[${items.join(" ")}]\n}\n`;
}

// --- the source's menu evaluated for free skate (round FSPAUSE: from the THPS3 converter's thps3_pause.ts - one
// evaluation for every game's list, each game's rules its data) --------------------------------------------------------

export interface LevelItem {
    id: number;
    idText: string;
    text: string;
    target: number;
    // the item's tests: NeverScript conditions, all to be true
    tests: string[];
}
export type Entry = { shared: string; tests: string[] } | { own: LevelItem };
export interface LevelPause {
    // the list, in order: a shared item's name or a level item's id
    entries: Entry[];
    // (round T3TUT3) the list at the end of a run (its End Run's), when the source's free skate has one
    endRun: Entry[] | null;
    // (round T3TUT3) the source's items not made (MenuRules.unmapped), by their ids' names
    unmapped: string[];
}

// A test of the source's menu in free skate: decided (true / false), kept (its NeverScript text: the items under it
// carry it), or not known (undefined) - the evaluation fails if an item that is made depends on it.
export type TestAnswer = boolean | string | undefined;

// A source game's menu script as data: what adds an item, what takes one away, which of its items are which, and how
// its tests are answered in free skate.
export interface MenuRules {
    source: string; // (the file, for the errors)
    // the id of the item a statement adds (undefined: it adds none) - THPS3's `AddLine parent=game_menu id=`, THPS4's /
    // THUG1's `make_sprite_menu_item id=` (itemOf)
    itemId(line: readonly scriptPort.Tok[]): number | undefined;
    // the id of the item a statement takes away (THPS3's DestroyElement id=), if any
    removedId?(line: readonly scriptPort.Tok[]): number | undefined;
    // the source's item ids and the pipeline's items of the same meaning (career_pause.ts ITEMS)
    shared: ReadonlyMap<number, string>;
    // the source's items the port has no system for in free skate, and why: not made (the convert report names them)
    unmapped: ReadonlyMap<number, string>;
    // an item that is neither: the level's own - its text and its target script (THPS3's AddLine with a target and
    // kill_menu) -, else null (an error: an item no rule maps)
    own?(line: readonly scriptPort.Tok[]): { text: string; target: number } | null;
    // a test (`if [not] <test> ...`: line[k] is the test's first token)
    test(line: readonly scriptPort.Tok[], k: number): TestAnswer;
}

export const statementsOf = (toks: readonly scriptPort.Tok[]): scriptPort.Tok[][] => {
    const out: scriptPort.Tok[][] = [];
    let line: scriptPort.Tok[] = [];
    for (const t of toks) {
        if (scriptPort.EOL.includes(t.t)) {
            if (line.length) out.push(line);
            line = [];
        } else line.push(t);
    }
    if (line.length) out.push(line);
    return out;
};

// `key = value` of a statement: the value token.
export function arg(line: readonly scriptPort.Tok[], key: string): scriptPort.Tok | undefined {
    for (let k = 1; k + 2 < line.length; k++) {
        if (line[k]?.name() === checksum(key) && line[k + 1]?.t === 0x07) return line[k + 2];
    }
    return undefined;
}
// A flag of a statement (`key` with no `=` either side).
export const hasFlag = (line: readonly scriptPort.Tok[], key: string): boolean =>
    line.some((t, k) => k > 0 && t.name() === checksum(key) && line[k + 1]?.t !== 0x07 && line[k - 1]?.t !== 0x07);
// A string token's text.
export const stringOf = (t: scriptPort.Tok | undefined): string | null =>
    t !== undefined && (t.t === 0x1b || t.t === 0x1c)
        ? decodeLatin1(t.p.subarray(0, t.p.indexOf(0) < 0 ? t.p.length : t.p.indexOf(0)))
        : null;
// The id of the item a statement adds: `<command> ... id=<id>` of one of `commands` (and `parent=<menu>` when `parent` is
// given).
export function itemOf(
    commands: ReadonlySet<number>,
    parent?: number,
): (line: readonly scriptPort.Tok[]) => number | undefined {
    return (line) => {
        const head = line[0]?.name();
        if (head === null || head === undefined || !commands.has(head)) return undefined;
        if (parent !== undefined && arg(line, "parent")?.name() !== parent) return undefined;
        return arg(line, "id")?.name() ?? undefined;
    };
}

// The answers every game's menu shares, from its own data: `decided` (a test's fixed answer in free skate), `CD` kept
// as the test it is (the debug items' - the game's debug_mode answers it), `GameModeEquals <field>` by the source's
// free-skate mode structure (freeSkateMode: that field 1), `IsTrue <global>` and `(<global> = <integer>)` by the
// global's start value (`globalValue`). Undefined: none of these.
export function commonTest(
    decided: ReadonlyMap<number, boolean>,
    mode: ReadonlyMap<number, number>,
    globalValue: (name: number) => unknown,
    source: string,
): (line: readonly scriptPort.Tok[], k: number) => TestAnswer {
    return (line, k) => {
        const head = line[k];
        const test = head?.name() ?? null;
        if (test !== null && decided.has(test)) return decided.get(test)!;
        if (test === checksum("CD")) return "CD";
        if (test === checksum("GameModeEquals")) {
            const field = line[k + 1]?.name();
            return field !== null && field !== undefined && (mode.get(field) ?? 0) === 1;
        }
        if (test === checksum("IsTrue") && line[k + 1]?.t === 0x16) {
            const value = globalValue(line[k + 1]!.name()!);
            if (typeof value !== "number")
                throw new Error(`${source}: IsTrue of a global with no number value (#${line[k + 1]!.name()!})`);
            return value !== 0;
        }
        // `(<global> = <integer>)`: 0x0E, the global, 0x07, the integer, 0x0F
        if (
            head?.t === 0x0e &&
            line[k + 1]?.t === 0x16 &&
            line[k + 2]?.t === 0x07 &&
            line[k + 3]?.t === 0x17 &&
            line[k + 4]?.t === 0x0f
        ) {
            const value = globalValue(line[k + 1]!.name()!);
            if (typeof value !== "number") return undefined;
            return value === line[k + 3]!.p.readInt32LE(0);
        }
        return undefined;
    };
}

// The source's free-skate game mode (its gamemode.qb `mode_freeskate` structure): its integer fields - is_freeskate=1,
// is_career=0... -, which GameModeEquals tests. Empty when the game has none.
export function freeSkateMode(sources: readonly scriptPort.Source[]): Map<number, number> {
    const out = new Map<number, number>();
    for (const s of sources) {
        const v: QbValue | undefined = s.globals.get(checksum("mode_freeskate"));
        if (!(v instanceof Struct)) continue;
        for (const [k, x] of v.entries) if (k !== null && typeof x === "number") out.set(k.value, x);
        break;
    }
    return out;
}

// A global's start value in the source's files (the first file defining it).
export function globalValueIn(sources: readonly scriptPort.Source[]): (name: number) => unknown {
    return (name) => {
        for (const s of sources) {
            const v = s.globals.get(name);
            if (v !== undefined) return v;
        }
        return undefined;
    };
}

// One of the source's menu scripts evaluated for free skate by its game's rules: its entries in order, and the ids of
// those not made (unmapped). `nameText` names the ids.
export function evaluateMenu(
    toks: readonly scriptPort.Tok[],
    script: string,
    rules: MenuRules,
    nameText: (name: number) => string,
): { entries: Entry[]; unmapped: string[] } {
    // each open `if`: this branch taken (undefined: undecided - a kept test, or one not known), the kept test's text,
    // in the else, known (false: a test the rules can't answer)
    // (dead: inside a branch not taken - neither side of it is)
    const stack: { taken: boolean | undefined; test: string | null; inElse: boolean; known: boolean; dead?: true }[] =
        [];
    const live = (): boolean => stack.every((s) => !s.dead && (s.taken === undefined || s.taken !== s.inElse));
    const unknown = (): string | null => {
        const s = stack.find((x) => !x.known);
        return s === undefined ? null : (s.test ?? "?");
    };
    const tests = (): string[] =>
        stack
            .filter((s) => s.known && s.taken === undefined && s.test !== null)
            .map((s) => (s.inElse ? `! ${s.test}` : s.test!));
    const entries: Entry[] = [];
    const ids: number[] = []; // (the entries' source ids, in step with `entries`)
    const unmapped = new Set<number>();
    const drop = (id: number | undefined): void => {
        const at = id === undefined ? -1 : ids.indexOf(id);
        if (at >= 0) {
            ids.splice(at, 1);
            entries.splice(at, 1);
        }
        if (id !== undefined) unmapped.delete(id);
    };
    const where = `${rules.source} ${script}`;
    for (const line of statementsOf(toks)) {
        const head = line[0]!;
        if (head.t === 0x25 || head.t === 0x47) {
            // (a test in a branch not taken isn't asked: nothing under it is made)
            if (!live()) {
                stack.push({ taken: false, test: null, inElse: false, known: true, dead: true });
                continue;
            }
            let k = 1;
            let not = false;
            if (line[k]?.t === 0x39) {
                not = true;
                k++;
            }
            const answer = rules.test(line, k);
            let taken: boolean | undefined;
            let text: string | null = null;
            let known = true;
            if (typeof answer === "boolean") taken = not ? !answer : answer;
            else if (typeof answer === "string") text = not ? `! ${answer}` : answer;
            else {
                known = false;
                text = nameText(line[k]?.name() ?? 0);
            }
            stack.push({ taken, test: text, inElse: false, known });
            continue;
        }
        if (head.t === 0x26 || head.t === 0x48) {
            stack[stack.length - 1]!.inElse = true;
            continue;
        }
        if (head.t === 0x28) {
            stack.pop();
            continue;
        }
        if (!live()) continue;
        // (a `return` the evaluation reaches ends the menu; under a test it can't decide, what follows can't be known)
        if (head.t === 0x29) {
            const not = unknown();
            if (not !== null) throw new Error(`${where}: a return under a test it can't decide (${not})`);
            if (stack.every((s) => s.taken !== undefined)) break;
            throw new Error(`${where}: a return under a kept test`);
        }
        const removed = rules.removedId?.(line);
        if (removed !== undefined) {
            drop(removed);
            continue;
        }
        const id = rules.itemId(line);
        if (id === undefined) continue;
        drop(id);
        if (rules.unmapped.has(id)) {
            unmapped.add(id);
            continue;
        }
        const not = unknown();
        if (not !== null) throw new Error(`${where}: item ${nameText(id)} under a test it can't decide (${not})`);
        const shared = rules.shared.get(id);
        if (shared !== undefined) {
            entries.push({ shared, tests: tests() });
            ids.push(id);
            continue;
        }
        const own = rules.own?.(line) ?? null;
        if (own === null) throw new Error(`${where}: item ${nameText(id)} isn't a shared item or a script's`);
        entries.push({ own: { id, idText: nameText(id), text: own.text, target: own.target, tests: tests() } });
        ids.push(id);
    }
    return { entries, unmapped: [...unmapped].map(nameText) };
}

// A list with our own items (OUR_ITEMS) before its way out (`waysOut`: the shared items that leave it - End Run, Quit),
// else at its end; one it has already stays where it is.
export function withOurItems(entries: readonly Entry[], waysOut: ReadonlySet<string>): Entry[] {
    const out = [...entries];
    const at = out.findIndex((e) => "shared" in e && waysOut.has(e.shared));
    const has = new Set(out.flatMap((e) => ("shared" in e ? [e.shared] : [])));
    const ours = OUR_ITEMS.filter((shared) => !has.has(shared)).map((shared) => ({ shared, tests: [] }));
    out.splice(at < 0 ? out.length : at, 0, ...ours);
    return out;
}

// The level's own items' scripts and the lists (NeverScript, for the level's .qb). `prefix` names the scripts of the
// items with tests and of the level's own (`<prefix><item>`); `runs`: whether a target script is there (brought along) -
// an item whose script isn't is not made; `itemText`: an own item's text as the menu shows it.
export function levelPauseNs(
    pause: LevelPause,
    prefix: string,
    runs: (script: number) => boolean,
    nameText: (n: number) => string,
    itemText: (text: string) => string = (t) => t.toUpperCase(),
): string {
    const scripts: string[] = [];
    const made = new Set<string>();
    const quote = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    const wrap = (body: string, tests: readonly string[]): string => {
        let text = body;
        for (const test of [...tests].reverse()) text = `if ${test} {\n${indent(text)}\n}`;
        return text;
    };
    const define = (name: string, body: string): void => {
        if (made.has(name)) return;
        made.add(name);
        scripts.push(`script ${name} {\n${indent(body)}\n}`);
    };
    const itemsOf = (entries: readonly Entry[]): string[] => {
        const items: string[] = [];
        for (const entry of entries) {
            if ("shared" in entry) {
                const script = pauseItemScript(entry.shared);
                if (!entry.tests.length) {
                    items.push(script);
                    continue;
                }
                const own = `${prefix}${entry.shared}`;
                define(own, wrap(script, entry.tests));
                items.push(own);
                continue;
            }
            const item = entry.own;
            if (!runs(item.target)) continue;
            const own = `${prefix}${item.idText}`;
            const add =
                `${LEVEL_PAUSE_ITEM} text=${quote(itemText(item.text))} id=${item.idText} ` +
                `target=${nameText(item.target)}`;
            define(own, wrap(add, item.tests));
            items.push(own);
        }
        return items;
    };
    const pauseItems = itemsOf(pause.entries);
    const endItems = pause.endRun === null ? null : itemsOf(pause.endRun);
    return (
        scripts.map((s) => `${s}\n`).join("") +
        levelPauseListNs(pauseItems) +
        (endItems === null ? "" : levelPauseListNs(endItems, LEVEL_END_RUN_LIST))
    );
}

const indent = (text: string): string =>
    text
        .split("\n")
        .map((l) => `    ${l}`)
        .join("\n");

// The level's own items' target scripts (the translator's roots: run by no object, as the source's menu ran them).
export function pauseRoots(pause: LevelPause | null): number[] {
    if (pause === null) return [];
    return [...pause.entries, ...(pause.endRun ?? [])].flatMap((e) => ("own" in e ? [e.own.target] : []));
}

// (round FSPAUSE) A game whose free-skate pause menu is one script of item commands (THPS4's and THUG1's gamemenu.qb
// create_pause_menu: make_sprite_menu_item id=...), as data: the file and script, the commands that add an item, its
// items (shared / unmapped), the tests decided for free skate, the shared items that leave the list.
export interface PauseMenuData {
    source: string;
    script: string;
    itemCommands: readonly string[];
    shared: ReadonlyMap<number, string>;
    unmapped: ReadonlyMap<number, string>;
    decided: ReadonlyMap<number, boolean>;
    waysOut: ReadonlySet<string>;
}

// Such a game's free-skate pause list for its level `base` (the game's level name - its load script load_<base>, which
// `LevelIs` tests), by commonTest's answers and `LevelIs`. Null: the game's file has no such script.
export function freeSkatePause(
    sources: readonly scriptPort.Source[],
    data: PauseMenuData,
    base: string,
    nameText: (name: number) => string,
): LevelPause | null {
    const file = sources.find((s) => s.label === data.source);
    const toks = file?.scripts.get(checksum(data.script));
    if (toks === undefined) return null;
    const common = commonTest(data.decided, freeSkateMode(sources), globalValueIn(sources), data.source);
    // (the ids by the source's own names, where the caller's names haven't them: the report names the items not made)
    const named = (n: number): string => {
        const text = nameText(n);
        if (!text.startsWith("#")) return text;
        for (const s of sources) {
            const own = s.names.get(n);
            if (own !== undefined) return own;
        }
        return text;
    };
    const load = checksum(`load_${base}`);
    const levelIs = checksum("LevelIs");
    const got = evaluateMenu(
        toks,
        data.script,
        {
            source: data.source,
            itemId: itemOf(new Set(data.itemCommands.map(checksum))),
            shared: data.shared,
            unmapped: data.unmapped,
            // (LevelIs <load script>: whether the ported level is that level of the game's)
            test: (line, k) => (line[k]?.name() === levelIs ? line[k + 1]?.name() === load : common(line, k)),
        },
        named,
    );
    return { entries: withOurItems(got.entries, data.waysOut), endRun: null, unmapped: got.unmapped };
}

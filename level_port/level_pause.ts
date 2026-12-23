// NOT ORIGINAL - a ported level's own pause menu in free skate (round T3TUT2).
//
// A source game whose pause menu changes in one of its levels - THPS3's RefreshGameMenu: `if CareerLevelIs
// LevelNum_Tutorials` adds "Tutorials Menu" while a tutorial runs and takes Edit Tricks, Retry, End Run, Cheats and the
// debug items away - has that level's list in the port: its converter reads it from the source's scripts and writes, in
// the level's own .qb (loaded with the level, gone with it), a script of the name LEVEL_PAUSE_LIST that returns
// `items=[<script> ...]`: the scripts that make the items, in the source's order. The content pipeline's pause menu
// (menu_level/career_pause.ts) builds that list when the level has one, outside a ported career and a network game -
// the new front end draws it like every pause menu; a level without one keeps THUG2's free-skate pause menu.
//
// The items: the ones every ported pause list shares, by their name (pauseItemScript - the pipeline's ITEMS: continue,
// sound_options...), and the level's own, made by scripts the converter writes into the level's .qb that call
// LEVEL_PAUSE_ITEM text="..." id=<id> target=<script>: chosen, the pause menu closes and the level's script runs, as a
// source game's `kill_menu` item ran its target.

export const LEVEL_PAUSE_LIST = "ported_level_pause_list";
export const LEVEL_PAUSE_ITEM = "ported_level_pause_item";

// The script that makes one of the shared items (the pipeline's career_pause.ts ITEMS key).
export function pauseItemScript(item: string): string {
    return `ported_pause_${item}`;
}

// LEVEL_PAUSE_LIST's script as NeverScript: `items` the item scripts' names.
export function levelPauseListNs(items: readonly string[]): string {
    return `script ${LEVEL_PAUSE_LIST} {\n    return items=[${items.join(" ")}]\n}\n`;
}

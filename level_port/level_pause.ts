// NOT ORIGINAL - a ported level's own pause menu in free skate (round T3TUT2).
//
// A source game whose free-skate pause menu is its own - THPS3's RefreshGameMenu (round T3TUT3: every THPS3 level's;
// round T3TUT2 only the levels with a branch of their own: `if CareerLevelIs LevelNum_Tutorials` adds "Tutorials Menu"
// while a tutorial runs and takes Edit Tricks, Retry, End Run, Cheats and the debug items away) - has its list in the
// port: its converter reads it from the source's scripts and writes, in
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
// (round T3TUT3) The level's list at the end of a run, where the source game's free skate has one (THPS3's End Run ->
// Refresh_EndofRunMenu: Retry, Change Level, Edit Stats, Edit Tricks, Quit...): a script of this name in the level's .qb,
// written as LEVEL_PAUSE_LIST is; the pipeline's pause menu builds it once the run has been ended (the shared item
// level_end_run - the pause menu with no way back into the run, as THUG2's classic end of run).
export const LEVEL_END_RUN_LIST = "ported_level_end_run_list";
// (round T3TUT3) The items of ours a level's list carries, as every free-skate pause menu has them (the
// career-menus-no-tools rule keeps tools out of careers only): YOUR OPTIONS (the shared hub, as the ported careers'
// lists carry it) and the tools (the pipeline's one gate for them - DEMOS, PHOTO MODE, RIDE BMX, DEBUG OPTIONS -, in the
// pause menu's own place for them). The converter puts them before the source's way out of the list (its End Run /
// Quit), as the careers' lists do, else at the end.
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

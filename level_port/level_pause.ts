// NOT ORIGINAL - a source script's own "show that menu" in the port (round T3INTRO2).
//
// (round FSMENUS, port decision D-189 - the user, 2026-12-26: all menus in free skate are THUG2's, unchanged; menu
// changes are only for the careers) A ported level has no pause list of its own in free skate any more: the source's
// free-skate pause and end-of-run lists (THPS3's RefreshGameMenu / Refresh_EndofRunMenu, THPS4's and THUG1's gamemenu.qb
// create_pause_menu - rounds T3TUT2, T3TUT3, FSPAUSE: evaluateMenu, freeSkatePause, the level's ported_level_pause_list,
// our items before its way out) are gone with the evaluation that made them. Outside a ported career the pause menu is
// THUG2's create_pause_menu as THUG2 builds it. What stays here is the one rewrite the careers use.

import { checksum } from "./qb.ts";
import * as scriptPort from "./script_port.ts";

// (round T3INTRO2) A source script's own "show that menu" of a menu the port shows - THPS3's `SwitchToMenu
// menu=game_menu` (its pause menu, RefreshGameMenu's) and `menu=end_run_menu` (its end of a run's,
// Refresh_EndofRunMenu's): THPS3's SwitchToMenu (THPS3.exe 0x00421A40) makes the menu the root and opens the front end
// with the game paused (no DoNotPause / DontPauseWhenActive flag given). The port's: the pipeline's script of this name
// (career_pause.ts levelPauseScripts) - the game paused as Start pauses it (outside a network game), then the pause menu
// (with `end_run` no way back into the run): in a ported career the career's list (its end-of-run list for `end_run`),
// (round FSMENUS) elsewhere THUG2's own pause menu - (round FSMENUS3) elsewhere nothing: outside a career the menu flow
// is THUG2's, whose own flow opens no menu there. The new front end draws it; no original screen is shown.
export const LEVEL_SWITCH_TO_MENU = "ported_level_switch_to_menu";
// (round T3INTRO3) The rewrite of a source's `SwitchToMenu menu=<menu>` for the menus the port shows (`switched`: the
// menu's name -> LEVEL_SWITCH_TO_MENU's flags - THPS3's thps3_pause.ts SWITCHED_MENUS): LEVEL_SWITCH_TO_MENU with those
// flags. One rule for every script that shows them - the THPS3 converter's level and intro scripts (free skate's and,
// round T1STATS, the career copy's: <level>_career.qb), the pipeline's THPS3 career and level layers (gameflow.qb
// GameFlow_End's `SwitchToMenu menu=end_run_menu`, the end of a run). Null (left out, the convert report names it) for
// another menu or a statement with more than `menu=` (THPS3's DoNotPause / DontPauseWhenActive...: a network game's).
// (round T1STATS) SwitchToMenu is THPS3's alone to rewrite - the other source games' engines give the same statement no
// menu: THPS4's SwitchToMenu (THPS4.exe 0x00543FD0, its CFunction table entry 0x005AC958) only answers true - its
// gameflow.qb / game.qb / records.qb / optionsmenu.qb calls show nothing in THPS4, and a statement left out does the same
// in the port; THUG1's engine has no such command (THUG.exe names none) - THUG1's skutils.qb defines a script of the
// name that only prints "SwitchToMenu", which its career runs as its own definition (thug1_src_SwitchToMenu).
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

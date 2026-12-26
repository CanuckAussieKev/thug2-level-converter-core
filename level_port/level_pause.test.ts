import assert from "node:assert/strict";
import { test } from "node:test";
import * as pause from "./level_pause.ts";
import { checksum } from "./qb.ts";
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

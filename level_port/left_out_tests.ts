// NOT ORIGINAL - (round DROPROWS) the negated tests of something a translation left out: `if NOT <command>` whose
// command the port leaves out (script_port's LEFT_OUT, a converter's own list or prefix, a node it didn't convert...).
// The translator can't ask such a command, so it decides the condition false - the source's answer only where the
// source's command would have answered true; a test of state (THPS3's IntroScriptFinished, THPS4's RunningReplay,
// THUG1's GoalManager_GoalIsActive in free skate) answers otherwise, and the branch the source ran never runs (round
// T3TUT4: Start never paused). Each one is recorded here, so that every one can be ported (the command kept, an
// engine command) or justified: a converter's run writes them into its output folder (staging.ts finish:
// LEFT_OUT_TESTS_FILE), make_menu_level reads them with its own translations' (thug2-content-pipeline
// menu_level/left_out_tests_gate.ts) and fails on one that isn't justified.
//
// Recorded per (scope, part) as drop_audit.ts counts its drops: the converters' setDropScope scope (`thps4/sch`), the
// translator's auditPart ("free skate", "career"...); a later translation of the same scope and part replaces the
// earlier one (THUG1's translation to a fixed point records its last).

import * as fs from "node:fs";
import * as path from "node:path";
import { dropScope } from "./drop_audit.ts";

export interface LeftOutTest {
    scope: string; // (drop_audit's: "thps4/sch"; "" outside a converter's level)
    part: string; // (the translator's auditPart)
    script: string; // the script the condition is in
    command: string; // the test left out
    reason?: string; // (round LEFTOUTNX) why the command was left out: the translator's last note before it
}

// The file in a converter's output folder that holds its translations' left-out tests (a JSON array of LeftOutTest).
export const LEFT_OUT_TESTS_FILE = "left_out_tests.json";

const recorded = new Map<string, LeftOutTest[]>(); // JSON [scope, part] -> its tests

// A translation's left-out tests under the current scope (or the one given) and its part - replacing what that scope
// and part recorded before.
export function recordLeftOutTests(
    part: string,
    tests: readonly Omit<LeftOutTest, "scope" | "part">[],
    at: string = dropScope(),
): void {
    // (kept when empty too: a scope translated with none replaces what an earlier convert wrote of it)
    recorded.set(
        JSON.stringify([at, part]),
        tests.map((t) => ({
            scope: at,
            part,
            script: t.script,
            command: t.command,
            ...(t.reason === undefined ? {} : { reason: t.reason }),
        })),
    );
}

// Everything recorded in this process, by scope, part, script and command.
export function leftOutTests(): LeftOutTest[] {
    return sortTests([...recorded.values()].flat());
}

export function clearLeftOutTests(): void {
    recorded.clear();
}

const testKey = (t: LeftOutTest): string => JSON.stringify([t.scope, t.part, t.script, t.command, t.reason ?? ""]);
function sortTests(tests: LeftOutTest[]): LeftOutTest[] {
    return tests.sort((a, b) => (testKey(a) < testKey(b) ? -1 : testKey(a) > testKey(b) ? 1 : 0));
}

// A converter's output folder's tests (none if it has no file).
export function readLeftOutTests(out: string): LeftOutTest[] {
    const file = path.join(out, LEFT_OUT_TESTS_FILE);
    if (!fs.existsSync(file)) return [];
    return JSON.parse(fs.readFileSync(file, "utf-8")) as LeftOutTest[];
}

// Writes this process's tests into a converter's output folder: those of the scopes converted now replace theirs, the
// other scopes' stay (a partial convert keeps the levels it didn't convert). Returns how many the file holds.
export function writeLeftOutTests(out: string): number {
    const now = leftOutTests();
    const scopes = new Set([...recorded.keys()].map((k) => (JSON.parse(k) as [string, string])[0]));
    const kept = readLeftOutTests(out).filter((t) => !scopes.has(t.scope));
    const all = sortTests([...kept, ...now]);
    fs.writeFileSync(path.join(out, LEFT_OUT_TESTS_FILE), `${JSON.stringify(all, null, 1)}\n`, "utf-8");
    return all.length;
}

export const leftOutTestText = (t: LeftOutTest): string =>
    `${t.scope || "(no level)"} ${t.part}: ${t.script} - if NOT ${t.command} (${t.command} left out: decided false` +
    `${t.reason === undefined ? "" : ` - ${t.reason}`})`;

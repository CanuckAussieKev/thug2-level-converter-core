// THPS4 / THUG1 node arrays -> THUG2: keep what THUG2 understands without the other game's scripts and assets
// (restarts, rails, level geometry, KOTH crowns), drop the rest (peds, vehicles, game objects with the game's models,
// goal nodes, waypoints, particles, lights...), renumber the Links.
//
// The functions working on NeverScript text use JavaScript regexes for Python's: \w and \b are ASCII here, Unicode in
// Python - the same for this text, whose names are ASCII (qb.nameText writes others as #checksums).

import * as fs from "node:fs";
import * as path from "node:path";
import { getCloseMatches } from "../lib/difflib.ts";
import { intFromBytesLE, minBy, parseFloatStrict, sumOf } from "../lib/numbers.ts";
import { findall, type Match, search, sub } from "../lib/re.ts";
import { pack } from "../lib/struct.ts";
import { decodeLatin1 } from "../lib/text.ts";
import { FormatError } from "./binio.ts";
import * as qb from "./qb.ts";
import { checksum, Name, type QbFile, type QbValue, type Statement, Struct, Vector } from "./qb.ts";
import { type Element, encodeValue, globalArraySpan, replaceGlobalArray } from "./qb_write.ts";
import * as thug2Col from "./thug2_col.ts";
import { THUG2_TERRAIN_TABLE, THUG2_TERRAINS_WITHOUT_SOUNDS } from "./thug2_material.ts";
import { TABLE_MEMBERS } from "./thug2_members.ts";

export type Names = Map<number, string>;

export const KEEP_CLASSES: ReadonlySet<string> = new Set([
    "restart",
    "railnode",
    "levelgeometry",
    "levelobject",
    "genericnode",
]);
export const GENERIC_TYPES: ReadonlySet<string> = new Set(["crown"]); // GenericNode kept: KOTH crowns
// Keys and flags kept on a node; everything else (TriggerScript, models, ped / object settings...) goes. Round FIX: every
// key / flag THUG2's engine reads from these classes' nodes is kept as the source has it (THUGPRO's ports keep them too):
// - LightGroup: a level geometry / level object node's sector light group (ParseNodeArray 0x005A34E0,
//   src/game/commands/node_object_cfuncs.cpp set_up_level_geometry and the LevelObject branch - 0x7E4813A7);
// - Occluder: level geometry made an occluder, switched off for drawing and collision (set_up_level_geometry,
//   create_from_node - 0x4E549FE1);
// - LipOverride, DefaultLine, HangLeft, HangRight, NoClimbing: a rail node's flags (GrindRailHub::append_vertex
//   0x0057D090, src/engine/objects/rail_manager.cpp) - the lip angle override, the branch taken at a junction, the
//   side a skater may hang from, no hanging / shimmying at all.
export const KEEP_KEYS: ReadonlySet<string> = new Set([
    "position",
    "angles",
    "name",
    "class",
    "type",
    "restartname",
    "restart_types",
    "terraintype",
    "links",
    "cluster",
    "collisionmode",
    "lightgroup",
]);
export const KEEP_FLAGS: ReadonlySet<string> = new Set([
    "createdatstart",
    "trickobject",
    "absentinnetgames",
    "netenabled",
    "occluder",
    "lipoverride",
    "defaultline",
    "hangleft",
    "hangright",
    "noclimbing",
]);
const KEYS: ReadonlySet<number> = new Set([...KEEP_KEYS].map(checksum));
const FLAGS: ReadonlySet<number> = new Set([...KEEP_FLAGS].map(checksum));
const NET_ENABLED = checksum("NetEnabled");
const PERMANENT = checksum("Permanent");

export function classOf(node: Struct, names: ReadonlyMap<number, string>): string {
    const value = node.get("Class");
    return (value instanceof Name ? (names.get(value.value) ?? "") : "").toLowerCase();
}

export function typeOf(node: Struct, names: ReadonlyMap<number, string>): string {
    const value = node.get("Type");
    return (value instanceof Name ? (names.get(value.value) ?? "") : "").toLowerCase();
}

// Names with "kill" in them that don't kill the skater: the Kill command (removes objects), KillSpawnedScript,
// KillSkaterCamAnim (stops a camera animation - THPS4's skate shop's start point runs it: taken as a kill, it made the
// start point respawn the skater on itself forever), and THPS4's key bindings, kill radius / clusters, goal adding,
// arrows, cars, race checks.
export const NOT_KILLS = [
    "camanim",
    "killspawned",
    "key_binding",
    "radius",
    "cluster",
    "addgoal",
    "arrow",
    "cars",
    "checkfor",
];

export function isKillCall(text: string): boolean {
    // Whether a called name (lower case) is a kill of the skater (SK3_KillSkater, ALC_KillWater, xxx_Kill_Plane...).
    return text.includes("kill") && text !== "kill" && !NOT_KILLS.some((word) => text.includes(word));
}

// --- the kill a trigger script makes ----------------------------------------------------------------------------------
//
// A source game's trigger script followed to the skater kill it makes, as THUG2's command line: the script's statements
// walked in order, through its if / else (a `GotParam X` condition decided by what the caller passed; one asking the
// goal manager false - in free skate no goal is on; any other both ways, the first branch first) and into the scripts
// it calls - the level's and the game's global ones (THPS3 Tokyo's JS_KillSkater_Tok in js_scripts.qb, THUG1 NY's
// NY_LeavingMessage, THPS4 London's Lon_LeavingMessage, THAW Hollywood's HO_Killskater_TowerTeleport) - with their
// parameters (`<...>`, `<name>`). The kill keeps the source's own command (normal, water, pungee - THUG2's
// SK3_KillSkater / _Water / _Pungee -, or the skater's KillSkater member), the node it names, Bail, NoMessage, its
// messages and fade colour, and its death sound - a wrapper's own PlaySound and death panel message before the kill
// count as its DeathSound and message1-4 (THPS3's JS_KillSkater_Tok plays FallPungee and shows "WRONG WAY!"... before
// SK3_Killskater_Finish; THUGPRO's tok port has `SK3_KillSkater ... deathsound=FallPungee_11 message1="WRONG WAY!"...`).
// Round TPRULES (the user's decision 2026-12-08).

type KillHow = "normal" | "water" | "pungee" | "instant";
// (the source games' kill commands, lower case; THPS3's SK3_Killskater_Finish ends its own kills - a level wrapper
// calling it made its sound and message first)
const KILL_COMMANDS: ReadonlyMap<string, KillHow> = new Map([
    ["sk3_killskater", "normal"],
    ["sk3_killskater_water", "water"],
    ["sk3_killskater_pungee", "pungee"],
    ["sk3_killskater_finish", "normal"],
    ["killskater", "instant"],
]);
const THUG2_KILLS: Readonly<Record<KillHow, string>> = {
    normal: "SK3_KillSkater",
    water: "SK3_KillSkater_Water",
    pungee: "SK3_KillSkater_Pungee",
    instant: "KillSkater",
};
// (an `if` asking these is false in free skate: no goal is on - THUGPRO's kill reading, thugpro_kills.ts, asks the same)
const GOAL_CONDITIONS: ReadonlySet<string> = new Set([
    "goalmanager_goalisactive",
    "goalmanager_hasactivegoals",
    "goalmanager_getactivegoalid",
    "goalmanager_canstartgoal",
]);
// Work a kill zone's command can't carry: objects made or removed, the skater moved or sent somewhere, a goal won or
// lost. A script that does any of it besides killing (outside a goal's own `if GoalManager_GoalIsActive` branch) is
// ported as it is, not as a kill zone - THUG1 Florida's FL_Special_MissedCones: Kill prefix=G_SpecialCone, the skater
// killed, then Create the goal's cones again; FL_Special2_MissedCones: the skater killed and GoalManager_LoseGoal
// (round TPRULES).
const WORK: ReadonlySet<string> = new Set(["create", "kill", "shatter", "teleportskatertonode", "makeskatergoto"]);
// (a goal won, lost, edited... - not its questions: GoalManager_GoalIsActive, GoalManager_GetGoalParams)
const isWork = (t: string): boolean =>
    WORK.has(t) || (t.startsWith("goalmanager_") && !GOAL_CONDITIONS.has(t) && !t.startsWith("goalmanager_get"));
const K = {
    nodename: checksum("nodename"),
    node: checksum("node"),
    bail: checksum("Bail"),
    noMessage: checksum("NoMessage"),
    water: checksum("water"),
    deathSound: checksum("DeathSound"),
    messages: ["message1", "message2", "message3", "message4"].map(checksum),
    colour: ["r", "g", "b"].map(checksum),
    deathPanel: checksum("panel_message_death"),
};

// THUG2's sounds a kill may play by name: those always loaded - Data\sounds\Shared and \Skater, the folders THUG2's own
// kill scripts play from (FallWater, FallPungee_11, BailBodyPunch01_11, BailSlap01, BailBodyFall01). Set by a converter
// from its --thug2 folder (useThug2Sounds); none: kills keep no DeathSound.
let SOUNDS: Map<string, string> | null = null;

function caselessChild(dir: string, name: string): string | null {
    if (!fs.existsSync(dir)) return null;
    const found = fs.readdirSync(dir).find((e) => e.toLowerCase() === name.toLowerCase());
    return found === undefined ? null : path.join(dir, found);
}

export function useThug2Sounds(thug2: string | null): void {
    if (thug2 === null) {
        SOUNDS = null;
        return;
    }
    const sounds = new Map<string, string>();
    const data = caselessChild(thug2, "Data");
    const top = data === null ? null : caselessChild(data, "sounds");
    for (const folder of ["Shared", "Skater"]) {
        const dir = top === null ? null : caselessChild(top, folder);
        if (dir === null) continue;
        for (const file of fs.readdirSync(dir, { recursive: true }) as string[]) {
            const base = path.basename(file);
            if (base.toLowerCase().endsWith(".snd")) sounds.set(base.slice(0, -4).toLowerCase(), base.slice(0, -4));
        }
    }
    SOUNDS = sounds;
}

// (round GLOBALSFX3) The sounds the source game itself ships, by lower-case name: a kill plays the source's own sound
// where the source has one (as per the original), under the source's name - the converter loads it (and a name THUG2
// loads at start-up gets its clash-free name in the converter's sound_clash rename). Set by a converter; none: THUG2's.
let SOURCE_SOUNDS: ReadonlySet<string> | null = null;

export function useSourceSounds(names: Iterable<string> | null): void {
    SOURCE_SOUNDS = names === null ? null : new Set([...names].map((n) => n.toLowerCase()));
}

export function thug2Sound(name: string): string | null {
    // The sound a source game's sound name is: the source's own when it ships the file (useSourceSounds: the name as
    // it is), else the same name in THUG2, or THUG2's _11 one (THPS3's FallPungee is THUG2's FallPungee_11, as
    // THUGPRO's Tokyo has it); null when THUG2 has neither always loaded.
    if (SOURCE_SOUNDS?.has(name.toLowerCase())) return name;
    if (SOUNDS === null) return null;
    return SOUNDS.get(name.toLowerCase()) ?? SOUNDS.get(`${name.toLowerCase()}_11`) ?? null;
}

// The if / else / elseif / endif tokens: THUG2's and THAW's (0x47 / 0x48 / 0x27 / 0x28) and THPS3's (0x25 / 0x26).
const IF_TOKENS: ReadonlySet<number> = new Set([0x47, 0x25]);
const ELSE_TOKENS: ReadonlySet<number> = new Set([0x48, 0x26]);
const ELSEIF_TOKEN = 0x27;
const ENDIF_TOKEN = 0x28;

type Step = { line: Statement } | { cond: Statement; yes: Step[]; no: Step[] };

function logicalLines(lines: readonly Statement[]): Statement[] {
    // A script's statements with the ones a { } / [ ] goes on over joined (THAW's `Sk3_KillSkater {nodename=...` and
    // the message lines after it).
    const out: Statement[] = [];
    let current: Statement = [];
    let depth = 0;
    for (const line of lines) {
        for (const [t] of line) {
            if (t === 0x03 || t === 0x05) depth++;
            else if ((t === 0x04 || t === 0x06) && depth > 0) depth--;
        }
        current.push(...line);
        if (depth === 0) {
            out.push(current);
            current = [];
        }
    }
    if (current.length) out.push(current);
    return out;
}

function steps(lines: readonly Statement[]): Step[] {
    // A script's statements as a tree of its if / else branches.
    const root: Step[] = [];
    const open: { step: { cond: Statement; yes: Step[]; no: Step[] }; inElse: boolean; chained: boolean }[] = [];
    const into = (): Step[] => {
        const top = open.at(-1);
        return top === undefined ? root : top.inElse ? top.step.no : top.step.yes;
    };
    for (const line of logicalLines(lines)) {
        const head = line[0]?.[0];
        if (head !== undefined && IF_TOKENS.has(head)) {
            const step = { cond: line.slice(1), yes: [], no: [] };
            into().push(step);
            open.push({ step, inElse: false, chained: false });
        } else if (head !== undefined && ELSE_TOKENS.has(head) && open.length) {
            open.at(-1)!.inElse = true;
        } else if (head === ELSEIF_TOKEN && open.length) {
            open.at(-1)!.inElse = true;
            const step = { cond: line.slice(1), yes: [], no: [] };
            into().push(step);
            open.push({ step, inElse: false, chained: true });
        } else if (head === ENDIF_TOKEN && open.length) {
            while (open.length && open.at(-1)!.chained) open.pop();
            open.pop();
        } else into().push({ line });
    }
    return root;
}

interface CallArgs {
    values: Map<number, [number, Buffer]>; // key -> its value token
    flags: Set<number>;
}
const NO_ARGS: CallArgs = { values: new Map(), flags: new Set() };

function callArgs(line: Statement, from: number, caller: CallArgs): CallArgs {
    // The parameters a call passes (the statement's tokens from `from`): key=value, flags, `<...>` (all the caller's),
    // key=<name> (the caller's name); a { } around them counts as their own.
    const out: CallArgs = { values: new Map(), flags: new Set() };
    let i = from;
    while (i < line.length) {
        const [t, p] = line[i]!;
        if (t === 0x2c) {
            for (const [k, v] of caller.values) if (!out.values.has(k)) out.values.set(k, v);
            for (const f of caller.flags) out.flags.add(f);
        } else if (t === 0x16 && p.length === 4) {
            const key = intFromBytesLE(p);
            if (line[i + 1]?.[0] === 0x07) {
                const v = line[i + 2];
                if (v?.[0] === 0x2d && line[i + 3]?.[0] === 0x16) {
                    const passed = caller.values.get(intFromBytesLE(line[i + 3]![1]));
                    if (passed !== undefined) out.values.set(key, passed);
                    i += 4;
                    continue;
                }
                if (v !== undefined) out.values.set(key, [v[0], v[1]]);
                i += 3;
                continue;
            }
            out.flags.add(key);
        }
        i++;
    }
    return out;
}

interface KillContext {
    sound: string | null; // a PlaySound before the kill (its name)
    messages: string[] | null; // a death panel message's texts before the kill
    collecting: boolean; // (THPS3's LaunchPanelMessage: its random texts on the lines after it)
}

const CONDITIONAL = "conditional";
type Conditional = typeof CONDITIONAL;

interface FoundKill {
    how: KillHow;
    args: CallArgs;
    context: KillContext;
}

// (THPS3's messages start with a colour code, "&c1WRONG WAY!": THUG2's death panel has its own colour)
const messageText = (raw: Buffer): string => decodeLatin1(qb.rstripNul(raw)).replace(/^&c\d/, "");

export interface KillOptions {
    skipGoalOnly?: boolean; // false: an `if` asking the goal manager both ways too (as before v5.2.0)
    anyKillName?: boolean; // a call of anything with "kill" in its name no script defines is a kill (THPS4's)
}

class KillFinder {
    private readonly qbs: readonly Pick<QbFile, "scripts">[];
    private readonly names: ReadonlyMap<number, string>;
    private readonly options: KillOptions;
    private readonly trees = new Map<number, Step[]>();
    private readonly wrappers = new Map<number, boolean>();

    constructor(qbs: readonly Pick<QbFile, "scripts">[], names: ReadonlyMap<number, string>, options: KillOptions) {
        this.qbs = qbs;
        this.names = names;
        this.options = options;
    }

    private text(value: number): string {
        return (this.names.get(value) ?? "").toLowerCase();
    }

    private lines(script: number): Statement[] | undefined {
        for (const q of this.qbs) {
            const lines = q.scripts.get(script);
            if (lines !== undefined) return lines;
        }
        return undefined;
    }

    private tree(script: number): Step[] | undefined {
        let t = this.trees.get(script);
        if (t === undefined) {
            const lines = this.lines(script);
            if (lines === undefined) return undefined;
            t = steps(lines);
            this.trees.set(script, t);
        }
        return t;
    }

    // (a script calling a kill command itself: followed whatever its name - THUG1 NY's NY_LeavingMessage)
    private isWrapper(script: number): boolean {
        let w = this.wrappers.get(script);
        if (w === undefined) {
            w = (this.lines(script) ?? []).some((line) => {
                const head = callHead(line);
                if (head === null) return false;
                const t = this.text(head[0]);
                return KILL_COMMANDS.has(t) || (t.includes("killskater") && isKillCall(t));
            });
            this.wrappers.set(script, w);
        }
        return w;
    }

    // true / false: the branch runs or not; null: either
    private condition(cond: Statement, args: CallArgs): boolean | null {
        let i = 0;
        let negated = false;
        while (cond[i] !== undefined && (cond[i]![0] === 0x39 || cond[i]![0] === 0x0e)) {
            if (cond[i]![0] === 0x39) negated = !negated;
            i++;
        }
        const first = cond[i];
        // (`(<SpotID = Park>)`: the caller's parameter against a value - THPS4 Kona's Kofk_Exit_Area)
        if (
            first?.[0] === 0x2d &&
            cond[i + 1]?.[0] === 0x16 &&
            cond[i + 2]?.[0] === 0x07 &&
            cond[i + 3] !== undefined
        ) {
            const passed = args.values.get(intFromBytesLE(cond[i + 1]![1]));
            if (passed === undefined) return null;
            const [vt, vp] = cond[i + 3]!;
            return (passed[0] === vt && passed[1].equals(vp)) !== negated;
        }
        if (first?.[0] !== 0x16) return null;
        const t = this.text(intFromBytesLE(first[1]));
        let value: boolean | null = null;
        if (t === "gotparam" && cond[i + 1]?.[0] === 0x16) {
            const param = intFromBytesLE(cond[i + 1]![1]);
            value = args.flags.has(param) || args.values.has(param);
        } else if (GOAL_CONDITIONS.has(t) && this.options.skipGoalOnly !== false) value = false;
        return value === null ? null : value !== negated;
    }

    killOf(script: number, args: CallArgs, depth = 0): FoundKill | null {
        const k = this.follow(script, args, depth);
        return k === CONDITIONAL ? null : k;
    }

    private follow(script: number, args: CallArgs, depth: number): FoundKill | Conditional | null {
        const tree = this.tree(script);
        if (tree === undefined) return null;
        const k = this.walk(tree, args, { sound: null, messages: null, collecting: false }, script, depth);
        return k !== null && k !== CONDITIONAL && this.works(tree, args) ? CONDITIONAL : k;
    }

    // (WORK in the script, either branch that may run - not a goal's: `if GoalManager_GoalIsActive ... Kill ...`)
    private works(tree: readonly Step[], args: CallArgs): boolean {
        return tree.some((step) => {
            if ("cond" in step) {
                const runs = this.condition(step.cond, args);
                return (runs !== false && this.works(step.yes, args)) || (runs !== true && this.works(step.no, args));
            }
            const head = callHead(step.line);
            return head !== null && isWork(this.text(head[0]));
        });
    }

    // (CONDITIONAL: no kill zone, the script is ported as it is - it kills on one side of a condition not known here
    // and does something else on the other (THPS4 Zoo's Zoo_Tram_Script: `if InMultiplayerGame Sk3_Killskater ... else
    // TeleportSkaterToNode ...`), or does WORK besides killing)
    private walk(
        tree: readonly Step[],
        args: CallArgs,
        context: KillContext,
        self: number,
        depth: number,
    ): FoundKill | Conditional | null {
        for (const step of tree) {
            if ("cond" in step) {
                const runs = this.condition(step.cond, args);
                const then = runs === false ? null : this.walk(step.yes, args, { ...context }, self, depth);
                const otherwise = runs === true ? null : this.walk(step.no, args, { ...context }, self, depth);
                if (then === CONDITIONAL || otherwise === CONDITIONAL) return CONDITIONAL;
                if (runs === null && (then === null) !== (otherwise === null)) {
                    const quiet = then === null ? step.yes : step.no;
                    if (quiet.length) return CONDITIONAL;
                }
                const k = then ?? otherwise;
                if (k !== null) return k;
                context.collecting = false;
                continue;
            }
            const k = this.statement(step.line, args, context, self, depth);
            if (k !== null) return k;
        }
        return null;
    }

    private statement(
        line: Statement,
        args: CallArgs,
        context: KillContext,
        self: number,
        depth: number,
    ): FoundKill | Conditional | null {
        const head = callHead(line);
        if (head === null) {
            // (THPS3's random death texts, a line each after the LaunchPanelMessage)
            if (context.collecting) {
                const texts = line.filter(([t]) => t === 0x1b).map(([, p]) => messageText(p));
                context.messages = [...(context.messages ?? []), ...texts];
            }
            return null;
        }
        context.collecting = false;
        const [called, from] = head;
        const t = this.text(called);
        if (t === "playsound" && line[from]?.[0] === 0x16) {
            context.sound = this.names.get(intFromBytesLE(line[from]![1])) ?? null;
            return null;
        }
        if (
            (t === "launchpanelmessage" || t === "create_panel_message") &&
            line.some(([tt, p]) => tt === 0x16 && p.length === 4 && intFromBytesLE(p) === K.deathPanel)
        ) {
            context.messages = line.filter(([tt]) => tt === 0x1b).map(([, p]) => messageText(p));
            context.collecting = true;
            return null;
        }
        const how = KILL_COMMANDS.get(t);
        if (how !== undefined) return { how, args: callArgs(line, from, args), context };
        const defined = this.lines(called) !== undefined;
        if (defined && called !== self && depth < 4 && (isKillCall(t) || this.isWrapper(called))) {
            const k = this.follow(called, callArgs(line, from, args), depth + 1);
            if (k === null || k === CONDITIONAL) return k;
            // (a script named for water killing a normal way: water - Alcatraz's ALC_KillWater)
            const found = k.how === "normal" && t.includes("water") ? { ...k, how: "water" as const } : k;
            const merged: KillContext = {
                sound: found.context.sound ?? context.sound,
                messages: found.context.messages ?? context.messages,
                collecting: false,
            };
            return { ...found, context: merged };
        }
        if (!defined && isKillCall(t) && (t.includes("killskater") || this.options.anyKillName === true))
            return { how: t.includes("water") ? "water" : "normal", args: callArgs(line, from, args), context };
        return null;
    }
}

function callHead(line: Statement): [number, number] | null {
    // The name a statement calls and where its parameters start; `skater:` calls are the skater's (THP8's
    // Skater:KillSkater, THUGPRO's SJ_VertKillBox); another object's are none of a kill's.
    const [first, second, third] = line;
    if (first?.[0] !== 0x16 || first[1].length !== 4) return null;
    if (second?.[0] === 0x07) return null;
    if (second?.[0] === 0x42) {
        if (third?.[0] !== 0x16 || intFromBytesLE(first[1]) !== checksum("skater")) return null;
        return [intFromBytesLE(third[1]), 3];
    }
    return [intFromBytesLE(first[1]), 1];
}

function killText(
    found: FoundKill,
    targets: { has(value: number): boolean },
    names: ReadonlyMap<number, string>,
): string {
    // THUG2's command line for a kill: the command, the node it names (any node of the level - KillSkater's node= puts
    // the skater at a waypoint too: THUG1 San Jose's stands, TRW_teleport_seatsA), Bail, NoMessage, DeathSound, the
    // messages and the fade colour.
    const { args, context } = found;
    const how = found.how === "normal" && args.flags.has(K.water) ? "water" : found.how;
    const words = [THUG2_KILLS[how]];
    const target = args.values.get(K.nodename) ?? args.values.get(K.node);
    if (target?.[0] === 0x16 && targets.has(intFromBytesLE(target[1])))
        words.push(`${how === "instant" ? "node" : "nodename"}=${qb.nameText(intFromBytesLE(target[1]), names)}`);
    if (how === "instant") return words.join(" ");
    if (args.flags.has(K.bail)) words.push("Bail");
    if (args.flags.has(K.noMessage)) words.push("NoMessage");
    const given = args.values.get(K.deathSound);
    const soundName = given?.[0] === 0x16 ? (names.get(intFromBytesLE(given[1])) ?? null) : context.sound;
    const sound = soundName === null ? null : thug2Sound(soundName);
    if (sound !== null) words.push(`DeathSound=${sound}`);
    const quote = (s: string): string => `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
    let messages = K.messages.map((k) => {
        const v = args.values.get(k);
        return v?.[0] === 0x1b ? messageText(v[1]) : null;
    });
    if (messages.every((m) => m === null) && context.messages?.length) {
        const texts = context.messages;
        messages = K.messages.map((_, i) => texts[i % texts.length]!);
    }
    messages.forEach((m, i) => {
        if (m !== null) words.push(`message${i + 1}=${quote(m)}`);
    });
    ["r", "g", "b"].forEach((c, i) => {
        const v = args.values.get(K.colour[i]!);
        if (v?.[0] === 0x17) words.push(`${c}=${intFromBytesLE(v[1], true)}`);
    });
    return words.join(" ");
}

export function killScripts(
    nodeQ: QbFile,
    levelQ: QbFile | null,
    { skipGoalOnly = true }: { skipGoalOnly?: boolean } = {},
): Map<number, string> {
    // THPS4's trigger scripts that kill the skater (out of bounds, water): TriggerScript -> THUG2's command line for the
    // same kill (killText). A call of anything with "kill" in its name that no level script defines counts as a kill
    // (THPS4's own); a level script is followed (KillFinder) - Junkyard's Jnk_Kill_Shck_G / Jnk_Kill_DctWrk break wood
    // (ShatterAndDie, Kill name=...) and kill no skater, as in THPS4 and THUGPRO (round TPSCRIPTS). The node a kill names
    // is kept when it is a node of the level (nodeQ's NodeArray) - London's water kills name their own restarts
    // (Lon_SB_Water06Script: `SK3_KillSkater_Water bail nodename=TRG_RE_SBWaterKill01`), kept with their Bail (round
    // TPRULES: before, THPS4's kills kept no parameter and addKillRestarts chose another restart).
    const names: Names = new Map(levelQ ? levelQ.names : []);
    for (const [k, v] of nodeQ.names) names.set(k, v);
    const targets = new Set<number>();
    const array = typeof nodeQ.get === "function" ? nodeQ.get("NodeArray") : undefined;
    if (Array.isArray(array))
        for (const n of array) {
            const name = n instanceof Struct ? n.get("Name") : undefined;
            if (name instanceof Name) targets.add(name.value);
        }
    const finder = new KillFinder(levelQ ? [nodeQ, levelQ] : [nodeQ], names, { skipGoalOnly, anyKillName: true });
    const found = new Map<number, string>();
    for (const script of nodeQ.scripts.keys()) {
        const k = finder.killOf(script, NO_ARGS);
        if (k !== null) found.set(script, killText(k, targets, names));
    }
    return found;
}

export function killCommands(
    // (QbFile, or anything with its scripts: THAW's QbItems)
    scriptQbs: readonly Pick<QbFile, "scripts">[],
    targets: { has(value: number): boolean },
    names: ReadonlyMap<number, string>,
    { skipGoalOnly = true }: { skipGoalOnly?: boolean } = {},
): Map<number, string> {
    // THPS3's, THUG1's and THAW's trigger scripts that kill the skater: TriggerScript -> THUG2's command line for the
    // same kill (killText). A script counts when it reaches a kill command (KillFinder): its own SK3_Killskater /
    // Sk3_Killskater_Water..., a level's own xxx_KillSkater no script defines, or a script that does (NY_KillWater,
    // HI_Pool_Water, Tokyo's JS_KillSkater_Tok). `targets`: the nodes a kill may name (the level's). A kill that runs
    // only while a goal is on doesn't count (the goals aren't ported, and in free skate no goal is on: THAW's goal
    // boundaries - Downtown's Line03 - would kill the skater in free skate); skipGoalOnly=false counts them all, as
    // before v5.2.0. A wrapper's kill under `if NOT GotParam X` is no kill for a call passing X (THUG1 NY's DontKill).
    const finder = new KillFinder(scriptQbs, names, { skipGoalOnly });
    const found = new Map<number, string>();
    for (const q of scriptQbs) {
        for (const script of q.scripts.keys()) {
            if (found.has(script)) continue;
            const k = finder.killOf(script, NO_ARGS);
            if (k !== null) found.set(script, killText(k, targets, names));
        }
    }
    return found;
}

// Keys every node keeps for itself when the rest is shared (shareParts): what THUG2's own levels keep on the node
// (their ncomp_* hold the rest) - a node's identity, place and links. The level editor reads a node's fields through
// its includes and edits them as the node's own overrides (src/game/front/level_editor_fields.cpp), as on THUG2's own
// levels; tools/game/apply_layout.ts the same.
export const OWN_KEYS: ReadonlySet<number> = new Set(
    ["Pos", "Position", "Angles", "Name", "Links", "TriggerScript"].map(checksum),
);

export function shareParts(
    converted: readonly Struct[],
    prefix: string,
    shared: (node: Struct) => boolean = () => true,
): [Struct[], [string, Struct][]] {
    // expandIncludes undone: the parts nodes have in common (everything but OWN_KEYS) made global structures that the
    // nodes name - as THUG2's own levels have them (BE: `ncomp_RailNode_1 = {Class=RailNode Type=Concrete
    // CreatedAtStart TrickObject Cluster=... TerrainType=...}`, the rail nodes listing just Pos / Angles / Name, the
    // include, Links; THUGPRO's level compiler does it for every node kind too). THUG2's structure lookups follow the
    // include (Search / GetChecksum / ContainsFlag: src/game/script/struct.cpp IncludedStructure). One
    // `<prefix>_inc_<n>` per set of identical parts (the same tokens) that at least two nodes have; `shared` picks the
    // nodes that may take part. Every node's entries cost a script component (the CComponent pool, 86000 for
    // everything loaded): expanded node arrays bigger than THUG2's ran it dry while loading (THUG1 Hawaii / New
    // Jersey; THAW Kyoto). Returns [the nodes - the unshared ones the same objects -, the structures in order].
    const groups = new Map<string, [number, Struct]>();
    const sharedOf: (string | null)[] = [];
    for (const node of converted) {
        const parts = node.entries.filter(([k]) => k === null || !OWN_KEYS.has(k.value));
        let k: string | null = null;
        if (shared(node) && parts.length > 1) {
            const value = new Struct(parts);
            k = encodeValue(value).toString("hex");
            const group = groups.get(k);
            if (group) group[0] += 1;
            else groups.set(k, [1, value]);
        }
        sharedOf.push(k);
    }
    const made = new Map<string, Name>();
    const includes: [string, Struct][] = [];
    for (const [k, [count, value]] of groups) {
        if (count < 2) continue;
        const inc = `${prefix}_inc_${made.size}`;
        made.set(k, new Name(checksum(inc)));
        includes.push([inc, value]);
    }
    const linksKey = checksum("Links");
    const triggerKey = checksum("TriggerScript");
    const out = converted.map((node, i) => {
        const k = sharedOf[i]!;
        const include = k === null ? undefined : made.get(k);
        if (include === undefined) return node;
        const own = node.entries.filter(([key]) => key !== null && OWN_KEYS.has(key.value));
        const late = (e: qb.Entry): boolean => e[0]!.value === linksKey || e[0]!.value === triggerKey;
        return new Struct([...own.filter((e) => !late(e)), [null, include], ...own.filter(late)]);
    });
    return [out, includes];
}

// What shareNodeFields did to a level's .qb.
export interface Shared {
    data: Buffer;
    includes: number; // structures made
    nodes: number; // nodes naming one
}

export function shareNodeFields(data: Buffer, arrayName: string, prefix: string, file = "qb"): Shared {
    // A compiled level .qb (`data`, its scripts appended) with its node array's common parts shared (shareParts) - every
    // node kind: the include structures defined just before the array, the nodes that name one rewritten, every other
    // byte kept (the unshared nodes too). The converters' LAST step on a level's .qb, after every pass that reads nodes'
    // own fields (the text passes stripMissingTrickObjects, absentInNetGames / netRestarts, groundRestarts; the profile
    // fix, the THUGPRO register's node edits...): a field moved into an include would be invisible to them
    // (assertUnshared stops a text pass given shared nodes). A node array naming a global structure already is an
    // error: sharing runs once.
    const q = new qb.QbFile(data, file, true);
    const arrayKey = checksum(arrayName);
    const array = q.globals.find(([k, v]) => k.value === arrayKey && Array.isArray(v))?.[1];
    if (!Array.isArray(array)) throw new FormatError(`${file}: no node array ${arrayName}`);
    const structures = new Set(q.globals.filter(([, v]) => v instanceof Struct).map(([k]) => k.value));
    const list: Struct[] = [];
    for (const node of array) {
        if (!(node instanceof Struct)) throw new FormatError(`${file}: ${arrayName} has an element that isn't a node`);
        for (const [k, v] of node.entries) {
            if (k === null && v instanceof Name && structures.has(v.value)) {
                throw new FormatError(
                    `${file}: ${arrayName}'s nodes name shared structures already (${qb.nameText(v.value, q.names)}): ` +
                        "sharing runs once, last",
                );
            }
        }
        list.push(node);
    }
    const [out, includes] = shareParts(list, prefix);
    if (!includes.length) return { data, includes: 0, nodes: 0 };
    for (const [inc] of includes) {
        if (q.globals.some(([k]) => k.value === checksum(inc)))
            throw new FormatError(`${file}: ${inc} defined already`);
    }
    const elements: Element[] = out.map((n, i) => (n === list[i] ? { keep: i } : { value: n }));
    const newNames = new Map(includes.map(([inc]): [number, string] => [checksum(inc), inc]));
    const replaced = replaceGlobalArray(data, arrayKey, elements, newNames, true);
    // (the array's `name =`: its name token before the value; the bytes before it are the same in `replaced`)
    const span = globalArraySpan(data, arrayKey)!;
    let at = -1;
    for (const [offset, t, payload] of qb.tokens(data, true)) {
        if (offset >= span[0]) break;
        if (t === 0x16 && payload.readUInt32LE(0) === arrayKey >>> 0) at = offset;
    }
    if (at < 0) throw new FormatError(`${file}: ${arrayName}'s name not found`);
    const definitions = includes.flatMap(([inc, value]) => [
        Buffer.from([0x16]),
        pack("<I", checksum(inc) >>> 0),
        Buffer.from([0x07]),
        encodeValue(value),
        Buffer.from([0x01]),
    ]);
    const result = Buffer.concat([replaced.subarray(0, at), ...definitions, replaced.subarray(at)]);
    const differ = sharedDifferences(data, result, arrayName, file);
    if (differ.length)
        throw new FormatError(`${file}: sharing changed nodes' fields: ${differ.slice(0, 3).join("; ")}`);
    return { data: result, includes: includes.length, nodes: out.filter((n, i) => n !== list[i]).length };
}

// A node's fields as THUG2 resolves them, in a form to compare: its own (OWN_KEYS) entries in order, and the rest in
// order with every global structure it names put in place (what a structure lookup sees through the include).
export function resolvedFields(node: QbValue, globals: ReadonlyMap<number, QbValue>): string {
    if (!(node instanceof Struct)) return encodeValue(node).toString("hex");
    const [expanded] = expandIncludes([node], globals) as Struct[];
    const own = expanded!.entries.filter(([k]) => k !== null && OWN_KEYS.has(k.value));
    const rest = expanded!.entries.filter(([k]) => k === null || !OWN_KEYS.has(k.value));
    return `${encodeValue(new Struct(own)).toString("hex")}|${encodeValue(new Struct(rest)).toString("hex")}`;
}

export function sharedDifferences(before: Buffer, after: Buffer, arrayName: string, file = "qb"): string[] {
    // The structural check of sharing (shareNodeFields runs it on every level it writes): every node of `arrayName` in
    // `after` resolves to the same fields as the same node in `before` (resolvedFields), and every other global is
    // the same. Returns the differences (none: the same behaviour).
    const a = new qb.QbFile(before, file, true);
    const b = new qb.QbFile(after, file, true);
    const ga = new Map(a.globals.map(([k, v]): [number, QbValue] => [k.value, v]));
    const gb = new Map(b.globals.map(([k, v]): [number, QbValue] => [k.value, v]));
    const arrayKey = checksum(arrayName);
    const na = ga.get(arrayKey);
    const nb = gb.get(arrayKey);
    if (!Array.isArray(na) || !Array.isArray(nb)) return [`no node array ${arrayName}`];
    const out: string[] = [];
    if (na.length !== nb.length) out.push(`${na.length} nodes before, ${nb.length} after`);
    for (let i = 0; i < Math.min(na.length, nb.length); i++) {
        if (resolvedFields(na[i]!, ga) !== resolvedFields(nb[i]!, gb)) out.push(`node ${i}`);
    }
    for (const [k, v] of ga) {
        if (k === arrayKey) continue;
        const w = gb.get(k);
        if (w === undefined || encodeValue(v).toString("hex") !== encodeValue(w).toString("hex"))
            out.push(`global ${qb.nameText(k, a.names)}`);
    }
    return out;
}

export function shareNodeFieldsIn(file: string, arrayName: string, prefix: string): Shared {
    // shareNodeFields on the .qb file `file`, written back.
    const shared = shareNodeFields(fs.readFileSync(file), arrayName, prefix, path.basename(file));
    if (shared.includes) fs.writeFileSync(file, shared.data);
    return shared;
}

export function unshareNodeFields(data: Buffer, arrayName: string, file = "qb"): Buffer {
    // shareNodeFields undone for a reader of a converted level's nodes as text (make_menu_level's front end takes
    // the converted skate shop's rails, peds and triggers by their Class): the nodes that name a global structure get
    // its entries in its place (expandIncludes); every other byte kept (the structures stay defined).
    const q = new qb.QbFile(data, file, true);
    const arrayKey = checksum(arrayName);
    const array = q.globals.find(([k, v]) => k.value === arrayKey && Array.isArray(v))?.[1];
    if (!Array.isArray(array)) throw new FormatError(`${file}: no node array ${arrayName}`);
    const globals = new Map(q.globals.map(([k, v]): [number, QbValue] => [k.value, v]));
    const includes = (node: QbValue): boolean =>
        node instanceof Struct &&
        node.entries.some(([k, v]) => k === null && v instanceof Name && globals.get(v.value) instanceof Struct);
    const expanded = expandIncludes(array, globals);
    const elements: Element[] = expanded.map((n, i) => (includes(array[i]!) ? { value: n } : { keep: i }));
    return replaceGlobalArray(data, arrayKey, elements, new Map(), true);
}

export function assertUnshared(text: string, pass: string): void {
    // The passes reading nodes' own fields (NeverScript text) run before sharing (shareNodeFields): a node naming a
    // structure the text defines (`<level>_inc_<n>`) is an error here, not a field silently missed.
    const defined = new Set<string>();
    for (const m of text.matchAll(/^(#?\w+) = \{/gm)) defined.add(m[1]!);
    if (!defined.size) return;
    // (round PORTGAP) only the node array's lines: a node naming a structure is an include; a structure named alone on a
    // line elsewhere - a brought global's value, THAW's ped animation branch lists - is that global's, not a node's
    const array = /^#?\w+_NodeArray = \[$[\s\S]*?^\]/im.exec(text);
    for (const m of (array?.[0] ?? text).matchAll(/^[ \t]+(#?\w+)[ \t]*$/gm)) {
        if (defined.has(m[1]!)) {
            throw new FormatError(`${pass}: the nodes name ${m[1]}, shared already - the pass must run before sharing`);
        }
    }
}

export function expandIncludes(array: readonly QbValue[], globalsByChecksum: ReadonlyMap<number, QbValue>): QbValue[] {
    // THUG1's node arrays share their common parts: a node lists a global structure by name (ncomp_RailNode_574 =
    // {Class=RailNode Type=Metal ...}) - an unnamed Name entry naming a global structure, whose entries the node gets
    // (the script's AppendStructure). They are put in the nodes themselves here.
    const out: QbValue[] = [];
    for (let node of array) {
        if (node instanceof Struct) {
            const entries: qb.Entry[] = [];
            for (const [key, value] of node.entries) {
                const included = key === null && value instanceof Name ? globalsByChecksum.get(value.value) : undefined;
                if (included instanceof Struct) entries.push(...included.entries);
                else entries.push([key, value]);
            }
            node = new Struct(entries);
        }
        out.push(node);
    }
    return out;
}

const isInt = (v: QbValue): v is number => typeof v === "number" && Number.isInteger(v);
const asList = (v: QbValue): QbValue[] => {
    // (Python iterates the value: a list; anything else isn't iterable there)
    if (!Array.isArray(v)) throw new TypeError("Links is not a list");
    return v;
};

export function convertNodes(
    array: readonly QbValue[],
    names: Names,
    kills: { has(value: number): boolean } | null = null,
    extraKeys: readonly string[] = [],
    asIs: Iterable<Struct> = [],
    scripts: { has(value: number): boolean } = new Set<number>(),
    player1First = true,
    isStart?: (node: Struct) => boolean,
): [Struct[], Map<string, number>] {
    // kills: the kill scripts (a map or set of their checksums). extraKeys: more keys kept (THUG1's Pos). asIs: nodes
    // (the objects themselves - Python's id()s) already made THUG2's - kept whole, their Links renumbered (THPS3's game
    // objects, waypoints, peds). scripts: trigger scripts that are kept besides the kill scripts (THPS3's, brought along
    // by level_port/script_port.ts). player1First: false keeps the array's own order (the swap below left out -
    // thug2-thug1-level-converter/thug1_levels' TP-31: THUG2's net spawns go by the restarts' order).
    const killMap = kills ?? new Set<number>();
    const asIsSet = new Set<Struct>(asIs);
    const keepKeys = new Set([...KEYS, ...extraKeys.map(checksum)]);
    const kept: Struct[] = [];
    const indexMap = new Map<number, number>();
    array.forEach((node, i) => {
        if (!(node instanceof Struct)) return;
        if (asIsSet.has(node)) {
            indexMap.set(i, kept.length);
            kept.push(node);
            return;
        }
        const cls = classOf(node, names);
        if (!KEEP_CLASSES.has(cls)) return;
        if (cls === "genericnode" && !GENERIC_TYPES.has(typeOf(node, names))) return;
        indexMap.set(i, kept.length);
        kept.push(node);
    });
    const renumber = (value: QbValue): number[] =>
        asList(value)
            .filter((v): v is number => isInt(v) && indexMap.has(v))
            .map((v) => indexMap.get(v)!);
    const LINKS = checksum("Links");
    const TRIGGER = checksum("TriggerScript");
    const CLASS = checksum("Class");
    const out: Struct[] = [];
    const stats = new Map<string, number>();
    for (const node of kept) {
        const cls = classOf(node, names);
        stats.set(cls, (stats.get(cls) ?? 0) + 1);
        if (asIsSet.has(node)) {
            const entries: qb.Entry[] = [];
            for (let [key, value] of node.entries) {
                if (key !== null && key.value === LINKS) {
                    value = renumber(value);
                    if (!value.length) continue;
                }
                entries.push([key, value]);
            }
            out.push(new Struct(entries));
            continue;
        }
        const entries: qb.Entry[] = [];
        // (TP-64: the source game's Permanent flag stays on a node that is NetEnabled, as in THUGPRO's ports - on no other)
        const netEnabled = node.entries.some(([k, v]) => k === null && v instanceof Name && v.value === NET_ENABLED);
        for (let [key, value] of node.entries) {
            if (key === null) {
                if (value instanceof Name && (FLAGS.has(value.value) || (netEnabled && value.value === PERMANENT)))
                    entries.push([null, value]);
                continue;
            }
            if (
                key.value === TRIGGER &&
                value instanceof Name &&
                (killMap.has(value.value) || scripts.has(value.value))
            ) {
                entries.push([key, value]);
                continue;
            }
            if (!keepKeys.has(key.value)) continue;
            if (key.value === LINKS) {
                value = renumber(value);
                if (!value.length) continue;
            }
            if (key.value === CLASS && cls === "levelobject") {
                // (a movable object in THPS4, driven by its scripts: static geometry here)
                value = new Name(checksum("LevelGeometry"));
                if (!names.has(value.value)) names.set(value.value, "LevelGeometry");
            }
            entries.push([key, value]);
        }
        const fresh = new Struct(entries);
        if (cls === "restart" && fresh.get("restart_types") === undefined && fresh.get("Type") instanceof Name) {
            fresh.entries.push([new Name(checksum("restart_types")), [fresh.get("Type")!]]);
            if (!names.has(checksum("restart_types"))) names.set(checksum("restart_types"), "restart_types");
        }
        out.push(fresh);
    }
    // The skater starts at the first node of the array that is a player restart (as make_menu_level.ts's skate
    // shop): THPS4's Player1 restart is swapped with the first node, and the Links follow. `isStart`: the source game's
    // own start, where its rule isn't the first Type Player1 restart (THPS3's: by restart_types - thps3_levels startRestart).
    const player1 = checksum("Player1");
    const first = out.findIndex(
        isStart ??
            ((n) => {
                const type = n.get("Type");
                return type instanceof Name && type.value === player1 && classOf(n, names) === "restart";
            }),
    );
    if (player1First && first > 0) {
        [out[0], out[first]] = [out[first]!, out[0]!];
        const swap = new Map([
            [0, first],
            [first, 0],
        ]);
        for (const node of out) {
            node.entries = node.entries.map(([k, value]) => [
                k,
                k !== null && k.value === LINKS
                    ? asList(value).map((v) => (typeof v === "number" && swap.has(v) ? swap.get(v)! : v))
                    : value,
            ]);
        }
    }
    return [out, stats];
}

export function nodePosition(node: Struct): readonly number[] | null {
    let value = node.get("Pos");
    if (value === undefined) value = node.get("Position");
    return value instanceof Vector && value.kind === "vector" ? value.values : null;
}

const distance2 = (a: readonly number[], b: readonly number[]): number =>
    // (Python: sum((a[k] - b[k]) ** 2 for k in range(3)) - compensated sum; ** 2 vs * : docs/typescript.md)
    sumOf(
        [0, 1, 2].map((k) => {
            const d = a[k]! - b[k]!;
            return d * d;
        }),
    );

export function addKillRestarts(
    nodes: readonly Struct[],
    kills: ReadonlyMap<number, string>,
    names: ReadonlyMap<number, string>,
    linkSource: readonly QbValue[] = nodes,
): Map<number, string> {
    // A kill command without nodename= gets the restart the game would put the skater back at. THUG2's SK3_KillSkater
    // (game/misc/SK4_Scripts.qb SK3_Killskater_Finish3) calls the skater's KillSkater with no node, which takes the first
    // restart linked from the node whose script runs it (the script's node - game/rider/rider.cpp kKillSkater); the source
    // games' kill zones link theirs (THPS3 Tokyo's stands to TRG_Restart_SouthEnd, THUG1 San Diego's amphitheatre grass
    // to TRG_ReStart_AmpBoundary03), and THUGPRO's ports keep those links. So: the restart every trigger node running the
    // script links in `linkSource` (the node array as the source game has it, its Links indices into it - a converter
    // that drops the links of sector nodes passes its source array); when none links one (the game would leave the
    // skater dead, never put back - seen in THUG1 Hawaii's pool) or they link different ones, the restart nearest to the
    // first trigger node that runs it. A restart's own TriggerScript runs when the skater is put there: never a kill (it
    // would put the skater back on itself forever).
    // Round TPRULES: a kill naming a node the converted level hasn't loses the name (and is given one as above); one whose
    // converted trigger nodes all still link the restart the source's link gives keeps no nodename - KillSkater picks
    // the linked restart itself, as in the source game and THUGPRO's ports (THPS4 San Francisco's TnA_Shoreline01...);
    // written out only where the converter dropped the links (THPS3's sector nodes) or the nodes disagree.
    const triggerOf = (n: Struct): number | null => {
        const t = n.get("TriggerScript");
        return t instanceof Name ? t.value : null;
    };
    const filtered = new Map(
        [...kills].filter(([script]) => !nodes.some((n) => classOf(n, names) === "restart" && triggerOf(n) === script)),
    );
    const restarts: [readonly number[], Name][] = [];
    for (const n of nodes) {
        const position = nodePosition(n);
        const name = n.get("Name");
        if (classOf(n, names) === "restart" && position && name instanceof Name) restarts.push([position, name]);
    }
    const restartNames = new Set(restarts.map(([, n]) => n.value));
    const nodeNames = new Set<number>();
    for (const n of nodes) {
        const name = n.get("Name");
        if (name instanceof Name) nodeNames.add(name.value);
    }
    // (script -> the restart its trigger nodes link, null when they link none or disagree)
    const linkedIn = (array: readonly QbValue[]): Map<number, number | null> => {
        const linked = new Map<number, number | null>();
        for (const n of array) {
            if (!(n instanceof Struct)) continue;
            const script = triggerOf(n);
            if (script === null || !filtered.has(script)) continue;
            let pick: number | null = null;
            const links = n.get("Links");
            if (Array.isArray(links))
                for (const l of links) {
                    const m = array[Number(l)];
                    const name = m instanceof Struct ? m.get("Name") : undefined;
                    if (m instanceof Struct && classOf(m, names) === "restart" && name instanceof Name) {
                        pick = name.value;
                        break;
                    }
                }
            if (pick !== null && !restartNames.has(pick)) pick = null;
            linked.set(script, linked.has(script) && linked.get(script) !== pick ? null : pick);
        }
        return linked;
    };
    const linked = linkedIn(linkSource);
    const linkedHere = linkSource === nodes ? linked : linkedIn(nodes);
    const out = new Map(filtered);
    for (const [script, given] of filtered) {
        // (a node the converted level hasn't: not named)
        let command = given;
        const named = /\s(?:nodename|node)=(#?\w+)/.exec(command);
        if (named) {
            const text = named[1]!;
            if (nodeNames.has(nameValue(text))) continue;
            command = command.slice(0, named.index) + command.slice(named.index + named[0].length);
            out.set(script, command);
        }
        if (!restarts.length) continue;
        let restart: Name | null = null;
        const link = linked.get(script);
        if (link !== undefined && link !== null) {
            if (linkedHere.get(script) === link) continue; // (KillSkater's own choice: the restart its node links)
            restart = new Name(link);
        } else {
            let where: readonly number[] | null = null;
            for (const n of nodes) {
                if (triggerOf(n) === script && nodePosition(n)) {
                    where = nodePosition(n);
                    break;
                }
            }
            if (where === null) continue;
            const at = where;
            restart = minBy(restarts, (r) => distance2(r[0], at))[1];
        }
        const space = command.indexOf(" ");
        const head = space < 0 ? command : command.slice(0, space);
        const rest = space < 0 ? "" : ` ${command.slice(space + 1)}`;
        const key = head === "KillSkater" ? "node" : "nodename";
        out.set(script, `${head} ${key}=${qb.nameText(restart.value, names)}${rest}`);
    }
    return out;
}

export function killTriggerNames(nodes: readonly Struct[], kills: { has(value: number): boolean }): Set<number> {
    // The checksums of the kept nodes whose TriggerScript is a kill script: their collision keeps its trigger faces.
    const found = new Set<number>();
    for (const node of nodes) {
        const script = node.get("TriggerScript");
        const name = node.get("Name");
        if (script instanceof Name && kills.has(script.value) && name instanceof Name) found.add(name.value);
    }
    return found;
}

// The terrains whose sounds (rolling, landing, grinding) a ported level loads: load_level runs SetTerrainDefault, then
// the level's own LoadTerrain script - without it only TERRAIN_DEFAULT's sounds are loaded, and rolling over wood,
// metal, concrete... is silent. THUG2's own LA loads these.
export const TERRAINS = [
    "DEFAULT",
    "CONCSMOOTH",
    "CONCROUGH",
    "METALSMOOTH",
    "METALGRATING",
    "WOOD",
    "BRICK",
    "TILE",
    "ASPHALT",
    "GRAVEL",
    "SIDEWALK",
    "GRASS",
    "WATER",
    "PLEXIGLASS",
    "CHAINLINK",
    "GRINDWIRE",
    "GRINDCONC",
    "GRINDCHAINLINK",
    "GRINDMETAL",
    "GRINDWOOD",
    "GRINDELECTRICWIRE",
    "GRINDGLASSMONSTER",
    "GRINDBANYONTREE",
];

// A level's LoadTerrain: the terrains above and `used` (names, without TERRAIN_) - every terrain the level's collision
// faces and nodes use. THUG2 plays a terrain's sounds (rolling, landing, grinding) only where the level's LoadTerrain
// loaded them: a face of a terrain left out of it is silent to roll over, whatever the source game played there (THPS4's
// School: dirt, rough metal, shingles... - 1,200 faces). THUG2's own levels list the terrains they use the same way.
// Terrains without a sound table (THUG2_TERRAINS_WITHOUT_SOUNDS) have nothing to load.
export function loadTerrainNs(used: Iterable<string> = []): string {
    const all = [...TERRAINS];
    for (const t of used) if (!all.includes(t) && !THUG2_TERRAINS_WITHOUT_SOUNDS.includes(t)) all.push(t);
    return `script LoadTerrain {\n${all.map((t) => `    LoadTerrainSounds terrain=TERRAIN_${t} \n`).join("")}}`;
}

// The terrain names (THUG2_TERRAIN_TABLE) of a collision's faces' terrain indices; an index the table lacks is left out
// (the audit reports it).
export function terrainNames(indices: Iterable<number>): string[] {
    const found = new Set<string>();
    for (const i of indices) {
        const name = THUG2_TERRAIN_TABLE[i];
        if (name !== undefined) found.add(name);
    }
    return [...found];
}

// The terrain indices of every face of a collision file.
export function colTerrains(col: { objects: readonly { faces: readonly (readonly number[])[] }[] }): Set<number> {
    const found = new Set<number>();
    for (const o of col.objects) for (const f of o.faces) found.add(f[1]!);
    return found;
}

// The terrain names the nodes' TerrainType values give (the names that are THUG2's).
export function nodeTerrains(nodes: readonly Struct[]): string[] {
    const byChecksum = new Map<number, string>(THUG2_TERRAIN_TABLE.map((t) => [checksum(`TERRAIN_${t}`), t]));
    const found = new Set<string>();
    for (const node of nodes) {
        const value = node.get("TerrainType");
        const name = value instanceof Name ? byChecksum.get(value.value) : undefined;
        if (name !== undefined) found.add(name);
    }
    return [...found];
}

// The node array text with its LoadTerrain written again to also load `used` (terrain names): for a converter that
// knows the final collision (hand edits applied) after the node array's text is made.
export function withLoadTerrain(text: string, used: Iterable<string>): string {
    const block = /script LoadTerrain \{[^{}]*\}/;
    const found = block.exec(text);
    if (found === null) throw new FormatError("withLoadTerrain: the text has no LoadTerrain script");
    const loaded = [...found[0].matchAll(/LoadTerrainSounds terrain=TERRAIN_(\w+)/g)].map((m) => m[1]!);
    return text.replace(block, () => loadTerrainNs([...loaded, ...used]));
}

// THUG2's terrain types (scripts\game\terrain.qb): a node's TerrainType has to be one of them.
export const THUG2_TERRAINS = (
    "ASPHALT BRICK CARPET CHAINLINK CONCROUGH CONCSMOOTH CONVEYOR DEFAULT DIRT DIRTPACKED FIBERGLASS GENERIC1 GENERIC2 " +
    "GRASS GRASSDRIED GRAVEL GRINDBANYONTREE GRINDBRASSRAIL GRINDCABLE GRINDCATWALK GRINDCHAIN GRINDCHAINLINK " +
    "GRINDCONC GRINDELECTRICWIRE GRINDGLASSMONSTER GRINDMETAL GRINDNEONLIGHT GRINDPLASTIC GRINDPLASTICBARRIER GRINDROPE " +
    "GRINDROUNDMETALPOLE GRINDTANKTURRET GRINDTRAIN GRINDWIRE GRINDWOOD GRINDWOODLOG GRINDWOODRAILING ICE " +
    "METALCORRUGATED METALFENCE METALFUTURE METALGRATING METALROUGH METALSMOOTH METALTIN PLEXIGLASS ROCK SAND SIDEWALK " +
    "SNOW TILE WATER WETCONC WHEELS WOOD WOODFLIMSY WOODMASONITE WOODPIER WOODPLYWOOD WOODSHINGLE"
).split(" ");

export function fixTerrains(nodes: readonly Struct[], names: Names): number {
    // THUG2 looks a rail node's TerrainType up in its terrain table and reads through a null pointer when it's missing
    // or not one of THUG2_TERRAINS (THPS3 Rio: a rail without one; Tokyo: THPS3's own typo TERRAIN_MEATALSMOOTH -
    // both crashed the game loading the level). Missing on a rail: TERRAIN_METALSMOOTH; unknown on any node: THUG2's
    // nearest name (difflib), else TERRAIN_METALSMOOTH. Returns how many were changed.
    const key = checksum("TerrainType");
    if (!names.has(key)) names.set(key, "TerrainType");
    const known = new Map<number, string>();
    for (const t of THUG2_TERRAINS) known.set(checksum(`TERRAIN_${t}`), `TERRAIN_${t}`);

    const terrain = (text: string): Name => {
        const value = checksum(text);
        if (!names.has(value)) names.set(value, text);
        return new Name(value);
    };

    let count = 0;
    for (const node of nodes) {
        const value = node.get("TerrainType");
        if (value === undefined) {
            if (classOf(node, names) === "railnode") {
                node.entries.push([new Name(key), terrain("TERRAIN_METALSMOOTH")]);
                count += 1;
            }
            continue;
        }
        if (value instanceof Name && known.has(value.value)) continue;
        const text = value instanceof Name ? (names.get(value.value) ?? "").toUpperCase() : "";
        const close = text ? getCloseMatches(text, [...known.values()], 1, 0.8) : [];
        const replacement = terrain(close.length ? close[0]! : "TERRAIN_METALSMOOTH");
        node.entries = node.entries.map(([k, v]) => [k, k !== null && k.value === key ? replacement : v]);
        count += 1;
    }
    return count;
}

export function fixProfiles(nodes: readonly Struct[], names: Names, known: (value: number) => boolean): string[] {
    // A ped's `profile` has to name a structure THUG2 defines (scripts\profile_ped.qb, or the level's own globals):
    // ped_init_model runs `Obj_InitModelFromProfile struct=<profile>`, and with a name that isn't a structure its
    // GetStructure (0x004767C0) fails without writing, so 0x0042270C passes an uninitialised local on to 0x00488F40,
    // whose ExpandInto reads through it - the original crashes the same way (THPS3 Rio: THUGPRO's TRG_Ped_2084 with
    // THUGPRO's random_sk3_male_profile, TPN-THPS3-2). An unknown one: THUG2's random_female_profile for a woman
    // (Ped_F_From_Profile), else random_male_profile. Returns the changed nodes' names.
    const key = checksum("profile");
    const profile = (text: string): Name => {
        const value = checksum(text);
        if (!names.has(value)) names.set(value, text);
        return new Name(value);
    };
    const changed: string[] = [];
    for (const node of nodes) {
        const value = node.get("profile");
        if (!(value instanceof Name) || known(value.value)) continue;
        const replacement = profile(
            typeOf(node, names) === "ped_f_from_profile" ? "random_female_profile" : "random_male_profile",
        );
        node.entries = node.entries.map(([k, v]) => [k, k !== null && k.value === key ? replacement : v]);
        const nm = node.get("Name");
        changed.push(
            `${nm instanceof Name ? qb.nameText(nm.value, names) : "?"}: ${qb.nameText(value.value, names)} -> ` +
                qb.nameText(replacement.value, names),
        );
    }
    return changed;
}

export function nodeArrayNs(
    arrayName: string,
    nodes: readonly Struct[],
    names: Names,
    kills: ReadonlyMap<number, string> | null = null,
    scripts: Iterable<Uint8Array> = [],
): string {
    fixTerrains(nodes, names);
    const lines = [`${arrayName} = [`];
    for (const node of nodes) lines.push(`    ${qb.toNs(node, names, 1)}`);
    lines.push("]");
    // (the kill scripts written: those a node's TriggerScript names and - round TPCALLEES - those a script the level
    // brings names, compiled `scripts`: THP8's Z_Inschool_g_school_ghetto_ditch_waterScript calls the kill
    // Z_Inschool_Ditch_block, THPG's Z_Slums_Bldg_Int_Kill_Proxim Z_Slums_Bldg_Int_Kill. The translator takes every kill
    // as the level's (`provided`) and keeps the calls; a kill only a script called was defined nowhere)
    const used = new Set<number>();
    for (const node of nodes) {
        const script = node.get("TriggerScript");
        if (script instanceof Name) used.add(script.value);
    }
    for (const code of kills?.size ? scripts : []) {
        let before = -1;
        for (const [, t, p] of qb.tokens(Buffer.concat([Buffer.from(code), Buffer.from([0])]), true)) {
            if (t === 0x00) break;
            // (not the script's own name, after its 0x23: a script brought under a kill's name is the level's own)
            if (t === 0x16 && before !== 0x23) used.add(p.readUInt32LE(0));
            before = t;
        }
    }
    const sorted = [...(kills ?? new Map<number, string>())].sort(
        (a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0),
    );
    for (const [script, command] of sorted) {
        if (used.has(script)) lines.push(`script ${qb.nameText(script, names)} {\n    ${command}\n}`);
    }
    lines.push(loadTerrainNs(nodeTerrains(nodes)));
    return `${lines.join("\n")}\n`;
}

const ELEMENT = /\{[^{}]*\}/;

export function stripMissingTrickObjects(text: string, sectors: { has(value: number): boolean }): [string, number] {
    assertUnshared(text, "stripMissingTrickObjects");
    // The node array (NeverScript text) with TrickObject / Cluster taken off the LevelGeometry nodes whose sector isn't
    // in the converted scene (`sectors`: collision-only or invisible pieces, left out of the scene): ParseNodeArray
    // registers a TrickObject's sector without checking it's there (0x00588630 reads through the null - THPS3
    // Airport and THAW Minneapolis crashed loading). Rails keep theirs (no sectors). Returns [text, nodes changed].
    let cleared = 0;
    const fix = (match: Match): string => {
        let node = match.str(0);
        const name = search(/\bName=(#?\w+)/i, node);
        if (!name || !search(/\bClass=LevelGeometry\b/i, node) || !search(/\bTrickObject\b|\bCluster=/i, node))
            return node;
        const value = nameValue(name.str(1));
        if (sectors.has(value)) return node;
        cleared += 1;
        node = sub(/\n[ \t]*TrickObject[ \t]*(?=\n)/i, "", node);
        return sub(/\n[ \t]*Cluster=\S+[ \t]*(?=\n)/i, "", node);
    };
    return [sub(ELEMENT, fix, text), cleared];
}

// The path commands that need the path manager, which THUG2 makes only outside network games (load_level's
// AllocatePathManMemory): an object following a path in a network game reads through the missing manager
// (0x004695D0 / 0x00469620 - THPS4 College's blimp crashed a network game, as TestLevel's beach ball did).
export const PATH_COMMANDS = ["Obj_FollowPath", "Obj_FollowPathLinked", "Obj_FollowPathStored"];
const PATH_COMMAND_SET: ReadonlySet<number> = new Set(PATH_COMMANDS.map(checksum));

export function nameValue(text: string): number {
    // (#xxxxxxxx as qb.nameText writes it - NeverScript's: the checksum's bytes in file order, little-endian)
    return text.startsWith("#") ? Buffer.from(text.slice(1), "hex").readUInt32LE(0) : checksum(text);
}

const SCRIPT_BLOCK = /(?:^|\n)script (#?\w+) \{(.*?)\n\}/s;

export function absentInNetGames(
    text: string,
    scripts: ReadonlyMap<number, Uint8Array> | null = null,
): [string, number] {
    assertUnshared(text, "absentInNetGames");
    // The node array (NeverScript text) with AbsentInNetGames on every CreatedAtStart node a network game can't
    // have - what the shipped levels do for such objects:
    // - one whose TriggerScript follows a path (itself or through scripts it names): no path manager there;
    // - a pedestrian: THUG2 loads no ped animations in network games (skutils.qb do_load_unloadable:
    //   `if inNetGame { load_peds = 0 }`), and a ped's first animation reads through the missing one (0x00482BA0 -
    //   THPS4's skate shop's standing ped crashed a network game).
    // A vehicle is not marked for its skeleton (round VEH2): THUG2's car_add_components (ped.qb) gives it a skeleton
    // component but no animation component, its car physics (0x0041BE10 / 0x0041C1B0) write the bones from its speed
    // and path, and the car skeleton is loaded at start-up (skeleton.qb skeletonload_all) - nothing reads an animation.
    // THPS4 London's garage taxi (TRG_Lon_Car_ParkGarage01, a car skeleton) is kept as THUGPRO keeps it; a LAN host ran
    // London with it (round VEH2).
    // `text`'s own scripts are read, and `scripts` ({checksum: compiled code}, added after compiling:
    // script_port.appendScripts). Returns [text, nodes marked].
    // (only what a network game runs: a path followed under `if NOT InNetGame` needs no path manager there - THUGPRO's
    // Alcatraz bar, ALC_MoveBar - netRunningText / codeNames)
    const followers = scriptsUsing(text, scripts, PATH_COMMAND_SET, null, true);
    let marked = 0;
    const fix = (match: Match): string => {
        const node = match.str(0);
        if (!search(/\bCreatedAtStart\b/, node) || search(/\bAbsentInNetGames\b/, node)) return node;
        const script = search(/\bTriggerScript=(#?\w+)/, node);
        const follows = script !== null && followers.has(nameValue(script.str(1)));
        // (a vehicle only when its script follows a path - round VEH2, above; THUG1 Hollywood's TRG_SE_JO_Qp_Ghost, a
        // skitch node locked to the moving quarter pipe, carrying its squash kill, is in network games in THUG1 and THUGPRO)
        const animated = search(/\bClass=Pedestrian\b/i, node) !== null;
        if (!follows && !animated) return node;
        marked += 1;
        return sub(/\bCreatedAtStart\b/, "CreatedAtStart AbsentInNetGames", node, 1);
    };
    return [sub(ELEMENT, fix, text), marked];
}

// Network-game conditions: `if InNetGame` / `if NOT InNetGame` (InMultiplayerGame alike: both true in a network game).
const NET_CONDITIONS: ReadonlySet<number> = new Set(["InNetGame", "InMultiplayerGame"].map(checksum));
const NET_IF_TEXT = /^\s*if\s+(!\s*|NOT\s+)?(InNetGame|InMultiplayerGame)\s*\{\s*$/i;

// An open if: whether a network game skips its first branch (negated: `if NOT InNetGame`) or its else (`if InNetGame`);
// null - not a network condition alone, or an elseif made it unknown - never skips.
interface NetBranch {
    negated: boolean | null;
    inElse: boolean;
}
const skippedNow = (open: readonly NetBranch[]): boolean =>
    open.some((b) => b.negated !== null && b.negated !== b.inElse);

// The names compiled script code uses: where a network game runs it (`netGame`), or anywhere.
export function codeNames(code: Uint8Array, netGame: boolean): Set<number> {
    const used = new Set<number>();
    const open: NetBranch[] = [];
    let condition: number[] | null = null; // an if's condition (names; 0x39 NOT, parentheses; -1 anything else)
    for (const [, t, p] of qb.tokens(Buffer.concat([code, Buffer.from([0])]), true)) {
        if (t === 0x00) break;
        if (netGame && condition !== null) {
            if (t === 0x01 || t === 0x02) {
                const words = condition.filter((x) => x !== 0x39 && x !== 0x0e && x !== 0x0f);
                const net = words.length === 1 && NET_CONDITIONS.has(words[0]!);
                open.push({
                    negated: net ? condition.filter((x) => x === 0x39).length % 2 === 1 : null,
                    inElse: false,
                });
                condition = null;
                continue;
            }
            condition.push(t === 0x16 ? intFromBytesLE(p.subarray(0, 4)) : [0x39, 0x0e, 0x0f].includes(t) ? t : -1);
        } else if (netGame && IF_TOKENS.has(t)) {
            condition = [];
            continue;
        } else if (netGame && ELSE_TOKENS.has(t) && open.length) {
            open.at(-1)!.inElse = true;
            continue;
        } else if (netGame && t === ELSEIF_TOKEN && open.length) {
            open.at(-1)!.negated = null;
            continue;
        } else if (netGame && t === ENDIF_TOKEN) {
            open.pop();
            continue;
        }
        if (t === 0x16 && !skippedNow(open)) used.add(intFromBytesLE(p.subarray(0, 4)));
    }
    return used;
}

// A NeverScript script body's lines a network game runs (the branches it never takes left out - NetBranch).
export function netRunningText(body: string): string {
    const out: string[] = [];
    const open: (NetBranch & { depth: number })[] = [];
    let depth = 0;
    for (const line of body.split("\n")) {
        const net = NET_IF_TEXT.exec(line);
        const top = open.at(-1);
        if (net) {
            if (!skippedNow(open)) out.push(line);
            depth += 1;
            open.push({ negated: net[1] !== undefined, inElse: false, depth });
            continue;
        }
        if (top?.depth === depth && /^\s*\}\s*else\b/.test(line)) {
            top.inElse = true;
            if (!/^\s*\}\s*else\s*\{\s*$/.test(line)) top.negated = null; // (else if ...)
            continue;
        }
        if (!skippedNow(open)) out.push(line);
        depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
        while (open.length && open.at(-1)!.depth > depth) open.pop();
    }
    return out.join("\n");
}

export function scriptsUsing(
    text: string,
    scripts: ReadonlyMap<number, Uint8Array> | null,
    commands: ReadonlySet<number>,
    more: ReadonlyMap<number, ReadonlySet<number>> | null,
    netGame = false,
): Set<number> {
    // The scripts that run one of `commands` (checksums), themselves or through scripts they name (any name a script
    // uses counts: a call, a spawned script, a parameter): `text`'s own scripts (NeverScript), `scripts`
    // ({checksum: compiled code}) and `more` (other scripts: {checksum: the names each uses} - THUG2's own,
    // script_port.Thug2.bodies). `netGame`: only what a network game runs - a branch it never takes (`if NOT InNetGame`'s
    // first, `if InNetGame`'s else) names nothing.
    const calls = new Map<number, Set<number>>(); // script -> the names it uses
    for (const [name, body] of findall(SCRIPT_BLOCK, text, "tuples") as [string, string][]) {
        const runs = netGame ? netRunningText(body) : body;
        calls.set(nameValue(name), new Set(findall(/#[0-9A-Fa-f]{8}\b|\b[A-Za-z_]\w*/, runs).map(nameValue)));
    }
    for (const [name, code] of scripts ?? new Map<number, Uint8Array>()) {
        calls.set(name, new Set([...(calls.get(name) ?? []), ...codeNames(code, netGame)]));
    }
    for (const [name, used] of more ?? new Map<number, ReadonlySet<number>>()) {
        if (!calls.has(name)) calls.set(name, new Set(used));
    }
    const intersects = (a: ReadonlySet<number>, b: ReadonlySet<number>): boolean => [...a].some((x) => b.has(x));
    const followers = new Set<number>();
    for (const [name, used] of calls) if (intersects(used, commands)) followers.add(name);
    let grew = true;
    while (grew) {
        grew = false;
        for (const [name, used] of calls) {
            if (!followers.has(name) && intersects(used, followers)) {
                followers.add(name);
                grew = true;
            }
        }
    }
    return followers;
}

// The model component's light members: each runs on the model's lights (CModel +0x2C, 0x00532EB0) without checking
// they're there (the member function 0x00421AE0: Obj_EnableAmbientLight at 0x00421D68 calls the lights' virtual +0x24
// through 0x0048DE30 - a null read). A model has lights only when its object was made with UseModelLights (the model
// component's init 0x004214F0 makes them, or takes them away without the flag). Obj_HasModelLights checks; not listed.
export const MODEL_LIGHT_COMMANDS = [
    "Obj_EnableAmbientLight",
    "Obj_DisableAmbientLight",
    "Obj_EnableDiffuseLight",
    "Obj_DisableDiffuseLight",
    "Obj_SetLightAmbientColor",
    "Obj_SetLightDiffuseColor",
    "Obj_SetLightDirection",
];
const MODEL_LIGHT_SET: ReadonlySet<number> = new Set(MODEL_LIGHT_COMMANDS.map(checksum));

// The node array (NeverScript text) with `flag` after the Class of every node of `classes` (lower case; null: any)
// whose TriggerScript is one of `users` and that hasn't the flag yet. Returns [text, nodes marked].
function flagNodes(
    text: string,
    users: ReadonlySet<number>,
    flag: string,
    classes: ReadonlySet<string> | null,
    named: ReadonlySet<number> = new Set(),
): [string, number] {
    // (`named`: nodes flagged by their name - those a script addresses as `name:command`)
    const has = new RegExp(`\\b${flag}\\b`, "i");
    let marked = 0;
    const fix = (match: Match): string => {
        const node = match.str(0);
        const script = search(/\bTriggerScript=(#?\w+)/, node);
        const name = search(/\bName=(#?\w+)/, node);
        const byName = name !== null && named.has(nameValue(name.str(1)));
        if ((!byName && (script === null || !users.has(nameValue(script.str(1))))) || search(has, node)) return node;
        const cls = search(/\bClass=(\w+)/, node);
        if (cls === null || (classes !== null && !classes.has(cls.str(1).toLowerCase()))) return node;
        marked += 1;
        return `${node.slice(0, cls.end())} ${flag}${node.slice(cls.end())}`;
    };
    return [sub(ELEMENT, fix, text), marked];
}

export function useModelLights(
    text: string,
    scripts: ReadonlyMap<number, Uint8Array> | null = null,
    more: ReadonlyMap<number, ReadonlySet<number>> | null = null,
): [string, number] {
    // The node array (NeverScript text) with UseModelLights on every node whose TriggerScript sets its model's lights
    // (MODEL_LIGHT_COMMANDS, itself or through scripts it names: scriptsUsing) - as THUG1's and THUG2's own objects
    // that do carry it. Without it the first such command reads through the missing lights (THPS4 Carnival's rides,
    // Mdl_NoDynLighting: a crash at 0x0048DE30 when the level loads). Returns [text, nodes marked].
    return flagNodes(text, scriptsUsing(text, scripts, MODEL_LIGHT_SET, more), "UseModelLights", null);
}

// The stream component's members (thug2_members.ts): a table's - an object without the component crashes on them
// (Script::CallMemberFunction 0x00472980 runs the entry on its null component).
const STREAM_MEMBER_SET: ReadonlySet<number> = new Set(
    TABLE_MEMBERS.filter(([, component]) => component === "stream").map(([name]) => name),
);
// The classes gameobj_add_components (THUG2's ped.qb) makes: a stream component only with SupportStreams. Peds and
// cars always have one (AddMotionComponents 0x0057B2F0).
const GAME_OBJECT_CLASSES: ReadonlySet<string> = new Set(["levelobject", "gameobject"]);

export function supportStreams(
    text: string,
    scripts: ReadonlyMap<number, Uint8Array> | null = null,
    more: ReadonlyMap<number, ReadonlySet<number>> | null = null,
): [string, number] {
    // The node array (NeverScript text) with SupportStreams on every LevelObject / GameObject whose TriggerScript plays
    // or stops a stream on it (the stream members, itself or through the scripts it names - `more`: THUG2's own,
    // whose SpawnSound runs a script on the same object). THPS4's trams run THUG2's Car_Generic01, whose tire squeal
    // (SpawnSound Auto_SFX_Car_Tire_Squeal) plays a stream: on a LevelObject without the component, a crash when the
    // car brakes for the skater (Alcatraz, San Francisco). Returns [text, nodes marked].
    // (round NODROP: and every one a script runs a stream member on by name - `TRG_Parade_Float_Sea:Obj_PlayStream ...`:
    // THPS3's and THPS4's objects could all play streams, so their stream commands are kept and the object they name has
    // to have the component)
    return flagNodes(
        text,
        scriptsUsing(text, scripts, STREAM_MEMBER_SET, more),
        "SupportStreams",
        GAME_OBJECT_CLASSES,
        objectsAddressed(scripts, STREAM_MEMBER_SET),
    );
}

// (round NODROP) The objects compiled scripts run one of `commands` on by name (`object:command` - a name, 0x42, the
// command).
export function objectsAddressed(
    scripts: ReadonlyMap<number, Uint8Array> | null,
    commands: ReadonlySet<number>,
): Set<number> {
    const out = new Set<number>();
    for (const code of scripts?.values() ?? []) {
        const toks = [...qb.tokens(Buffer.concat([code, Buffer.from([0])]), true)];
        for (let k = 0; k + 2 < toks.length; k++) {
            const [, t, p] = toks[k]!;
            const [, t2] = toks[k + 1]!;
            const [, t3, p3] = toks[k + 2]!;
            if (t === 0x16 && t2 === 0x42 && t3 === 0x16 && commands.has(intFromBytesLE(p3.subarray(0, 4))))
                out.add(intFromBytesLE(p.subarray(0, 4)));
        }
    }
    return out;
}

// Python's re.split(r"[\s,]+", text.strip()) without the empty parts.
function splitTypes(text: string): string[] {
    return text
        .trim()
        .split(/[\s,]+/)
        .filter((t) => t);
}

export function netRestarts(text: string): [string, number] {
    assertUnshared(text, "netRestarts");
    // A level with no Multiplayer restart (THPS4's skate shop and MotoX, THPS3's tutorials, THUG1's Downhill Jam,
    // Philly and School: single-player levels in their games) has nowhere for a network game to put the players: its
    // Player1 restarts become Multiplayer and Horse ones too, as THUG2's own skate shop's are. Returns [text, changed].
    if (search(/\brestart_types=\[[^\]]*\bMultiplayer\b/i, text)) return [text, 0];
    let changed = 0;
    const fix = (match: Match): string => {
        const node = match.str(0);
        const types = search(/\brestart_types=\[([^\]]*)\]/, node);
        if (!search(/\bClass=Restart\b/i, node) || !types || !search(/\bPlayer1\b/i, types.str(1))) return node;
        changed += 1;
        const listed = splitTypes(types.str(1));
        const lower = new Set(listed.map((x) => x.toLowerCase()));
        for (const t of ["Multiplayer", "Horse"]) if (!lower.has(t.toLowerCase())) listed.push(t);
        return `${node.slice(0, types.start())}restart_types=[${listed.join(" ")}]${node.slice(types.end())}`;
    };
    return [sub(ELEMENT, fix, text), changed];
}

export function netGameNodes(
    text: string,
    scripts: ReadonlyMap<number, Uint8Array> | null = null,
    withRestarts = true,
): [string, number] {
    // What a network game needs of a ported level's node array: absentInNetGames, then netRestarts (withRestarts:
    // false leaves those out - thug2-thps3-level-converter/thps3_levels' PC-4 under --no-port-changes). Returns [text, nodes changed].
    const [absentText, absent] = absentInNetGames(text, scripts);
    const [restartText, restarts] = withRestarts ? netRestarts(absentText) : [absentText, 0];
    return [restartText, absent + restarts];
}

// --- restarts against the converted collision -----------------------------------------------------------------------

export const NET_RESTART_TYPES: ReadonlySet<string> = new Set([
    "multiplayer",
    "horse",
    "ctf",
    "ctf_1",
    "ctf_2",
    "team",
]);

function ground(col: thug2Col.ColFile, p: readonly number[]): [number, number, number] | null {
    // The highest collidable face below (or 30 units above) the point p, as [height, object checksum, face flags],
    // or null: nothing under it.
    let best: [number, number, number] | null = null;
    const [px, py, pz] = [p[0]!, p[1]!, p[2]!];
    for (const o of col.objects) {
        const box = o.bbox;
        if (!(box[0]! - 1 <= px && px <= box[4]! + 1 && box[2]! - 1 <= pz && pz <= box[6]! + 1)) continue;
        const vs = o.verts;
        for (const f of o.faces) {
            if (f[0] & 0x0010) continue; // non-collidable
            const a = vs[f[2]]!;
            const b = vs[f[3]]!;
            const c = vs[f[4]]!;
            const den = (b[2]! - c[2]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[2]! - c[2]!);
            if (Math.abs(den) < 1e-9) continue;
            const l1 = ((b[2]! - c[2]!) * (px - c[0]!) + (c[0]! - b[0]!) * (pz - c[2]!)) / den;
            const l2 = ((c[2]! - a[2]!) * (px - c[0]!) + (a[0]! - c[0]!) * (pz - c[2]!)) / den;
            if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue;
            const y = l1 * a[1]! + l2 * b[1]! + (1 - l1 - l2) * c[1]!;
            if (y <= py + 30 && (best === null || y > best[0])) best = [y, o.checksum, f[0]];
        }
    }
    return best;
}

function nodePos(node: string): number[] | null {
    // A node's position in THUG2's space: Pos= as it is, Position= (THPS4 / THUG1 style) with z negated.
    let m = search(/\bPos=\(([^)]*)\)/, node);
    if (m) return m.str(1).split(",").map(parseFloatStrict);
    m = search(/\bPosition=\(([^)]*)\)/, node);
    if (m) {
        const values = m.str(1).split(",").map(parseFloatStrict);
        if (values.length !== 3) throw new RangeError(`not enough values to unpack (expected 3, got ${values.length})`);
        const [x, y, z] = values as [number, number, number];
        return [x, y, -z];
    }
    return null;
}

export function groundRestarts(
    text: string,
    col: thug2Col.ColFile,
    keep: ReadonlySet<string> = new Set(),
): [string, string[]] {
    assertUnshared(text, "groundRestarts");
    // The node array (NeverScript text) checked against the converted collision (thug2_col's form): a restart with
    // nothing under it (THAW's shop interiors - separate zones we don't port - are at y -600 over nothing) or over a
    // kill zone's trigger faces (East L.A.'s TransitionParkTeleport restarts, a network game's spawns, above the
    // freeway kill that took THAW to the CAS shop) is no network spawn (its Multiplayer / Horse / CTF / Team types
    // go), and the kills sending the skater to one send it to the nearest grounded restart instead (East L.A.'s
    // freeway sent it to the CAS shop's interior: under the world for good). Returns [text, report lines].
    const scripts = new Map<string, string>();
    for (const [name, body] of findall(SCRIPT_BLOCK, text, "tuples") as [string, string][]) scripts.set(name, body);
    const elements = findall(ELEMENT, text);
    const killNodes = new Map<number, string>();
    for (const e of elements) {
        const script = search(/\bTriggerScript=(#?\w+)/, e);
        const name = search(/\bName=(#?\w+)/, e);
        if (script && name && search(/\bSK3_KillSkater/i, scripts.get(script.str(1)) ?? "")) {
            killNodes.set(nameValue(name.str(1)), script.str(1));
        }
    }
    const restarts = new Map<string, number[]>();
    const bad = new Set<string>();
    const overKill = new Map<string, string>(); // (restart -> the kill script under it)
    for (const e of elements) {
        if (!search(/\bClass=Restart\b/i, e)) continue;
        const name = search(/\bName=(#?\w+)/, e);
        const p = nodePos(e);
        if (!name || !p?.length) continue;
        restarts.set(name.str(1), p);
        // (`keep`: restarts the other game's ports have as network spawns whatever is under them - TP-68)
        if (keep.has(name.str(1))) continue;
        const g = ground(col, p);
        if (g === null) bad.add(name.str(1));
        else if (killNodes.has(g[1]) && g[2] & 0x0040) overKill.set(name.str(1), killNodes.get(g[1])!);
    }
    // A restart over a kill zone whose kill sends the skater to another restart - on ground, not over a kill itself -
    // is the level's own design, not a restart with nothing to stand on: THPS3 Suburbia's TRG_Restart15 hangs over
    // SUB_HellBox, whose kill names TRG_Restart07 - the skater put there falls (its FlailingFall) into the box and is
    // sent on, as in THPS3 and THUGPRO's Suburbia (round TPRULES). Only a kill naming its restart counts (a linked one
    // isn't read here); East L.A.'s freeway kill names the CAS shop's interior, over nothing: its restarts stay bad.
    const grounded = (target: string, self: string): boolean =>
        nameValue(target) !== nameValue(self) &&
        [...restarts.keys()].some((n) => nameValue(n) === nameValue(target) && !bad.has(n) && !overKill.has(n));
    for (const [r, script] of overKill) {
        const m = search(/\bSK3_KillSkater\w*\s+nodename=(#?\w+)/i, scripts.get(script) ?? "");
        if (!m || !grounded(m.str(1), r)) bad.add(r);
    }
    const report: string[] = [];
    if (!bad.size) return [text, report];

    const fixNode = (match: Match): string => {
        const node = match.str(0);
        const name = search(/\bName=(#?\w+)/, node);
        const types = search(/\brestart_types=\[([^\]]*)\]/, node);
        if (!name || !bad.has(name.str(1)) || !types) return node;
        const listed = splitTypes(types.str(1));
        let kept = listed.filter((t) => !NET_RESTART_TYPES.has(t.toLowerCase()));
        if (!kept.length) kept = ["Generic"];
        if (kept.length !== listed.length || kept.some((t, i) => t !== listed[i])) {
            report.push(`  restart ${name.str(1)}: no ground or over a kill zone - no network spawn`);
        }
        return `${node.slice(0, types.start())}restart_types=[${kept.join(" ")}]${node.slice(types.end())}`;
    };

    text = sub(ELEMENT, fixNode, text);
    const good = new Map([...restarts].filter(([n]) => !bad.has(n)));
    if (!good.size) return [text, report];
    // Each kill script's trigger node positions (the nearest good restart to the first).
    const where = new Map<string, number[]>();
    for (const e of elements) {
        const script = search(/\bTriggerScript=(#?\w+)/, e);
        const p = nodePos(e);
        if (script && p?.length && !where.has(script.str(1))) where.set(script.str(1), p);
    }

    const fixScript = (match: Match): string => {
        const name = match.str(1);
        let body = match.str(2);
        const target = search(/\b(SK3_KillSkater\w*\s+nodename=)(#?\w+)/i, body);
        if (!target || !bad.has(target.str(2))) return match.str(0);
        const whereP = where.get(name);
        const p = whereP?.length ? whereP : restarts.get(target.str(2))!;
        const best = minBy(good.keys(), (n) => distance2(good.get(n)!, p));
        report.push(`  kill ${name}: to ${best}, not ${target.str(2)} (no ground there)`);
        body = body.slice(0, target.start(2)) + best + body.slice(target.end(2));
        const whole = match.str(0);
        return whole.slice(0, match.start(2) - match.start(0)) + body + whole.slice(match.end(2) - match.start(0));
    };

    text = sub(/(?:(?<=^)|(?<=\n))script (#?\w+) \{(.*?)\n\}/s, fixScript, text);
    return [text, report];
}

export function groundRestartsAt(
    text: string,
    levelDir: string,
    name: string,
    keep: ReadonlySet<string> = new Set(),
): [string, string[]] {
    // groundRestarts against the collision just written (<levelDir>\<name>.col.xbx). Returns [text, report lines].
    const file = path.join(levelDir, `${name}.col.xbx`);
    if (!fs.existsSync(file)) return [text, []];
    return groundRestarts(text, thug2Col.readCol(fs.readFileSync(file), file), keep);
}

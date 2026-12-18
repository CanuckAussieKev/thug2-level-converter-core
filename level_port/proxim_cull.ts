// Round CULL2: reading a proximity node's script - a source game's hand-made distance cull of objects or sectors by
// where the camera is (Canada's birds and peds, Airport's blowers; THPS4's "framerate fighters" hiding a campus's far
// side). Its script, as translated (THUG2 code), is read by the branches on the camera's side - `if Inside` (THPS3's
// `if inside`: THUG2's Inside command) or `if GotParam Inside` (THPS4's, our watcher's parameter) - and what each side
// does to the drawn things it names: shows them (Create, Visible, the create-once script) or takes them away (Kill,
// Invisible). verdict(): a node whose one side takes drawn things away with nothing drawn in their place, and whose
// other side takes nothing away, only culls; else why not (a swap - each side shows one form -, a side that does more -
// sounds, reverb, fog, goals, the camera -, nothing taken away, no camera branch).
// Round NOHIDE: proxim_hide.ts reads every node with it and rewrites what hides (it replaced CULL2's ShownSide - the
// engine running a cull's showing side once - and THPS4's shown_inside / shown_outside: one path).
// Shared by the converters whose games cull by proximity nodes - here in the core since one copy serves them all
// (round BATCH6; was a file in each converter).

import * as qb from "./qb.ts";

export type Side = "inside" | "outside";

// What a side shows / takes away (drawn nodes, by name) and the other things it does (commands, by name).
export interface SideEffects {
    shows: Set<number>;
    hides: Set<number>;
    told: Set<number>; // (the objects its messages go to: SendFlag / SendException name=)
    other: Set<string>;
}

export interface ProximReading {
    inside: SideEffects;
    outside: SideEffects;
    branches: boolean; // (the script branches on the camera's side somewhere)
    always: Set<string>; // other things it does on both sides alike (not side-dependent)
}

// The commands that show / take away the nodes they name, and those that do nothing seen (a message, a wait) - facts
// about THUG2's commands and the converters' own scripts (thps3_create_once: THPS3's Create, once).
// (by checksum: a converter's own script names may not be in the level's name table yet)
const byChecksum = (words: readonly string[]): Map<number, string> => new Map(words.map((w) => [qb.checksum(w), w]));
const SHOWS = byChecksum(["create", "thps3_create_once", "visible"]);
const HIDES = byChecksum(["kill", "invisible", "thugpro_safekill"]);
const NEUTRAL = byChecksum(["printf", "wait"]);
// Messages to an object (its own scripts act on them: Canada's bullies told to go - EXCEPTION_PED_SHOULD_DIE -, its
// laughers to stop): part of managing the node's own objects when they go to them.
const MESSAGES = byChecksum(["sendflag", "sendexception", "clearflag"]);

export interface NodeView {
    // the node's name, its class (lower case), whether it is drawn, its Links (names)
    readonly byName: ReadonlyMap<number, { drawn: boolean }>;
    readonly names: readonly number[]; // (every named node, for prefix=)
    readonly text: (name: number) => string; // a name's text
}

// Whether a converted node is drawn: level geometry, a level object, a ped, a vehicle, a particle object, a game
// object with a model (a ghost - model "none" - is a sound's or a script's host, never seen). An occluder's geometry
// (the node's Occluder flag - THUG1's trp_occlude_* boxes) isn't seen either: it is the engine's occlusion polygon
// (Create / Kill switch it on and off - the decomp's game/commands/node_object_cfuncs.cpp mark_as_occluder).
// Round NOHIDESND: a ghost game object that runs a script is a host - THPS4 gives its sound emitters (College's
// kids, the sorority), its minigame counters, its car generators and its crane a marker model (thps4_stat_point,
// thps4_goal_combo_b) because its ghosts then all had one, while THUG2 and the other games write model "none". What
// such a node is for is its script: a Kill / Create / Visible / Invisible of it switches the emitter or controller
// (the mood of a place: a sound that plays only near the kids), not something drawn. A ghost with a model and no
// script is only a model (THPS4's skate shop decks) and is drawn.
export function isDrawnNode(node: qb.Struct, names: ReadonlyMap<number, string>): boolean {
    if (node.hasFlag("Occluder")) return false;
    const cls = node.get("Class");
    const text = (cls instanceof qb.Name ? (names.get(cls.value) ?? "") : "").toLowerCase();
    if (["levelgeometry", "levelobject", "pedestrian", "vehicle", "particleobject", "environmentobject"].includes(text))
        return true;
    if (text !== "gameobject") return false;
    const type = node.get("Type");
    const ghost = type instanceof qb.Name && (names.get(type.value) ?? "").toLowerCase() === "ghost";
    if (ghost && (node.get("TriggerScript") ?? node.get("Script")) instanceof qb.Name) return false;
    const model = node.get("Model") ?? node.get("model");
    if (typeof model === "string") return model.toLowerCase() !== "none" && model !== "";
    return !ghost && model !== undefined;
}

const EOL = new Set([0x01, 0x02]);
const NOT = 0x39;
const IF = 0x47;
const ELSE = 0x48;
const ENDIF = 0x28;
const RETURN = 0x29;
const NAME = 0x16;
const STRING = 0x1b;
const EQUALS = 0x07;
const INSIDE = qb.checksum("Inside");
const GOT_PARAM = qb.checksum("GotParam");
const NAME_KEY = qb.checksum("name");
const PREFIX = qb.checksum("prefix");
const LINKS = qb.checksum("Links");
// The tests of a game with more than one player: false where the showing side is used - one player, no net game
// (the rule is for a one-player game); their branches are read as that game takes them.
const MULTIPLAYER = new Set(["InNetGame", "InMultiplayerGame", "InSplitScreenGame"].map(qb.checksum));

// Whether a condition is one of those (its tokens: [NOT] <test>): null when it is something else, else whether its
// then-branch runs with one player.
function onePlayer(cond: readonly [number, Buffer][]): boolean | null {
    const negated = cond.length > 0 && cond[0]![0] === NOT;
    const rest = negated ? cond.slice(1) : cond;
    if (rest.length !== 1 || rest[0]![0] !== NAME || !MULTIPLAYER.has(nameOf(rest[0]![1]))) return null;
    return negated;
}

function nameOf(payload: Buffer): number {
    return payload.readUInt32LE(0);
}

// The camera's side a condition tests (its tokens: names / NOT) - null when it tests something else.
function sideOf(cond: readonly [number, Buffer][]): Side | null {
    let negated = false;
    let rest = cond;
    if (rest.length && rest[0]![0] === NOT) {
        negated = true;
        rest = rest.slice(1);
    }
    const words = rest.map(([t, p]) => (t === NAME ? nameOf(p) : -t));
    const inside =
        (words.length === 1 && words[0] === INSIDE) ||
        (words.length === 2 && words[0] === GOT_PARAM && words[1] === INSIDE);
    if (!inside) return null;
    return negated ? "outside" : "inside";
}

const flip = (side: Side): Side => (side === "inside" ? "outside" : "inside");

// The drawn nodes a statement's arguments name: name=X, prefix="..", a bare Links (the proximity node's own links).
function targets(args: readonly [number, Buffer][], view: NodeView, links: readonly number[], any = false): number[] {
    const out: number[] = [];
    for (let i = 0; i < args.length; i++) {
        const [t, p] = args[i]!;
        if (t !== NAME) continue;
        const word = nameOf(p);
        const next = args[i + 1];
        const value = args[i + 2];
        if (next?.[0] === EQUALS && value !== undefined) {
            if (word === NAME_KEY && value[0] === NAME) out.push(nameOf(value[1]));
            else if (word === PREFIX && value[0] === STRING) {
                const prefix = value[1]
                    .subarray(0, Math.max(0, value[1].length - 1))
                    .toString("latin1")
                    .toLowerCase();
                for (const n of view.names) if (view.text(n).toLowerCase().startsWith(prefix)) out.push(n);
            }
            i += 2;
        } else if (word === LINKS) out.push(...links);
    }
    return any ? out : out.filter((n) => view.byName.get(n)?.drawn === true);
}

// A statement that shows / takes away drawn nodes or tells objects something (round NOHIDE: proxim_hide.ts rewrites
// them): the script it is in, the offset of its command's token in that script's body (`code`'s bytes), its command,
// the camera's side it runs on (null: either), the nodes it names (every class) and the drawn ones among them.
export interface Site {
    script: number;
    at: number;
    command: number;
    kind: "shows" | "hides" | "tells";
    side: Side | null;
    named: number[];
    drawn: number[];
    args: Buffer; // (its argument tokens' bytes, as the body has them)
}

// What the script `script` does on each camera side (following the scripts it calls, in `code`); `site`, when given,
// is told of each statement that shows, takes away or tells (once per side it is reached on).
export function readProxim(
    script: number,
    code: ReadonlyMap<number, Uint8Array>,
    view: NodeView,
    links: readonly number[],
    site?: (s: Site) => void,
): ProximReading {
    const reading: ProximReading = {
        inside: { shows: new Set(), hides: new Set(), told: new Set(), other: new Set() },
        outside: { shows: new Set(), hides: new Set(), told: new Set(), other: new Set() },
        branches: false,
        always: new Set(),
    };
    const visit = (name: number, outer: Side | null, seen: Set<number>): void => {
        const bytes = code.get(name);
        if (bytes === undefined || seen.has(name)) return;
        seen.add(name);
        const toks: [number, Buffer][] = [];
        const offsets: number[] = [];
        for (const [o, t, p] of qb.tokens(Buffer.concat([bytes, Buffer.from([0])]), true)) {
            if (t === 0x00 || t === 0x2b) break;
            toks.push([t, p]);
            offsets.push(o);
        }
        // (if frames: the side the branch is on, or null; whether in its else; for a multiplayer test, whether its
        // then-branch runs with one player)
        const frames: { side: Side | null; inElse: boolean; runs: boolean | null }[] = [];
        // (a return: the statements after it, to the end of its branch - or of the script - never run: THAW's
        // Beverly Hills culls return before they do anything)
        let returned: number | null = null;
        const unreached = (): boolean =>
            returned !== null || frames.some((f) => f.runs !== null && f.runs === f.inElse);
        const current = (): Side | null => {
            for (let f = frames.length - 1; f >= 0; f--) {
                const frame = frames[f]!;
                if (frame.side !== null) return frame.inElse ? flip(frame.side) : frame.side;
            }
            return outer;
        };
        let lineStart = true;
        for (let i = 0; i < toks.length; i++) {
            const [t, p] = toks[i]!;
            if (EOL.has(t)) {
                lineStart = true;
                continue;
            }
            if (t === IF) {
                const cond: [number, Buffer][] = [];
                let j = i + 1;
                while (j < toks.length && !EOL.has(toks[j]![0])) cond.push(toks[j++]!);
                const side = sideOf(cond);
                if (side !== null && !unreached()) reading.branches = true;
                frames.push({ side, inElse: false, runs: onePlayer(cond) });
                i = j - 1;
                continue;
            }
            if (t === ELSE) {
                if (frames.length) frames[frames.length - 1]!.inElse = true;
                if (returned === frames.length) returned = null;
                continue;
            }
            if (t === ENDIF) {
                frames.pop();
                if (returned !== null && returned > frames.length) returned = null;
                continue;
            }
            if (t === RETURN) {
                if (returned === null) returned = frames.length;
                continue;
            }
            if (!(lineStart && t === NAME)) {
                lineStart = false;
                continue;
            }
            lineStart = false;
            const args: [number, Buffer][] = [];
            const at = i;
            let j = i + 1;
            while (j < toks.length && !EOL.has(toks[j]![0])) args.push(toks[j++]!);
            i = j - 1;
            const argBytes = (): Buffer =>
                Buffer.from(bytes.subarray(offsets[at]! + 5, j < offsets.length ? offsets[j]! : bytes.length));
            const tell = (kind: Site["kind"], side: Side | null, named: number[], drawn: number[]): void =>
                site?.({
                    script: name,
                    at: offsets[at]!,
                    command: nameOf(p),
                    kind,
                    side,
                    named,
                    drawn,
                    args: argBytes(),
                });
            if (unreached()) continue;
            const command = nameOf(p);
            const word = SHOWS.get(command) ?? HIDES.get(command) ?? view.text(command).toLowerCase();
            const side = current();
            if (code.has(command) && !SHOWS.has(command)) {
                visit(command, side, seen);
                continue;
            }
            if (NEUTRAL.has(command)) continue;
            const sides: SideEffects[] =
                side === null
                    ? [reading.inside, reading.outside]
                    : [side === "inside" ? reading.inside : reading.outside];
            if (MESSAGES.has(command)) {
                const to = targets(args, view, links, true);
                if (to.length) {
                    for (const s of sides) for (const n of to) s.told.add(n);
                    tell("tells", side, to, to);
                    continue;
                }
            }
            if (SHOWS.has(command) || HIDES.has(command)) {
                const hit = targets(args, view, links);
                for (const s of sides) for (const n of hit) (SHOWS.has(command) ? s.shows : s.hides).add(n);
                if (site) tell(SHOWS.has(command) ? "shows" : "hides", side, targets(args, view, links, true), hit);
                continue;
            }
            if (side === null) reading.always.add(word);
            else (side === "inside" ? reading.inside : reading.outside).other.add(word || `?${command}`);
        }
        seen.delete(name);
    };
    visit(script, null, new Set());
    return reading;
}

// What a side takes away and doesn't show again: what it hides, and what it tells something without showing it (a
// ped told to go - its own script kills it).
export function takesAway(side: SideEffects): number[] {
    return [...side.hides, ...side.told].filter((n) => !side.shows.has(n));
}

// The verdict: the showing side of a node that only culls, or why it is kept as it is.
export type Verdict =
    | { cull: Side }
    | { kept: "no camera branch" | "swap" | "nothing taken away" | "does more" | "both take away" };
export function verdict(r: ProximReading): Verdict {
    if (!r.branches) return { kept: "no camera branch" };
    const away = { inside: takesAway(r.inside), outside: takesAway(r.outside) };
    if (!away.inside.length && !away.outside.length) return { kept: "nothing taken away" };
    if (r.inside.other.size || r.outside.other.size || r.always.size) return { kept: "does more" };
    // (messages to anything but the node's own objects: more than culling)
    const own = new Set([...r.inside.shows, ...r.inside.hides, ...r.outside.shows, ...r.outside.hides]);
    if ([...r.inside.told, ...r.outside.told].some((n) => !own.has(n))) return { kept: "does more" };
    if (away.inside.length && away.outside.length) {
        const swap = r.inside.shows.size > 0 && r.outside.shows.size > 0;
        return { kept: swap ? "swap" : "both take away" };
    }
    const hiding: Side = away.inside.length ? "inside" : "outside";
    const shown = flip(hiding);
    // (the hiding side shows something drawn in their place: a swap)
    const hider = r[hiding];
    if ([...hider.shows].some((n) => !hider.hides.has(n))) return { kept: "swap" };
    return { cull: shown };
}

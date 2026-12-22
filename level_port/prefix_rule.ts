// NOT ORIGINAL - how a game finds nodes by a prefix (round REACH2): `create prefix="X"`, `kill prefix=...`, a goal's
// trigger_prefix / geo_prefix... - for the reachability audit (reach.ts) and the converters' prefix tables.
//
// THUG2 (the engine's node_prefixes.cpp add_node_array) knows a node by the parts of its name before each '_' (not
// "TRG" alone) and by the part before its closing digits - nothing else. A ported level adds
// `<node array>_string_prefixes`: texts its scripts pass that THUG2's rule misses; a node whose name starts with one
// (any case) is found by it too - the whole name included -, unless THUG2's rule already has that prefix for it.
// THPS3 and THPS4 matched prefix= as the start of a name, whatever follows (any case). THUG1's engine is THUG2's
// predecessor and finds them as THUG2 does (without string prefixes).

import { checksum, type QbValue } from "./qb.ts";

// A game's way of finding a node by a prefix text.
export type PrefixRule = (name: string, prefix: string) => boolean;

// The prefixes THUG2's rule gives a node name, lower case: each part before a '_' (except "trg"), and the part before
// the closing digits (with the '_' before them, if any).
export function thug2Prefixes(name: string): Set<string> {
    const out = new Set<string>();
    const low = name.toLowerCase();
    for (let i = 0; i < low.length; i++) {
        if (low[i] === "_") {
            const part = low.slice(0, i);
            if (part !== "trg") out.add(part);
        }
    }
    const digits = /\d+$/.exec(low);
    if (digits !== null) out.add(low.slice(0, digits.index));
    return out;
}

// Whether THUG2's own rule finds `name` by `prefix` (any case). (A whole name without closing digits is not one of its
// prefixes; "" - a name made only of digits - is the digits rule's, which the engine registers too.)
export function thug2Finds(name: string, prefix: string): boolean {
    return thug2Prefixes(name).has(prefix.toLowerCase());
}

// Whether a level's string prefix `prefix` finds `name` (the engine's add_string_prefixes): the name starts with it (any
// case) and THUG2's rule doesn't already list it there - which finds it anyway.
export function stringPrefixFinds(name: string, prefix: string): boolean {
    return prefix !== "" && prefix.length <= name.length && name.toLowerCase().startsWith(prefix.toLowerCase());
}

// THPS3's / THPS4's: the start of the name, any case.
export const startsWithRule: PrefixRule = (name, prefix) =>
    prefix !== "" && name.length >= prefix.length && name.toLowerCase().startsWith(prefix.toLowerCase());

// THUG2's rule with a level's string prefixes (lower case or not).
export function thug2Rule(stringPrefixes: Iterable<string> = []): PrefixRule {
    const listed = new Set([...stringPrefixes].map((p) => p.toLowerCase()));
    return (name, prefix) =>
        thug2Finds(name, prefix) || (listed.has(prefix.toLowerCase()) && stringPrefixFinds(name, prefix));
}

// The name of a node array's string prefixes global: `<array>_string_prefixes`.
export const stringPrefixesGlobal = (arrayName: string): string => `${arrayName}_string_prefixes`;

// A level's string prefixes: the global `<array>_string_prefixes` of `globals` (by checksum) - its strings.
export function stringPrefixesIn(globals: ReadonlyMap<number, QbValue>, arrayName: string): string[] {
    const v = globals.get(checksum(stringPrefixesGlobal(arrayName)));
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

// The forms a goal's geometry text X makes (goal_start / thps4_goal_create_proset_geom - THPS4's, which THUG2's ported
// goals keep): `create X`, `create TRG_X`, GoalManager_GetProsetNotPrefix's `kill <X without its last character>NOT_`
// and `kill TRG_<that>`.
export function geometryForms(text: string): string[] {
    const not = `${text.slice(0, -1)}NOT_`;
    return [text, `TRG_${text}`, not, `TRG_${not}`];
}

// The prefix keys whose texts are a goal's geometry (geometryForms).
export const GEOMETRY_KEYS: ReadonlySet<string> = new Set(["geo_prefix", "proset_prefix"]);

// Whether a key's text names a prefix: `prefix`, or any `<x>_prefix`.
export const isPrefixKey = (key: string): boolean => /(^|_)prefix$/i.test(key);

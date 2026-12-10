// NOT ORIGINAL - the people a level port brings with its own models: what it adds to THUG2's
// ped profile lists, kept in its staging folder until thug2-content-pipeline/menu_level/make_menu_level.ts puts them in the data overlay.
//
// A THUG2 ped is built from a profile (scripts\profile_ped.qb: a global structure naming a CAS part per key -
// ped_body / ped_m_head / ped_m_torso / ped_m_legs / ped_m_accessories / ped_f_*, the keys of cas_parts.qb's
// ped_editable_list) and the parts' entries in scripts\cas_ped_m.qb / cas_ped_f.qb ({desc_id mesh=...}: the model's
// files, models\...\<name>.skin.xbx / .tex.xbx / .col.xbx / .cas.xbx). A port adds entries to those files (the user's
// decision, 2026-10-21: add only, THUG2's own entries never changed): `<staging>\peds.json`
//
//   { "cas": { "<part list>": ["<NeverScript structure>", ...] }, "profiles": ["<name> = { ... }", ...] }
//
// written by the converter (writeAdditions), read from every staging folder and applied to the decompiled THUG2 files
// by make_menu_level (casEdit / profileEdit). The models and their animations are files of the staging's models\ and
// anims\ folders (ported_levels.installFiles copies them into the overlay).

import * as fs from "node:fs";
import * as path from "node:path";
import { stagingFolders } from "./ported_levels.ts";

export const FILE = "peds.json";

export interface Additions {
    cas: Record<string, string[]>; // part list (ped_m_head...) -> its new entries, NeverScript structures
    profiles: string[]; // NeverScript globals: `<name> = { ... }`
}

// THUG2's files the part lists are in (the rest: cas_ped_m.qb).
export const FEMALE_LISTS: ReadonlySet<string> = new Set([
    "ped_f_head",
    "ped_f_torso",
    "ped_f_legs",
    "ped_f_accessories",
]);
export const LISTS = [
    "ped_m_head",
    "ped_m_torso",
    "ped_m_legs",
    "ped_m_accessories",
    "ped_body",
    ...FEMALE_LISTS,
] as const;

export function fileOf(list: string): "cas_ped_m" | "cas_ped_f" {
    return FEMALE_LISTS.has(list.toLowerCase()) ? "cas_ped_f" : "cas_ped_m";
}

// What names an entry: a profile's global name, a part's desc_id (a list's entries are told apart by it).
export function profileKey(profile: string): string {
    return (/^\s*([^\s=]+)\s*=/.exec(profile)?.[1] ?? profile).toLowerCase();
}
export function partKey(part: string): string {
    return (/\bdesc_id\s*=\s*([^\s}]+)/i.exec(part)?.[1] ?? part).toLowerCase();
}

// `old` with `added` put in: an entry of the same key is replaced where it stands, the others go at the end.
function mergeEntries(old: readonly string[], added: readonly string[], key: (e: string) => string): string[] {
    const out = [...old];
    const at = new Map(out.map((e, i) => [key(e), i] as const));
    for (const e of added) {
        const i = at.get(key(e));
        if (i === undefined) {
            at.set(key(e), out.length);
            out.push(e);
        } else out[i] = e;
    }
    return out;
}

// The staging folder's peds.json. A whole convert starts from an emptied folder (staging.prepareStaging), so it holds
// just `additions`; a partial one finds the file of the earlier converts and keeps the people of the levels it didn't
// convert: its entries are merged in by profile name / CAS desc_id (a re-converted level's replace their old ones).
export function writeAdditions(staging: string, additions: Additions): void {
    fs.mkdirSync(staging, { recursive: true });
    const file = path.join(staging, FILE);
    let merged = additions;
    if (fs.existsSync(file)) {
        const old = JSON.parse(fs.readFileSync(file, "utf-8")) as Additions;
        const cas: Record<string, string[]> = {};
        for (const [list, entries] of Object.entries(old.cas)) cas[list] = [...entries];
        for (const [list, entries] of Object.entries(additions.cas)) {
            cas[list] = mergeEntries(cas[list] ?? [], entries, partKey);
        }
        merged = { cas, profiles: mergeEntries(old.profiles, additions.profiles, profileKey) };
    }
    fs.writeFileSync(file, `${JSON.stringify(merged, null, 1)}\n`);
}

// Every staging folder's additions in the game folder, merged (in stagingFolders' order).
export function readAdditions(game: string): Additions {
    const all: Additions = { cas: {}, profiles: [] };
    for (const staging of stagingFolders(game)) {
        const file = path.join(game, staging, FILE);
        if (!fs.existsSync(file)) continue;
        const one = JSON.parse(fs.readFileSync(file, "utf-8")) as Additions;
        for (const [list, entries] of Object.entries(one.cas)) all.cas[list] = [...(all.cas[list] ?? []), ...entries];
        all.profiles.push(...one.profiles);
    }
    return all;
}

export function empty(additions: Additions): boolean {
    return !additions.profiles.length && Object.values(additions.cas).every((e) => !e.length);
}

// The decompiled file's `<list> = [ ... ]` with `entries` added at its end (before the line that closes it: a `]` at
// the start of a line, as NeverScript writes top-level arrays).
export function appendToArray(text: string, list: string, entries: readonly string[]): string {
    if (!entries.length) return text;
    const start = new RegExp(`^${list} = \\[\\s*$`, "im").exec(text);
    if (start === null) throw new Error(`no ${list} = [ in the file`);
    // (the file's last array: its __register_checksums__ list on the same line - THUG2's cas_ped_f.qb
    // ped_f_accessories, round THPS4PEDS)
    const close = /^\](?=[ \t]*$|__register_checksums__)/m.exec(text.slice(start.index));
    if (close === null) throw new Error(`${list}: no closing ]`);
    const at = start.index + close.index;
    const added = entries.map((e) => `${e.replace(/^/gm, "    ")}\n`).join("");
    return text.slice(0, at) + added + text.slice(at);
}

// Globals added before the file's __register_checksums__ line (NeverScript's name list), or at its end.
export function appendGlobals(text: string, globals: readonly string[]): string {
    if (!globals.length) return text;
    const added = globals.map((g) => `${g}\n`).join("");
    const register = /^__register_checksums__/m.exec(text);
    if (register === null) return `${text}${text.endsWith("\n") ? "" : "\n"}${added}`;
    return text.slice(0, register.index) + added + text.slice(register.index);
}

// The edits make_menu_level applies (also to Anteara Mod's copies of the files).
export function casEdit(additions: Additions, file: "cas_ped_m" | "cas_ped_f"): (text: string) => string {
    return (text) => {
        let out = text;
        for (const [list, entries] of Object.entries(additions.cas)) {
            if (fileOf(list) === file) out = appendToArray(out, list, entries);
        }
        return out;
    };
}

export function profileEdit(additions: Additions): (text: string) => string {
    return (text) => appendGlobals(text, additions.profiles);
}

// A ported ped on its own rig in a network game (round NETPEDS - the user's decision: every ped authentic, network
// games included). THUG2's scripts\game\ped.qb gives every ped but a pigeon the skater's rig in a network game -
// ped_add_components' `if ((InNetGame) or (LevelIs load_sk5ed) ...)` branch: an animblender with animName
// animload_thps6_human and a skeleton component thps6_human - and ped_init_model's `if InNetGame` the judge's model
// (Peds/Ped_Judge/Ped_Judge.skin), because a network game loads none of a level's animation sets (Levels.qb load_level
// runs load_level_anims only `if ! InNetGame`; skutils.qb do_load_unloadable `if inNetGame { load_peds = 0 }`: the
// network game's smaller Netanims.pre in place of anims.pre - memory). The animblender's set is the one its structure's
// skeletonName names (BlendChannel::configure_from_data 0x00419DD0's channel: ReferenceChecksum, else skeletonName),
// so a ped on THPS4's rig in that branch read THPS4_human's set, unloaded there: "no animation Default in the set
// THPS4_human" (Kona, round THPS4INTRO). A converter that loads a level's sets in a network game too (the level
// structure's extranetanimsscript) puts NET_OWN_RIG on the peds whose sets it loads; with it ped_add_components and
// ped_init_model run their single-player branch in a network game as well (the ped's own skeleton, animations and
// profile model). Peds without it - THUG2's and THUGPRO's levels' - keep THUG2's network branch.
export const NET_OWN_RIG = "NetGameOwnRig";

// The block that opens on `lines[open]` (at or after column `from`): the index of the line its closing brace is on,
// and where on it (the column of the brace that brings the depth back to 0).
function blockEnd(lines: readonly string[], open: number, from = 0): { line: number; column: number } {
    let depth = 0;
    for (let i = open; i < lines.length; i++) {
        const line = lines[i]!.replace(/"[^"]*"/g, (s) => " ".repeat(s.length)); // (braces in strings don't count)
        for (let c = i === open ? from : 0; c < line.length; c++) {
            if (line[c] === "{") depth++;
            else if (line[c] === "}" && --depth === 0) return { line: i, column: c };
        }
    }
    throw new Error(`ped.qb: no end to the block at line ${open + 1}`);
}

function scriptLine(lines: readonly string[], name: string): number {
    const at = lines.findIndex((l) => l.trim().toLowerCase() === `script ${name.toLowerCase()} {`);
    if (at < 0) throw new Error(`ped.qb: no script ${name}`);
    return at;
}

const indent = (lines: readonly string[]): string[] => lines.map((l) => (l.trim() ? `    ${l}` : l));

// THUG2's decompiled scripts\game\ped.qb with NET_OWN_RIG's branch (see there): ped_add_components' network branch
// runs its single-player branch's statements for a ped with the flag, and ped_init_model's network branch is skipped
// for one. Anything else in the file is unchanged; a file that already has the flag is returned as it is.
export function netRigEdit(text: string): string {
    if (new RegExp(`\\b${NET_OWN_RIG}\\b`).test(text)) return text;
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = text.split(/\r?\n/);
    // ped_add_components: if ((InNetGame) or ...) { <net> } else { <own> }
    //   -> if ((InNetGame) or ...) { if GotParam NetGameOwnRig { <own> } else { <net> } } else { <own> }
    const add = scriptLine(lines, "ped_add_components");
    const addEnd = blockEnd(lines, add).line;
    const net = lines.findIndex((l, i) => i > add && i < addEnd && /^\s*if \(\(InNetGame\) or /i.test(l));
    if (net < 0) throw new Error("ped.qb: ped_add_components has no network branch");
    const netEnd = blockEnd(lines, net);
    if (!/^\s*\} else \{\s*$/.test(lines[netEnd.line]!))
        throw new Error("ped.qb: ped_add_components' network branch has no else");
    const ownEnd = blockEnd(lines, netEnd.line, netEnd.column + 1).line;
    const netBody = lines.slice(net + 1, netEnd.line);
    const ownBody = lines.slice(netEnd.line + 1, ownEnd);
    const pad = /^\s*/.exec(lines[net]!)![0];
    lines.splice(
        net + 1,
        netEnd.line - net - 1,
        `${pad}    if GotParam ${NET_OWN_RIG} {`,
        ...indent(ownBody),
        `${pad}    } else {`,
        ...indent(netBody),
        `${pad}    } `,
    );
    // ped_init_model: if InNetGame { <net, ending in return> } -> if InNetGame { if ! GotParam NetGameOwnRig { <net> } }
    const init = scriptLine(lines, "ped_init_model");
    const initNet = lines.findIndex((l, i) => i > init && /^\s*if InNetGame \{\s*$/i.test(l));
    const initEnd = initNet < 0 ? -1 : blockEnd(lines, initNet).line;
    if (initNet < 0 || initEnd >= blockEnd(lines, init).line)
        throw new Error("ped.qb: ped_init_model has no network branch");
    const initPad = /^\s*/.exec(lines[initNet]!)![0];
    lines.splice(
        initNet + 1,
        initEnd - initNet - 1,
        `${initPad}    if ! GotParam ${NET_OWN_RIG} {`,
        ...indent(lines.slice(initNet + 1, initEnd)),
        `${initPad}    } `,
    );
    return lines.join(eol);
}

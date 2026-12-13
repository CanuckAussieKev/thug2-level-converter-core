// NOT ORIGINAL - a ported career's tricks, from its game's own files (round CAREERMOVES; in the core since round
// BATCH7 - the THPS3 and THPS4 converters had the same module): the game's scripts staged for the content pipeline's
// trick set (thug2-content-pipeline menu_level/career_tricks.ts makes the set from them) and the career profile's
// default key bindings (the careers json's `skater_profile`, round CAREERPROFILE) from the game's skater profiles.

import * as fs from "node:fs";
import * as path from "node:path";
import * as qb from "./qb.ts";
import { Name, type QbValue, Struct } from "./qb.ts";

// The careers folder's folder of the game's scripts (the careers json's trick_set.scripts).
export const SCRIPTS_FOLDER = (id: string): string => `${id}_scripts`;

export interface SpecialSlot {
    trickslot: string;
    trickname: string;
}
export interface Bindings {
    trick_mapping: Record<string, string>;
    specials: SpecialSlot[];
}
export interface SkaterProfile extends Bindings {
    skaters: Record<string, Bindings>;
    source: string;
}

// A profile holds 10 special slots (THUG2's and the source games' skater profiles: specials' 10 - 12 entries, the
// slots past max_specials Unassigned).
const SPECIAL_SLOTS = 10;
const UNASSIGNED = qb.checksum("Unassigned");

// The game's .qb files of `folder` copied into `out` (as the game has them: the pipeline reads them).
export function stageScripts(folder: string, out: string): number {
    fs.mkdirSync(out, { recursive: true });
    let count = 0;
    for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!e.isFile() || e.name.startsWith(".") || !e.name.toLowerCase().endsWith(".qb")) continue;
        fs.copyFileSync(path.join(folder, e.name), path.join(out, e.name));
        count++;
    }
    return count;
}

const isStruct = (v: QbValue | undefined): v is Struct => v instanceof Struct;

// The game's scripts read for skaterProfile: each file whose globals this reader can read; the others' names in
// `unread` (THPS4's cas_skater_*.qb hold script tokens inside values - not the skater profiles' files; the content
// pipeline's career_tricks.ts reads the staged scripts the same way).
export function readScripts(sources: readonly { data: Uint8Array; label: string }[]): {
    files: qb.QbFile[];
    unread: string[];
} {
    const files: qb.QbFile[] = [];
    const unread: string[] = [];
    for (const s of sources) {
        try {
            files.push(new qb.QbFile(s.data, s.label));
        } catch {
            unread.push(s.label);
        }
    }
    return { files, unread };
}

// The game's skater profiles (any global array of structures with a name and a default_trick_mapping - THPS3's and
// THPS4's skater_profile.qb master_skater_list) as the career profile's bindings: each skater's key map, whole (its
// default_trick_mapping global, aliases followed, the key-map groups it names - THPS3's VertLip, FreestyleFlips... -
// merged in), and its specials. The custom skater's are every skater's (the top level); each other skater's are its
// own (`skaters`, by the source game's skater name - THUG2's templates of the same name take them).
export function skaterProfile(files: readonly qb.QbFile[], source: string): SkaterProfile | undefined {
    const globals = new Map<number, QbValue>();
    const names = new Map<number, string>();
    for (const f of files) {
        for (const [k, v] of f.names) names.set(k, v);
        for (const [k, v] of f.globals) globals.set(k.value, v);
    }
    const text = (v: number): string => {
        const n = names.get(v);
        if (n === undefined) throw new Error(`skater profile: checksum ${v.toString(16)} has no name`);
        return n;
    };
    // a key map, whole
    const keyMap = (start: number): Record<string, string> => {
        const out: Record<string, string> = {};
        const seen = new Set<number>();
        const add = (name: number): void => {
            if (seen.has(name)) return;
            seen.add(name);
            let v = globals.get(name);
            while (v instanceof Name) {
                if (seen.has(v.value)) return;
                seen.add(v.value);
                v = globals.get(v.value);
            }
            if (!isStruct(v)) return;
            for (const [k, x] of v.entries) {
                if (k === null && x instanceof Name) add(x.value);
                else if (k !== null && x instanceof Name) out[text(k.value)] = text(x.value);
            }
        };
        add(start);
        return out;
    };
    const specialsOf = (v: QbValue | undefined): SpecialSlot[] => {
        const list = isStruct(v) ? v.entries.find(([k, x]) => k === null && Array.isArray(x))?.[1] : v;
        const out: SpecialSlot[] = [];
        for (const s of Array.isArray(list) ? list : []) {
            if (!isStruct(s) || out.length >= SPECIAL_SLOTS) continue;
            const slot = s.get("trickslot");
            const trick = s.get("trickname");
            if (slot instanceof Name && trick instanceof Name)
                out.push(
                    slot.value === UNASSIGNED || trick.value === UNASSIGNED
                        ? { trickslot: "Unassigned", trickname: "Unassigned" }
                        : { trickslot: text(slot.value), trickname: text(trick.value) },
                );
        }
        return out;
    };
    const skaters: Record<string, Bindings> = {};
    let custom: Bindings | undefined;
    for (const [, v] of globals) {
        if (!Array.isArray(v)) continue;
        for (const e of v) {
            if (!isStruct(e)) continue;
            const mapping = e.get("default_trick_mapping");
            const name = e.get("name");
            if (!(mapping instanceof Name) || !(name instanceof Name)) continue;
            const own = { trick_mapping: keyMap(mapping.value), specials: specialsOf(e.get("specials")) };
            if (text(name.value).toLowerCase() === "custom") custom = own;
            else skaters[text(name.value)] = own;
        }
    }
    if (custom === undefined) return undefined;
    return { ...custom, skaters, source };
}

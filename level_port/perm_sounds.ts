// NOT ORIGINAL - the sounds a source game's scripts load (round GLOBALSFX3: the THPS3 / THPS4 converters' permSounds,
// the same text in both, and the careers' scripts the pipeline builds from).
//
// A source game loads the sounds every level plays in one start-up script (THPS3: LoadPermSFX, THPS4: LoadPermSounds,
// skater_sfx.qb: LoadSound with FLAG_PERM); THUG2's engine has one flat sound table by the name without its folders.

import { checksum } from "./qb.ts";
import { EOL, type Source, type Tok } from "./script_port.ts";

const LOAD_SOUND = checksum("LoadSound");
const FLAG_PERM = checksum("FLAG_PERM");

export interface PermSound {
    path: string; // LoadSound's file as the game writes it ("Shared\\Goals\\GapSound")
    name: number; // the checksum of the name without its folders - what the scripts play it by
    params: Tok[]; // what follows the file (vol = 100 ...), without FLAG_PERM
}

export const baseName = (file: string): string => file.split(/[\\/]/).filter(Boolean).pop() ?? file;
const textOf = (t: Tok): string => t.p.toString("latin1").replace(/\0+$/, "");

function statementsOf(body: readonly Tok[]): Tok[][] {
    const statements: Tok[][] = [[]];
    for (const tok of body) {
        if (EOL.includes(tok.t)) statements.push([]);
        else statements[statements.length - 1]!.push(tok);
    }
    return statements;
}

// The LoadSound statements of a game's start-up script `entry` (and the scripts it calls, each once), in order.
export function permSounds(sfx: Source, entry: string): PermSound[] {
    const out: PermSound[] = [];
    const seen = new Set<number>();
    const visit = (script: number): void => {
        const body = sfx.scripts.get(script);
        if (body === undefined || seen.has(script)) return;
        seen.add(script);
        for (const st of statementsOf(body)) {
            const head = st[0];
            if (head === undefined || head.t !== 0x16) continue;
            const command = head.p.readUInt32LE(0);
            if (command === LOAD_SOUND && st[1]?.t === 0x1b) {
                const file = textOf(st[1]);
                out.push({
                    path: file,
                    name: checksum(baseName(file)),
                    params: st.slice(2).filter((t) => !(t.t === 0x16 && t.p.readUInt32LE(0) === FLAG_PERM)),
                });
            } else visit(command);
        }
    };
    visit(checksum(entry));
    return out;
}

// The sounds a game's scripts load, by the checksum of their name: the first LoadSound of a name with a folder in its
// path (a bare `LoadSound "FallPungee"` is the same sound as `Shared\FallPungee`), with its parameters.
export function loadableSounds(sources: readonly Source[]): Map<number, PermSound> {
    const out = new Map<number, PermSound>();
    for (const src of sources)
        for (const body of src.scripts.values())
            for (const st of statementsOf(body)) {
                const head = st[0];
                if (head === undefined || head.t !== 0x16 || head.p.readUInt32LE(0) !== LOAD_SOUND) continue;
                if (st[1]?.t !== 0x1b) continue;
                const file = textOf(st[1]);
                const name = checksum(baseName(file));
                const have = out.get(name);
                if (have !== undefined && (/[\\/]/.test(have.path) || !/[\\/]/.test(file))) continue;
                out.set(name, {
                    path: file,
                    name,
                    params: st.slice(2).filter((t) => !(t.t === 0x16 && t.p.readUInt32LE(0) === FLAG_PERM)),
                });
            }
    return out;
}

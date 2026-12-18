// NOT ORIGINAL - a kill's DeathSound against the sounds its level loads (round GLOBALSFX3).
//
//   node level_port/death_sound_audit.ts <converter's output folder>
//
// Per level of the output, over its .qb files (free skate and career): each `DeathSound = <name>` a script gives, how many
// times, and whether a LoadSound of the level's files loads the name (the file's name without its folders; THUG2's own
// always-loaded sounds - FallPungee_11, BailSlap01... - are not loaded by the level: NOT LOADED, as THUG2's). Exit code 0.

import * as fs from "node:fs";
import * as path from "node:path";
import { helpFromHeader, isMain, print, runMain } from "../lib/cli.ts";
import { Source } from "./script_port.ts";

const base = (file: string): string => file.split(/[\\/]/).filter(Boolean).pop()!.toLowerCase();

export interface DeathSounds {
    level: string;
    sound: string;
    kills: number;
    loaded: boolean;
}

export function auditDeathSounds(out: string): DeathSounds[] {
    const rows: DeathSounds[] = [];
    const root = path.join(out, "levels");
    for (const level of fs.readdirSync(root).sort()) {
        const dir = path.join(root, level);
        if (!fs.statSync(dir).isDirectory()) continue;
        const loaded = new Set<string>();
        const deaths = new Map<string, number>();
        for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".qb"))) {
            let source: Source | null = null;
            for (const wide of [false, true])
                try {
                    source = new Source(fs.readFileSync(path.join(dir, file)), file, wide);
                    break;
                } catch {
                    // the other word size
                }
            if (source === null) continue;
            for (const body of source.scripts.values())
                for (let i = 0; i + 2 < body.length; i++) {
                    const [a, b, c] = [body[i]!, body[i + 1]!, body[i + 2]!];
                    if (a.t !== 0x16) continue;
                    const name = source.names.get(a.p.readUInt32LE(0));
                    if (name === "LoadSound" && b.t === 0x1b)
                        loaded.add(base(b.p.toString("latin1").replace(/\0+$/, "")));
                    else if (name === "DeathSound" && b.t === 0x07 && c.t === 0x16) {
                        const sound = (source.names.get(c.p.readUInt32LE(0)) ?? "?").toLowerCase();
                        deaths.set(sound, (deaths.get(sound) ?? 0) + 1);
                    }
                }
        }
        for (const [sound, kills] of deaths) rows.push({ level, sound, kills, loaded: loaded.has(sound) });
    }
    return rows;
}

export function main(argv: string[]): number {
    if (argv.length !== 1 || argv[0]!.startsWith("-")) {
        print(helpFromHeader(import.meta.url));
        return 2;
    }
    const rows = auditDeathSounds(argv[0]!);
    for (const r of rows) print(`${r.level} ${r.sound} x${r.kills} ${r.loaded ? "loaded" : "NOT LOADED"}`);
    print(
        `${rows.reduce((n, r) => n + r.kills, 0)} kills with a DeathSound in ${new Set(rows.map((r) => r.level)).size} levels`,
    );
    return 0;
}

if (isMain(import.meta.url)) runMain(() => main(process.argv.slice(2)));

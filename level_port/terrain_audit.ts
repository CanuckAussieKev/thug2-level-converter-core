// NOT ORIGINAL - audit of the terrain sounds of converted levels: which collision faces' terrains the level's
// LoadTerrain loads the sounds of (THUG2 plays a terrain's rolling, landing and grinding sounds only for the terrains
// a level loaded - nodes.loadTerrainNs), and which terrains THUG2 has sounds for at all.
//
//   node level_port/terrain_audit.ts <levels folder | level folder> ... [--terrain-ns <terrain.ns>] [--thug2 <game folder>]
//
// A level folder holds <name>.col.xbx and the level's scripts as <name>.ts / .ns (or .qb, decompiled with NeverScript). THUG2's sound tables are read from
// scripts\game\terrain.ns (--terrain-ns, or <game folder>\Data\scripts\game\terrain.ns - the unpacked game). Prints
// per level the faces whose terrain is not loaded ("silent") and, over all levels, the same per terrain.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { helpFromHeader, isMain, print, runMain } from "../lib/cli.ts";
import { requireNs } from "../lib/neverscript.ts";
import * as thug2Col from "./thug2_col.ts";
import { THUG2_TERRAIN_TABLE, THUG2_TERRAINS_WITHOUT_SOUNDS } from "./thug2_material.ts";

// THUG2's sound table per terrain: the actions (TA_ROLL, TA_LAND...) with their sound file, from terrain.ns's
// STANDARD_TERRAIN_<name> blocks. A terrain without a block is not in the map.
export function thug2Sounds(terrainNs: string): Map<string, Map<string, string>> {
    const out = new Map<string, Map<string, string>>();
    for (const block of terrainNs.matchAll(/^STANDARD_TERRAIN_(\w+) = \{\n([\s\S]*?)\n\}/gm)) {
        const actions = new Map<string, string>();
        for (const a of block[2]!.matchAll(
            /\bTA_(\w+)=\{?\s*(?:soundAction=\{)?\s*(?:chance=\d+\s*)?sound="([^"]+)"/g,
        )) {
            if (!actions.has(a[1]!)) actions.set(a[1]!, a[2]!.replace(/\\\\/g, "\\"));
        }
        // (an action given as a list of choices: its first sound)
        for (const a of block[2]!.matchAll(/\bTA_(\w+)=\[[\s\S]*?sound="([^"]+)"/g)) {
            if (!actions.has(a[1]!)) actions.set(a[1]!, a[2]!.replace(/\\\\/g, "\\"));
        }
        for (const a of block[2]!.matchAll(/\bTA_(\w+)=/g)) if (!actions.has(a[1]!)) actions.set(a[1]!, "");
        out.set(block[1]!, actions);
    }
    return out;
}

// The terrains a level's script text loads (LoadTerrainSounds terrain=TERRAIN_X, in .ns or .ts form).
export function loadedTerrains(text: string): Set<string> {
    const found = new Set<string>();
    for (const m of text.matchAll(/LoadTerrainSounds\s*\(?\s*\{?\s*terrain[:=]\s*(?:N\.)?TERRAIN_(\w+)/g))
        found.add(m[1]!);
    return found;
}

// load_level runs SetTerrainDefault before the level's LoadTerrain (nodes.TERRAINS' comment).
const ALWAYS_LOADED = "DEFAULT";

export interface LevelTerrains {
    faces: number;
    perTerrain: Map<string, number>; // faces per terrain name ("#<n>" for an index THUG2's table lacks)
    silent: Map<string, number>; // faces whose terrain the level doesn't load
}

export function auditLevel(
    col: { objects: readonly { faces: readonly (readonly number[])[] }[] },
    loaded: ReadonlySet<string>,
    sounds: ReadonlyMap<string, unknown>,
): LevelTerrains {
    const result: LevelTerrains = { faces: 0, perTerrain: new Map(), silent: new Map() };
    for (const o of col.objects) {
        for (const f of o.faces) {
            const name = THUG2_TERRAIN_TABLE[f[1]!] ?? `#${f[1]}`;
            result.faces += 1;
            result.perTerrain.set(name, (result.perTerrain.get(name) ?? 0) + 1);
            // silent: nothing loaded for it, though THUG2 has a sound table for the terrain
            if (!loaded.has(name) && name !== ALWAYS_LOADED && sounds.has(name))
                result.silent.set(name, (result.silent.get(name) ?? 0) + 1);
        }
    }
    return result;
}

function levelFolders(given: string): string[] {
    const own = path.basename(given);
    if (fs.existsSync(path.join(given, `${own}.col.xbx`))) return [given];
    return fs
        .readdirSync(given, { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(given, d.name, `${d.name}.col.xbx`)))
        .map((d) => path.join(given, d.name))
        .sort();
}

// The level's script text: <name>.ts / .ns, else its .qb decompiled with NeverScript (a converter's output).
function scriptText(folder: string): string | null {
    const name = path.basename(folder);
    for (const ext of [".ts", ".ns"]) {
        const file = path.join(folder, `${name}${ext}`);
        if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
    }
    const qb = path.join(folder, `${name}.qb`);
    if (!fs.existsSync(qb)) return null;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "terrain_audit-"));
    try {
        const out = path.join(tmp, "x.ns");
        const result = spawnSync(requireNs(), ["-d", qb, "-o", out], { cwd: tmp });
        if (result.error) throw result.error;
        return fs.readFileSync(out, "utf8");
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

async function main(): Promise<number> {
    const args = process.argv.slice(2);
    let terrainNs: string | null = null;
    const folders: string[] = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === "--terrain-ns") terrainNs = args[++i]!;
        else if (args[i] === "--thug2") terrainNs = path.join(args[++i]!, "Data", "scripts", "game", "terrain.ns");
        else folders.push(args[i]!);
    }
    if (terrainNs === null || folders.length === 0)
        throw new Error("usage: terrain_audit.ts <levels> ... --terrain-ns <file> | --thug2 <game folder>");
    const sounds = thug2Sounds(fs.readFileSync(terrainNs, "utf8"));
    for (const t of THUG2_TERRAINS_WITHOUT_SOUNDS)
        if (sounds.has(t)) print(`note: ${t} has a sound table now - THUG2_TERRAINS_WITHOUT_SOUNDS is out of date`);
    for (const t of THUG2_TERRAIN_TABLE) {
        if (!sounds.has(t) && !THUG2_TERRAINS_WITHOUT_SOUNDS.includes(t))
            print(`note: ${t} has no sound table - add it to THUG2_TERRAINS_WITHOUT_SOUNDS`);
    }
    const total: LevelTerrains = { faces: 0, perTerrain: new Map(), silent: new Map() };
    for (const given of folders) {
        for (const folder of levelFolders(given)) {
            const name = path.basename(folder);
            const text = scriptText(folder);
            if (text === null) {
                print(`${name}: no ${name}.ts / ${name}.ns - skipped`);
                continue;
            }
            const col = thug2Col.readCol(fs.readFileSync(path.join(folder, `${name}.col.xbx`)), name, [10], {
                tree: false,
            });
            const r = auditLevel(col, loadedTerrains(text), sounds);
            const silent = [...r.silent.values()].reduce((a, b) => a + b, 0);
            const detail = [...r.silent]
                .sort((a, b) => b[1] - a[1])
                .map(([t, n]) => `${t} ${n}`)
                .join(", ");
            print(`${name}: ${r.faces} faces, ${silent} silent${detail ? ` (${detail})` : ""}`);
            total.faces += r.faces;
            for (const [t, n] of r.perTerrain) total.perTerrain.set(t, (total.perTerrain.get(t) ?? 0) + n);
            for (const [t, n] of r.silent) total.silent.set(t, (total.silent.get(t) ?? 0) + n);
        }
    }
    const silent = [...total.silent.values()].reduce((a, b) => a + b, 0);
    print(`total: ${total.faces} faces, ${silent} silent`);
    for (const [t, n] of [...total.silent].sort((a, b) => b[1] - a[1]))
        print(`  ${t}: ${n} of ${total.perTerrain.get(t)} faces`);
    return 0;
}

if (isMain(import.meta.url)) {
    helpFromHeader(import.meta.url);
    await runMain(() => main());
}

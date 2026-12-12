// NOT ORIGINAL - the drop audit (round NODROP): every statement, script or node a converter leaves out of a level,
// counted by its reason, so a run over every level of a game shows what a port still loses. Off unless the environment
// names a file: THUG2_DROP_AUDIT=<file.jsonl> - each converter process appends one line per (scope, part, reason) when
// it exits: {"scope": "thps4/sch", "part": "career", "reason": "left out: StopStream", "count": 3}.
// Converters say where they are with setDropScope (the game and level being converted); a translator's part (free
// skate, career, a model's scripts...) is its TranslatorOptions.auditPart. Run the converters with it set (each level of
// a game, free skate and careers), then this module's command sums the lines - by game, part and class, before / after.

import * as fs from "node:fs";
import { isMain, runMain } from "../lib/cli.ts";

let scope = process.env["THUG2_DROP_SCOPE"] ?? "";
const counts = new Map<string, number>(); // JSON [scope, part, reason] -> count
let hooked = false;

export function auditing(): boolean {
    return !!process.env["THUG2_DROP_AUDIT"];
}

// The game and level being converted ("thps4/sch"): every drop recorded from here on is counted under it.
export function setDropScope(value: string): void {
    scope = value;
}

export function dropScope(): string {
    return scope;
}

// A translation's drops: {reason: count} under the current scope (or the one given) and a part. A later call for the same
// scope and part replaces them (a converter that translates again - THPS4's career rounds - counts its last
// translation once); recordDrop adds.
export function recordDrops(part: string, reasons: ReadonlyMap<string, number>, at: string = scope): void {
    if (!auditing()) return;
    const prefix = JSON.stringify([at, part]).slice(0, -1);
    for (const key of [...counts.keys()]) if (key.startsWith(`${prefix},`)) counts.delete(key);
    for (const [reason, n] of reasons) add(at, part, reason, n);
}

export function recordDrop(part: string, reason: string, n = 1, at: string = scope): void {
    if (!auditing()) return;
    add(at, part, reason, n);
}

function add(at: string, part: string, reason: string, n: number): void {
    const key = JSON.stringify([at, part, reason]);
    counts.set(key, (counts.get(key) ?? 0) + n);
    if (!hooked) {
        hooked = true;
        process.on("exit", flush);
    }
}

function flush(): void {
    const file = process.env["THUG2_DROP_AUDIT"];
    if (!file || !counts.size) return;
    const lines: string[] = [];
    for (const [key, count] of counts) {
        const [s, part, reason] = JSON.parse(key) as [string, string, string];
        lines.push(JSON.stringify({ scope: s, part, reason, count }));
    }
    fs.appendFileSync(file, `${lines.join("\n")}\n`, "utf-8");
    counts.clear();
}

// The audit lines of a file (THUG2_DROP_AUDIT's), summed by scope, part and reason.
export interface DropLine {
    scope: string;
    part: string;
    reason: string;
    count: number;
}

export function readDrops(file: string): DropLine[] {
    const sums = new Map<string, DropLine>();
    for (const line of fs.readFileSync(file, "utf-8").split(/\r?\n/)) {
        if (!line.trim()) continue;
        const d = JSON.parse(line) as DropLine;
        const key = JSON.stringify([d.scope, d.part, d.reason]);
        const had = sums.get(key);
        if (had) had.count += d.count;
        else sums.set(key, { ...d });
    }
    return [...sums.values()];
}

// A reason's class: the reason without the name it is about ("left out: StopStream" -> "left out"), the name apart.
export function reasonClass(reason: string): [string, string] {
    const at = reason.indexOf(": ");
    return at < 0 ? [reason, ""] : [reason.slice(0, at), reason.slice(at + 2)];
}

// The audit's table: per game, part and reason class, the count (and before -> after with a second file).
export function summary(after: readonly DropLine[], before: readonly DropLine[] | null = null): string[] {
    const sum = (lines: readonly DropLine[]): Map<string, number> => {
        const out = new Map<string, number>();
        for (const d of lines) {
            const game = d.scope.split("/")[0] ?? d.scope;
            const key = `${game}\t${d.part}\t${reasonClass(d.reason)[0]}`;
            out.set(key, (out.get(key) ?? 0) + d.count);
        }
        return out;
    };
    const a = sum(after);
    const b = before === null ? null : sum(before);
    const keys = [...new Set([...a.keys(), ...(b?.keys() ?? [])])].sort();
    const out = [b === null ? "game\tpart\tclass\tcount" : "game\tpart\tclass\tbefore\tafter"];
    let totalA = 0;
    let totalB = 0;
    for (const k of keys) {
        totalA += a.get(k) ?? 0;
        totalB += b?.get(k) ?? 0;
        out.push(b === null ? `${k}\t${a.get(k) ?? 0}` : `${k}\t${b.get(k) ?? 0}\t${a.get(k) ?? 0}`);
    }
    out.push(b === null ? `total\t\t\t${totalA}` : `total\t\t\t${totalB}\t${totalA}`);
    return out;
}

// node level_port/drop_audit.ts <after.jsonl> [<before.jsonl>] [--detail <class>]: the table; --detail lists the
// reasons (with their names, by level) of one class.
export function main(argv: readonly string[] = process.argv.slice(2)): number {
    const at = argv.indexOf("--detail");
    const detail = at >= 0 ? argv[at + 1] : undefined;
    const files = argv.filter((_, i) => at < 0 || (i !== at && i !== at + 1));
    if (!files.length) {
        process.stderr.write("usage: drop_audit.ts <after.jsonl> [<before.jsonl>] [--detail <class>]\n");
        return 2;
    }
    const after = readDrops(files[0]!);
    const before = files[1] !== undefined ? readDrops(files[1]) : null;
    if (detail !== undefined) {
        const rows = after
            .filter((d) => reasonClass(d.reason)[0] === detail || d.part === detail)
            .sort((x, y) => `${x.scope}${x.reason}`.localeCompare(`${y.scope}${y.reason}`));
        for (const d of rows) process.stdout.write(`${d.scope}\t${d.part}\t${d.reason}\t${d.count}\n`);
        return 0;
    }
    process.stdout.write(`${summary(after, before).join("\n")}\n`);
    return 0;
}

if (isMain(import.meta.url)) await runMain(() => main());

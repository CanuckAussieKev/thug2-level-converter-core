// NOT ORIGINAL - a definition's layout: what turns its canonical writing (qb_writer.ts, from the TypeScript and its
// data) into the bytes of the file it was made from. The IR - and the TypeScript - keep what a file means, not how its
// source was laid out: blank lines and where a statement or a structure breaks its lines, commas, parentheses around a
// single value, `<x> =` for `x =`, an anonymous structure among a call's arguments, a global's members the game
// merges, numbered line ends (02 <line>), the end token's padding. The layout is the shortest edit of the canonical
// tokens into the file's (token_diff.ts), the jumps whose target it moves and the numbered line ends' numbers. A
// definition edited since has other canonical bytes: its layout no longer applies and it is written canonically
// (compile_qb.ts) - the same meaning, its own layout.
import { tokens } from "../qb.ts";
import { anchoredDiff } from "./token_diff.ts";

// One token: where it is, its bytes, how it compares (a line end of either form alike, a jump by its kind, a Random by
// its table without its distances) and its jumps' targets (token indices; -1 outside the definition).
type Token = { start: number; bytes: Buffer; op: number; key: string; targets: number[] };

const JUMP16 = new Set([0x47, 0x48, 0x49]);
const RANDOM = new Set([0x2f, 0x37, 0x40, 0x41]);
const isEol = (op: number) => op === 0x01 || op === 0x02;

// The jump distances' places in a token (its byte offset) and where each lands, from its own bytes at `start`.
function slots(t: { op: number; bytes: Buffer }, start: number): { at: number; target: number; width: 2 | 4 }[] {
    if (JUMP16.has(t.op)) return [{ at: 1, target: start + 1 + t.bytes.readUInt16LE(1), width: 2 }];
    if (t.op === 0x2e) return [{ at: 1, target: start + 5 + t.bytes.readInt32LE(1), width: 4 }];
    if (RANDOM.has(t.op)) {
        const count = t.bytes.readUInt32LE(1);
        const table = 5 + 2 * count;
        return Array.from({ length: count }, (_, i) => ({
            at: table + 4 * i,
            target: start + table + 4 * i + 4 + t.bytes.readInt32LE(table + 4 * i),
            width: 4 as const,
        }));
    }
    return [];
}

export function qbTokens(bytes: Buffer): Token[] {
    const out: Token[] = [];
    const index = new Map<number, number>();
    for (const [start, op] of tokens(bytes, true)) {
        index.set(start, out.length);
        out.push({ start, bytes: Buffer.alloc(0), op, key: "", targets: [] });
        if (op === 0x00) break;
    }
    out.forEach((t, i) => {
        const end = i + 1 < out.length ? out[i + 1]!.start : bytes.length;
        t.bytes = bytes.subarray(t.start, end);
    });
    index.set(bytes.length, out.length);
    for (const t of out) {
        t.key = isEol(t.op)
            ? "\n"
            : JUMP16.has(t.op) || t.op === 0x2e
              ? `j${t.op}`
              : RANDOM.has(t.op)
                ? `r${t.bytes.subarray(0, 5 + 2 * t.bytes.readUInt32LE(1)).toString("hex")}`
                : t.bytes.toString("hex");
        t.targets = slots(t, t.start).map((s) => index.get(s.target) ?? -1);
    }
    return out;
}

// What the layout holds: the edits (=n keep, -n delete, +<hex> insert - tokens), the kept jumps landing elsewhere
// (<slot>:<token>, or <slot>:~<distance> outside the definition) and the line ends' forms when one is numbered
// (p<n>: n plain, +<d>x<n>: n numbered, each d past the one before).
export type DefLayout = { e?: string; j?: string; l?: string };

type Placed = { bytes: Buffer; op: number; targets: (number | null)[]; canonical: boolean };

// The canonical tokens with the edits applied (jumps not yet placed): each kept token's canonical index mapped.
function edited(c: Token[], edits: string | undefined): { out: Placed[]; map: Int32Array } {
    const out: Placed[] = [];
    const map = new Int32Array(c.length + 1);
    let ci = 0;
    const keep = (n: number) => {
        for (let k = 0; k < n; k++, ci++) {
            if (ci >= c.length) throw Error("a layout that keeps more tokens than there are");
            map[ci] = out.length;
            const t = c[ci]!;
            out.push({ bytes: t.bytes, op: t.op, targets: t.targets.map((x) => x), canonical: true });
        }
    };
    for (const step of (edits ?? `=${c.length}`).split(",").filter(Boolean)) {
        if (step[0] === "=") keep(Number(step.slice(1)));
        else if (step[0] === "-") {
            const n = Number(step.slice(1));
            for (let k = 0; k < n; k++, ci++) map[ci] = out.length;
        } else if (step[0] === "+") {
            const bytes = Buffer.from(step.slice(1), "hex");
            const inserted = qbTokens(bytes);
            for (const t of inserted) out.push({ bytes: t.bytes, op: t.op, targets: [], canonical: false });
        } else throw Error(`a layout step ${step}`);
    }
    if (edits !== undefined) keep(c.length - ci);
    map[c.length] = out.length;
    // (a kept jump's target: where its canonical target token went)
    for (const t of out) if (t.canonical) t.targets = t.targets.map((x) => (x === null || x < 0 ? null : map[x]!));
    return { out, map };
}

function serialize(out: Placed[], fixes: Map<number, string>, lines: (number | 0)[] | undefined): Buffer {
    // (line ends' forms first: their sizes place everything after them)
    let eol = 0;
    const parts = out.map((t) => {
        if (!isEol(t.op) || lines === undefined) return Buffer.from(t.bytes);
        const line = lines[eol++];
        if (line === undefined) throw Error("a layout with fewer line ends than the definition");
        if (line === 0) return Buffer.from([0x01]);
        const b = Buffer.alloc(5);
        b[0] = 0x02;
        b.writeUInt32LE(line >>> 0, 1);
        return b;
    });
    const starts: number[] = [];
    let at = 0;
    for (const p of parts) {
        starts.push(at);
        at += p.length;
    }
    starts.push(at);
    let slot = 0;
    out.forEach((t, i) => {
        const part = parts[i]!;
        const places = slots({ op: t.op, bytes: part }, starts[i]!);
        places.forEach((s, k) => {
            const fix = fixes.get(slot++);
            let distance: number | undefined;
            const base = starts[i]! + (s.width === 2 ? s.at : s.at + 4);
            if (fix !== undefined) {
                if (fix.startsWith("~")) distance = Number(fix.slice(1));
                else distance = starts[Number(fix)]! - base;
            } else if (t.canonical) {
                const target = t.targets[k];
                if (target === null || target === undefined) throw Error("a jump with no target and no fix");
                distance = starts[target]! - base;
            }
            if (distance === undefined) return; // (an inserted jump: its own bytes, as in the file)
            if (s.width === 2) part.writeUInt16LE(distance, s.at);
            else part.writeInt32LE(distance, s.at);
        });
    });
    return Buffer.concat(parts);
}

const encodeLines = (forms: number[]): string => {
    const runs: string[] = [];
    let prev = 0;
    for (let i = 0; i < forms.length; ) {
        const v = forms[i]!;
        let j = i + 1;
        if (v === 0) {
            while (j < forms.length && forms[j] === 0) j++;
            runs.push(`p${j - i}`);
        } else {
            const d = v - prev;
            let last = v;
            while (j < forms.length && forms[j] !== 0 && forms[j]! - last === d) last = forms[j++]!;
            runs.push(`${d >= 0 ? "+" : ""}${d}x${j - i}`);
            prev = last;
        }
        i = j;
    }
    return runs.join(",");
};
const decodeLines = (text: string): number[] => {
    const out: number[] = [];
    let prev = 0;
    for (const run of text.split(",")) {
        if (run[0] === "p") for (let k = Number(run.slice(1)); k > 0; k--) out.push(0);
        else {
            const [d, n] = run.split("x").map(Number) as [number, number];
            for (let k = 0; k < n; k++) {
                prev += d;
                out.push(prev);
            }
        }
    }
    return out;
};

// The layout turning `canonical` into `original` (null: they are the same).
export function layoutOf(canonical: Buffer, original: Buffer): DefLayout | null {
    if (canonical.equals(original)) return null;
    const c = qbTokens(canonical);
    const o = qbTokens(original);
    const edits = anchoredDiff(
        c.map((t) => t.key),
        o.map((t) => t.key),
        (key) => key === "\n" || key === "09",
    );
    // (insertions: the file's tokens, in place)
    let oi = 0;
    const steps: string[] = [];
    for (const e of edits) {
        if (e.op === "keep") {
            steps.push(`=${e.n}`);
            oi += e.n;
        } else if (e.op === "delete") steps.push(`-${e.n}`);
        else {
            // (with numbered line ends their forms are in `l`: an inserted one written plain)
            const numbered = o.some((t) => t.op === 0x02);
            const bytes = o.slice(oi, oi + e.n).map((t) => (numbered && isEol(t.op) ? Buffer.from([1]) : t.bytes));
            steps.push(`+${Buffer.concat(bytes).toString("hex")}`);
            oi += e.n;
        }
    }
    if (steps.at(-1)?.startsWith("=")) steps.pop(); // (the rest kept)
    const layout: DefLayout = {};
    const e = steps.join(",");
    if (e !== `=${c.length}` && e !== "") layout.e = e;
    const { out } = edited(c, layout.e);
    if (out.length !== o.length) throw Error("a layout's edits don't give the file's tokens");
    // The kept jumps landing elsewhere than in the file.
    const fixes: string[] = [];
    let slot = 0;
    out.forEach((t, i) => {
        const want = o[i]!.targets;
        const places = slots(o[i]!, o[i]!.start);
        places.forEach((s, k) => {
            const n = slot++;
            if (!t.canonical) return;
            if (want[k]! < 0) {
                const base = o[i]!.start + (s.width === 2 ? s.at : s.at + 4);
                fixes.push(`${n}:~${s.target - base}`);
            } else if (t.targets[k] !== want[k]) fixes.push(`${n}:${want[k]}`);
        });
    });
    if (fixes.length) layout.j = fixes.join(",");
    if (o.some((t) => t.op === 0x02))
        layout.l = encodeLines(o.filter((t) => isEol(t.op)).map((t) => (t.op === 0x02 ? t.bytes.readUInt32LE(1) : 0)));
    const back = applyLayout(canonical, layout);
    if (!back.equals(original)) throw Error("a layout that doesn't give the file's bytes back");
    return layout;
}

// `canonical` laid out as `layout` says.
export function applyLayout(canonical: Buffer, layout: DefLayout): Buffer {
    const c = qbTokens(canonical);
    const { out } = edited(c, layout.e);
    const fixes = new Map<number, string>();
    for (const f of (layout.j ?? "").split(",").filter(Boolean)) {
        const at = f.indexOf(":");
        fixes.set(Number(f.slice(0, at)), f.slice(at + 1));
    }
    return serialize(out, fixes, layout.l === undefined ? undefined : decodeLines(layout.l));
}

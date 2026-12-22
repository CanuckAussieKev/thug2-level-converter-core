// NOT ORIGINAL - the shortest edit between two token lists (Myers' O(ND) diff): what layout.ts records to turn the
// canonical writing of a definition (qb_writer.ts) into the file's own. Tokens compare by a key (a string).

// keep n / delete n of `a` / insert n of `b` (in order, covering both lists).
export type Edit = { op: "keep" | "delete" | "insert"; n: number };

// The edits from a to b; null when they would take more than `limit` insertions and deletions.
export function diff(a: readonly string[], b: readonly string[], limit = 1 << 14): Edit[] | null {
    // (common ends first: most definitions differ in a few places)
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail])
        tail++;
    const n = a.length - head - tail;
    const m = b.length - head - tail;
    const at = (i: number) => a[head + i];
    const bt = (j: number) => b[head + j];
    const max = Math.min(n + m, limit);
    const offset = max + 1;
    const v = new Int32Array(2 * max + 3);
    const trace: Int32Array[] = [];
    let found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
        trace.push(v.slice(offset - d - 1, offset + d + 2));
        for (let k = -d; k <= d; k += 2) {
            let x =
                k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
                    ? v[offset + k + 1]!
                    : v[offset + k - 1]! + 1;
            let y = x - k;
            while (x < n && y < m && at(x) === bt(y)) {
                x++;
                y++;
            }
            v[offset + k] = x;
            if (x >= n && y >= m) {
                found = d;
                break;
            }
        }
    }
    if (found < 0) return null;
    // Back through the trace: each step one insertion or deletion and the run of equal tokens before it.
    const steps: Edit[] = [];
    let x = n,
        y = m;
    for (let d = found; d > 0; d--) {
        const row = trace[d]!; // (v as it was before step d: index k + d + 1)
        const get = (k: number) => row[k + d + 1]!;
        const k = x - y;
        const down = k === -d || (k !== d && get(k - 1) < get(k + 1));
        const prevK = down ? k + 1 : k - 1;
        const prevX = get(prevK);
        const prevY = prevX - prevK;
        const startX = down ? prevX : prevX + 1;
        const run = x - startX;
        if (run > 0) steps.push({ op: "keep", n: run });
        steps.push({ op: down ? "insert" : "delete", n: 1 });
        x = prevX;
        y = prevY;
    }
    if (x > 0) steps.push({ op: "keep", n: x });
    const out: Edit[] = [];
    const push = (e: Edit) => {
        const last = out.at(-1);
        if (last && last.op === e.op) last.n += e.n;
        else if (e.n > 0) out.push({ ...e });
    };
    push({ op: "keep", n: head });
    for (let i = steps.length - 1; i >= 0; i--) push(steps[i]!);
    push({ op: "keep", n: tail });
    return out;
}

// The edits from a to b for long lists that differ mostly in their separators (`separator(key)`: line ends, commas):
// the other tokens are aligned first (diff), then each run between two aligned ones is diffed on its own - its
// separators, and the tokens only one side has. Linear in the lists' length when the other tokens are the same; a run
// too far apart is deleted and inserted whole. Always an edit from a to b.
export function anchoredDiff(a: readonly string[], b: readonly string[], separator: (key: string) => boolean): Edit[] {
    const sa: number[] = [],
        sb: number[] = [];
    for (const [i, k] of a.entries()) if (!separator(k)) sa.push(i);
    for (const [i, k] of b.entries()) if (!separator(k)) sb.push(i);
    const anchors =
        diff(
            sa.map((i) => a[i]!),
            sb.map((i) => b[i]!),
            4096,
        ) ?? [];
    const out: Edit[] = [];
    const push = (e: Edit) => {
        if (e.n <= 0) return;
        const last = out.at(-1);
        if (last && last.op === e.op) last.n += e.n;
        else out.push({ ...e });
    };
    let ia = 0,
        ib = 0;
    const run = (ja: number, jb: number) => {
        const edits = diff(a.slice(ia, ja), b.slice(ib, jb), 256);
        if (edits) for (const e of edits) push(e);
        else {
            push({ op: "delete", n: ja - ia });
            push({ op: "insert", n: jb - ib });
        }
        ia = ja;
        ib = jb;
    };
    let x = 0,
        y = 0;
    for (const e of anchors) {
        if (e.op === "keep")
            for (let k = 0; k < e.n; k++, x++, y++) {
                run(sa[x]!, sb[y]!);
                push({ op: "keep", n: 1 });
                ia++;
                ib++;
            }
        else if (e.op === "delete") x += e.n;
        else y += e.n;
    }
    run(a.length, b.length);
    return out;
}

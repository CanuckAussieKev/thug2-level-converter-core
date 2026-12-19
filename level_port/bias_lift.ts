// NOT ORIGINAL - (round ZFSHOP2) where a z bias does more harm than good: a layer that lies a gap in front of the
// surface under it, with another surface a little in front of it.
//
// THUG2's z bias is a constant added to depth (D3DRS_DEPTHBIAS = bias x -2e-6, zfight_raster.ts DEPTH_BIAS_UNIT): seen
// from d inches it moves a surface toward the camera by about bias x 2e-6 x d^2 / near inches - nothing close by, inches
// at 30 m. A layer exactly on its base needs it at every distance. A layer already a gap g in front of its base (THPS4
// London's window reflections, an inch off the facade) is kept apart by the gap alone out to fightDistance(g) (zfight.ts:
// ~66 m for 0.8 inch) - the source game's own look, which had no z bias; a bias brings it level with any surface a gap
// g' in front of it from sqrt(near x g' / (bias x 2e-6)) (an inch is reached at ~25 m by a bias of 1) and draws it over
// that surface beyond. London: Lon_Shell_Build_reflection02, 0.8 - 1.1 inches in front of its facade, under
// Lon_Shell_Build09's see-through shell 2.2 inches in front of it - biased 1, the two fought from ~37 m.
//
// The rule: a layer's bias over a base it lies a gap in front of is given only when no surface in front of the layer
// (on the side away from the base, parallel, overlapping it, biased less) is reached by the bias sooner than the gap
// itself would fight. Used where biases are given: overlay_bias.ts (THPS3 / THPS4's layers) and zfight_resolve.ts.

import { fightDistance } from "./zfight.ts";
import { DEPTH_BIAS_UNIT, NEAR_PLANE } from "./zfight_raster.ts";

type Vec = [number, number, number];

export interface PlaneTri {
    material: number; // the material's index in the scene
    p: readonly [Vec, Vec, Vec];
    n: Vec; // unit normal
    d: number; // dot(n, p[0])
}

const kParallel = 0.999; // |cos| between two planes taken as parallel (as zfight_resolve's kMinNormalDot)
const kCoplanar = 0.01; // inches: a layer this close to its base lies on it (the bias is what keeps it on top)
const CELL = 256; // inches: the grid the triangles are bucketed in

const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const centre = (t: PlaneTri): Vec => [0, 1, 2].map((k) => (t.p[0][k]! + t.p[1][k]! + t.p[2][k]!) / 3) as Vec;

// How far (inches) a layer triangle lies in front of its base (its centre from the base's plane; 0 when on it) and
// which way "in front" is: the side of the base it lies on - `baseFacing`: only the side the base's normal faces (a
// layer behind it is put on its plane: zfight_resolve's snaps - 0).
export function layerGap(layer: PlaneTri, base: PlaneTri, baseFacing = false): { gap: number; front: Vec } {
    const s = dot(base.n, centre(layer)) - base.d;
    const front: Vec = s >= 0 ? [...base.n] : [-base.n[0], -base.n[1], -base.n[2]];
    if (Math.abs(s) < kCoplanar || (baseFacing && s < 0)) return { gap: 0, front };
    return { gap: Math.abs(s), front };
}

// The farthest surface in front (inches) that a bias `delta` over it brings the layer level with sooner than a gap
// `gap` from its base would fight on its own.
export function biasReach(gap: number, delta: number): number {
    if (gap <= 0 || delta <= 0) return 0;
    const from = fightDistance(gap, NEAR_PLANE);
    return (delta * Math.abs(DEPTH_BIAS_UNIT) * from * from) / NEAR_PLANE;
}

// Whether `point` (near t's plane) lies inside t, seen along t's dominant axis.
function inside(t: PlaneTri, point: readonly number[]): boolean {
    const ax = Math.abs(t.n[0]);
    const ay = Math.abs(t.n[1]);
    const az = Math.abs(t.n[2]);
    const [i, j] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [0, 2] : [0, 1];
    let side = 0;
    for (let e = 0; e < 3; e++) {
        const a = t.p[e]!;
        const b = t.p[(e + 1) % 3]!;
        const c = (b[i]! - a[i]!) * (point[j]! - a[j]!) - (b[j]! - a[j]!) * (point[i]! - a[i]!);
        if (Math.abs(c) < 1e-9) continue;
        const s = Math.sign(c);
        if (side && s !== side) return false;
        side = s;
    }
    return side !== 0;
}

// (two parallel triangles overlap, seen along the normal: a corner or the centre of one inside the other)
function overlap(a: PlaneTri, b: PlaneTri): boolean {
    const points = (t: PlaneTri): readonly (readonly number[])[] => [...t.p, centre(t)];
    return points(a).some((p) => inside(b, p)) || points(b).some((p) => inside(a, p));
}

export interface Lift {
    other: PlaneTri; // the surface in front the bias brings the layer level with
    ahead: number; // inches in front of the layer
    levelFrom: number; // camera distance (inches) from which the bias draws them level
    fightsFrom: number; // camera distance from which the layer's gap fights without it
}

// The scene's triangles, bucketed for lookFront.
export class FrontIndex {
    private readonly cells = new Map<string, number[]>();
    private readonly tris: readonly PlaneTri[];
    // `ahead`: which triangles may be the surface in front (the ones see-through: a stack the source shows whole - an
    // opaque surface raised over a layer would rise over everything else on its own plane too).
    constructor(tris: readonly PlaneTri[], ahead: (t: PlaneTri, i: number) => boolean = () => true) {
        this.tris = tris;
        tris.forEach((t, i) => {
            if (!ahead(t, i)) return;
            for (const key of this.keys(t, 0)) {
                const list = this.cells.get(key);
                if (list) list.push(i);
                else this.cells.set(key, [i]);
            }
        });
    }

    private keys(t: PlaneTri, margin: number): string[] {
        const lo = [0, 1, 2].map((k) => Math.floor((Math.min(t.p[0][k]!, t.p[1][k]!, t.p[2][k]!) - margin) / CELL));
        const hi = [0, 1, 2].map((k) => Math.floor((Math.max(t.p[0][k]!, t.p[1][k]!, t.p[2][k]!) + margin) / CELL));
        const out: string[] = [];
        for (let x = lo[0]!; x <= hi[0]!; x++)
            for (let y = lo[1]!; y <= hi[1]!; y++) for (let z = lo[2]!; z <= hi[2]!; z++) out.push(`${x},${y},${z}`);
        return out;
    }

    // The nearest surface in front of `layer` (the side away from `base`) that its bias `layerBias` brings it level
    // with sooner than its gap would fight - each other surface's own bias (`biasOf`, by material) taken off - or null.
    // `reads`: given, the materials whose bias the answer read (LiftScan: the answer stands while none of them changes).
    lookFront(
        layer: PlaneTri,
        base: PlaneTri,
        layerBias: number,
        biasOf: (material: number) => number,
        baseFacing = false,
        reads?: Set<number>,
    ): Lift | null {
        const { gap, front } = layerGap(layer, base, baseFacing);
        if (gap === 0) return null;
        const fightsFrom = fightDistance(gap, NEAR_PLANE);
        const reach = biasReach(gap, layerBias);
        if (reach <= 0) return null;
        const c = centre(layer);
        const at = dot(front, c);
        let best: Lift | null = null;
        const seen = new Set<number>();
        for (const key of this.keys(layer, reach)) {
            for (const i of this.cells.get(key) ?? []) {
                if (seen.has(i)) continue;
                seen.add(i);
                const o = this.tris[i]!;
                if (o.material === layer.material || Math.abs(dot(o.n, layer.n)) < kParallel) continue;
                reads?.add(o.material);
                const delta = layerBias - biasOf(o.material);
                if (delta <= 0) continue;
                const ahead = Math.min(...o.p.map((p) => dot(front, p) - at));
                if (!(ahead > 0) || ahead > biasReach(gap, delta) || !overlap(layer, o)) continue;
                const levelFrom = Math.sqrt((NEAR_PLANE * ahead) / (delta * Math.abs(DEPTH_BIAS_UNIT)));
                if (levelFrom >= fightsFrom) continue;
                if (!best || levelFrom < best.levelFrom) best = { other: o, ahead, levelFrom, fightsFrom };
            }
        }
        return best;
    }
}

// (round THPGHANG) The first of a list of places (a layer over its base, in the caller's order) where the layer's bias
// lifts it level with a surface ahead - asked again after every change, as overlay_bias' and zfight_resolve's loops
// do: one surface put over a layer (biases change) or one place left as it is (nothing changes), then the first place
// again. Asking every place from the start each time made those loops quadratic in the places: Proving Ground's WORLD
// (every zone of its three cities in one scene) never finished. A place's answer depends on nothing but the biases it
// reads (the layer's own, the surfaces' in its reach - lookFront's `reads`), so each answer is kept with them, and after
// a change only the places that read a changed bias are asked again: the same first place, the same order, as asking
// them all from the start.
export class LiftScan<P> {
    private readonly places: P[] = [];
    private readonly readers = new Map<number, number[]>(); // material -> the answered places that read its bias
    private frontier = 0; // the places before it are answered
    private readonly again: number[] = []; // answered places to ask again (a min-heap of their indices)
    private readonly queued = new Set<number>();

    // `ask`: a place's lift, or null (none, or the place is out), its answer's biases' materials added to `reads`
    private readonly ask: (place: P, reads: Set<number>) => Lift | null;
    constructor(ask: (place: P, reads: Set<number>) => Lift | null) {
        this.ask = ask;
    }

    add(place: P): void {
        this.places.push(place);
    }

    // The biases of `materials` changed: the answered places that read them are asked again.
    changed(materials: Iterable<number>): void {
        for (const m of materials) {
            const list = this.readers.get(m);
            if (list === undefined) continue;
            this.readers.delete(m);
            for (const k of list) {
                if (this.queued.has(k)) continue;
                this.queued.add(k);
                heapPush(this.again, k);
            }
        }
    }

    // The first place with a lift, or null when none has one.
    next(): { place: P; lift: Lift } | null {
        for (;;) {
            let k: number;
            if (this.again.length) {
                k = heapPop(this.again);
                this.queued.delete(k);
            } else if (this.frontier < this.places.length) k = this.frontier++;
            else return null;
            const reads = new Set<number>();
            const lift = this.ask(this.places[k]!, reads);
            for (const m of reads) {
                const list = this.readers.get(m);
                if (list) list.push(k);
                else this.readers.set(m, [k]);
            }
            if (lift !== null) return { place: this.places[k]!, lift };
        }
    }
}

function heapPush(heap: number[], value: number): void {
    heap.push(value);
    for (let i = heap.length - 1; i > 0; ) {
        const up = (i - 1) >> 1;
        if (heap[up]! <= heap[i]!) break;
        [heap[up], heap[i]] = [heap[i]!, heap[up]!];
        i = up;
    }
}

function heapPop(heap: number[]): number {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
            const l = 2 * i + 1;
            const r = l + 1;
            let m = i;
            if (l < heap.length && heap[l]! < heap[m]!) m = l;
            if (r < heap.length && heap[r]! < heap[m]!) m = r;
            if (m === i) break;
            [heap[m], heap[i]] = [heap[i]!, heap[m]!];
            i = m;
        }
    }
    return top;
}

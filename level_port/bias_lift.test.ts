// NOT ORIGINAL - tests of bias_lift.ts (round ZFSHOP2): a z bias that would lift a gapped layer level with a surface in
// front of it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { biasReach, FrontIndex, layerGap, type PlaneTri } from "./bias_lift.ts";
import { fightDistance } from "./zfight.ts";
import { DEPTH_BIAS_UNIT, NEAR_PLANE } from "./zfight_raster.ts";

// A floor triangle at `height` (normal up), material `material`, spanning (0, 0) - (size, size).
const floor = (material: number, height: number, size = 400): PlaneTri => ({
    material,
    p: [
        [0, height, 0],
        [0, height, size],
        [size, height, 0],
    ],
    n: [0, 1, 0],
    d: height,
});

test("bias_lift: a layer's gap from its base, and how far ahead a bias reaches sooner than the gap fights", () => {
    assert.deepEqual(layerGap(floor(1, 1), floor(0, 0)), { gap: 1, front: [0, 1, 0] });
    assert.equal(layerGap(floor(1, 0.001), floor(0, 0)).gap, 0); // (on it)
    assert.equal(layerGap(floor(1, -1), floor(0, 0)).gap, 1); // (under a two-sided base: in front from below)
    assert.equal(layerGap(floor(1, -1), floor(0, 0), true).gap, 0); // (behind the base's face: put on it)
    assert.equal(biasReach(0, 1), 0);
    const from = fightDistance(1, NEAR_PLANE);
    assert.ok(Math.abs(biasReach(1, 2) - (2 * Math.abs(DEPTH_BIAS_UNIT) * from * from) / NEAR_PLANE) < 1e-9);
});

test("bias_lift: London's window - a reflection an inch off its facade, a see-through shell 2.2 inches ahead", () => {
    const facade = floor(0, 0);
    const reflection = floor(1, 1);
    const shell = floor(2, 3.2);
    const index = new FrontIndex([facade, reflection, shell]);
    const none = (): number => 0;
    const lift = index.lookFront(reflection, facade, 1, none);
    assert.ok(lift !== null);
    assert.equal(lift.other, shell);
    assert.ok(Math.abs(lift.ahead - 2.2) < 1e-6);
    assert.ok(lift.levelFrom < lift.fightsFrom); // (~37 m against ~73 m)
    // (the shell biased as high: the bias lifts both alike)
    assert.equal(
        index.lookFront(reflection, facade, 1, (m) => (m === 2 ? 1 : 0)),
        null,
    );
    // (a shell far ahead: out of the bias's reach; the reflection on the facade: the bias is what keeps it on top)
    assert.equal(new FrontIndex([facade, reflection, floor(2, 40)]).lookFront(reflection, facade, 1, none), null);
    assert.equal(new FrontIndex([facade, floor(1, 0), shell]).lookFront(floor(1, 0), facade, 1, none), null);
    // (only the surfaces allowed ahead: an opaque wall there isn't raised over the reflection)
    assert.equal(
        new FrontIndex([facade, reflection, shell], (t) => t.material !== 2).lookFront(reflection, facade, 1, none),
        null,
    );
    // (a shell elsewhere, not over the reflection: nothing ahead)
    const aside: PlaneTri = {
        ...floor(2, 3.2),
        p: [
            [1000, 3.2, 0],
            [1000, 3.2, 400],
            [1400, 3.2, 0],
        ],
    };
    assert.equal(new FrontIndex([facade, reflection, aside]).lookFront(reflection, facade, 1, none), null);
});

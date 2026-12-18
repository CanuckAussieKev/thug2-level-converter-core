// NOT ORIGINAL - places the collision of a collision-only LevelObject where its node puts it (round ZOOWALLS).
//
// THPS4 keeps a LevelObject's collision in the object's own space: the collision file's vertices are relative to the
// node's Position, and the game puts the object (so its collision) there (Zoo's LionCollision, Position
// (-2068, -414, 4685), has its 14 faces around the origin - x -273..2065, y -198..158 - not at the aquarium entrance;
// a LevelObject with a model keeps the model's sector the same way, and is placed the same way). THUG2 takes a
// LevelObject's collision from the scene sector of its name and places it (ContactShapeModule::configure_from_data:
// no such sector is a crash), so a collision-only LevelObject is a LevelGeometry node here - and a LevelGeometry's
// collision is in world space: left alone, the box stood at the origin (Zoo: an invisible wall on open pavement near
// (-53, -28, 232), 2000 units from the entrance it belongs to).
//
// The rule: a LevelObject node whose name is a collision object that has faces, with no scene sector of that name,
// has the collision object's vertices moved by the node's place (Position with z negated: THUG2's space) - the node
// stays where it is, the collision now stands where THPS4's did. Angles other than zero are an error (none in the
// source games' levels; the rotation convention would have to be proven first).

import { classOf } from "./nodes.ts";
import { Name, type Struct, Vector } from "./qb.ts";

export interface LocalCollisionObject {
    checksum: number;
    verts: number[][];
    faces: readonly unknown[];
    bbox: number[];
}

export interface Placed {
    name: string;
    at: [number, number, number];
    faces: number;
}

// The sector-less LevelObjects' collision objects moved to their nodes (in place). `names`: checksum -> text of the
// level's node names (for the report and classOf); `sectors`: the checksums of the scene's sectors.
export function placeLocalCollision(
    objects: readonly LocalCollisionObject[],
    nodes: readonly Struct[],
    sectors: ReadonlySet<number>,
    names: ReadonlyMap<number, string>,
): Placed[] {
    const byName = new Map<number, LocalCollisionObject>();
    for (const o of objects) byName.set(o.checksum, o);
    const placed: Placed[] = [];
    const done = new Set<number>();
    for (const node of nodes) {
        if (classOf(node, names) !== "levelobject") continue;
        const name = node.get("Name");
        if (!(name instanceof Name) || sectors.has(name.value) || done.has(name.value)) continue;
        const object = byName.get(name.value);
        if (object === undefined || object.faces.length === 0 || object.verts.length === 0) continue;
        const position = node.get("Position") ?? node.get("Pos");
        const legacy = node.get("Position") !== undefined; // (THPS4 / THUG1's Position: z negated in THUG2's space)
        if (!(position instanceof Vector) || position.values.length !== 3) continue;
        const angles = node.get("Angles");
        if (angles instanceof Vector && angles.values.some((a) => Math.abs(a) > 1e-6)) {
            throw new RangeError(
                `${names.get(name.value) ?? name.value}: a collision-only LevelObject with Angles - its rotation isn't proven`,
            );
        }
        const [x, y, z] = position.values as [number, number, number];
        const at: [number, number, number] = [x, y, legacy ? -z : z];
        for (const v of object.verts) {
            v[0] = v[0]! + at[0];
            v[1] = v[1]! + at[1];
            v[2] = v[2]! + at[2];
        }
        for (let k = 0; k < 3; k++) {
            object.bbox[k] = object.bbox[k]! + at[k]!;
            object.bbox[k + 4] = object.bbox[k + 4]! + at[k]!;
        }
        done.add(name.value);
        placed.push({ name: names.get(name.value) ?? name.value.toString(16), at, faces: object.faces.length });
    }
    return placed;
}

// NOT ORIGINAL - a script file's data (<name>.json, qb_data.ts: a game unpacked to loose files and TypeScript) as qb.ts
// values, the way a QbFile gives a .qb's globals - so what reads a level's node array from its .qb reads it from the
// data the same way (zfight_raster.ts hiddenSectors, script_toggles.ts).
import { Float } from "../lib/numbers.ts";
import { Local, Name, type QbValue, Struct, Vector } from "./qb.ts";
import { type QbDataValue, readQbData } from "./qb_data.ts";

const floatOf = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;
const latin1 = (bytes: readonly number[]) => String.fromCharCode(...bytes);

export function qbValue(v: QbDataValue): QbValue {
    switch (v.type) {
        case 1:
            return v.bits | 0;
        case 2:
            return new Float(floatOf(v.bits));
        case 13:
            return new Name(v.bits);
        case 3:
            return latin1(v.bytes);
        case 4:
            return new Local(latin1(v.bytes));
        case 5:
        case 6:
            return new Vector(v.type === 5 ? "pair" : "vector", v.coordinates.map(floatOf));
        case 7:
            return `$script:${v.key}`; // (a structure's script: code, in the file's .ts)
        case 10:
            return new Struct(v.members.map(([n, m]) => [n === 0 ? null : new Name(n), qbValue(m)]));
        case 12:
            return v.elements.map(qbValue);
    }
}

// The data file's globals in its order, and the names it spells. `text`: the translated texts ({"$tr": token}).
export function dataGlobals(
    json: string,
    text?: (token: string) => string | undefined,
): { globals: [Name, QbValue][]; names: Map<number, string> } {
    const data = readQbData(json, text);
    return { globals: data.globals.map(([n, v]) => [new Name(n), qbValue(v)]), names: data.names };
}

// NOT ORIGINAL (round SAVEIMPORT) - the struct-buffer format the source games' saves are written in, read and written
// (the writer for the tests' synthetic saves). THPS3's and THPS4's saves (and THUG2's own - the engine's
// engine/script/struct_buffer.cpp) are one script structure in it:
//   each component: a type byte (its low 6 bits the type; 0x80 - the name a 1-byte index into the short-name list,
//   0x40 - a 2-byte index into the medium one, neither - the name's 4-byte checksum), the name, the value;
//   a 0 byte ends a structure. Types: 1 int, 2 float, 3 string, 4 local string, 5 pair, 6 vector, 10 structure,
//   12 array (its element type byte, a u16 count, the elements - ints / names / floats as 4 bytes, strings as C
//   strings, structures and arrays nested), 13 name, 14 s8, 15 s16, 16 u8, 17 u16, 18 int 0, 19 float 0.
// THPS3's and THPS4's short-name list is their compress.qb WriteToBuffer_CompressionLookupTable_8 (166 names, the same
// in both); their medium list is empty.
// (Shared by the THPS3 and THPS4 converters - moved here from their two identical copies, round BATCH10.)

export type SaveValue =
    | { t: "int"; v: number }
    | { t: "float"; v: number }
    | { t: "string"; v: string }
    | { t: "name"; v: number }
    | { t: "pair"; v: [number, number] }
    | { t: "vector"; v: [number, number, number] }
    | { t: "struct"; v: SaveStruct }
    | { t: "array"; kind: number; v: SaveValue[] };

// A structure's components in their order (a name may repeat; 0 is the unnamed).
export type SaveStruct = [number, SaveValue][];

export class SaveFormatError extends Error {}

const ARRAY_KINDS = new Set([0, 1, 2, 3, 4, 5, 6, 10, 12, 13]);

export function readStruct(bytes: Uint8Array, names: readonly number[]): SaveStruct {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    const need = (n: number): void => {
        if (at + n > bytes.length) throw new SaveFormatError(`cut short at ${at}`);
    };
    const u8 = (): number => {
        need(1);
        return view.getUint8(at++);
    };
    const u16 = (): number => {
        need(2);
        at += 2;
        return view.getUint16(at - 2, true);
    };
    const u32 = (): number => {
        need(4);
        at += 4;
        return view.getUint32(at - 4, true);
    };
    const i32 = (): number => {
        need(4);
        at += 4;
        return view.getInt32(at - 4, true);
    };
    const f32 = (): number => {
        need(4);
        at += 4;
        return view.getFloat32(at - 4, true);
    };
    const text = (): string => {
        const end = bytes.indexOf(0, at);
        if (end < 0) throw new SaveFormatError(`a string cut short at ${at}`);
        const s = Buffer.from(bytes.subarray(at, end)).toString("latin1");
        at = end + 1;
        return s;
    };
    const value = (type: number, depth: number): SaveValue => {
        switch (type) {
            case 1:
                return { t: "int", v: i32() };
            case 2:
                return { t: "float", v: f32() };
            case 3:
            case 4:
                return { t: "string", v: text() };
            case 5:
                return { t: "pair", v: [f32(), f32()] };
            case 6:
                return { t: "vector", v: [f32(), f32(), f32()] };
            case 10:
                return { t: "struct", v: struct(depth + 1) };
            case 12:
                return array(depth + 1);
            case 13:
                return { t: "name", v: u32() };
            case 14:
                return { t: "int", v: (u8() << 24) >> 24 };
            case 15:
                return { t: "int", v: (u16() << 16) >> 16 };
            case 16:
                return { t: "int", v: u8() };
            case 17:
                return { t: "int", v: u16() };
            case 18:
                return { t: "int", v: 0 };
            case 19:
                return { t: "float", v: 0 };
            default:
                throw new SaveFormatError(`type ${type} at ${at}`);
        }
    };
    const array = (depth: number): SaveValue => {
        if (depth > 32) throw new SaveFormatError("nested too deep");
        const kind = u8();
        const count = u16();
        if (!ARRAY_KINDS.has(kind)) throw new SaveFormatError(`an array of type ${kind}`);
        const out: SaveValue[] = [];
        for (let i = 0; i < count; i++) {
            if (kind === 1 || kind === 13) out.push({ t: kind === 1 ? "int" : "name", v: kind === 1 ? i32() : u32() });
            else if (kind === 2) out.push({ t: "float", v: f32() });
            else out.push(value(kind, depth));
        }
        return { t: "array", kind, v: out };
    };
    const struct = (depth: number): SaveStruct => {
        if (depth > 32) throw new SaveFormatError("nested too deep");
        const out: SaveStruct = [];
        for (let type = u8(); type !== 0; type = u8()) {
            let name: number;
            if (type & 0x80) {
                const i = u8();
                if (i >= names.length) throw new SaveFormatError(`short name ${i} past the list (${names.length})`);
                name = names[i]!;
            } else if (type & 0x40) {
                throw new SaveFormatError("a medium name (the list is empty)");
            } else name = u32();
            out.push([name, value(type & 0x3f, depth)]);
        }
        return out;
    };
    return struct(0);
}

// The writer (whole names, or the short list's index when `names` holds the name).
export function writeStruct(s: SaveStruct, names: readonly number[] = []): Uint8Array {
    const out: number[] = [];
    const word = (v: number, signed = false): void => {
        const b = Buffer.alloc(4);
        if (signed) b.writeInt32LE(v);
        else b.writeUInt32LE(v >>> 0);
        out.push(...b);
    };
    const float = (v: number): void => {
        const b = Buffer.alloc(4);
        b.writeFloatLE(v);
        out.push(...b);
    };
    const typeOf = (v: SaveValue): number =>
        ({ int: 1, float: 2, string: 3, pair: 5, vector: 6, struct: 10, array: 12, name: 13 })[v.t];
    const value = (v: SaveValue): void => {
        if (v.t === "int") word(v.v, true);
        else if (v.t === "name") word(v.v);
        else if (v.t === "float") float(v.v);
        else if (v.t === "string") out.push(...Buffer.from(v.v, "latin1"), 0);
        else if (v.t === "pair" || v.t === "vector") for (const f of v.v) float(f);
        else if (v.t === "struct") struct(v.v);
        else {
            out.push(v.kind, v.v.length & 0xff, v.v.length >> 8);
            for (const e of v.v) value(e);
        }
    };
    const struct = (s: SaveStruct): void => {
        for (const [name, v] of s) {
            const i = names.indexOf(name);
            if (i >= 0 && i < 256) out.push(typeOf(v) | 0x80, i);
            else {
                out.push(typeOf(v));
                word(name);
            }
            value(v);
        }
        out.push(0);
    };
    struct(s);
    return Uint8Array.from(out);
}

// A component of a structure by name (the first).
export function get(s: SaveStruct | undefined, name: number): SaveValue | undefined {
    return s?.find(([n]) => n === name)?.[1];
}
export function getStruct(s: SaveStruct | undefined, name: number): SaveStruct | undefined {
    const v = get(s, name);
    return v?.t === "struct" ? v.v : undefined;
}
export function getInt(s: SaveStruct | undefined, name: number): number | undefined {
    const v = get(s, name);
    return v?.t === "int" ? v.v : undefined;
}
export function getName(s: SaveStruct | undefined, name: number): number | undefined {
    const v = get(s, name);
    return v?.t === "name" ? v.v : undefined;
}
export function getWords(s: SaveStruct | undefined, name: number): number[] {
    const v = get(s, name);
    return v?.t === "array" ? v.v.flatMap((e) => (e.t === "int" || e.t === "name" ? [e.v >>> 0] : [])) : [];
}
export function bitSet(words: readonly number[], bit: number): boolean {
    const w = words[bit >> 5];
    return w !== undefined && ((w >>> (bit & 31)) & 1) === 1;
}

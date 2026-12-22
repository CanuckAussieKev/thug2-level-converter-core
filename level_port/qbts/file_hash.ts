// NOT ORIGINAL - a script file's hash: FNV-1a 32 over its bytes, as the game hashes a .qb it loaded (the decomp's
// ts_bridge.cpp file_hash) - the `from` a .ts and its .json name (the .qb they were made from).
export function fileHash(bytes: Uint8Array): string {
    let hash = 0x811c9dc5;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
    return hash.toString(16).padStart(8, "0");
}

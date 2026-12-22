// NOT ORIGINAL - the game's value rules as JavaScript source, for an isolated context (trigger_data.ts evaluates a
// script's arguments with them). runtime/numeric.js and runtime/values.js are copies of the decomp's scripting/ files -
// the runtime the game embeds; the decomp's tests check that the two stay the same byte for byte.
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";

export function helperSource(name: "numeric" | "values"): string {
    const global = name === "numeric" ? "qbNumeric" : "qbValues";
    const dependency = name === "numeric" ? "" : helperSource("numeric");
    return (
        dependency +
        `\nif (globalThis.${global} === undefined) {\n` +
        readFileSync(new URL(`./runtime/${name}.js`, import.meta.url), "utf8") +
        "\n}\n"
    );
}

// The copies' paths (the decomp's check that they are its scripting/ files).
export const helperPath = (name: "numeric" | "values"): URL => new URL(`./runtime/${name}.js`, import.meta.url);

// The value helpers (runtime/values.js, with numeric.js) installed in this context once - the game's own value rules,
// as the translated scripts use them (trigger_data.ts, emit_data.ts's expression values).
export function valueHelpers<T>(): T {
    const holder = globalThis as unknown as { qbValues?: T };
    if (!holder.qbValues) runInThisContext(helperSource("values"));
    return holder.qbValues!;
}

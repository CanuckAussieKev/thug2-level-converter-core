// NOT ORIGINAL - a source game's platform tests at its own PC build's answers (round PLATFORMTESTS, port decision D-157).
//
// The games' scripts ask the platform through commands of their CFunction tables - IsPS2, IsNGC, IsXBOX, IsWIN32,
// IsPC, GetPlatform (`platform=<name>` put in the calling script's parameters) - and the region through IsPal. A ported
// script runs THUG2's command of the name, which answers as THUG2 PC does; where the source game's PC build answered
// otherwise, the port would take the other branch. Each converter records its game's PC answers as a fact table
// (PlatformAnswers, with the source game's addresses) and hands it to its translations (TranslatorOptions.platform);
// the translator writes a test whose answer differs from THUG2's - or of a command THUG2 hasn't - as that answer
// (platformRewrites): `IsTrue 1` / `IsTrue 0` for a test (THUG2's IsTrue 0x0044AAB0: whether its unnamed
// integer isn't 0), `AddParams platform=<name>` for GetPlatform. The branches stay as the source wrote them. A test whose
// source answer is THUG2's command's own (the same test - THUG1's IsPal: the language setting) stays THUG2's command.
// The start-up walk (Translator.startupValues) reads the same answers.

import { checksum } from "./qb.ts";

// A command's answer on the source game's PC build: a constant (true / false), the platform GetPlatform names, or
// "thug2": the source's command tested what THUG2's command of the name tests (not a constant of the build).
export type PlatformAnswer = boolean | { readonly platform: string } | "thug2";
export type PlatformAnswers = Readonly<Record<string, PlatformAnswer>>;

// THUG2 PC's own answers (the reference build's CFunction table, 0x0067F3A0; src/app/command_table.cpp):
// IsPS2 / IsNGC 0x005B9E50 `mov al,0`; IsXBOX 0x005B9760 `mov al,1`; IsWIN32 0x0044E3A0 the hardware setting ==
// Win32 (7, set at start 0x005B6270) - true; GetPlatform 0x0044E3B0 platform=xbox; IsPal 0x005A5950 the language
// setting isn't English (not a constant: "thug2"). THUG2 has no IsPC.
export const THUG2_PLATFORM: PlatformAnswers = {
    IsPS2: false,
    IsNGC: false,
    IsXBOX: true,
    IsWIN32: true,
    GetPlatform: { platform: "xbox" },
    IsPal: "thug2",
};

function same(a: PlatformAnswer | undefined, b: PlatformAnswer | undefined): boolean {
    if (a === undefined || b === undefined) return false;
    if (typeof a === "object" && typeof b === "object") return checksum(a.platform) === checksum(b.platform);
    return a === b && a !== "thug2";
}

// The source's commands whose test the translator writes as its answer: by checksum, the answer. A command whose answer
// is THUG2's own ("thug2", or a constant THUG2's command of the name gives too) isn't one.
export function platformRewrites(source: PlatformAnswers): Map<number, Exclude<PlatformAnswer, "thug2">> {
    const thug2 = new Map(Object.entries(THUG2_PLATFORM).map(([n, a]) => [checksum(n), a]));
    const out = new Map<number, Exclude<PlatformAnswer, "thug2">>();
    for (const [name, answer] of Object.entries(source)) {
        if (answer === "thug2") continue;
        if (same(answer, thug2.get(checksum(name)))) continue;
        out.set(checksum(name), answer);
    }
    return out;
}

// The source's constant answers (true / false) by checksum: the tests a walk of its scripts can decide.
export function platformConstants(source: PlatformAnswers): Map<number, boolean> {
    const out = new Map<number, boolean>();
    for (const [name, answer] of Object.entries(source))
        if (typeof answer === "boolean") out.set(checksum(name), answer);
    return out;
}

// Statement rewrites of a source game's scripts before translation (round LEFTOUT34; the walk was rewriteBouncyGo's,
// round THPS3GOALS part 2): a source game's command that THUG2 has under another name or signature is written as THUG2's
// statement in the sources themselves, so the translator checks THUG2's command and everything reading the translated
// scripts (the proximity pass, core proxim_hide.ts) sees THUG2's statement.

import type * as scriptPort from "./script_port.ts";
import type { Tok } from "./script_port.ts";

const EOL = [0x01, 0x02];
const COLON = 0x42; // object:command

// A rewrite: THUG2's statement for the source's statement's tokens (from its command on, no line end), or null to leave
// it as it is.
export type StatementRewrite = (toks: Tok[]) => Tok[] | null;

// `sources` with every statement whose command has a rewrite rewritten. A source with none is returned as it is; one
// with some is copied (the sources are shared by every level of a convert). Returns the sources and the count
// rewritten per command checksum.
export function rewriteSources(
    sources: readonly scriptPort.Source[],
    rewrites: ReadonlyMap<number, StatementRewrite>,
): [scriptPort.Source[], Map<number, number>] {
    const counts = new Map<number, number>();
    const out = sources.map((s) => {
        let copy: scriptPort.Source | null = null;
        for (const [name, body] of s.scripts) {
            if (!body.some((t) => t.t === 0x16 && rewrites.has(t.name()!))) continue;
            const made: Tok[] = [];
            let line: Tok[] = [];
            const flush = (): void => {
                // (the statement's command: its first name, after any random-choice tokens - or the one after the object
                // it is asked of, `<CopperHat>:BouncyObj_Go ...`)
                let k = line.findIndex((t) => t.t === 0x16);
                if (k >= 0 && line[k + 1]?.t === COLON && line[k + 2]?.t === 0x16) k += 2;
                const rewrite = k >= 0 ? rewrites.get(line[k]!.name()!) : undefined;
                if (rewrite !== undefined && line.slice(0, k).every((t) => !EOL.includes(t.t))) {
                    const end = line.findIndex((t, i) => i > k && EOL.includes(t.t));
                    const statement = end < 0 ? line.slice(k) : line.slice(k, end);
                    const rewritten = rewrite(statement);
                    if (rewritten !== null) {
                        made.push(...line.slice(0, k), ...rewritten, ...(end < 0 ? [] : line.slice(end)));
                        const c = line[k]!.name()!;
                        counts.set(c, (counts.get(c) ?? 0) + 1);
                        line = [];
                        return;
                    }
                }
                made.push(...line);
                line = [];
            };
            for (const t of body) {
                line.push(t);
                if (EOL.includes(t.t)) flush();
            }
            flush();
            if (copy === null) {
                copy = Object.create(Object.getPrototypeOf(s) as object) as scriptPort.Source;
                Object.assign(copy, s);
                (copy as { scripts: Map<number, Tok[]> }).scripts = new Map(s.scripts);
            }
            copy.scripts.set(name, made);
        }
        return copy ?? s;
    });
    return [out, counts];
}

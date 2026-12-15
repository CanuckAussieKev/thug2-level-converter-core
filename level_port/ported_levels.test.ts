// Tests of ported_levels.ts: the staging folders' files installed into the data overlay.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { installFiles } from "./ported_levels.ts";

test("installFiles - a staging's movies merged into the overlay's movies folder (round T3CHEATS3)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "install-"));
    try {
        const game = path.join(dir, "game");
        const overlay = path.join(dir, "overlay");
        const bik = path.join(game, "thug2-decomp-thps3", "movies", "bik");
        fs.mkdirSync(bik, { recursive: true });
        fs.mkdirSync(path.join(game, "thug2-decomp-thps3", "levels")); // (a staging's files go with its levels)
        fs.writeFileSync(path.join(bik, "thps3_tony.mpg"), "a");
        // (another staging's movie in the same folder stays)
        fs.mkdirSync(path.join(overlay, "movies", "bik"), { recursive: true });
        fs.writeFileSync(path.join(overlay, "movies", "bik", "thps4_intro.bik"), "b");
        assert.deepEqual(installFiles(game, overlay), ["movies\\bik"]);
        assert.deepEqual(fs.readdirSync(path.join(overlay, "movies", "bik")).sort(), [
            "thps3_tony.mpg",
            "thps4_intro.bik",
        ]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

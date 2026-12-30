// NOT ORIGINAL - (round PORTGAP) assertUnshared stops a text pass given a node array whose nodes name a shared
// structure; a structure named alone on a line of a global outside the node array (a brought global including
// another - THAW's ped animation branches) is not a node's include.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertUnshared } from "./nodes.ts";

test("assertUnshared reads the node array only", () => {
    const shared =
        "lvl_inc_0 = {\n    Class=RailNode\n}\nlvl_NodeArray = [\n    {\n        lvl_inc_0\n        Name=A\n    }\n]\n";
    assert.throws(() => assertUnshared(shared, "pass"), /the nodes name lvl_inc_0/);
    const global =
        "lvl_NodeArray = [\n    {\n        Name=A\n    }\n]\nBranch = {\n    id=a\n}\nFlipped = {\n    [\n        {\n            Branch\n        }\n    ]\n}\n";
    assertUnshared(global, "pass");
});

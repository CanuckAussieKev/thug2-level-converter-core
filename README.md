# THUG2 Level Converter Core

> **Not affiliated with or endorsed by Activision, Neversoft or any other rights holder.** A non-commercial fan project
> for preservation, interoperability and education. No game files are included: the tools work only on copies of the
> games you own. Game names are trademarks of their owners. See LICENSE (MIT for the project's own work; no licence for material
> from the games); third-party parts (CPython-derived helpers, downloaded tools) are listed in THIRD_PARTY_NOTICES.md.
> Rights holders: open an issue and it will be dealt with promptly.

What every level converter for Tony Hawk's Underground 2 (PC) shares: THUG2's side of a conversion - the readers and
writers of THUG2's formats and the level port's common steps - the compatibility profiles' mechanism, and the tools'
helpers. No source game's formats or converter: those are in the game's own repository; no compatibility profile's
data: THUGPRO's is [thug2-thugpro-compat](https://github.com/CanuckAussieKev/thug2-thugpro-compat). The converters depend on
this one and on the converters of the games their game is built on (specific to general, core at the bottom; no
cycles):

    thug2-content-pipeline -> every converter below, thug2-thugpro-compat
    thug2-thpg-level-converter -> thug2-thp8-level-converter, thug2-thaw-level-converter, core
    thug2-thp8-level-converter -> thug2-thaw-level-converter, core
    thug2-thaw- / -thps3- / -thps4- / -thug1-level-converter -> thug2-thugpro-compat, core
    thug2-thps2-level-converter -> core
    thug2-thugpro-compat -> core
    thug2-level-converter-core -> nothing

| Converter | Converts | Built on |
|---|---|---|
| [thug2-thps2-level-converter](https://github.com/CanuckAussieKev/thug2-thps2-level-converter) | Tony Hawk's Pro Skater 2 | core |
| [thug2-thps3-level-converter](https://github.com/CanuckAussieKev/thug2-thps3-level-converter) | Tony Hawk's Pro Skater 3 | core |
| [thug2-thps4-level-converter](https://github.com/CanuckAussieKev/thug2-thps4-level-converter) | Tony Hawk's Pro Skater 4 | core |
| [thug2-thug1-level-converter](https://github.com/CanuckAussieKev/thug2-thug1-level-converter) | Tony Hawk's Underground | core |
| [thug2-thaw-level-converter](https://github.com/CanuckAussieKev/thug2-thaw-level-converter) | Tony Hawk's American Wasteland | core |
| [thug2-thp8-level-converter](https://github.com/CanuckAussieKev/thug2-thp8-level-converter) | Tony Hawk's Project 8 | THAW's formats (thaw converter) |
| [thug2-thpg-level-converter](https://github.com/CanuckAussieKev/thug2-thpg-level-converter) | Tony Hawk's Proving Ground | Project 8's engine (thp8 converter) |

The [THUG2 content pipeline](https://github.com/CanuckAussieKev/thug2-content-pipeline) installs what they convert
into the game (the data overlay and its level select) and checks these rules on what it installs (`deps.test.ts`);
the [THUG2 decompilation](https://github.com/CanuckAussieKev/thug2-decomp) runs it.

## What is here

- `lib/` - the tools' helpers: command lines (`cli.ts`, `converter_args.ts`), finding a game's files in the folder
  you name (`install.ts`), where the project and the decomp are (`decomp.ts`), number, text and JSON formatting the
  output depends on byte for byte (`numbers.ts`, `text.ts`, `json.ts`), binary packing (`struct.ts`), regular
  expressions (`re.ts`), text diffs (`difflib.ts`), CSV files (`files.ts`), edits to game scripts (`edits.ts`), BPS patches (`bps.ts`), PNG images and frame series
  (`frame_diff.ts`), and the check of a repository's package.json (`package_check.ts`: every repository's
  `package.test.ts`).
- `level_port/` - THUG2's scene, collision, texture, archive, script, skeleton and animation formats and what the
  converters share (README.md there).
- `compat/compat.ts` - the compatibility profiles' mechanism: `Profile` (a profile's data folder, one file per
  converter, read by section), `none()` (the profile without data: `--compat none`), the entry lists of its
  difference sections (`entryList`) and the refusal to rewrite an installed copy's data (`fileToWrite`). No profile's
  data or knowledge: a profile is a package of its own that builds its `Profile` on this one - THUGPRO's is
  thug2-thugpro-compat (its `profile.ts` loads "thugpro" or "none"; the register, its data, the hand edits and the node
  helpers of the comparisons with THUGPRO's levels), a dependency of the converters that use it, never of this one.

Here although only some converters use them - each THUG2-side, or shared by converters of unrelated games:
`level_port/thug2_material.ts` and `tri_strip.ts` (THUG2's materials and strips: the THPS2, THPS3 and Project 8
converters), `mips.ts` (THPS2, THPS3), `ped_ai.ts` (THUG2's ped animations: THPS3, THUG1), `ramp_collision.ts`
(THUG2's ramp flags: THPS2), `proxim_cull.ts` (reading a proximity node's script by the camera's side) and `proxim_hide.ts` (no proximity hiding:
what one side of a proximity node takes away and the other shows stays shown - Invisible rewritten to Visible, Kill to
"made if it isn't alive" outside net games -, the rest of the script - fog, lights, sounds - kept; a swap of two
versions in one place - the level's scene says - keeps the near side's version and hides the far side's stand-in; the
counts by level - `node level_port/proxim_hide.ts <levels folder>`: THPS3, THPS4, THUG1, THAW, the content pipeline's
THUG2 levels), `skater_profile.ts` (a ported career's tricks from its game's files: its scripts staged for the content
pipeline's trick set and the career profile's default key bindings from the game's skater profiles - THPS3, THPS4),
`stream_pack.ts` (a ported game's streams as a pcm.wad + pcm.dat pack of THUG2's form,
`<staging>/streams/<game>/`, installed with the level's files: THPS4), `movers.ts` (THUG2's solid moving props: THPS3), `level_pause.ts` (a source script's own "show that menu" - switchToMenuRewrite / LEVEL_SWITCH_TO_MENU, THPS3's SwitchToMenu as the content pipeline's pause menu; round FSMENUS: no free-skate pause list any more - outside a ported career the pause menu is THUG2's), `menu_screens.ts` (round FSMENUS2, D-189: THUG2's pause menu as a ported level meets it - pauseMenuScripts, its screens by what THUG2's script does - menuScreens: makes a menu, runs a screen, works on an element only screens make, or a screen installs it as an event handler of its elements and it works on the element whose event it handles - installedHandlers, worksOnOwnElement, rounds FSMENUS3 / 3b: a handler that only plays a sound or runs a callback stays a helper - and the rest, its helpers - menuHelpers; a converter renames its levels' calls of a helper the source defines to the source's own `<id>_src_<name>` - ownHelperRenames, ownHelperName - while THUG2's pause menu keeps THUG2's: THPS3, THPS4, THUG1), `trick_clips.ts` (the source skater's clips a level's brought tricks play in free skate - the names a converter gives them and lists in the level's entry, the pipeline's retargeted set and its load script: THPS3's tutorials), `particle_textures.ts` (a source game's own particle textures under `<game>_<name>`, so THUG2's of the same file name never stand in: THPS4; which textures a game loads - particleTextureLoads - and names as a texture - particleTextureReferences, ownParticleTextureNames: THUG1, THAW, Project 8), `platform_tests.ts` (a source game's platform tests - IsPS2, IsXBOX, IsWIN32, GetPlatform, IsPal... - at its own PC build's answers: each converter's fact table, PlatformAnswers, given to its translations as TranslatorOptions.platform; a test THUG2 answers otherwise is written as the answer), `qb_arguments.ts` (a statement with a `=` where a value should be - the games' script parser never gets past one: the translation leaves it out, and its audit finds any in .qb files: THPS4's emitter scripts), `local_collision.ts` (a collision-only LevelObject's collision moved to its node: THPS4), `save_buffer.ts` and `career_save.ts` (a source game's
career save in the struct-buffer format, and the careers json's `save_import` mapping a ported career imports it by:
THPS3, THPS4), `career_source.ts` (a ported career plays its levels as the source game had them - none of a compatibility profile's
edits: the levels converted again with `--compat none` and the difference made the career's layer - nodes, scripts,
collision; `node level_port/career_source.ts <converted> <source conversion>` counts what still differs: THPS3, THPS4), `mode_layers.ts`
(a compatibility profile's edits in network games only: the levels converted as a network game plays them and as every other
mode does, the files that differ written twice - a network game reads `<name>_network.<...>` in place of `<name>.<...>`;
`node level_port/mode_layers.ts <converted> --network <conversion> --source <conversion>` audits both views: THPS3, THPS4,
THUG1, THAW), `snd.ts` (THUG2's sound effect files: a source game's wav or samples as the 4-bit ADPCM .snd THUG2
reads, and back - THPS3, THPS4, THAW, the content pipeline's THAW BMX), `script_check.ts` (THUG2's script
faults: THUG1), `thug2_skeleton.ts` (THUG2's skeletons and animations: THPS3's people and the content pipeline's
THAW BMX), `lib/frame_diff.ts` (the THPS2
converter and the content pipeline's image tools).

## QB and TypeScript

`level_port/qbts/` turns THUG2's compiled scripts (`.qb`) into TypeScript and data and back, so either can stand in
for the other: a game folder may hold a script as `<name>.qb` or as `<name>.ts` + `<name>.json`, and each is made from
the other without losing a byte.

- QB -> TypeScript: `reader.ts` reads the bytecode into the IR (`ir.ts`), `emit_ts.ts` writes the scripts as
  TypeScript (generators driven by the game's scheduler), `emit_data.ts` the globals as data (`<name>.json`,
  `../qb_data.ts`), `localize.ts` gives readable text translation tokens (`tr("...")`, Data\lang\<language>.json) and
  `trigger_data.ts` the scripts' trigger data. `qb_to_ts.ts` does it all for one file and adds the layout record
  (below); `node level_port/qbts/qb_to_ts.ts <in.qb> <out.ts>`.
- TypeScript -> QB: `compile_qb.ts` (`compileQb(ts, json, { text })`, `node level_port/qbts/compile_qb.ts <file.ts>
  <out.qb> [--lang en.json]`): `ts_parse.ts` parses the .ts (a small recursive-descent parser of the JavaScript
  `emit_ts.ts` writes - no regular expressions over code, no dependency), `ts_to_ir.ts` reads it back into the IR,
  `qb_writer.ts` writes the IR as the game's compiler lays it out, and `layout.ts` puts back what the IR doesn't keep.
- The layout record: what a file's bytes have that its meaning doesn't - blank and numbered lines, commas, `<x> =`
  for `x =`, a structure written into a call's arguments, string padding, the order of the names table, bytes after
  the end - is the shortest token edit (`token_diff.ts`) from the canonical writing of each definition to the file's
  own, kept in a `// qb-layout {...}` comment line above the `// qb-file {...}` manifest at the end of the .ts. Each
  definition's edit carries a fingerprint of its canonical bytes and is used only while they are the same: a
  definition edited by hand is written canonically - the same meaning, its own layout gone -, every other one as the
  file had it.
- The proof: `node level_port/qbts/roundtrip.ts <folder>... [--localize] [--meaning]` - every .qb under the folders,
  loose and inside the .prx / .prf / .prd archives, translated and compiled back; `--meaning` also compiles each
  without its layout record and reads it back to the same code and values. `QBTS_GAME=<folder>[;<folder>...] npm
  test` runs it in the tests (`qbts.test.ts`); without it the test is skipped.

What the compiler accepts - the generated form, and hand edits within it:

- the file's own shape: its `import`s, `const { ... } = cmd;` (the commands it binds), `script("<name>", function* (p)
  { ... })`, `global("<name>", <value>)`, `scriptValue("<key>", code(...))` and the trailing comment lines; the
  imports and bindings are read first, wherever they stand (TypeScript's module scope: a script may call a command
  bound below it); a name bound twice is the same command (accepted, unlike tsc), one both imported and bound is
  refused;
- in a script: a bound command or `cmd.<Name>(...)`, `call` / `run` / `on(...)` / `callOn`, `p.<name> = <value>`,
  `return { ... }`, `if` / `else` (a command, `test(...)`, `!`, or an assignment's `if (true)`), a loop (`const loopN
  = repeat(...)` + `do { ... } while (loopN.again())`, `while (true)`), `break`, a switch (`if (is(...)) ... else if
  (is(...) || is(...))`, or `const onN = select(...)`), a Random block (`const pickN = random(...)` + `if (pickN ===
  i)`);
- values: numbers (a float written with `.` or an exponent, `f(...)` / `fbits(...)` for the rest), strings (`\xNN`
  escapes), `L("...")`, `tr("<token>")`, `vec(...)`, `pair(...)`, `N.<Name>` / `N._0x<hex>`, `p.<name>`, `G.<name>`,
  `fn.<Name>(...)`, `all(p)`, `params(p)`, `val(...)`, the operator helpers (`add`, `sub`, `mul`, `div`, `eq`...),
  `randomRange`, `random` / `random2` / `randomNoRepeat` / `randomPermute`, `s(...)`, `code(...)`, objects and
  arrays; and in the .json any value `../qb_data.ts` describes. A new script, global, command or name is fine: the
  names table gets its spelling.

Anything else - another statement, an operator JavaScript has but QB doesn't, a command the file doesn't bind, a name
inside an expression - is refused with a `TsFault` naming the file and line.

Size: the compiler (`ts_parse`, `ts_to_ir`, `compile_qb`, `qb_writer`, `layout`, `token_diff`) is ~85 KB of built
JavaScript; the whole folder with the reader, emitters and `../qb_data.ts` ~305 KB (~86 KB gzipped with THUG2's
C-function and member tables). No runtime dependencies.

### Keeping a folder's .qb and .ts in step

`qbts/sync.ts` (`syncScripts(game, { folders, patches, triggers, localise, dryRun })`; `node level_port/qbts/sync.ts
--game <folder> [--folder <overlay>]... [--patch <game name>=<bps>]... [--localise] [--dry-run]`) is the one way a
game folder's scripts are brought into step - every tool that writes or edits a script runs it. For each `.qb` / `.ts`
pair under the folders (Data and the `thug2-decomp-*` overlays, or those named):

- neither changed since the `.ts` was made: nothing;
- the `.qb` changed (its hash isn't the manifest's `qb`): the `.ts` and `.json` made again from it - each text keeping
  the token the earlier `.ts` gave it, new text a new token in `Data\lang\en.json`;
- the `.ts` or `.json` edited (their hash isn't the manifest's `made`): the `.qb` compiled from them, then the `.ts`
  made again from that `.qb`;
- both changed: an error naming the file, nothing written for it;
- a `.qb` with no `.ts`: made; a `.ts` with no `.qb`: compiled;
- a token's text edited by hand in `Data\lang\<language>.json` (against what the last whole sync saw of the tables,
  `Data\lang\synced.json`): the files using it made again from their `.ts` with the new text - the `.qb` for English,
  each language copy for its language (`report.retexted`).

After writing scripts into a game, a tool runs `syncWritten(folder)`: when the folder is one of an unpacked game's
script folders (an overlay, a converter's staging folder; the game root itself: its Data), it is synced alone; on a
packed game, or a folder outside a game, nothing (`null`). `reportLines(report)` is the report as a tool prints it. The
converters do it through `staging.ts finish(out)` (the lines to print when a convert is done, `installHint`'s last); the
content pipeline's make_menu_level, its other writers into the data overlay and the level editor's import (which runs
the converters and make_menu_level) through `syncWritten`.

The manifest (`// qb-file {...}`) records what the `.ts` was made from: `from` (the bytes the game runs - a file it
patches as it loads it, patched), `qb` (the `.qb`'s bytes on disk), `made` (a hash of the `.ts` above the manifest and
the `.json`), `langs` (each language copy's hash) and, for a cutscene's script file, `cutscene` (its `.cut`: made
again when the `.cut` changes; its `.ts` edited is compiled back into the `.cut` - `qbts/game_files.ts
withCutsceneScript`: the script file replaced, the assets after it moved, each on 4 bytes as before). A Data script's language copies -
`<name>.qb.fr` / `.de` beside it (`qbts/game_files.ts languageCopy`): what the French / German archive held where it
isn't English's - are the source of a language's text when a `.ts` is first made (paired with it, `localize.ts`), and
are made from the `.ts` and `Data\lang\<language>.json` whenever the pair changes afterwards, so a game reading the
`.qb` files shows each language's text as one reading the `.ts` does; a copy edited by hand is an error. The trigger
data (`trigger_data.ts`) is made against every version of the game's files (`qbts/game_files.ts qbVersions`), read only
when a file is made. `qbts/game_files.ts` also has where a game's Data is (`gameRoot`), its script folders and a
converter's staged source scripts left out of them, the bytes the game runs for a patched file (`scriptBytes`) and a
cutscene's script file in its `.cut`.

### Archives, packed or soft-deleted

`archive_files.ts` reads a game's archive (`Data\pre\<name>.prx`, a `.prf` / `.prd`, or a patch `.ppf` / `.ppd`
applied to the English one) whichever way it is there: the archive file, or - when an unpack soft-deleted it - its files
loose in Data by the list left in `Data\pre\<archive>.files.json` (`archiveFileList`; format `archive-files 2`: the
files in the archive's order, names as it spells them; a localised archive's files at `Data\<name>.<language>` where
that is there, else English's at `Data\<name>`). `archiveEntries(game, archive, wanted?)` / `archiveFind` give the
same files, in the same order, with the same bytes either way; `isUnpacked(game)` says which.

Every read of an archive goes through it, by name or by path: `prx.entries(path)` / `prx.find(path, name)` read a
path whose archive was soft-deleted from its list (the file's own error when there is neither); `findArchive(folder,
...parts)` finds one without regard to case either way (findCaseless's twin), `archiveExists(path)` says whether it is
there, `archivesIn(folder, ext?)` lists a `Data\pre` folder's archives either way and `archiveAt(path)` gives one as an
`Archive`. No tool reads the unpack's backup (`<game>\thug2-decomp-backup`): only the unpack's own `--restore` /
`--refresh` do. The decomp's `tools/archive_reads.test.ts` checks every repository for code that opens an archive's file
itself or looks in the backup. Where an archive and a loose file of the same name differ, the archive's copy is the
one the game runs, so it is the one a tool reads, packed or unpacked (an unpacked game has it at that path).

## Public API

package.json's `exports` lists the modules other repositories may import (each `./<folder>/<module>.ts`: the `.ts`
for TypeScript, the `.js` npm built for Node) - what the converters, the content pipeline and the decomp's tools use;
a module not listed is internal. Its `commands` lists the tools with a command line (`node level_port/zfight.ts ...`
in a clone; `node tools/pipeline/run.ts level_port/zfight.ts ...` in the decomp); importing a module never runs one.

## The drop audit

`level_port/source_rewrites.ts` writes a source game's command that THUG2 has under another name or signature as THUG2's,
in the sources before they are translated (`rewriteSources`); `bouncy_object.ts` does it for the games' bouncy objects
(`rewriteBouncyObjects`: BouncyObj_Go, BouncyObj_PlayerCollisionOff / On).

`level_port/anim_audit.ts` finds the animations a port lost, from the finished files alone: every clip each script of the
source game plays against what the converted script plays, scripts that didn't come across, clips nothing loads, clips
without a file. Run it after a converter: `node level_port/anim_audit.ts --source <the game's data folder> --out <the
converter's output> --thug2 <THUG2's game folder>` (THPS4: `--prefix thps4_ --expected thps4_levels/anim_expected.json`);
exit code 1 when an animation is lost.

`level_port/death_sound_audit.ts` lists the `DeathSound`s of a converter's kills per level with their counts and whether the level
loads each (`node level_port/death_sound_audit.ts <converter's output>`).

`level_port/drop_audit.ts` counts everything a converter leaves out of a level - each statement a translation drops (by
its reason: `left out: <command>`, `not in THUG2: <command>`...), the nodes and model nodes not converted - when the
environment names a file: `THUG2_DROP_AUDIT=<file.jsonl>` (one line per game / level, part and reason). Convert every
level of the games with it set, then `node level_port/drop_audit.ts <after.jsonl> [<before.jsonl>] [--detail <class or
part>]` prints the counts by game, part (free skate, career, models...) and class, before and after.

`level_port/left_out_tests.ts` records every negated test of something a translation left out (`if NOT <command>`
with the command left out - decided false, which is the source's answer only where its command would have answered
true): `staging.ts finish` writes a converter's into its output folder (`left_out_tests.json`: scope, part, script,
command and the reason the command was left out - the translator's last note before it), `readLeftOutTests` reads them back, `leftOutTests` gives this process's own.

`level_port/reach.ts` is the reachability audit of a ported level: a level on either side - the source game's own files,
or a convert's output - is walked from its entry points (its level structure's scripts, the engine's hard-coded ones,
nodes created at start, restarts and rails, names mentioned by what is reached, links, node fields, prefix operations
by each game's rule - `level_port/prefix_rule.ts`: THPS3 / THPS4 a name's start, THUG1 / THUG2 the parts before each
`_` and the closing digits, plus a ported level's `<array>_string_prefixes`), and `compare` lists what the source reaches
that the port doesn't (a node or script absent, or present and reached by nothing; THUG2's definition standing in; a
prefix finding fewer nodes) and, apart, what neither reaches (the original's leftovers). Names built at run time
(FormatText ChecksumName=) are only "maybe". A list the source's engine keeps and never runs (a level's TriggerScripts:
`sourceSide`'s `keptLists`, `listKept`) is no entry point: what only it names is a leftover (the leftovers' "kept by"
column), and one the port doesn't define a finding - a port drops nothing (script_port's `Translator.keptRoots` brings
them, after the roots' scripts and without adding a context to those). `level_port/reach_load.ts` reads the sides (`portSides` from a staging -
free skate and career; `sourceSide` from the source game's files) and runs a converter's audit command
(`parseReachArgs`, `auditLevels`, `reportAudit`; `gateInputsProblem`: a gate run - or `--write-allow` - refuses to
start without the engine-started scripts list or THUG2's qb_scripts.prx, the inputs the counts are taken with); `gate` holds the counts by level, kind and mechanism to a reasoned
allow-list (every reason "GAP: ..."; a count above its entry fails, one below makes the entry stale). The converters'
commands: THPS3 `thps3_levels/thps3_reach.ts`, THPS4 `thps4_levels/thps4_reach.ts`, THUG1 `thug1_levels/thug1_reach.ts`.

`level_port/port_diff.ts` lines a source game's script up with the one the port runs in its place, statement by
statement (`statements`, `diff`), and reduces each change to its pattern - a statement left out or added, by its command,
or the words a statement has instead of the source's - so that every kind of change is reviewed once, with every
script it is in. A converter pairs the scripts and keeps the reviewed patterns (THPS4: `thps4_levels/port_diff.ts`).

## Using it

A converter (or any project) depends on it from git, pinned to a tagged commit by https, and imports its exports by
name (the user name `git@` in the URL makes npm record the https URL in package-lock.json - for a plain
`git+https://github.com/...` it records `git+ssh://`, and `npm ci` would then want a GitHub SSH key):

    "dependencies": { "thug2-level-converter-core": "git+https://git@github.com/CanuckAussieKev/thug2-level-converter-core.git#<commit>" }

    import * as qb from "thug2-level-converter-core/level_port/qb.ts";

Node 24 runs the TypeScript directly (type stripping), but never under `node_modules`. So `npm install` builds this
repository (`prepare`: `tsconfig.build.json` writes a `.js` beside every `.ts`, its imports as `.js`) and
`package.json`'s `exports` sends `./<path>.ts` to `./<path>.js` at run time; TypeScript still reads the `.ts` (the
`types` condition). Every project that installs this one and a converter must pin the same commit in both: npm then
installs one copy (two copies would be two sets of classes - a `Struct` from one isn't one of the other's).

On its own:

    npm ci
    npm run typecheck
    npm run lint
    npm test

GitHub Actions runs them on every push (`.github/workflows/ci.yml`).

## Versions

Releases are tagged `v<major>.<minor>.<patch>`; this is `v7.27.0` (archive_files: every archive read either way it is
there - prx.entries / prx.find by its list when soft-deleted, findArchive, archiveExists, archivesIn, archiveAt; THUG2's
install found by the list too; qbts/sync.ts syncWritten / reportLines, staging.ts finish - a writer keeps an unpacked
game's scripts in step; a cutscene's .ts compiled back into its .cut; Data\lang hand edits tracked; qbts isScriptGlobals - a script's .json globals are no data file of a folder); `v5.13.0` (stream_pack.ts: a converter's streams as a pcm.wad + pcm.dat pack, installed by ported_levels.installFiles from `<staging>/streams/<game>/`; RENAMES: THPS4's AnySkaterInRadius, SkaterInAvoidRadius, SkaterOutOfAvoidRadius as THUG2's object proximity events); `v5.2.1` (ped_models.ts writeAdditions merges into an existing peds.json by profile name / CAS desc_id: a partial convert keeps the people of the levels it did not convert); `v5.2.0` (a kill call that runs only while a goal is on is left out by default, in `killCommands` and `killScripts` - every game; `{ skipGoalOnly: false }` counts them all); `v5.1.0` (level_port/nodes.ts: `killCommands(..., { skipGoalOnly })` - a kill call that runs only while a goal is on (`goalOnlyStatements`) is not a kill zone; off by default); `v5.0.0` (lib/py.ts split into numbers.ts, text.ts, json.ts and cli.ts with names for what they do (pyExit -> exitWith, SystemExit -> CliExit, pyJsonDumps -> jsonText, writeTextPy -> writeText, pyRepr -> valueText...); behaviour unchanged); `v4.0.0` (paths written with / or as path.join parts: pyJoin / ntJoin / posixJoin are gone (use node:path); install markers and archive names with /; checksum counts / as \ as the game's does); `v3.1.0` (Linux and macOS: paths joined with / there, THUG2's models and scripts found without regard to case, text written with CRLF everywhere - the same output on every system; other converters' output folders found by their levels.json (ported_levels.stagingFolders); CI on Windows, Linux and macOS); `v3.0.0`: NeverScript found without the decomp
(`lib/neverscript.ts`, `npx thug2-neverscript fetch`; `common.NS` / `nsMissing` and `decomp.ts`'s `NS_DEFAULT` are
gone), converters' output folders made safe (`level_port/staging.ts`), THUG2's C functions as data
(`level_port/thug2_cfuncs.ts` - the converters read no exe). `v2.0.0`: the THUGPRO profile - its register and data,
`compat/hand_edits.ts`, `compat/thugpro_nodes.ts`, `compat/thugpro/scripts_hash.ts` - moved to thug2-thugpro-compat
(`compat/compat.ts` keeps only the mechanism). `v1.0.0`: THAW's and Project 8's formats moved to their converters;
explicit exports. The repositories that use it pin the tagged commit.

## With or without the decomp

`lib/decomp.ts` finds the project using this repository - the folder holding the `node_modules` it is installed in (a
converter's clone, the content pipeline, the decomp), or this clone - and the THUG2 decompilation checkout: that
folder or the first one above it with the decomp's `CMakeLists.txt` and `src/game` (or `THUG2_DECOMP=<folder>`).
`out\` is the decomp's when there is one, else the project's. A test that reads the decomp's source is skipped
without it.

## NeverScript

The converters compile their level scripts with NeverScript's `ns` (QB scripts;
[CanuckAussieKev/NeverScript](https://github.com/CanuckAussieKev/NeverScript), violetvandal's THUG2 fork of byxor's).
`lib/neverscript.ts` finds it - `--ns`, then `NEVERSCRIPT=<ns>`, then the decomp's own build
(`out\neverscript\ns.exe`, `tools\build_neverscript.ps1`), then a downloaded release, then `ns` on PATH - and
downloads the release's build for this system (Windows, Linux, macOS; SHA-256 checked) only when asked:

    npx thug2-neverscript fetch      (in a project that installed this package; in this clone: node lib/neverscript.ts fetch)
    npx thug2-neverscript where      (the ns the converters would use)

Downloads go to `THUG2_CONVERTERS_CACHE`, else `%LOCALAPPDATA%\thug2-level-converters` (Windows),
`~/Library/Caches/thug2-level-converters` (macOS) or `~/.cache/thug2-level-converters`.

## Changing it

Work in a clone, and link it into the project you test with (`npm link` in the clone, `npm link
thug2-level-converter-core` in the project: its `node_modules` entry then points at the clone; `npm run prepare` in
the clone after each change rebuilds the `.js`). Then commit, push,
tag it (`v<version>`, package.json's version bumped) and move every dependent's pin (`#<commit>`) to the new commit.

Nothing from the games is in this repository: everything is read from your own installed copies each time.

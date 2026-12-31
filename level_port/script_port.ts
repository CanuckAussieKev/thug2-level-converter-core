// NOT ORIGINAL - another game's level scripts made runnable in THUG2 (thug2-thps3-level-converter/thps3_levels: THPS3's): a translation of
// the compiled scripts' token streams, script by script, from the level's node scripts down through everything they
// call, spawn or hand out as exception / gap scripts. Nothing of either game is stored: the scripts are read from the
// user's files each time and written into the converted level's .qb.
//
// The token streams are close: THPS3's names, numbers, strings, vectors, structures, arrays, <params> and line ends
// are THUG2's. The differences handled here:
//   - if / else / endif: THPS3's 0x25 / 0x26 / 0x28 carry no jump; THUG2's interpreter only runs 0x47 <u16 jump> /
//     0x48 <u16 jump> (it loops for ever on a 0x25) - made from the nesting.
//   - random: THPS3's 0x2F / 0x37 {u32 count, count x u32 offset} - THUG2's have a u16 weight per entry before the
//     offsets (each 1 here).
//   - every jump (the randoms' offsets, 0x2E) is made again from where its target token lands in the output, since
//     statements are left out and tokens change size.
//   - what THUG2 can't run (see `Translator.command`) is left out statement by statement: commands THUG2 doesn't
//     have (warnings in the log at best), member functions of components the object running the script doesn't have
//     (THUG2's CallMemberFunction doesn't check: a crash), node names the converted level doesn't have (Create of a
//     missing node reads through a null), scripts that can't be brought along (goals, menus, the skater's own), and
//     things a free-skate port shouldn't do (global flags, the skater's state machine, panel messages, cameras). An
//     `if` whose condition is left out becomes `if GotParam <never>` (false).
//   - THPS3's names THUG2 calls something else (exceptions: SkaterInRadius -> ObjectInRadius...).
//
// Scripts are run by an object or none: a game object's trigger script by that object (THUG2's LevelObject / ghost
// GameObject: motion, sound, proximity components), a sector's or rail's by the skater, a spawned one by none. Each
// script is checked against every way it's run (contexts): a member function stays only when every one of them has
// its component.
//
// The output: the scripts as THUG2 tokens (appended to the NeverScript-compiled node array .qb - see appendScripts),
// the THPS3 globals they use that THUG2 doesn't have (NeverScript text), and a report of what was left out.
//
// (Python iterates a script's contexts - a set of strings - in an order that changes from run to run (string hashes
// are randomised); where that order mattered there the Python tool wasn't deterministic. Here a set keeps the order
// the contexts were added in.)

import * as fs from "node:fs";
import * as path from "node:path";
import { sortedNumbers } from "../lib/numbers.ts";
import { pack, unpackNumbers } from "../lib/struct.ts";
import { decodeLatin1, encodeLatin1, hex8 } from "../lib/text.ts";
import { ADDED_MEMBERS } from "./added_members.ts";
import { recordDrops } from "./drop_audit.ts";
import { recordLeftOutTests } from "./left_out_tests.ts";
import { particleTextureStrings, renamedTextureString, TEXTURE_STRING_KEYS } from "./particle_textures.ts";
import { type PlatformAnswers, platformConstants, platformRewrites } from "./platform_tests.ts";
import { type LevelEntry, loadScriptName, structName } from "./ported_levels.ts";
import * as prx from "./prx.ts";
import * as qb from "./qb.ts";
import { checksum, tokens } from "./qb.ts";
import { strandedEquals } from "./qb_arguments.ts";
import { type ClipKind, SOURCE_CLIP_KINDS, THUG2_CLIPS } from "./skater_clips.ts";
import { CFUNC_NAMES, ENGINE_CFUNC_NAMES } from "./thug2_cfuncs.ts";
import { NAMED_MEMBERS, TABLE_MEMBERS, COMPONENTS as THUG2_COMPONENTS } from "./thug2_members.ts";

export const EOL: readonly number[] = [0x01, 0x02];
export const RANDOMS: readonly number[] = [0x2f, 0x37, 0x40, 0x41];
export const CONTROL: readonly number[] = [0x26, 0x28, 0x20, 0x21, 0x22, 0x29];

// THUG2's command names by checksum (Translator.text's fallback).
const COMMAND_TEXT: ReadonlyMap<number, string> = new Map(
    [...CFUNC_NAMES, ...ENGINE_CFUNC_NAMES].map((n): [number, string] => [checksum(n), n]),
);

// Contexts: who runs a script.
export const OBJECT = "object";
export const SKATER = "skater";
export const NONE = "none";
// (THUG1's levels keep their own peds, vehicles and bouncy LevelObjects: THUG2's objects of those classes)
export const PED = "ped";
export const VEHICLE = "vehicle";
export const BOUNCY = "bouncy";
// (any object at all - a screen element, an object a script made under an id of its own: only the members every object
// has, CObject's - GetTags / SetTags / Die...)
export const ANY_OBJECT = "anyobject";
export type Context =
    | typeof OBJECT
    | typeof SKATER
    | typeof NONE
    | typeof PED
    | typeof VEHICLE
    | typeof BOUNCY
    | typeof ANY_OBJECT;
const CONTEXTS: Context[] = [OBJECT, SKATER, NONE, PED, VEHICLE, BOUNCY, ANY_OBJECT];

// (round TRIGGERONLY) A source level's list of every TriggerScript its node array names - Translator.keptRoots
export const TRIGGER_SCRIPTS = qb.checksum("TriggerScripts");

// What each context's objects have: the names of THUG2's components (level_port/thug2_members.ts, generated
// from the exe by tools/extract_members.ts) and two names of the objects themselves - "object" (every object: CObject's
// own members, Die, Obj_GetId... and the table 0x57525413) and "skater" (the skater object, CSkater's
// CallMemberFunction 0x005835D0: SparksOff, SkaterIsNamed...). "compositeobject": a composite object's own table
// (Obj_GetPosition, Hide...).
// The base component every composite object made by AddBaseComponents (0x0057B250: suspend and this one) and every
// game object (0x00468CB0) has: Obj_ObjectInRadius / Obj_ObjectInRect. No THUG2 script names its type 0xB87C8E43.
export const BASE = "b87c8e43";
// AddMotionComponents (0x0057B2F0): every moving object's, the skater's, a ped's and a car's.
export const MOTION_COMPONENTS: readonly string[] = ["motion", "objectproximity", "sound", "stream", "lockobj"];
// The skater (the local one: the converters' sector and rail scripts run on it): CSkater's constructor (0x00582D90:
// AddBaseComponents, then one component after another) and Init (0x00581850: AddMotionComponents, the animation
// blender, skeleton, model, shadow, vibration, stance panel, skater sound) - src/game/skater/skater.cpp.
export const SKATER_COMPONENTS: readonly string[] = [
    "compositeobject",
    "object",
    "skater",
    "suspend",
    BASE,
    "skaterstate",
    "specialitem",
    "input",
    "skaterscore",
    "skatermatrixqueries",
    "trick",
    "skaterphysicscontrol",
    "skatercorephysics",
    "skaterrotate",
    "skatergap",
    "skateradjustphysics",
    "trigger",
    "skaterfinalizephysics",
    "skatercleanupstate",
    "walk",
    "skaterlocalnetlogic",
    "skaterendrun",
    "skaterbalancetrick",
    "skaterloopingsound",
    "skatervehiclesound",
    "statsmanager",
    "movablecontact",
    "skaterruntimer",
    "taggingcontrol",
    "skaterstatehistory",
    "skaterflipandrotate",
    "tagging",
    "pagermessage",
    ...MOTION_COMPONENTS,
    "animblender",
    "skeleton",
    "model",
    "shadow",
    "vibration",
    "skaterstancepanel",
    "skatersound",
];
// What each kind of object has. A command whose component the object hasn't does nothing: one of a table (TABLE_MEMBERS)
// the game logs and answers false (the original game crashed on it), one by name (NAMED_MEMBERS: model, shadow,
// lockobj, skitch...) it passes over - such a component is listed where the objects usually have it.
export const SAFE_COMPONENTS: Readonly<Record<Context, ReadonlySet<string>>> = {
    // A LevelObject / ghost GameObject (CreateGameObject 0x00468CB0): gameobj_composite_structure (suspend, motion,
    // objectproximity, sound), lockobj, the base component; gameobj_add_components' model (a LevelObject's, a ghost's
    // with a model - members by name: nothing happens without it). Not stream (only with SupportStreams).
    [OBJECT]: new Set([
        "motion",
        "compositeobject",
        "object",
        "objectproximity",
        "sound",
        "suspend",
        "lockobj",
        BASE,
        "model",
    ]),
    [SKATER]: new Set(SKATER_COMPONENTS),
    [NONE]: new Set(),
    // (CreatePed 0x0057B4E0: AddBaseComponents, AddMotionComponents and THUG2's ped_add_components - avoid, pedlogic,
    // fam, animblender, skeleton, model, shadow; CreateCar 0x00578170: AddBaseComponents, AddMotionComponents,
    // car_add_components - model, collision, nodearray, railmanager, objecthookmanager, skitch (by name; not with
    // NoSkitch), and the skeleton the converters' cars are given; a bouncy LevelObject: bouncyobj_add_components -
    // suspend, rigidbody, model, sound)
    [PED]: new Set([
        "compositeobject",
        "object",
        "suspend",
        BASE,
        ...MOTION_COMPONENTS,
        "animblender",
        "pedlogic",
        "skeleton",
        "avoid",
        "fam",
        "model",
        "shadow",
    ]),
    [VEHICLE]: new Set([
        "compositeobject",
        "object",
        "suspend",
        BASE,
        ...MOTION_COMPONENTS,
        "skeleton",
        "model",
        "skitch",
        // (round T1BRING2: CreateCar 0x00578170 attaches the car physics component itself, before car_add_components -
        // game_objects.cpp spawn_automobile - so THUG1's `Car:EnableCarShadow 0` has a component to run on)
        "carphysics",
    ]),
    [BOUNCY]: new Set(["compositeobject", "object", "suspend", "rigidbody", "sound", "model"]),
    // (a screen element has THUG2's UiWidget members too - SetProps / DoMorph / Die...: a script run on "any object" may
    // be run on one - RunScriptOnScreenElement's style scripts (panel_message_goal), whose DoMorphs were left out)
    [ANY_OBJECT]: new Set(["object", "object class 00649FF4"]),
};
// Whether a command or script a script shared by several kinds of object uses stays in it: when one of the kinds can run
// it (round ANIMAUDIT). A kind that can't passes over it - the game logs the command and answers false, as the source
// games' objects did for a member they hadn't. Before, every kind had to have it - the game crashed on a missing
// component - and one more kind of runner took a command from all the others: a script of people that a waypoint also
// runs on an object of unknown kind lost all its animations.
export const anyRunner = (contexts: Iterable<Context>, can: (context: Context) => boolean): boolean => {
    const all = [...contexts];
    return all.length === 0 || all.some(can);
};
// (round T1BRING2) An object a script makes at run time under an id of its own - `CreateCompositeObject {Components=[
// {component=vehicle} ...] Params={Name=PlayerVehicle}}` - has the components its own statement gave it (and the base ones
// every composite object has: suspend, the object's own members). A `PlayerVehicle:Vehicle_MoveToRestart` of another script
// is checked as run by an object with those components: its context is named by them.
export const RUNTIME_CONTEXT = "runtime:";
const COMPOSITE_BASE: readonly string[] = ["compositeobject", "object", "suspend", BASE];
export const runtimeContext = (components: Iterable<string>): Context =>
    `${RUNTIME_CONTEXT}${[...new Set(components)].sort().join(",")}` as Context;
const runtimeComponents = (context: string): Set<string> | null =>
    context.startsWith(RUNTIME_CONTEXT)
        ? new Set([...COMPOSITE_BASE, ...context.slice(RUNTIME_CONTEXT.length).split(",").filter(Boolean)])
        : null;
// An object a script is handed (`<param>:command`): any kind a level has.
// (round T1BRING2: the skater too - an id a script is handed may be the skater's, GetSkaterId's ObjId passed on with <...>:
// THUG1's goal_cam_anim_post_success `<ObjId>:EnablePlayerInput`)
const HANDED_OBJECTS: ReadonlySet<Context> = new Set([OBJECT, PED, VEHICLE, BOUNCY, SKATER]);
// THUG2's component names (by their type checksums).
export const COMPONENT_NAMES: readonly string[] = [
    "object",
    "compositeobject",
    ...THUG2_COMPONENTS.map(([, name]) => name),
];
// Members the object runs itself by name besides THUG2's NAMED_MEMBERS, per context (a converter's own: addContext,
// TranslatorOptions.byName). THUG2's own - the skater's gap functions, Die, Obj_MoveToNode... - are in the member
// table now.
export const BY_NAME: Readonly<Record<Context, ReadonlySet<string>>> = {
    [OBJECT]: new Set(),
    [SKATER]: new Set(),
    [NONE]: new Set(),
    [PED]: new Set(),
    [VEHICLE]: new Set(),
    [BOUNCY]: new Set(),
    [ANY_OBJECT]: new Set(),
};

// A converter's own context (THAW's skater: thug2-thaw-level-converter's thaw/thaw_scripts.ts), with its SAFE_COMPONENTS and BY_NAME
// - as Python's SAFE_COMPONENTS.setdefault / BY_NAME.setdefault: a context already there is kept. Every Translator
// made after knows it. Returns the context.
export function addContext(context: string, components: ReadonlySet<string>, byName: ReadonlySet<string>): Context {
    const c = context as Context;
    if (!CONTEXTS.includes(c)) {
        CONTEXTS.push(c);
        (SAFE_COMPONENTS as Record<Context, ReadonlySet<string>>)[c] = components;
        (BY_NAME as Record<Context, ReadonlySet<string>>)[c] = byName;
    }
    return c;
}

// C functions / THUG2 scripts left out although THUG2 has them: they'd change the game outside the level (global
// flags are the save's: unlocks), drive the skater (THPS3's state machine names), start goals / cutscenes / cameras,
// or show THPS3's panel messages.
// (round NODROP: the stream commands are kept - StopStream, Obj_PlayStream, Obj_StopStream. StopStream stops the sound
// streams only, by name or all of them (halt_streams 0x00453BD0: the stream slots), as THPS3's and THPS4's
// (THPS4's 0x00509780); the music plays on a channel of its own that no stream command touches - the reason given
// here before, "it halts THUG2's music too", was wrong. A game object's stream members run on its stream component:
// converters give the objects that run them one (nodes.supportStreams) and say so with TranslatorOptions.components.
// Obj_ApplyScaling is kept too: THUG2's model component reads THPS3's / THPS4's x= y= z= (model_component_members.cpp,
// gfx::scale_from_args).)
// PrintStruct is kept too (round NODROP): THUG2's prints the structure to the log, as the source games' did.
// SwitchOnAtomic / SwitchOffAtomic are kept too (round PHYS24): they show / hide the object's model part of that name,
// as THUG2's model member does (conceal_mesh: the geoms a model built from parts names after its part lists - THPS4's
// people keep THPS4's ped_m_head..., the skater its special_item). THPS3.exe's skater member 0x004AEAE0 and THPS4.exe's
// model member (list 0x005ADB88) are THUG2's. They had been left out since the first port, with no reason given; seen
// in London's Copper Hat goal (Lon_CopperHat_*: the cops' Ped_M_head) and THPS3's FreezeSkaterTemp (special_item).
// ClearPanel_Landed / ClearPanel_Bailed are kept (round GOALSWEEP): the skater's combo ended, banked or lost, as THUG2's
// trick component does it and as its own kill and goal scripts ask - THPS3's, THPS4's and THUG1's engines did the same.
// Left out, a kill's combo went on (THPS4's SK3_Killskater_Finish) and Kona's gap goal never banked one (Kon_Gaps3_Reset).
// Printf, LoadSound and PlayStream are not here (round TPPASS2): THUGPRO's ports keep them and THUG2 copes - Printf only
// logs, LoadSound of a sound it hasn't logs the file name and loads nothing, PlayStream of a stream it hasn't starts
// no channel.
export const LEFT_OUT: ReadonlySet<string> = new Set(
    [
        "SetGlobalFlag",
        "UnSetGlobalFlag",
        "MakeSkaterGoto",
        "PauseSkaters",
        "UnPauseSkaters",
        "PauseGame",
        "UnPauseGame",
        "DisablePlayerInput",
        "EnablePlayerInput",
        "PlaySkaterCamAnim",
        "SetSkaterCamAnimSkippable",
        "KillSkaterCamAnim",
        "SetGoal",
        "AwardStatPoint",
        "LaunchPanelMessage",
        "LaunchLocalPanelMessage",
        // (nothing is lost: THPS3's own shows nothing. Its panel ignores the lines while its console is off - 0x0045B180
        // tests +0x5C -, the panel is made with it on, 0x0045A364, and the start-up turns it off once, 0x0040ACA3 ->
        // 0x0045AC90; only the script command ToggleConsole turns it on again, and no THPS3 script calls it)
        "LaunchConsoleMessage",
        "LoadStreamHeader",
        "AddMusicTrack",
        "PlayMovie",
        "Vibrate",
        "DoFlash",
        "SetMusicVolume",
        "KillSkater",
        "SK3_KillSkater",
        "SK3_KillSkater_Water",
        "Goal_GotLetter",
        "SetTrickName",
        "SetTrickScore",
        "Display",
        "EndOfRunDone",
        "SetState",
        "Jump",
        "BloodOn",
        "BloodOff",
        "NotifyBailDone",
        "SetRollingFriction",
        "BashOn",
        "BashOff",
        "ChangeLevel",
        "LoadLevel",
        "Obj_PlayAnim",
        "Obj_WaitAnimFinished",
        "Obj_SetAnimCycleMode",
        "Obj_CycleAnim",
        "PlayAnim",
        "WaitAnim",
        "SetSkaterCamOverride",
        "ClearSkaterCamOverride",
        "ShowAllObjects",
        "EndRun",
        "Restart",
        "SetUpLights",
        "SetBackgroundColor",
        "SetClippingDistances",
        "SetBSPAmbientColor",
        "SetDynamicLightModulationFactor",
        "SetDFFAmbientColor",
        "SetDFFDirectColor",
        "SetDFFDirectRotation",
        "CareerStartLevel",
        "StartRunScript",
        "EndRunScript",
        // (THUG2's front-end / goal scripts the source games' level scripts call under the same names - script_port
        // took them for scripts the runner can't run until it counted only commands: they would change level, load
        // from the memory card, rebind the pause key, show the goal panels or unlock a level. GoalManager_ShowPoints /
        // HidePoints are brought since round TPGOALS: THUG2's scripts that show / hide the goal points' objects, as
        // THUGPRO keeps them)
        "level_select_change_level",
        "maybe_auto_load_from_memory_card",
        "restore_start_key_binding",
        "create_speech_box",
        "OldSkool_Icon",
    ].map((name) => name.toLowerCase()),
);

// The key the games' animation commands take their clip by (Obj_PlayAnim / Obj_CycleAnim / PlayAnim Anim=...): a value
// under it, or under a parameter passed on as it, is an animation (Translator.animationKeys).
export const ANIMATION_KEY = "Anim";
// (round PORTGAP) The key THUG2's asset commands take the asset's own checksum by (LoadAnim / LoadAsset / UnloadAnim
// descChecksum=...: the decomp's engine/script/cfuncs_scene.cpp kSpecKey, 0x004454E0): a value under it names an asset -
// THPS4's allanims.qb `LoadAnim name="..." descChecksum=AnkleBust1` loads the clip AnkleBust1, which bails.qb also has a
// script of - never a script. Before, a brought load script's statements naming such a clip were left out ("script value
// not available").
export const ASSET_KEY = "descChecksum";
const ASSET_KEY_VALUE = checksum(ASSET_KEY);

// Parameters whose value is a script (checked: there, brought along): the key -> who runs it ("same": the caller's
// runner).
export const SCRIPT_KEYS: ReadonlyMap<string, Context | "same"> = new Map<string, Context | "same">([
    ["scr", "same"],
    ["gapscript", SKATER],
    ["trickscript", SKATER],
    ["callback", NONE],
    // (round T1BRING2) a particle system's emit / update scripts are run by the system's own object, which has the flexible
    // particle component (THUG1's CreateParticleSystem emitscript= / updatescript=: its SetColor / Emit / SetPos members)
    ["emitscript", runtimeContext(["flexibleparticle"])],
    ["updatescript", runtimeContext(["flexibleparticle"])],
]);
// Commands whose first unnamed name is a script (not one of the command's flags - scriptArgument), and who runs it.
export const SCRIPT_COMMANDS: ReadonlyMap<string, Context | "same"> = new Map<string, Context | "same">([
    ["spawnscript", NONE],
    ["goto", "same"],
    ["gotopreserveparams", "same"],
    ["obj_spawnscript", "same"],
    ["obj_switchscript", "same"],
    ["gotorandomscript", "same"],
    // (round LEFTOUT34B: THUG2's SpawnSkaterScript spawns its script on the skater - the source games' (THPS3's, THPS4's:
    // CPF_AP_BailCheck, the letters' GotLetter2) the same; it was LEFT_OUT, the THPS4 career kept it by hand)
    ["spawnskaterscript", SKATER],
    // (round LEFTOUT34B: MakeSkaterGoto's state, run by the skater - THUG2's, or the source game's own brought along:
    // skaterGotoRewrite)
    ["makeskatergoto", SKATER],
    // (round T1STORY: RunScriptOnObject id=<object> <script> - its script run by that object, of any kind; THUG1's
    // goal_counter's `RunScriptOnObject ID=<ID> goal_counter_init_object2` was renamed but never brought, and the
    // object ran no script: a null script read - THUG1's New Jersey career ended at its goals' start)
    ["runscriptonobject", ANY_OBJECT],
    // (round REACH-T1SCRIPTS: SpawnSound <script> spawns its script on the calling script's object - SpawnScript's when
    // it has none: THUG2's 0x005A0460, src/game/commands/game_flow_cfuncs.cpp cfunc_spawn_sound; THUG1's level sound
    // scripts are all run so - VC's TRG_SFX_TrigBox_*Script `SpawnSound VC_SFX_*`. Not followed, 146 of THUG1's sound
    // scripts were named and never brought)
    ["spawnsound", "same"],
    // (round UNDEFHEADS: RunScriptOnScreenElement id=<element> <script> - its script run by that screen element:
    // THUG2's 0x004AD370 as the source games'. Not followed, the source's own scripts it names were never brought - the
    // careers' menus' animations (THPS4's keyboard_blink_cursor, THUG1's flicker_videointro): the statement ran nothing)
    ["runscriptonscreenelement", ANY_OBJECT],
]);
// (round PORTGAP) The bare flags a script-running command reads beside its script (facts about THUG2's engine, the
// decomp's functions): SpawnScript 0x0059F330 NetEnabled / permanent / 0x01917DF2 (THP8's / THPG's / THAW's spelling
// NoQbId: the spawned script keeps no spawner file - THAW's reference build's SpawnScript 0x004884E0 reads the same
// flag), SpawnSkaterScript 0x005A4170 0x01917DF2, Obj_SpawnScript 0x004617E0 PauseWithObject / 0x01917DF2. A flag is
// never the command's script: THP8's `SpawnScript NoQbId Chalk_AnnounceStateUI` spawns Chalk_AnnounceStateUI - taken
// for the script, NoQbId hid it and the scripts spawned so were never brought (Chalk_AnnounceStateUI, HUD_message,
// goal_spawned_safe_fail_checkpoint: 36 statements of THP8's / THPG's levels ran nothing).
export const SCRIPT_COMMAND_FLAGS: ReadonlyMap<string, ReadonlySet<number>> = new Map(
    (
        [
            ["spawnscript", ["NetEnabled", "permanent", 0x01917df2]],
            ["spawnskaterscript", [0x01917df2]],
            ["obj_spawnscript", ["PauseWithObject", 0x01917df2]],
        ] as const
    ).map(([command, flags]) => [command, new Set(flags.map((f) => (typeof f === "number" ? f : checksum(f))))]),
);

// (round PORTGAP) The index in `items` of the unnamed name a script-running command `command` runs: its first unnamed
// item that isn't one of the command's flags (SCRIPT_COMMAND_FLAGS). `unnamed(i)`: whether item i is an unnamed argument
// (not a key, not a parameter's name); `nameOf(i)`: its name, or null.
export function scriptArgument(
    command: string,
    count: number,
    unnamed: (i: number) => boolean,
    nameOf: (i: number) => number | null,
): number {
    const flags = SCRIPT_COMMAND_FLAGS.get(command);
    for (let i = 0; i < count; i++) {
        if (!unnamed(i)) continue;
        const name = nameOf(i);
        if (name !== null && flags?.has(name)) continue;
        return i;
    }
    return -1;
}

// (round UNDEFHEADS) The key whose array holds a screen element's event handlers: each entry `{<event> <script>
// [params=...]}`, the script run by the element when the event comes (THUG2's SignalRouteTable::add_handlers 0x004601A0
// takes the entry's second component; the source games' screen elements the same).
export const EVENT_HANDLERS_KEY = "event_handlers";
// The tokens of a statement that are event handler scripts: each event_handlers entry's second unnamed name.
export function eventHandlerScripts(toks: readonly Tok[], text: (n: number) => string): Set<Tok> {
    const out = new Set<Tok>();
    for (let k = 0; k + 2 < toks.length; k++) {
        const t = toks[k]!;
        if (t.t !== 0x16 || toks[k + 1]!.t !== 0x07 || toks[k + 2]!.t !== 0x05) continue;
        if (text(t.name()!).toLowerCase() !== EVENT_HANDLERS_KEY) continue;
        let depth = 0;
        let entry: Tok[] | null = null;
        for (let j = k + 2; j < toks.length; j++) {
            const u = toks[j]!;
            if (u.t === 0x03 || u.t === 0x05) {
                depth++;
                if (depth === 2 && u.t === 0x03) entry = [];
                continue;
            }
            if (u.t === 0x04 || u.t === 0x06) {
                depth--;
                if (depth === 1) entry = null;
                if (depth === 0) break;
                continue;
            }
            if (entry === null || depth !== 2) continue;
            // (unnamed names only: `params = {...}` is the handler's arguments)
            if (toks[j + 1]?.t === 0x07) {
                entry = null;
                continue;
            }
            if (u.t === 0x16) {
                entry.push(u);
                if (entry.length === 2) {
                    out.add(u);
                    entry = null;
                }
            }
        }
    }
    return out;
}

// (round FREEANIMS2) The commands whose list of names are scripts, one of them run (GotoRandomScript [a b c]).
export const RANDOM_LISTS: ReadonlySet<string> = new Set(["gotorandomscript"]);
// (SCRIPT_COMMANDS / SCRIPT_KEYS by checksum, for Translator.sourceStates)
const STATE_COMMANDS: ReadonlyMap<number, string> = new Map([...SCRIPT_COMMANDS.keys()].map((c) => [checksum(c), c]));
const STATE_KEYS: ReadonlySet<number> = new Set([...SCRIPT_KEYS.keys()].map(checksum));

// (round FREEANIMS2) A statement's command as SCRIPT_COMMANDS spells it (by checksum: the caller's names may not spell
// it), or null.
function statementCommand(toks: readonly Tok[]): string | null {
    const head = toks.find((t) => !EOL.includes(t.t));
    return head !== undefined && head.t === 0x16 ? (STATE_COMMANDS.get(head.name()!) ?? null) : null;
}

// (round FREEANIMS2; a function since FREEANIMS3) The indices of the names in a statement that are the scripts it sends
// its runner to: a script-running command's script (SCRIPT_COMMANDS: its unnamed name - scriptArgument), GotoRandomScript's list
// (RANDOM_LISTS) and, with `keys`, a script parameter's (SCRIPT_KEYS: an exception's Scr=...).
export function stateIndices(toks: readonly Tok[], keys: boolean): number[] {
    const command = statementCommand(toks);
    const head = toks.find((t) => !EOL.includes(t.t));
    let unnamed = command !== null && SCRIPT_COMMANDS.has(command);
    const listed = command !== null && RANDOM_LISTS.has(command);
    const out: number[] = [];
    const scripts: number[] = []; // (the statement's unnamed names a command's script may be: scriptArgument picks)
    let depth = 0;
    toks.forEach((t, k) => {
        if (t.t === 0x03 || t.t === 0x05) depth += 1;
        else if (t.t === 0x04 || t.t === 0x06) depth -= 1;
        if (t.t !== 0x16 || t === head) return;
        const before = toks[k - 1];
        if (before?.t === 0x2d) {
            // (`<name>`: a parameter, never a script by name - a command's script handed in one (`SpawnScript <scr>`) is
            // its unnamed argument all the same: none after it is; round T1STORY: `RunScriptOnObject ID=<ID> init2`
            // took the parameter's name for the script)
            if (depth === 0 && toks[k - 2]?.t !== 0x07 && toks[k + 1]?.t !== 0x07 && !scripts.length) unnamed = false;
            return;
        }
        let state = false;
        if (depth > 0) {
            state = listed && depth === 1 && before !== undefined && before.t !== 0x07 && toks[k + 1]?.t !== 0x07;
        } else if (before !== undefined && before.t === 0x07) {
            const key = toks[k - 2];
            state = keys && key !== undefined && key.t === 0x16 && STATE_KEYS.has(key.name()!);
        } else if (toks[k + 1]?.t !== 0x07 && unnamed) {
            scripts.push(k);
        }
        if (state) out.push(k);
    });
    if (unnamed && command !== null) {
        const at = scriptArgument(
            command,
            scripts.length,
            () => true,
            (i) => toks[scripts[i]!]!.name(),
        );
        if (at >= 0) out.push(scripts[at]!);
        out.sort((a, b) => a - b);
    }
    return out;
}

// (round FREEANIMS3, port decision D-119) THUG2's skating move set (Thug2.skatingStates) - the vocabulary of its rule,
// THUG2's own commands:
// - the commands that hand the running script over to another state (not the spawning ones);
const TRANSITION_COMMANDS: ReadonlySet<string> = new Set([
    "goto",
    "gotopreserveparams",
    "gotorandomscript",
    "makeskatergoto",
]);
// - the command THUG2's skater declares its state with (LaunchStateChangeEvent State = Skater_OnGround, Skater_InAir,
//   Skater_OnRail, Skater_InManual... - in a state, or in the skating exception sets it calls: OnGroundExceptions,
//   InAirExceptions; GeneralBail's Skater_InBail comes with a bail mark);
const DECLARE_STATE: ReadonlySet<number> = new Set([checksum("LaunchStateChangeEvent")]);
// - the commands that set an exception (a script of them that is no state: an exception set - FlailExceptions) or clear
//   them all (RestartSkaterExceptions, a bail's ClearExceptions);
const SET_EXCEPTION: ReadonlySet<number> = new Set(["SetException", "SetEventHandler"].map(checksum));
const CLEAR_EXCEPTIONS: ReadonlySet<number> = new Set(["ClearExceptions", "ClearAllExceptionGroups"].map(checksum));
// - the skater's bail marks: the bail flag set or cleared;
const BAIL_MARKS: ReadonlySet<number> = new Set(["InBail", "NotInBail"].map(checksum));
// - and the state THUG2's engine starts and restarts its skater in (src/game/rider/rider.cpp binds SkaterInit).
export const THUG2_RESET_STATE = "SkaterInit";
// Parameters naming a node or object (the statement is left out when the converted level hasn't it).
export const NODE_KEYS: ReadonlySet<string> = new Set(["name", "node", "nodename", "target"]);

// THPS3 / THPS4 names THUG2 calls otherwise (values anywhere in a statement): the object proximity component's
// events, which THUG2 names after the object, not the skater (src/engine/objects/object_proximity.cpp tick_frame:
// ObjectInRadius, AnyObjectInRadius, ObjectOutofRadius, ObjectInAvoidRadius, ObjectOutofAvoidRadius). THPS3's scripts
// use the first two; THPS4's all five (its goal pros' bounce-away: goal_utilities.qb goal_set_trigger_exceptions sets
// SkaterInAvoidRadius - unrenamed it never fired; Cnv / Lon / Zoo scripts and its peds' too).
export const RENAMES: Readonly<Record<string, string>> = {
    SkaterInRadius: "ObjectInRadius",
    SkaterOutOfRadius: "ObjectOutofRadius",
    AnySkaterInRadius: "AnyObjectInRadius",
    SkaterInAvoidRadius: "ObjectInAvoidRadius",
    SkaterOutOfAvoidRadius: "ObjectOutofAvoidRadius",
};

// (round ROCKETARM) A source engine's name for a flag THUG2's engine (the decomp's) has under another name (values
// anywhere in a statement). Obj_LockToObject's flag that keeps the locked object's own orientation - it goes where the
// lock puts it (the offset turned by the target) without turning with the target: THPS4.exe reads "NoRotation"
// (0x004A14BE) into its lock's +0x305 and its lock update puts the object's own matrix back after placing it
// (0x004A118D); THUG1's the same (THUGPM.exe 0x0043832D into +0x4D, put back at 0x004389B5). THUG2 dropped the flag (its
// lock always takes the target's orientation); the decomp's engine has THAW's for it, no_rotate
// (src/engine/objects/lock_obj.h kLockFlagNoRotate). No other source engine names NoRotation, and THUG2's own scripts
// that pass it (BA, NO) are never translated. Carnival's ferris wheel cars and rocket ride hang upright as the wheel and
// arm turn; unrenamed they turned with them.
export const FLAG_RENAMES: Readonly<Record<string, string>> = {
    NoRotation: "no_rotate",
};

// (round T4GOALS5; THPS4's since round T4GOALS3) The exception commands of an engine that made them its objects'
// members (TranslatorOptions.objectExceptions), as the decomp's engine's members that keep the handler on the object
// (its src/engine/objects/object_exceptions.h; added_members.ts). THUG2's Obj_SetException / Obj_ClearException /
// Obj_ClearExceptions are scripts setting / clearing the handlers of the CALLING script, so `<obj>:Obj_ClearExceptions`
// cleared its caller's and left the object's, and one in a script spawned on an object set it on that script.
// Which engines did so, read from their executables:
// - THPS3: its object member dispatch 0x0048D9C0 - Obj_SetException 0x0048E1D2, Obj_ClearException 0x0048DABF,
//   Obj_ClearExceptions 0x0048F430 (the object's table +0x17C / +0x180);
// - THPS4: its member dispatch 0x004A4620 (the object's table +0x348, delivery 0x004A9EC0).
// Not THUG1 or THAW: neither executable names the three (no checksum, no string) - scripts, as THUG2's.
export const OBJECT_EXCEPTION_RENAMES: Readonly<Record<string, string>> = {
    Obj_SetException: "Obj_SetObjectException",
    Obj_ClearException: "Obj_ClearObjectException",
    Obj_ClearExceptions: "Obj_ClearObjectExceptions",
    // (round PHYS23) the plain names too: both engines' member lists name them (THPS3.exe 0x005B8414..0x005B841C,
    // THPS4.exe 0x005AD700..0x005AD708) and their member dispatch runs the same code as for the Obj_ names (THPS3
    // 0x0048D9C0: SetException 0x0048E1D2, ClearException 0x0048DABF, ClearExceptions 0x0048E788 -> 0x0048F430;
    // THPS4 0x004A4620: 0x004A6749, 0x004A4B28, 0x004A49CD). A script run on the skater by a trigger (THPS3's
    // SK3_Killskater_Finish: ClearExceptions, then MakeSkaterGoto Killskater_Bail) cleared the skater's exceptions -
    // the Landed its landing had just marked among them -, not its own.
    SetException: "Obj_SetObjectException",
    ClearException: "Obj_ClearObjectException",
    ClearExceptions: "Obj_ClearObjectExceptions",
};
// Those engines by the id the converters and careers name their game with (a fact of each executable, above): what a
// translation of that game's scripts sets objectExceptions by when it serves more than one game (the pipeline's career
// tricks and Create-a-Skater).
export const OBJECT_EXCEPTION_GAMES: ReadonlySet<string> = new Set(["thps3", "thps4"]);

// (round T3TUT4) The source engines' tests that are another test negated, which THUG2 has without its negation: in a
// condition, `<test> args` is translated `not <THUG2's test> args`. Read from the executables:
// - Obj_ObjectNotInRect (0x3B6B66C3) - not Obj_ObjectInRect (0x6520B902), the same box test answered the other way:
//   THPS3's object member dispatch 0x0048D9C0 (both call 0x0048CEC0, the first returns its negation), THPS4's 0x004A4620
//   (0x004A522E / 0x004A5C41: the same box from the parameters, 0x004A4370, the first negated), THUG1's (THUG.exe)
//   0x0050F0F0 (both 0x0050F0B0, the first negated). Left out, it was NEVER: THPS3's cars stopped behind another car or
//   the bus (sk3_scripts.qb Car_StopForOtherCar01 / Car_StopForBus01: `while { ... if Obj_ObjectNotInRect ... {
//   Car_StartForOtherCar01 break } wait 60 gameframes }`) waited there for ever - Burnside, Rio, Los Angeles.
export const NEGATED_TESTS: Readonly<Record<string, string>> = {
    Obj_ObjectNotInRect: "Obj_ObjectInRect",
};

// A condition that is always false (an `if` whose command is left out): GotParam of a name no script passes.
export const NEVER = "thps3_port_never";
// (round PORTGAP 4) The game's state every level translator of this run found (Translator.stateGlobals), for the
// converter's manifest (ported_levels.ts addStateGlobals): taken - and cleared - once its levels are written.
const STATE_GLOBALS = new Map<string, string>();
export function takeStateGlobals(): Map<string, string> {
    const out = new Map(STATE_GLOBALS);
    STATE_GLOBALS.clear();
    GAME_CHANGED.clear();
    return out;
}

// (round PORTGAP 4) The globals any of the game's level scripts change (changedIn), given by the converter before it
// translates anything (setGameChanged): a translator that sees only some of the game's files - a level's career,
// translated before a later level whose scripts `change` the global (THUG1's TOD_ENABLED) - still finds the game's
// state (isStateGlobal), whatever the order of the levels. Cleared with takeStateGlobals.
const GAME_CHANGED = new Set<number>();
export function setGameChanged(names: Iterable<number>): void {
    for (const n of names) GAME_CHANGED.add(n);
}

// The globals `change <name> = ...` names in the sources' scripts, by checksum.
export function changedIn(sources: Iterable<Source>): Set<number> {
    const out = new Set<number>();
    const change = checksum("change");
    for (const source of sources)
        for (const body of source.scripts.values())
            body.forEach((tok, k) => {
                const name = body[k + 1];
                if (tok.t === 0x16 && u32(tok.p) === change && name?.t === 0x16 && body[k + 2]?.t === 0x07)
                    out.add(u32(name.p));
            });
    return out;
}

// (round PORTGAP) Whether every `if` of a compiled THUG2 script whose condition is the decided marker (`GotParam
// <never>`, negated or not: translateCondition's ALWAYS / NEVER) has no statement in its branches - only line ends
// between the condition and its else / endif and between the else and the endif. False when there is none.
export function decidedIfsEmpty(bytes: Uint8Array, never: number): boolean {
    const toks = [...tokens(bytes, true)];
    const gotParam = checksum("GotParam");
    const isName = (k: number, v: number): boolean => toks[k]?.[1] === 0x16 && toks[k]![2].readUInt32LE(0) === v;
    const lineEnd = (k: number): boolean => toks[k]?.[1] === 0x01 || toks[k]?.[1] === 0x02;
    let found = 0;
    for (let k = 0; k < toks.length; k += 1) {
        if (toks[k]![1] !== 0x47) continue;
        let c = k + 1;
        while (toks[c]?.[1] === 0x39) c += 1;
        if (!isName(c, gotParam) || !isName(c + 1, never)) continue;
        found += 1;
        let e = c + 2;
        while (lineEnd(e)) e += 1;
        if (toks[e]?.[1] === 0x48) {
            e += 1;
            while (lineEnd(e)) e += 1;
        }
        if (toks[e]?.[1] !== 0x28) return false;
    }
    return found > 0;
}
// Markers a converter writes into the source game's scripts before translating them (THPS3's TP-41 edits -
// thug2-thps3-level-converter/thps3_levels editScripts): an `if` command decided true (ALWAYS) or false (NEVER), and a statement left out
// (DROPPED). The translator makes ALWAYS `not GotParam <never>` and NEVER `GotParam <never>`, and leaves DROPPED out.
export const ALWAYS = "thps3_port_always";
export const DROPPED = "thps3_port_dropped";

// (round PORTGAP) Whether a level's or a career's translation brings what its scripts reach from the source game's script
// file `label` (a Translator's `translatable`): every file of the game's scripts - the level's own, the designers',
// the goals', the menus', themes' and sprites', the peds'... - but its skater files (SKATER_FILES: their scripts are the
// skater's states, brought as states - Translator.canBring - or a career's skater layer's - isSkaterCall). A name THUG2
// has a script, command or member of stays THUG2's (isThps3Script). Before, each converter named the files it brought
// from (THPS3's DEFAULT_SOURCES and the level's own files, THPS4's SOURCES / SHARED_FILES, THUG1's SHARED_SOURCES, the
// careers' goal / ped / competition files) and a call of a script any other file defines was left out ("script not
// brought": THPS3's comp_scripts.qb CompIntroSequence, THPS4's gamemenu.qb texture scripts, THUG1's themes.qb
// set_current_theme - 380 statements over the three games), as THAW's GLOBAL_SOURCES did. A script nothing runs - a
// menu of a screen the new front end replaces - is brought and never called.
export function gameScriptFile(label: string): boolean {
    return !SKATER_FILES.test(path.basename(label.replaceAll("\\", "/")));
}

// (round PUSHPED) The source games' skater script files: the skater's trick and state scripts (tricks, air / ground /
// manual / lip / wall / loop tricks, grind scripts, the trick lists' files), its bails and its skater particles - by
// file name, as THPS3 and THPS4 name them (their Data\Scripts). A career's skater layer is every script of them
// (thug2-content-pipeline career_tricks.ts); a MakeSkaterGoto state of them THUG2's skater lacks is brought from them
// (skaterGotoRewrite's comment).
export const SKATER_FILES =
    /^(tricks|airtricks|groundtricks|manualtricks|liptricks|walltricks|looptricks|grindscripts|grindlist|alltricks|protricks|skater_misc|skater_procanim|bails|skater_m_bails|skater_particlesys)\.qb$/i;

// (round FREEANIMS) THUG2's skater's animation sets: its skeleton THPS6_human's (allanims.qb animload_THPS6_human, and
// animload_THPS6_human_unloadable - the rest of the skater's clips, loaded with it outside net games).
export const SKATER_ANIM_SETS: readonly string[] = ["animload_THPS6_human", "animload_THPS6_human_unloadable"];

// (round FREEANIMS, D-111) skater_clips.ts's tables, for the converters' and the pipeline's audits.
export { SOURCE_CLIP_KINDS, THUG2_CLIPS };

export function u32(b: Uint8Array, at = 0): number {
    return unpackNumbers("<I", b, at)[0]!;
}

// The animation an `Anim =` parameter names: the ONE value after `=` - a name, a parameter (`<Idle2>`: its values are
// what the scripts give it), or a random's choices (`Anim = Random(@Clap @Cheer)`: each branch's first token). Whatever
// follows that value is the statement's other parameters: the bare flags the source games write after it
// (`Obj_PlayAnim Anim = GunRun Cycle`, `NoRestart`, `Backwards`) are no animations. (Reading every name up to the next
// `key =` as one took a flag for an animation no set has, and the statement was left out: the object held the last
// clip's pose.) `at`: the value's index in `toks`; `choices(k)`: the indices where the random at `k` starts its
// branches (randomChoices for a script's Toks). One rule for every converter (rounds T3PEDS, BATCH10).
export interface AnimToken {
    readonly t: number;
    readonly p: Buffer;
}
export function animValue(
    toks: readonly AnimToken[],
    at: number,
    choices: (k: number) => readonly number[],
): { names: number[]; params: number[] } {
    const names: number[] = [];
    const params: number[] = [];
    const one = (k: number): void => {
        const t = toks[k];
        if (t?.t === 0x16) names.push(u32(t.p));
        else if (t?.t === 0x2d && toks[k + 1]?.t === 0x16) params.push(u32(toks[k + 1]!.p));
    };
    const value = toks[at];
    if (value !== undefined && RANDOMS.includes(value.t)) for (const k of choices(at)) one(k);
    else one(at);
    return { names, params };
}

// animValue's `choices` for a script's Toks: the indices (in `toks`) of the tokens a random's jumps go to.
export function randomChoices(toks: readonly Tok[]): (k: number) => number[] {
    return (k) =>
        (toks[k]!.targets ?? []).flatMap((target) => {
            const at = toks.findIndex((x) => x.i === target);
            return at < 0 ? [] : [at];
        });
}

// A token of a script: t (token), p (payload), i (its index in the source file's tokens), targets (jumps: the indices
// of the tokens they go to). weights: a random's own weights (THUG2-format sources: THAW's), else 1 each. adjust: a
// 0x49 short jump that lands one byte before its target token (a switch case's first short break: one before the
// next case).
export class Tok {
    t: number;
    p: Buffer;
    i: number;
    targets: number[] | null;
    weights: number[] | null;
    adjust: number;

    constructor(
        t: number,
        p: Buffer,
        i: number,
        targets: number[] | null = null,
        weights: number[] | null = null,
        adjust = 0,
    ) {
        this.t = t;
        this.p = p;
        this.i = i;
        this.targets = targets;
        this.weights = weights;
        this.adjust = adjust;
    }

    name(): number | null {
        return this.t === 0x16 ? u32(this.p) : null;
    }

    encode(): Buffer {
        if (this.t === 0x1b || this.t === 0x1c)
            return Buffer.concat([Buffer.from([this.t]), pack("<I", this.p.length), this.p]);
        if (EOL.includes(this.t)) return Buffer.from([0x01]);
        return Buffer.concat([Buffer.from([this.t]), this.p]);
    }
}

// (round BATCH11) A source game's file name written with its extension as an argument - THPS3's ped scripts'
// `Obj_PlayStream la2_vo_avoid1a_cr.vag`, compiled as name, `.`, name: the stream is the name (Data\Streams\Peds\
// la2_vo_avoid1a_cr.mp3); THUG2 has no member of a bare name outside an expression, and its script reader refuses one
// there (the TS translation left the whole file out: THPS3's Canada career). The `.<name>` after a bare name, outside
// parentheses, is taken off (a parameter's member, `<p>.x`, and a global's in an expression stay).
export function withoutFileExtensions(toks: Tok[], note: (what: string) => void = () => {}): Tok[] {
    let depth = 0;
    let out: Tok[] | null = null;
    for (let k = 0; k < toks.length; k++) {
        const t = toks[k]!;
        if (t.t === 0x0e) depth += 1;
        else if (t.t === 0x0f) depth -= 1;
        const bare = k > 0 && toks[k - 1]!.t === 0x16 && !(k > 1 && toks[k - 2]!.t === 0x2d);
        if (depth === 0 && t.t === 0x08 && bare && toks[k + 1]?.t === 0x16) {
            out ??= toks.slice(0, k);
            note("a file name's extension taken off");
            k += 1;
            continue;
        }
        out?.push(t);
    }
    return out ?? toks;
}

export function nameTok(value: number, i: number): Tok {
    return new Tok(0x16, pack("<I", value), i);
}

// MakeSkaterGoto (LEFT_OUT: goals and cut scenes send the skater into their own states) kept by one rule wherever a
// converter keeps it (THPS4's since round C4RULES2, THPS3's since round LEFTOUT34B - moved here from the THPS4
// converter): the state is THUG2's skater's where THUG2 has one of the name, else the source game's own state script,
// brought along from the files the converter brings (SCRIPT_COMMANDS, run by the skater: THPS4's level minigame states,
// THPS3's competition sequences' skater states); left out in a restart's trigger script when it holds the skater, and
// where the state can't be brought ("script not available").
// (round PUSHPED, port decision D-108) A state THUG2's skater lacks that the source game's skater files define (SKATER_FILES:
// THPS3's / THPS4's tricks.qb SkaterPushPed - a ped knocked over bounces the skater off -, SkaterBreakGlass,
// SkaterCollideBall, BigBrake / SlalomBrake; bails.qb Spasmodic; groundtricks.qb Loop / LoopLand) is the source game's
// skater's own state: in a career its skater layer holds it by name while the career runs (TranslatorOptions
// skaterLayer - make_menu_level's career_tricks.ts, the engine's career_moves.h), so the statement is kept as it is;
// elsewhere it is brought along from that file, translated for the skater, with what it reaches there (its own states
// THUG2 lacks - the states' closure, Translator.skaterStates). Before, those files were the skater's, never the level's
// (the level's own files then), and every such statement was left out.
// A holding state (holdingStates): the source game's skater state script takes the pad away and never moves on - no
// EnablePlayerInput, no goto (THPS4's tricks.qb FreezeSkater, EndOfRun, goal_utilities' Skater_GoalInit). The source
// game lets something else send the skater on: a goal's next state, the game's restart. A restart's own trigger script
// runs after the restart has reset the skater, so a hold there outlasts it - THPS4's skate shop's restart froze the
// skater under the shop's menu camera and its front end's menu sent him on, which the port hasn't.
// (the source game's skater commands that give the pad back or move the skater on to another state)
export const MOVES_ON: ReadonlySet<number> = new Set(
    ["EnablePlayerInput", "Goto", "GotoPreserveParams", "GotoRandomScript", "MakeSkaterGoto"].map(checksum),
);
export function holdingStates(sources: readonly Source[]): Set<number> {
    const disable = checksum("DisablePlayerInput");
    const out = new Set<number>();
    for (const s of sources)
        for (const [name, body] of s.scripts) {
            const named = body.filter((t) => t.t === 0x16).map((t) => t.name()!);
            if (named.includes(disable) && !named.some((n) => MOVES_ON.has(n))) out.add(name);
        }
    return out;
}
// The trigger scripts of `array`'s restarts (Class Restart).
export function restartScripts(array: readonly qb.QbValue[]): Set<number> {
    const restart = checksum("Restart");
    const out = new Set<number>();
    for (const n of array) {
        if (!(n instanceof qb.Struct)) continue;
        const cls = n.get("Class");
        const script = n.get("TriggerScript");
        if (cls instanceof qb.Name && cls.value === restart && script instanceof qb.Name) out.add(script.value);
    }
    return out;
}
// The rewrite: `holds` holdingStates, `restarts` restartScripts, `current` the script being translated; `target` maps a
// state to the one it goes to (a career's renamed ones), else itself.
export function skaterGotoRewrite(
    holds: ReadonlySet<number>,
    restarts: ReadonlySet<number>,
    current: () => number | null,
    target: (state: number) => number = (state) => state,
): (toks: Tok[]) => Tok[] | null {
    return (toks) => {
        const state = toks[1];
        if (state === undefined || state.t !== 0x16) return null;
        const to = target(state.name()!);
        const script = current();
        if (holds.has(state.name()!) && script !== null && restarts.has(script)) return null;
        return to === state.name() ? toks : [toks[0]!, nameTok(to, state.i), ...toks.slice(2)];
    };
}

// A rewrite that adds the bare flag `flag` to the statement (round LEFTOUT34B: the source games' PauseSkaters /
// UnPauseSkaters, which pause the run clock too, as THUG2's with the engine's `clock` flag).
export function withBareFlag(flag: string): (toks: Tok[]) => Tok[] {
    return (toks) => [...toks, nameTok(checksum(flag), toks[0]!.i)];
}

// --- TriggerType ----------------------------------------------------------------------------------------------------

// THUG2's TriggerType (the trigger component's member, its CallMemberFunction 0x00434970): true when the events that
// set the trigger off (+0x28: a bit per event number - CTriggerComponent::TriggerNode 0x00434A60) include every
// non-negative number of its first unnamed array - or of any array in it, for an array of arrays. Without an array it
// reads through a null (0x004349B2): every form a source game passes is made such an array here, or left out.
// The event numbers (skutils.qb's GetTriggerArray, which THUG2's own levels' scripts pass): walk 14, skate 1, jump 2,
// onto / on 3, off 4, offedge 5, wallplant 6, lip 7, land 8, bonk 9, climb / hang 10, graffiti 11, spin 12, grind 13,
// projectile 14. The exe's callers pass these events (each an .rdata triple pushed to 0x00434BF0 / 0x00434A60): skate
// onto {1,3} / off {1,4} / off the edge {1,5} (0x0050A1F9 / 0x0050A1D1 / 0x0050A2A4), jump off {2,4} (0x0050391A),
// wallplant onto / off {6,3} / {6,4} (0x00507D6C / 0x0050920B), land onto {8,3} (0x00508575), bonk {9}
// (0x005070F3), hang {10,4} (0x0043DB46), graffiti onto {11,3} (the tagging 0x0051E658), grind onto {13,3}
// (0x0050AAA3), walk onto / off {14,3} / {14,4} (the walk component 0x0052B55B), a projectile {14} (0x004F3A34).
// (lip 7 and spin 12: no caller pushes them as constants - GetTriggerArray's numbers.)

// (round T4GOALS) THPS4's rail events as THUG2's (TranslatorOptions.railTriggers): the decomp's rails add a third event
// that says which way (its trigger_events.h - THUG2's own grind onto {13,3} / off {13,4} can't tell): landed onto the
// rail 15, on to its next segment 16, off the rail without a jump 17. THPS4.exe's rail code fires a rail node's
// TRIGGER_LAND_ON when the skater lands on it (0x004C6750 pushes 3 to 0x004C60A0), TRIGGER_SKATE_ONTO on the next
// segment or a rail turned onto at a corner (0x004C4030 / 0x004C3910 push 5, on the new node), TRIGGER_SKATE_OFF off
// the rail without a jump - its end (0x004C3910 pushes 4 on the node left) or something ahead (0x004C4030 pushes 4) -
// and TRIGGER_JUMP_OFF jumping off (0x004C4030 pushes 2; THUG2's own {2,4} on rails too). (Round T4GOALS2: it never
// fires TRIGGER_SKATE_OFF_EDGE (1) on a rail - only the ground's update 0x004C2670 does, with its SKATE_OFF / _ONTO
// on the ground's own objects - so a rail script's TRIGGER_SKATE_OFF is what its end fires.) Each is a further
// alternative to the type's geometry events.
export const RAIL_TRIGGER_ARRAYS: Readonly<Record<string, readonly number[]>> = {
    TRIGGER_LAND_ON: [13, 15],
    TRIGGER_SKATE_ONTO: [13, 16],
    TRIGGER_SKATE_OFF: [13, 17],
};

// THPS3's / THPS4's / THUG1's trigger types (their skutils.qb: TRIGGER_THROUGH 0 ... TRIGGER_LIP_JUMP 9, the same
// names in all three) as THUG2 event lists - all must hold; [-1]: none, i.e. any.
export const TRIGGER_ARRAYS: Readonly<Record<string, readonly number[]>> = {
    TRIGGER_THROUGH: [-1],
    TRIGGER_SKATE_OFF_EDGE: [5],
    TRIGGER_JUMP_OFF: [2, 4],
    TRIGGER_LAND_ON: [8],
    TRIGGER_SKATE_OFF: [1, 4],
    TRIGGER_SKATE_ONTO: [1, 3],
    TRIGGER_BONK: [9],
    TRIGGER_LIP_ON: [7, 3],
    TRIGGER_LIP_OFF: [7, 4],
    TRIGGER_LIP_JUMP: [7, 2],
};
// THAW's flags (`TriggerType land onto`, `TriggerType {Lip On}`) in GetTriggerArray's order - it takes the first three
// of them in this order, -1 for the rest. `through`: none (any).
export const TRIGGER_FLAGS: readonly (readonly [string, number])[] = [
    ["walk", 14],
    ["skate", 1],
    ["jump", 2],
    ["onto", 3],
    ["on", 3],
    ["off", 4],
    ["offedge", 5],
    ["wallplant", 6],
    ["lip", 7],
    ["land", 8],
    ["bonk", 9],
    ["climb", 10],
    ["hang", 10],
    ["graffiti", 11],
    ["spin", 12],
    ["grind", 13],
    ["projectile", 14],
    ["through", -1],
];
// THAW's flags THUG2 has no event for (THAW's smack, Natas spin, acid drop, stall): left out.
export const TRIGGER_NONE: readonly string[] = ["Smack", "Natas", "AcidDrop", "STALL"];

// THAW's flags as GetTriggerArray makes them: three numbers (-1 none), or the name of a flag THUG2 hasn't.
export function triggerFlags(flags: readonly string[]): number[] | string {
    const wanted = new Set(flags.map((f) => f.toLowerCase()));
    const known = new Set(TRIGGER_FLAGS.map(([f]) => f));
    const unknown = flags.find((f) => !known.has(f.toLowerCase()));
    if (unknown !== undefined) return unknown;
    const values: number[] = [];
    for (const [flag, value] of TRIGGER_FLAGS) {
        // (onto, else on - GetTriggerArray's `if GotParam onto ... else if GotParam on`; climb, else hang)
        if (!wanted.has(flag) || value < 0) continue;
        if ((flag === "on" && wanted.has("onto")) || (flag === "hang" && wanted.has("climb"))) continue;
        values.push(value);
    }
    const out = values.slice(0, 3);
    while (out.length < 3) out.push(-1);
    return out;
}

const TRIGGER_TYPE = checksum("TriggerType");
const TRIGGER_BY_CHECKSUM = new Map(Object.entries(TRIGGER_ARRAYS).map(([k, v]) => [checksum(k), v]));
const RAIL_BY_CHECKSUM = new Map(Object.entries(RAIL_TRIGGER_ARRAYS).map(([k, v]) => [checksum(k), v]));
const FLAG_BY_CHECKSUM = new Map(
    [...TRIGGER_FLAGS.map(([f]) => f), ...TRIGGER_NONE].map((f) => [checksum(f), f] as const),
);

// `TriggerType ...` as THUG2's (the statement's tokens), or why it is left out:
//   TriggerType TRIGGER_LIP_ON / [TRIGGER_A TRIGGER_B]  (THPS3, THPS4, THUG1) -> TriggerType [[7 3] ...]
//   TriggerType land onto / {Lip On}  (THAW's flags; a structure's are plain arguments by then) -> TriggerType [8 3 -1]
//   TriggerType <param>  (THAW's <trigger_array>: GetTriggerArray's, THUG2's script) -> kept
export function triggerType(toks: readonly Tok[], railTriggers = false): Tok[] | string {
    const args = toks.slice(1).filter((t) => !EOL.includes(t.t));
    if (args.length === 2 && args[0]!.t === 0x2d && args[1]!.t === 0x16) return [...toks];
    const names: number[] = [];
    for (const t of args) {
        if (t.t === 0x16) names.push(t.name()!);
        else if (![0x03, 0x04, 0x05, 0x06, 0x09].includes(t.t)) return "TriggerType: form";
    }
    if (!names.length) return "TriggerType: form";
    const i = toks[0]!.i;
    const empty = Buffer.alloc(0);
    const int = (v: number): Tok => new Tok(0x17, pack("<i", v), i);
    if (names.every((n) => TRIGGER_BY_CHECKSUM.has(n))) {
        const out = [toks[0]!, new Tok(0x05, empty, i)];
        for (const n of names) {
            out.push(new Tok(0x05, empty, i), ...TRIGGER_BY_CHECKSUM.get(n)!.map(int), new Tok(0x06, empty, i));
            const rail = railTriggers ? RAIL_BY_CHECKSUM.get(n) : undefined;
            if (rail) out.push(new Tok(0x05, empty, i), ...rail.map(int), new Tok(0x06, empty, i));
        }
        out.push(new Tok(0x06, empty, i));
        return out;
    }
    const flags = names.map((n) => FLAG_BY_CHECKSUM.get(n));
    if (flags.some((f) => f === undefined)) return "TriggerType: form";
    const values = triggerFlags(flags as string[]);
    if (typeof values === "string") return `TriggerType: no THUG2 trigger event: ${values}`;
    return [toks[0]!, new Tok(0x05, empty, i), ...values.map(int), new Tok(0x06, empty, i)];
}

// A command a THUG2 script runs on the object running it (Thug2.uses): a member function or a THUG2 script (a call, or
// one it goes to / spawns on the same object). guards: the parameters of the `if GotParam X` branches it is in (and of
// the `else` parts of `if NOT GotParam X`) - it runs only when the caller passes all of them; absent: (round PORTGAP 3)
// those of the `if NOT GotParam X` branches it is in - it runs only when the caller passes none of them; passed: for a script call, the parameter names the statement passes
// (keys and flags), all: it passes the caller's own (<...>). types: (round PUSHPED) the object types of the
// `if (<ObjType> = <type>)` branches it is in (after Obj_GetType) - it runs only on an object of those types.
export interface Use {
    name: number;
    guards: readonly number[];
    absent: readonly number[];
    passed: readonly number[];
    all: boolean;
    types: readonly number[];
}

// (round PUSHPED) The object type Obj_GetType gives the objects of a context, where it is one (THUG2's type
// checksums: the skater's OBJECT_TYPE_SKATER - src/game/rider/rider.cpp kOBJECTTYPESKATER -, a ped's OBJECT_TYPE_PED -
// src/game/world/ped_logic_move.cpp kObjectTypePed). THUG2's bails test it (bails.qb GeneralBail: `if (<ObjType> =
// OBJECT_TYPE_PED) goto Ped_Skater_BeginBail`): that branch never runs on the skater, so it doesn't count for it.
export const CONTEXT_OBJECT_TYPES: Readonly<Partial<Record<Context, number>>> = {
    [SKATER]: checksum("OBJECT_TYPE_SKATER"),
    [PED]: checksum("OBJECT_TYPE_PED"),
};
const OBJ_TYPE = checksum("ObjType");

// THUG2 commands whose first unnamed name is a script run on the same object (scriptNeeds follows them).
const SAME_OBJECT_SCRIPTS: ReadonlySet<number> = new Set(
    ["goto", "gotopreserveparams", "gotorandomscript", "obj_spawnscript", "obj_switchscript"].map(checksum),
);
const SAME_OBJECT_FLAGS: ReadonlyMap<number, ReadonlySet<number>> = new Map(
    [...SCRIPT_COMMAND_FLAGS].map(([command, flags]) => [checksum(command), flags]),
);

// --- what THUG2 has ------------------------------------------------------------------------------------------------

// THUG2's commands: its C functions (thug2_cfuncs.ts, the game's CFunction table; cfuncNames reads it from an exe),
// its member functions (level_port/thug2_members.ts: the components' tables and the members registered by name,
// with the components that run them) and its scripts and globals (Data\pre\qb_scripts.prx).
// (round CAREERGLOBALS) A global's value as NeverScript text with no names (two games' values are compared by it), or
// "?" when it has no NeverScript form.
function valueText(value: qb.QbValue): string {
    try {
        return qb.toNs(value, new Map());
    } catch {
        return "?";
    }
}

// A source game's own copy of a global the game and THUG2 both have (under one name): `<game>_global_<name>`. The
// source's scripts read and change this one, never THUG2's (as per the original: each game had only its own).
// (round CORE75) The script the engine runs at start-up (THUG2's, THPS4's startup.qb; THPS3's data has none), and the
// engine's conditions at the retail PC build: a CD (retail) build, not the Bootstrap demo, not the demo. What a source
// game's start-up script leaves its globals at on this path: Translator.startupValues. (round PLATFORMTESTS, D-157: the
// platform tests are the source game's own PC answers - TranslatorOptions.platform, platform_tests.ts; they were
// "not a console" here, but THPS4's and THUG1's IsXBOX answer true on PC, as THUG2's)
const STARTUP_SCRIPT = "default_system_startup";
const RETAIL_PATH = new Map<number, boolean>(
    Object.entries({
        CD: true,
        NotCD: false,
        Bootstrap: false,
        IsDemo: false,
    }).map(([name, holds]) => [checksum(name), holds]),
);

// A `change` statement's value token as a global's value (an integer or a float), or null.
function startupValue(tok: Tok): qb.QbValue | null {
    if (tok.t === 0x17) return tok.p.readInt32LE(0);
    if (tok.t === 0x1a) return tok.p.readFloatLE(0);
    return null;
}

export const scopedGlobalName = (game: string, name: string): string => `${game}_global_${name}`;

// (round PORTGAP 5) The global flag commands: THUG2's (one table of flag words - its numbers are THUG2's) and a ported
// career's (its flags kept by name: the level list, the menus and the save name them so). The name given as their flag=
// says which flag it is, not a number to read: never the source game's own copy of the constant (scopeGlobals), which
// would be another flag - THUG1's SKATER_UNLOCKED_IRONMAN set under a name nothing else reads, THPS4's BLOOD_OFF (117)
// another option of THUG2's (461), a flag THUG2 hasn't (Proving Ground's doors) whatever THUG2 keeps at that number.
const GLOBAL_FLAG_COMMANDS: ReadonlySet<number> = new Set(
    ["SetGlobalFlag", "UnSetGlobalFlag", "GetGlobalFlag"]
        .concat(["PortedCareer_SetFlag", "PortedCareer_UnSetFlag", "PortedCareer_GetFlag"])
        .map(checksum),
);
const FLAG_KEY = checksum("flag");
const FLAG_ARGUMENT_WINDOW = 8;

// Whether the name at token k is the flag= of a global flag command on its line. `at` gives a token's type and, for a
// name, its checksum (null: no token there).
export function namesGlobalFlag(k: number, at: (i: number) => { t: number; name: number | null } | null): boolean {
    if (at(k - 1)?.t !== 0x07 || at(k - 2)?.name !== FLAG_KEY) return false;
    for (let i = k - 3; i >= 0 && i >= k - FLAG_ARGUMENT_WINDOW; i--) {
        const tok = at(i);
        if (tok === null || EOL.includes(tok.t)) return false;
        if (tok.name !== null && GLOBAL_FLAG_COMMANDS.has(tok.name)) return true;
    }
    return false;
}

// (commands whose first argument is a script they run on the object)
const HANDS_TO_SCRIPT: ReadonlySet<number> = new Set(
    ["goto", "GotoPreserveParams", "Obj_SpawnScript", "Obj_SwitchScript"].map(checksum),
);

export class Thug2 {
    static readonly CFUNC_TABLE = 0x67f3a0;
    static readonly CFUNC_COUNT = 0x4e6;
    static readonly DESC = checksum("descChecksum");
    static readonly GOT_PARAM = checksum("GotParam");

    readonly root: string;
    readonly cfuncs: Set<number>;
    // member checksum -> the components (names, as SAFE_COMPONENTS') that run it: one for a table member, those whose
    // CallMemberFunction takes it for a member by name (none: no object of the converters' has it)
    readonly members: Map<number, readonly string[]>;
    // the members registered in tables (an object without the component crashes on them)
    readonly tableMembers: Set<number>;
    readonly scripts = new Set<number>();
    readonly globals = new Set<number>();
    readonly anims = new Set<number>();
    // (round FREEANIMS) the animations each animload script loads
    readonly animLoads = new Map<number, Set<number>>();
    private skaterAnimsMemo: Set<number> | null = null;
    // every name a script uses (not `object:` calls) - what THUG2's scripts refer to
    readonly bodies = new Map<number, Set<number>>();
    // every name a global's value uses (a struct's keys and values: Goal_SkateLetters_genericParams' S_obj_id =
    // TRG_Goal_Letter_S...) - the default node names THUG2's goal scripts take from their generic params
    readonly globalBodies = new Map<number, Set<number>>();
    // the commands a script runs on its object (scriptNeeds)
    readonly uses = new Map<number, Use[]>();
    readonly needs = new Map<string, Set<string>>();
    // (round STARTNAMES) The names the game's other start-up files define: the data overlay's scripts\ folder, which
    // the game loads at start beside qb_scripts.prx and keeps - the level list (the overlay's Levels.qb: each converted
    // level's Load_<x> script and Level_<x> structure, startUpLevel) and the game files a converter installs there
    // (startUpFile: THUG1's driving scripts, PC-THUG1-22). Like THUG2's own they are there whatever level is loaded: a
    // translation takes the scripts as provided (Translator) and never brings a source global of such a name
    // (startUpDefines) - a level file defining a start file's name replaces it while the level is loaded and takes it
    // away when it is unloaded (the pipeline's overlay_names "taken"). They are the port's own definitions of the
    // source's names (the level list's structure is the port of the source's level structure), not THUG2's: not
    // shadowed.
    readonly startScripts = new Set<number>();
    readonly startGlobals = new Set<number>();

    // A name the game defines at start, whatever level is loaded - a script or a global (one checksum table holds
    // both), THUG2's or one of the overlay's start-up files': a level file never defines it.
    startUpDefines(name: number): boolean {
        return (
            this.globals.has(name) ||
            this.scripts.has(name) ||
            this.startGlobals.has(name) ||
            this.startScripts.has(name)
        );
    }

    // A converted level's entry in the overlay's level list (ported_levels.levelsQbText writes them into Levels.qb).
    startUpLevel(entry: Pick<LevelEntry, "level" | "load">): void {
        this.startScripts.add(checksum(loadScriptName(entry)));
        this.startGlobals.add(checksum(structName(entry)));
    }

    // A game script file a converter installs into the overlay's scripts\ folder (ported_levels.installFiles): its
    // scripts and its globals (`name = value` at the top).
    startUpFile(data: Uint8Array, label: string): void {
        const source = new Source(data, label, true);
        for (const k of source.scripts.keys()) this.startScripts.add(k);
        for (const [k] of new qb.QbFile(data, label, true).globals) this.startGlobals.add(k.value);
    }

    constructor(thug2: string) {
        this.root = thug2;
        this.cfuncs = new Set([...CFUNC_NAMES, ...ENGINE_CFUNC_NAMES].map(checksum));
        [this.members, this.tableMembers] = Thug2.memberTable();
        for (const [, data] of prx.entries(path.join(thug2, "Data", "pre", "qb_scripts.prx"), (n) =>
            n.toLowerCase().endsWith(".qb"),
        )) {
            this.readQb(data);
        }
    }

    private values: Map<number, string> | null = null;
    private scriptBodies: Map<number, Tok[]> | null = null;
    private scriptNames = new Map<number, string>();
    private skatingMemo?: Set<number>;

    // (round FREEANIMS2) A THUG2 script's body (as Source reads it), or undefined: THUG2 has no such script. Read on
    // first use, with the names THUG2's files spell (scriptName).
    scriptBody(name: number): readonly Tok[] | undefined {
        if (this.scriptBodies === null) {
            const bodies = new Map<number, Tok[]>();
            for (const [file, data] of prx.entries(path.join(this.root, "Data", "pre", "qb_scripts.prx"), (n) =>
                n.toLowerCase().endsWith(".qb"),
            )) {
                try {
                    const source = new Source(data, file, true);
                    for (const [k, v] of source.scripts) bodies.set(k, v);
                    for (const [k, v] of source.names) this.scriptNames.set(k, v);
                } catch {
                    // (a file whose scripts the reader can't take)
                }
            }
            this.scriptBodies = bodies;
        }
        return this.scriptBodies.get(name);
    }

    // (round ANIMAUDIT) THUG2's own scripts that `bodies` run, and those run in turn: a level's scripts call some of
    // the source game's shared scripts THUG2 kept (Ped_Idle01, Ped_WalkToNextNode01...) by name, and what those play
    // must be loaded as well. `own`: the scripts the port defines (not THUG2's then).
    calledScripts(
        bodies: Iterable<readonly AnimToken[]>,
        own: (name: number) => boolean = () => false,
    ): Map<number, readonly Tok[]> {
        const out = new Map<number, readonly Tok[]>();
        const todo = [...bodies];
        while (todo.length) {
            const body = todo.pop()!;
            body.forEach((t, k) => {
                if (t.t !== 0x16) return;
                const name = u32(t.p);
                if (own(name) || out.has(name)) return;
                const before = body[k - 1];
                const command =
                    before === undefined ||
                    EOL.includes(before.t) ||
                    before.t === 0x42 ||
                    before.t === 0x2e ||
                    RANDOMS.includes(before.t) ||
                    (before.t === 0x16 && HANDS_TO_SCRIPT.has(u32(before.p)));
                const called = command ? this.scriptBody(name) : undefined;
                if (called === undefined) return;
                out.set(name, called);
                todo.push(called);
            });
        }
        return out;
    }

    // (round FREEANIMS3, port decision D-119) THUG2's skating move set: the states of THUG2's skater that keep it skating
    // under THUG2's control, read from THUG2's own scripts. A state is skating when it isn't part of a bail (none of its
    // statements marks one: BAIL_MARKS) and
    // - it declares the skater's state (DECLARE_STATE), itself (Grind, Manual, EndOfRun...) or through a skating
    //   exception set it calls (OnGroundAI, Airborne, GroundGone, Land2, DropIn, StartSkating1, CarPlant...), or
    // - it leaves the exceptions in force (doesn't clear them, nor call an exception set that declares no state -
    //   FlailLeft's FlailExceptions) and hands over (TRANSITION_COMMANDS) to a skating state (Land -> Land2, HandBrake ->
    //   OnGroundAI), or
    // - it is the state THUG2's engine starts and restarts the skater in (THUG2_RESET_STATE).
    // The rest - the bails, flails, smacks and getups, the run's end - are outside it: a source game's version of one
    // of those is brought (Translator.ownState), a skating state stays THUG2's.
    skatingStates(): ReadonlySet<number> {
        if (this.skatingMemo !== undefined) return this.skatingMemo;
        this.scriptBody(0);
        const bodies = this.scriptBodies!;
        // each script's calls (names run as commands: not a key, not a value) and the states it hands over to
        const calls = new Map<number, Set<number>>();
        const sends = new Map<number, Set<number>>();
        for (const [name, body] of bodies) {
            const called = new Set<number>();
            const sent = new Set<number>();
            for (const st of statements(body)) {
                st.forEach((t, k) => {
                    if (t.t === 0x16 && st[k - 1]?.t !== 0x07 && st[k + 1]?.t !== 0x07) called.add(t.name()!);
                });
                const command = statementCommand(st);
                if (command !== null && TRANSITION_COMMANDS.has(command))
                    for (const k of stateIndices(st, false)) sent.add(st[k]!.name()!);
            }
            calls.set(name, called);
            sends.set(name, sent);
        }
        // (the states: scripts some script hands over to; the rest are subroutines)
        const states = new Set([...sends.values()].flatMap((s) => [...s]));
        const has = (name: number, of: ReadonlySet<number>) => [...(calls.get(name) ?? [])].some((c) => of.has(c));
        const subroutines = [...calls.keys()].filter((n) => !states.has(n));
        const candidates = [...bodies.keys()].filter((n) => !has(n, BAIL_MARKS));
        // the skating exception sets: subroutines that declare the skater's state and mark no bail
        const declarers = new Set(candidates.filter((n) => !states.has(n) && has(n, DECLARE_STATE)));
        // the other exception sets (FlailExceptions) and the subroutines that clear them (RestartSkaterExceptions)
        const setters = new Set(subroutines.filter((n) => !declarers.has(n) && has(n, SET_EXCEPTION)));
        const clearers = new Set(subroutines.filter((n) => has(n, CLEAR_EXCEPTIONS)));
        const skating = new Set<number>([checksum(THUG2_RESET_STATE)]);
        for (const n of candidates) if (has(n, DECLARE_STATE) || has(n, declarers)) skating.add(n);
        const keeps = candidates.filter(
            (n) => !skating.has(n) && !has(n, CLEAR_EXCEPTIONS) && !has(n, setters) && !has(n, clearers),
        );
        for (let grew = true; grew; ) {
            grew = false;
            for (const n of keeps)
                if (!skating.has(n) && [...sends.get(n)!].some((s) => skating.has(s))) {
                    skating.add(n);
                    grew = true;
                }
        }
        this.skatingMemo = skating;
        return skating;
    }

    // (round FREEANIMS2) The name of a checksum as THUG2's script files spell it, or undefined.
    scriptName(name: number): string | undefined {
        this.scriptBody(name);
        return this.scriptNames.get(name);
    }

    // (round FREEANIMS) The animations THUG2's skater loads: its skeleton's set, animload_THPS6_human and
    // animload_THPS6_human_unloadable with the part scripts they run (allanims.qb).
    skaterAnims(): ReadonlySet<number> {
        if (this.skaterAnimsMemo !== null) return this.skaterAnimsMemo;
        const out = new Set<number>();
        const seen = new Set<number>();
        const todo = SKATER_ANIM_SETS.map(checksum);
        while (todo.length) {
            const name = todo.pop()!;
            if (seen.has(name)) continue;
            seen.add(name);
            for (const anim of this.animLoads.get(name) ?? []) out.add(anim);
            for (const used of this.bodies.get(name) ?? []) if (this.scripts.has(used)) todo.push(used);
        }
        this.skaterAnimsMemo = out;
        return out;
    }

    // (round CAREERGLOBALS) A global's value as NeverScript text with no names (what two games' values are compared
    // by), or undefined: THUG2 has no such global, or its value has no NeverScript form. Read on first use.
    globalValue(name: number): string | undefined {
        if (this.values === null) {
            const values = new Map<number, string>();
            for (const [file, data] of prx.entries(path.join(this.root, "Data", "pre", "qb_scripts.prx"), (n) =>
                n.toLowerCase().endsWith(".qb"),
            )) {
                try {
                    for (const [k, v] of new qb.QbFile(data, file, true).globals) values.set(k.value, valueText(v));
                } catch {
                    // (a file whose globals the reader can't take)
                }
            }
            this.values = values;
        }
        return this.values.get(name);
    }

    static cfuncNames(exe: Buffer): string[] {
        const pe = u32(exe, 0x3c);
        const first = pe + 24 + unpackNumbers("<H", exe, pe + 20)[0]!;
        const count = unpackNumbers("<H", exe, pe + 6)[0]!;
        const sections: number[][] = [];
        for (let k = 0; k < count; k++) sections.push(unpackNumbers("<IIII", exe, first + k * 40 + 8));

        const offset = (va: number): number | null => {
            const rva = va - 0x400000;
            for (const [, virtual, rawSize, raw] of sections as [number, number, number, number][]) {
                if (virtual <= rva && rva < virtual + rawSize) return raw + rva - virtual;
            }
            return null;
        };

        const names: string[] = [];
        const table = offset(Thug2.CFUNC_TABLE);
        if (table === null) throw new TypeError("the CFunction table's address isn't in the exe");
        for (let k = 0; k < Thug2.CFUNC_COUNT; k++) {
            const text = offset(u32(exe, table + 8 * k));
            if (text === null) continue;
            const end = exe.indexOf(0, text);
            if (end < 0) throw new RangeError("subsection not found");
            names.push(decodeLatin1(exe.subarray(text, end)));
        }
        if (!names.length || names[0] !== "Wait") {
            throw new RangeError(`the CFunction table isn't at 0x${Thug2.CFUNC_TABLE.toString(16).toUpperCase()}`);
        }
        return names;
    }

    // The member table (thug2_members.ts): {member checksum: its components} and the table members.
    static memberTable(): [Map<number, readonly string[]>, Set<number>] {
        const members = new Map<number, string[]>();
        const add = (name: number, who: readonly string[]): void => {
            const list = members.get(name) ?? [];
            for (const w of who) if (!list.includes(w)) list.push(w);
            members.set(name, list);
        };
        for (const [name, component] of TABLE_MEMBERS) add(name, [component]);
        for (const [name, who] of NAMED_MEMBERS) add(checksum(name), who);
        for (const [name, who] of ADDED_MEMBERS) add(checksum(name), who); // (the decomp's engine's own: added_members.ts)
        return [members, new Set(TABLE_MEMBERS.map(([name]) => name))];
    }

    private readQb(data: Buffer): void {
        const toks = [...qb.tokens(data, true)];
        let depth = 0;
        let current: number | null = null;
        // (a global's value being read: its name, the braces / brackets open in it, whether a value token came)
        let global: { names: Set<number>; open: number; value: boolean } | null = null;
        toks.forEach(([, t, p], k) => {
            const next = toks[k + 1];
            if (global !== null && depth === 0) {
                if (t === 0x01 || t === 0x02) {
                    if (global.open <= 0 && global.value) global = null;
                } else if (!(t === 0x07 && !global.value)) {
                    global.value = true;
                    if (t === 0x03 || t === 0x05) global.open += 1;
                    else if (t === 0x04 || t === 0x06) global.open -= 1;
                    else if (t === 0x16) global.names.add(u32(p));
                }
            }
            if (t === 0x23 && next !== undefined && next[1] === 0x16) {
                global = null;
                current = u32(next[2]);
                this.scripts.add(current);
                this.bodies.set(current, new Set());
                depth += 1;
            } else if (t === 0x24) {
                depth -= 1;
            } else if (t === 0x16 && depth === 0 && next !== undefined && next[1] === 0x07) {
                // (a struct's `key =` inside a global's value is counted as a global too, as before)
                this.globals.add(u32(p));
                if (global === null) {
                    const names = this.globalBodies.get(u32(p)) ?? new Set<number>();
                    this.globalBodies.set(u32(p), names);
                    global = { names, open: 0, value: false };
                }
            } else if (
                t === 0x16 &&
                depth > 0 &&
                current !== null &&
                toks[k - 1]![1] !== 0x42 &&
                !(next !== undefined && next[1] === 0x42)
            ) {
                // (the names a script uses - not `object:` nor what follows it: those run on another object)
                this.bodies.get(current)!.add(u32(p));
            }
            if (t === 0x16 && u32(p) === Thug2.DESC && k + 2 < toks.length && toks[k + 2]![1] === 0x16) {
                // (the animations THUG2 loads: LoadAnim ... descChecksum=<anim> in its animload scripts)
                this.anims.add(u32(toks[k + 2]![2]));
                if (current !== null) {
                    const loads = this.animLoads.get(current) ?? new Set<number>();
                    loads.add(u32(toks[k + 2]![2]));
                    this.animLoads.set(current, loads);
                }
            }
        });
        // the commands each script runs on its object
        for (let k = 0; k < toks.length; k++) {
            if (toks[k]![1] === 0x23 && toks[k + 1]?.[1] === 0x16) {
                let end = k + 2;
                while (end < toks.length && toks[end]![1] !== 0x24) end += 1;
                this.uses.set(u32(toks[k + 1]![2]), Thug2.commandsOf(toks.slice(k + 2, end).map(([, t, p]) => [t, p])));
                k = end;
            }
        }
    }

    // The commands a script body (THUG2 tokens) runs on its object: names in command position - a statement's first
    // name (after a line end, `if`, `not`, `else`, a random's branch), not `object:` calls nor `name = value` - and the
    // scripts it goes to / spawns on the same object. Each with the `if GotParam X` branches it is in (not their else
    // parts: those run without X) and, round PORTGAP 3, the `if NOT GotParam X` ones (their then parts run only without
    // X, their else parts only with it - THUG2's CreateFlexibleParticleSystem's `if NOT GotParam objId {Obj_GetId}`).
    static commandsOf(toks: readonly (readonly [number, Buffer])[]): Use[] {
        const out: Use[] = [];
        const frames: { guard: number | null; negated: boolean; type: number | null; inElse: boolean }[] = [];
        let condition: { guard: number | null; negated: boolean; type: number | null } | null = null;
        let expect = true; // a command may come next
        let depth = 0; // inside ( ), [ ], { }
        const guards = (): number[] =>
            frames.filter((f) => f.guard !== null && f.negated === f.inElse).map((f) => f.guard as number);
        const absent = (): number[] =>
            frames.filter((f) => f.guard !== null && f.negated && !f.inElse).map((f) => f.guard as number);
        const types = (): number[] => frames.filter((f) => f.type !== null && !f.inElse).map((f) => f.type as number);
        for (let k = 0; k < toks.length; k++) {
            const [t, p] = toks[k]!;
            if (t === 0x01 || t === 0x02) {
                if (condition !== null) {
                    frames.push({
                        guard: condition.guard,
                        negated: condition.negated,
                        type: condition.type,
                        inElse: false,
                    });
                    condition = null;
                }
                expect = depth === 0;
                continue;
            }
            if (t === 0x47 || t === 0x25) {
                condition = { guard: null, negated: false, type: null };
                expect = true;
                continue;
            }
            if (
                condition !== null &&
                t === 0x0e &&
                toks[k - 1]?.[0] !== 0x39 &&
                toks[k + 1]?.[0] === 0x2d &&
                toks[k + 2]?.[0] === 0x16 &&
                u32(toks[k + 2]![1]) === OBJ_TYPE &&
                toks[k + 3]?.[0] === 0x07 &&
                toks[k + 4]?.[0] === 0x16 &&
                toks[k + 5]?.[0] === 0x0f
            ) {
                // (round PUSHPED: `if (<ObjType> = <type>)` - the branch runs only on an object of that type)
                condition.type = u32(toks[k + 4]![1]);
            }
            if (t === 0x48 || t === 0x26) {
                const top = frames[frames.length - 1];
                if (top) top.inElse = true;
                expect = true;
                continue;
            }
            if (t === 0x28) {
                frames.pop();
                expect = false;
                continue;
            }
            if (t === 0x39 || RANDOMS.includes(t) || t === 0x2e || t === 0x20 || t === 0x49) {
                // (not: the command follows; a random's / jump's branch starts a statement)
                continue;
            }
            if (t === 0x03 || t === 0x05 || t === 0x0e) depth += 1;
            else if (t === 0x04 || t === 0x06 || t === 0x0f) depth = Math.max(0, depth - 1);
            if (t !== 0x16 || !expect) {
                expect = false;
                continue;
            }
            expect = false;
            const next = toks[k + 1]?.[0];
            if (next === 0x42 || next === 0x07) continue; // (`object:...` runs on another object; `name = value`)
            const name = u32(p);
            // the statement's arguments
            const passed: number[] = [];
            let all = false;
            let firstUnnamed: number | null = null;
            let level = 0;
            for (let j = k + 1; j < toks.length; j++) {
                const [t2, p2] = toks[j]!;
                if ((t2 === 0x01 || t2 === 0x02) && level === 0) break;
                if (t2 === 0x03 || t2 === 0x05 || t2 === 0x0e) level += 1;
                else if (t2 === 0x04 || t2 === 0x06 || t2 === 0x0f) level -= 1;
                if (level > 0) continue;
                if (t2 === 0x2c) all = true;
                if (t2 === 0x16 && toks[j - 1]?.[0] !== 0x07 && toks[j - 1]?.[0] !== 0x2d) {
                    passed.push(u32(p2));
                    // (round PORTGAP: not one of the command's flags - SCRIPT_COMMAND_FLAGS)
                    if (
                        toks[j + 1]?.[0] !== 0x07 &&
                        firstUnnamed === null &&
                        !SAME_OBJECT_FLAGS.get(name)?.has(u32(p2))
                    )
                        firstUnnamed = u32(p2);
                }
            }
            if (condition !== null && name === Thug2.GOT_PARAM && toks[k + 1]?.[0] === 0x16) {
                // (`if GotParam X`: the branch runs only with X; `if NOT GotParam X` - its command comes after a 0x39 -
                // only without it, round PORTGAP 3)
                condition.guard = u32(toks[k + 1]![1]);
                condition.negated = toks[k - 1]?.[0] === 0x39;
            }
            const g = guards();
            const a = absent();
            const ty = types();
            out.push({ name, guards: g, absent: a, passed, all, types: ty });
            if (SAME_OBJECT_SCRIPTS.has(name) && firstUnnamed !== null)
                out.push({ name: firstUnnamed, guards: g, absent: a, passed: [], all: false, types: ty });
        }
        return out;
    }

    component(name: number): readonly string[] | undefined {
        return this.members.get(name);
    }

    scriptNeeds(
        name: number,
        passed: Iterable<number> | null = null,
        seenIn?: Set<string>,
        objectType: number | null = null,
    ): Set<string> {
        // What a THUG2 script needs of the object running it: for each member function it runs (and those of the
        // THUG2 scripts it calls or goes to on the same object, all the way down), the components that run it ("a|b":
        // either). Only commands in command position count (not the parameter names and values a script uses), and
        // those in an `if GotParam X` branch only when X is passed (null: the caller isn't known - every branch counts).
        // (round PUSHPED) objectType: the running object's type (CONTEXT_OBJECT_TYPES) - a branch for another type
        // doesn't count; null: not known, every branch counts.
        const given = passed === null ? null : new Set(passed);
        const key = `${name}:${given === null ? "*" : sortedNumbers(given).join(",")}:${objectType ?? "*"}`;
        const cached = this.needs.get(key);
        if (cached !== undefined) return cached;
        const seen = seenIn ?? new Set<string>();
        seen.add(key);
        const out = new Set<string>();
        for (const use of this.uses.get(name) ?? []) {
            if (given !== null && (!use.guards.every((g) => given.has(g)) || use.absent.some((g) => given.has(g))))
                continue;
            if (objectType !== null && use.types.some((t) => t !== objectType)) continue;
            const who = this.members.get(use.name);
            if (who !== undefined) {
                out.add(who.length ? [...who].sort().join("|") : "(none)");
            } else if (this.scripts.has(use.name)) {
                const inner = use.all ? (given === null ? null : [...given, ...use.passed]) : use.passed;
                const innerKey = `${use.name}:${inner === null ? "*" : sortedNumbers(new Set(inner)).join(",")}:${objectType ?? "*"}`;
                if (seen.has(innerKey)) continue;
                for (const c of this.scriptNeeds(use.name, inner, seen, objectType)) out.add(c);
            }
        }
        if (seenIn === undefined) this.needs.set(key, out);
        return out;
    }
}

// --- THPS3's scripts -----------------------------------------------------------------------------------------------

// A .qb file's scripts as token lists (jumps as the indices of their target tokens) and its names / globals.
// weights: the random tokens carry u16 weights before their offsets (THUG1's, THUG2's - not THPS3's); kept.
export class Source {
    readonly label: string;
    readonly names = new Map<number, string>();
    readonly scripts = new Map<number, Tok[]>();
    readonly globals: Map<number, qb.QbValue>;

    constructor(data: Uint8Array, label: string, weights = false) {
        this.label = label;
        const toks = [...qb.tokens(data, weights)];
        const at = new Map<number, number>();
        toks.forEach(([off], k) => {
            at.set(off, k);
        });
        const target = (offset: number): number => {
            const k = at.get(offset);
            if (k === undefined) throw new RangeError(`no token at 0x${offset.toString(16)} (a jump's target)`); // (KeyError)
            return k;
        };
        // (a script inside a structure - depth > 0, a Create-a-Skater part's disqualify_script - is that structure's
        // entry, not one of the file's scripts: its body is skipped)
        let depth = 0;
        let k = 0;
        while (k < toks.length) {
            const [, t, p] = toks[k]!;
            if (t === 0x03 || t === 0x05) depth++;
            else if (t === 0x04 || t === 0x06) depth--;
            if (t === 0x2b) {
                this.names.set(u32(p), decodeLatin1(p.subarray(4, p.length - 1)));
            } else if (t === 0x23 && depth > 0 && toks[k + 1]?.[1] === 0x16) {
                while (k < toks.length && toks[k]![1] !== 0x24) k++;
            } else if (t === 0x23 && k + 1 < toks.length && toks[k + 1]![1] === 0x16) {
                const name = u32(toks[k + 1]![2]);
                const body: Tok[] = [];
                let j = k + 2;
                for (;;) {
                    const tok = toks[j];
                    if (tok === undefined) throw new RangeError("list index out of range");
                    const [o2, t2, p2] = tok;
                    if (t2 === 0x24) break;
                    let targets: number[] | null = null;
                    let w: number[] | null = null;
                    if (t2 === 0x2e) {
                        targets = [target(o2 + 5 + unpackNumbers("<i", p2)[0]!)];
                    } else if (RANDOMS.includes(t2)) {
                        const n = u32(p2);
                        const base = 4 + (weights ? 2 * n : 0);
                        targets = [];
                        for (let m = 0; m < n; m++)
                            targets.push(target(o2 + 1 + base + 4 * m + 4 + u32(p2, base + 4 * m)));
                        w = weights ? unpackNumbers(`<${n}H`, p2, 4) : null;
                    }
                    body.push(new Tok(t2, p2, j, targets, w));
                    j += 1;
                }
                this.scripts.set(name, body);
                k = j;
            }
            k += 1;
        }
        let globals = new Map<number, qb.QbValue>();
        try {
            globals = new Map(new qb.QbFile(data, label, weights).globals.map(([key, value]) => [key.value, value]));
        } catch {
            // (a file whose globals the reader can't take: its scripts are still usable)
            globals = new Map();
        }
        this.globals = globals;
    }
}

export function randomEnd(tok: Tok, body: readonly Tok[]): number {
    // The index of the token after an argument random (the target of its branches' closing jumps).
    if (tok.targets!.length < 2) return tok.i;
    for (const b of body) {
        if (b.i === tok.targets![1]! - 1 && b.t === 0x2e) return b.targets![0]!;
    }
    return tok.i;
}

// (round FREEANIMS2) What a script body does, as text two games' bodies are compared by: its tokens without line ends,
// an if / else in either game's encoding (the source games' 0x25 / 0x26, THUG2's 0x47 / 0x48 with their jumps) as one,
// a jump's target counted in tokens from the body's start.
export function scriptShape(body: readonly Tok[]): string {
    const kept = body.filter((t) => !EOL.includes(t.t));
    const index = new Map(kept.map((t, k) => [t.i, k]));
    const same = new Map([
        [0x25, "if"],
        [0x47, "if"],
        [0x26, "else"],
        [0x48, "else"],
    ]);
    return kept
        .map((t) => {
            const alike = same.get(t.t);
            if (alike !== undefined) return alike;
            const to = (t.targets ?? []).map((x) => index.get(x) ?? `~${x - body[0]!.i}`).join(",");
            // (a random's weights left out: the source games' files are read without them)
            if (t.targets !== null) return `${t.t}:${to}`;
            return `${t.t}:${t.p.toString("hex")}`;
        })
        .join(" ");
}

export function statements(body: readonly Tok[]): Tok[][] {
    // The script body as statements (token lists, each with its line end): the default-parameters line first; a
    // statement-level random and each of its branches' closing jumps are statements of their own (their branches'
    // statements follow); an argument random (inside a statement) stays in its statement, line ends and all.
    const out: Tok[][] = [];
    let cur: Tok[] = [];
    let depth = 0;
    let until = -1;
    for (const tok of body) {
        const content = cur.some((x) => !EOL.includes(x.t));
        if (depth === 0 && tok.i >= until && ((RANDOMS.includes(tok.t) && !content) || tok.t === 0x2e)) {
            if (cur.length) out.push(cur);
            out.push([tok]);
            cur = [];
            continue;
        }
        cur.push(tok);
        if (tok.t === 0x03 || tok.t === 0x05 || tok.t === 0x0e) depth += 1;
        else if (tok.t === 0x04 || tok.t === 0x06 || tok.t === 0x0f) depth -= 1;
        else if (RANDOMS.includes(tok.t)) until = Math.max(until, randomEnd(tok, body));
        else if (EOL.includes(tok.t) && depth === 0 && tok.i >= until) {
            out.push(cur);
            cur = [];
        }
    }
    if (cur.length) out.push(cur);
    return out;
}

export type Arg = [number | null, Tok];

export function argsOf(toks: readonly Tok[]): Arg[] {
    // A statement's (key, value token) pairs and unnamed values (key null), from the tokens after the command.
    const out: Arg[] = [];
    let k = 0;
    while (k < toks.length) {
        const t = toks[k]!;
        if (t.t === 0x16 && k + 2 < toks.length && toks[k + 1]!.t === 0x07) {
            out.push([t.name(), toks[k + 2]!]);
            k += 3;
            continue;
        }
        out.push([null, t]);
        k += 1;
    }
    return out;
}

// (round GOTDECK2) The tokens of a statement that are data it hands on: inside an array, or a structure given as a
// parameter's value (`params={...}`). An unnamed structure at the top (`Obj_SetObjectException {ex=X scr=Y}`) is the
// statement's own parameters, not data.
export function nestedTokens(toks: readonly Tok[]): Set<Tok> {
    const out = new Set<Tok>();
    const open: boolean[] = []; // (per open bracket: whether what it holds is data)
    let prev: Tok | null = null;
    for (const t of toks) {
        if (t.t === 0x03 || t.t === 0x05) {
            const inData = open.length > 0 && open[open.length - 1]!;
            open.push(inData || t.t === 0x05 || prev?.t === 0x07);
        } else if (t.t === 0x04 || t.t === 0x06) open.pop();
        else if (open.length > 0 && open[open.length - 1]) out.add(t);
        prev = t;
    }
    return out;
}

// An output item of a translated script: a token (re-encoded; randoms, jumps and short jumps made again), an if /
// else / case / default / switch jump (made from the labels), or a label.
type Item =
    | { kind: "tok" | "random" | "jump" | "short"; tok: Tok; orig: number }
    | { kind: "if" | "else" | "default" | "swjump"; n: number; orig: number }
    | { kind: "case"; id: number; k: number; orig: number }
    | { kind: "label"; key: string; orig: number };

interface Switch {
    id: number;
    k: number;
    open: "case" | "default" | null;
    body: number; // statements kept in the open case
    empty: boolean; // whether the source's case has no statement of its own (it shares the next case's)
}

export type ObjectContext = Context | [Context, boolean];

export interface TranslatorOptions {
    // (round CAREERGLOBALS) the source game's id (thps3, thps4): a global its scripts read or change is the game's own
    // copy, scopedGlobalName, declared with the source's value (globalsNs), every reference renamed. (Round PORTGAP 4:
    // every global the source brings, THUG2 having one of the name or not - before, only those THUG2 has too; a bare
    // source global could clash with a THUG2 name or the overlay's. Not one a start file defines: the overlay's is the
    // port's own definition of the source's name.) Without it a source global keeps its name.
    scopeGlobals?: string;
    // (round PORTGAP 4) a level's translator: the labels of the sources loaded and unloaded with the level (the source
    // game's level files: their globals are the level's, as the source's). A global of any other file (the game's own,
    // loaded once) that the source's scripts change is the game's state: one global for the whole game, never one per
    // level - globalsNs leaves it out of the level and stateGlobals() / takeStateGlobals() list it, for the levels'
    // start-up file (the manifest's state_globals, written into Levels.qb). Only with scopeGlobals (its name is the
    // game's own). Without it every global is declared where globalsNs' text goes.
    levelLabels?: Iterable<string>;
    // scripts the level's .qb defines otherwise (its kill scripts) - used as THUG2's own.
    provided?: Iterable<number>;
    // a call of a brought script with no arguments passes the caller's (`<...>` added): THPS3's scripts rely on it (a
    // proximity node's script calls ALF_SUB_Hide_Const_Pool, which tests `inside`); THUG2's callee gets only what it's
    // given.
    inheritParams?: boolean;
    // `if inside` is THUG2's own Inside command (0x00449950: whether the proximity node script running now was started
    // by entering), kept as it is: the level's proximity nodes are THUG2's own ProximNodes (THUG1's). Without it `if
    // inside` becomes `if GotParam inside` - the parameter our THPS3 proximity ghosts pass; a ProximNode passes none,
    // so that test would always be false (THUG1 Vancouver's hotel stayed hidden with the camera inside it).
    proximInside?: boolean;
    // (round REACH6: no longer read by this translator - undrawn kept as a field for a subclass that still has its own
    // rule, THAW's; collisionOnly only so the converters that still pass it build.) Geometry nodes the
    // converted scene has no sector for, and the collision-only ones among them. The translator used to leave out a
    // Visible / Invisible / Create / Kill / Shatter of one, and split a prefix= over them into one name= per drawn node
    // (THUG2.exe's Visible / Invisible 0x005A3B80, IsAlive, colour 0x005A3E80, Shatter 0x005A3FD0 and terrain 0x005A40B0
    // read the sector through null). The engine now looks the sector up checked (the decomp's
    // game/commands/node_object_cfuncs.cpp checked_scene_sector, round BATCH11) and does nothing for a missing one, with
    // the warning THUG2's own Create 0x005A2E50 gives; Kill 0x005A32C0 skips it. So every such statement is kept as the
    // source wrote it, its prefix= passed as it is (the source's prefix users reach the same nodes).
    undrawn?: Iterable<number>;
    collisionOnly?: Iterable<number>;
    // (round NODROP) the objects the scripts loaded with these create too (objectsCreated of another translation's
    // output: a career's world runs the level's own scripts - its Creates make objects the career's scripts address)
    created?: { names: Iterable<number>; prefixes: Iterable<string> } | undefined;
    // more of LEFT_OUT / RENAMES (another game's)
    leftOut?: Iterable<string>;
    // (round PORTGAP 6, D-197) the source game's menus (menu_screens.ts sourceMenus): not brought, their calls left out
    // - a free-skate level's translation; a career gives none
    menus?: ReadonlyMap<number, string> | undefined;
    renames?: Readonly<Record<string, string>> | null;
    // the converted level's objects `name:command` statements (token 0x42) may address - {node name checksum:
    // [context, created at start]} (THPS4's: checked as run by that object, kept only when it's there or a kept
    // Create makes it) or {node name checksum: context} (THUG1's: checked as run by it, run only while it is alive -
    // guarded with IsAlive); null: those statements are left out (THAW's, THPS3's).
    objects?: ReadonlyMap<number, ObjectContext> | null;
    // {context: more SAFE_COMPONENTS}
    components?: Partial<Record<Context, Iterable<string>>> | null;
    // `name = value` statements kept with their script values brought along, `not` conditions looked into, node
    // names passed on checked (THPS4's).
    full?: boolean;
    // {context: more BY_NAME}
    byName?: Partial<Record<Context, Iterable<string>>> | null;
    // {command checksum: fn(statement tokens) -> tokens} applied first.
    rewrites?: ReadonlyMap<number, (toks: Tok[]) => Tok[] | null> | null;
    // more commands left out by prefix (THUG1's goal manager calls...)
    leftOutPrefixes?: Iterable<string>;
    // a parameter whose key says anim (anim=, standing_anims=) naming an animation THUG2 doesn't load leaves its
    // statement out, one naming the other game's global (a list of its animations) is dropped (THUG2's scripts use
    // their default).
    animCheck?: boolean;
    // names of LEFT_OUT or of leftOutPrefixes this game's scripts may use (THUG1's LoadSound: THUG2 has its sounds;
    // its GoalManager_HasWonGoal conditions: THUG2's own command).
    keptIn?: Iterable<string>;
    // scripts that keep their own skater kills (KILL_COMMANDS_KEPT): kills no node triggers - the kill pass writes only
    // the trigger nodes' - spawned or called by another script (THUG1 Hollywood's SE_SqushPlayer, the moving quarter
    // pipe's squash rect). Round FIX.
    ownKills?: Iterable<number>;
    // `not` conditions looked into, and a condition naming anything left out is false (THUG1's).
    strictConditions?: boolean;
    // (round T4GOALS) TRIGGER_LAND_ON / _SKATE_ONTO / _SKATE_OFF_EDGE also match the rail events they stood for in the
    // source game (RAIL_TRIGGER_ARRAYS - THPS4's)
    railTriggers?: boolean;
    // (round T4GOALS5) the source game's exception commands were its objects' members (OBJECT_EXCEPTION_RENAMES -
    // THPS3's, THPS4's)
    objectExceptions?: boolean;
    // (round PLATFORMTESTS, D-157) the source game's PC answers to its platform tests (its converter's fact table): a
    // test answered otherwise than THUG2's command of the name - or of a command THUG2 hasn't - is written as the
    // answer (platform_tests.ts platformRewrites; `IsTrue 0|1`, `AddParams platform=<name>`), and the start-up walk
    // decides them so. Without it the tests stay THUG2's commands (and the walk leaves them undecided).
    platform?: PlatformAnswers;
    // (round NODROP) what this translation is, for the drop audit (drop_audit.ts): "free skate", "career", "model"...
    auditPart?: string;
    // sector name prefixes (any case) that must stay drawn: Invisible / Kill with a prefix= overlapping one are left
    // out (THPS3 Warehouse's lit set, kept in place of the dark set its flicker script switched to - PC-THPS3-1).
    shownPrefixes?: Iterable<string>;
    // (round PUSHPED, D-108) the scripts run while the source game's skater layer is installed (a ported career's): a
    // MakeSkaterGoto state of the source game's skater files (SKATER_FILES) THUG2's skater lacks is the layer's, kept by
    // name. Without it such a state is brought along (skaterStates).
    skaterLayer?: boolean;
    // (round FREEANIMS2, D-118) the labels of sources whose translated scripts both free skate and the career run (one
    // file for both - THPS4's models' scripts, vehicle_models.ts MODEL_SCRIPTS): the states they send the skater to stay
    // by name (sourceStates), as the career's skater layer has them
    sharedLabels?: Iterable<string>;
    // (round T3TUT3) the source game's text written as THUG2's: applied to every string of the translated scripts and
    // of the globals they bring (THPS3's font's button glyphs - its bytes 0xA1-0xAC... - as THUG2's button tags, the
    // THPS3 converter's buttonText). Without it the strings stay as the source has them.
    text?: (text: string) => string;
    // (round T3TUT3) a trick of the source game's handed to a brought skater script by name (THPS3's tutorials:
    // `SpawnSkaterScript Remap_Trickslot Params={Slot=SpAir_L_R_Circle Trick=Trick_ChristAir}`) is the source's trick -
    // its global under the game's own name (scopeGlobals) - and plays the source skater's animations: the name each is
    // loaded under on THUG2's skater (the content pipeline retargets them: the clips `trickClips` lists). Without it a
    // trick handed on by name stays the name THUG2 reads (a career: its trick set is the source's while it runs).
    trickClip?: (clip: string) => string;
}

// THUG2's commands that take the running script's object as the skater without checking it: kept only where the skater
// runs the script, or where the statement names the skater (skater=<n>) - run by another object they read it as a
// skater (round LEFTOUT34). DoFlash: 0x005A0680 takes the flash's viewport from the running object as a skater, as
// THPS3's (THPS3.exe 0x0041ECA0) and THPS4's (THPS4.exe 0x0050D450) do.
export const ON_RUNNING_SKATER: ReadonlySet<number> = new Set(["DoFlash"].map(checksum));

// The animation commands the skater keeps (Translator.skaterAnimation; LEFT_OUT spells them).
const SKATER_ANIM_COMMANDS: ReadonlySet<string> = new Set([
    "obj_playanim",
    "obj_cycleanim",
    "obj_waitanimfinished",
    "obj_setanimcyclemode",
    // (round ANIMAUDIT: the skater's own name for Obj_PlayAnim - Zoo's Hippo Plant and London's Fountain Plant, level
    // scripts that play THUG2's own Beanplant, had no animation in free skate)
    "playanim",
]);

// The skater start scripts a restart node's TriggerScript sends the skater to when it is put there (THPS3's and THUG1's
// restarts: `MakeSkaterGoto DropIn` / `MakeSkaterGoto StartSkating1`; THUG2 runs a restart's TriggerScript on the skater
// - game/rider/rider.cpp jump_to_spawn): THUG2's own (game/skater/tricks.qb), so the call is kept although
// MakeSkaterGoto is LEFT_OUT - THUGPRO's ports keep them too (round TPSCRIPTS). And FlailingFall, THUG2's falling
// skater (tricks.qb): THPS3's restarts over a drop and its trigger planes above one send the skater there - Suburbia's
// TRG_Restart15 over the hell box, Ship's shpsgt_TRGPlaneFlail01-04, Canada's lake; THUGPRO's Suburbia and Ship keep
// it (round TPRULES).
export const SKATER_STARTS: ReadonlySet<string> = new Set(["dropin", "startskating1", "flailingfall"]);

function skaterStart(text: string, toks: readonly Tok[], nameText: (n: number) => string): boolean {
    if (text !== "makeskatergoto") return false;
    const target = toks[1];
    return target !== undefined && target.t === 0x16 && SKATER_STARTS.has(nameText(target.name()!).toLowerCase());
}

// The skater kills an ownKills script keeps (THUG2's own commands, as LEFT_OUT spells them).
const KILL_COMMANDS_KEPT: ReadonlySet<string> = new Set(["killskater", "sk3_killskater", "sk3_killskater_water"]);

export class Translator {
    readonly extraLeftOut: Set<string>;
    readonly menus: ReadonlyMap<number, string>; // (TranslatorOptions.menus)
    readonly leftOutPrefixes: string[];
    readonly objectCalls: boolean;
    readonly objects: Map<number, ObjectContext>;
    readonly objectStates: boolean;
    readonly full: boolean;
    readonly rewrites: ReadonlyMap<number, (toks: Tok[]) => Tok[] | null>;
    // (round PLATFORMTESTS) the source's constant platform answers (TranslatorOptions.platform), for the start-up walk
    readonly platformAnswers: ReadonlyMap<number, boolean>;
    // (the commands of its tests written as their answers - platformStatements)
    readonly platformCommands = new Set<number>();
    // (round PLATFORMTESTS: ownCall's ports, by the source's name)
    readonly ownCalls = new Map<number, number | null>();
    readonly safe: Record<Context, Set<string>>;
    readonly byName: Record<Context, Set<string>>;
    readonly animCheck: boolean;
    readonly keptIn: Set<string>;
    readonly ownKills: Set<number>;
    translating: number | null = null; // (the script translate() is on)
    // (round DROPROWS) the final translation's negated tests of something left out (left_out_tests.ts)
    negatedLeftOut: { script: string; command: string; reason?: string }[] = [];
    // (round LEFTOUTNX) the last note made - why a negated test's command was left out (left_out_tests.ts reason)
    lastNote: string | null = null;
    readonly strictConditions: boolean;
    readonly railTriggers: boolean;
    readonly shownPrefixes: string[];
    readonly auditPart: string;
    readonly skaterLayer: boolean;
    readonly sharedLabels: ReadonlySet<string>;
    // (round PUSHPED) the source game's skater states brought along from its skater files: the MakeSkaterGoto states
    // THUG2's skater lacks and the scripts of those files they reach (canBring)
    readonly skaterStates = new Set<number>();
    // (round FREEANIMS) each skater clip a brought skater state names, with what it became: {outcome: statements}
    readonly skaterClipUses = new Map<string, number>();
    // (round FREEANIMS2, D-118) the states THUG2's skater also has that a brought skater state goes to: the source's
    // own version's port name where it differs from THUG2's, else null (THUG2's runs) - ownState
    readonly ownStates = new Map<number, number | null>();
    guard: Tok[] | null = null;
    // (the guard is a run-time object's id, not a node's: ObjectExists id= rather than IsAlive name=)
    guardById = false;
    // the locals holding the skater's id at the statement being translated (skaterIdLocals)
    skaterIds: ReadonlySet<number> = new Set();
    // (round T1BRING2) the objects the sources' scripts make at run time under an id of their own (CreateCompositeObject's
    // Params name): id -> the context of an object with the components their statements gave them (runtimeContext)
    readonly runtimeObjects = new Map<number, Context>();
    readonly created = new Set<number>(); // objects a kept Create makes (`name:` on them is kept)
    readonly createdPrefixes = new Set<string>(); // and the prefix= of kept Creates (lower case)
    // (round PROGOALS) the object of the `object:command` being translated (its node name), else null: a rewrite of the
    // command checks it against that object, not the script's runners (THPS4's `TRG_BMX_Bike:Obj_PlayAnim ...` in a
    // script its rider runs)
    onTarget: number | null = null;
    readonly referenced = new Set<number>(); // node names kept statements pass as values (discovery)
    readonly thug2: Thug2;
    readonly inheritParams: boolean;
    readonly proximInside: boolean;
    // (round REACH6: the base translator no longer reads it - kept for a subclass's own rule, THAW's thaw_scripts.ts)
    readonly undrawn: ReadonlySet<number>;
    readonly provided: Set<number>;
    readonly names: Map<number, string>;
    readonly where = new Map<number, Source>();
    readonly globals = new Map<number, qb.QbValue>();
    readonly translatable: (label: string) => boolean;
    readonly nodeNames: Set<number>;
    readonly allNodeNames: Set<number>;
    readonly contexts = new Map<number, Set<Context>>(); // script -> its contexts
    leftOut = new Map<string, number>(); // reason -> count
    usedGlobals = new Set<number>();
    private objectScriptsOf = new Set<number>(); // (the used globals globalObjectScripts has read)
    private objectScriptFiles = new Set<string>(); // (the files of the scripts globalObjectScripts brings)
    // (round TRIGGERONLY) the list globals the source keeps, which globalsNs writes whatever uses them - keptRoots
    readonly keptLists = new Set<number>();
    // (while run brings the kept scripts: the scripts the roots brought)
    private reachedByRoots: Set<number> | null = null;
    // (the contexts the kept scripts' pass added - taken off when run runs again)
    private readonly keptContexts = new Map<number, Set<Context>>();
    // (round TRIGGERONLY) the scripts only the kept pass brought: brought, never run (runContexts leaves them out)
    readonly keptOnly = new Set<number>();
    // (round STARTNAMES) the used globals globalsNs left to the game's start-up files (Thug2.startUpDefines): for the
    // report
    readonly startUpKept = new Set<number>();
    // (round PORTGAP 4) the source each global was read from (its label: levelLabels), and the labels of the level's
    // own files
    private readonly globalSource = new Map<number, string>();
    private readonly levelLabels: ReadonlySet<string> | null;
    // (round PORTGAP 4) every source's names, for text's fallback: a name a statement's file has no entry of (THPS4's
    // CPF_Scripts.qb calls GoalManager_AddCash, which only cash_icons.qb's names spell) is the source game's own
    // spelling of it, so every decision read from the text (isLeftOut, the components by name...) reads it
    private readonly sourceNames = new Map<number, string>();
    // (round T1STORY) the source game's names its scripts reach that resolve to THUG2's definition of the same name: a
    // script the source defines that THUG2 has too (THUG2's runs), a global the source defines that THUG2 has too
    // (THUG2's value is read) - for the rule that a ported career's reached names are its game's own wherever its game
    // defines them (the converter reports them; a career's host list says which may stay THUG2's)
    readonly shadowed = new Map<number, "script" | "global">();
    readonly components: Map<number, string>;
    protected callArgs: number[] | null = null;
    readonly renames: Map<number, number>;
    // (round ENGINEPARTICLES) the renames' particle textures, renamed in a string given as a texture too
    readonly textureStrings: Map<string, string>;
    readonly sourceText: ((text: string) => string) | null; // (round T3TUT3) TranslatorOptions.text
    readonly trickClip: ((clip: string) => string) | null; // (round T3TUT3) TranslatorOptions.trickClip
    // (round T3TUT3) the source skater's clips the brought tricks play: {the source's name: the name loaded under}
    readonly trickClips = new Map<string, string>();
    private readonly textureNames: Set<number>;
    readonly scopeGame: string | null;
    private scopeMemo = new Map<number, number | null>();
    private changedMemo: Set<number> | null = null;
    private animationKeysMemo: Set<number> | null = null;
    // (round CORE75) the source globals its start-up script changes on the retail path: name -> [declared, retail];
    // and those changed under a condition the path can't decide (kept as declared)
    readonly startupChanges = new Map<number, [qb.QbValue, qb.QbValue]>();
    readonly startupUndecided = new Set<number>();
    readonly skaters: Set<number>;
    protected todo: number[] = [];

    constructor(
        sources: readonly Source[],
        thug2: Thug2,
        translatable: (label: string) => boolean,
        nodeNames: Iterable<number>,
        allNodeNames: Iterable<number>,
        names: Map<number, string>,
        options: TranslatorOptions = {},
    ) {
        // sources: Source list (later ones win); translatable(source label) -> may its scripts be brought along (a level's
        // or a career's translation: gameScriptFile, every file but the skater's);
        // nodeNames: the converted level's nodes; allNodeNames: the other game's level's. The options: see
        // TranslatorOptions.
        this.extraLeftOut = new Set([...(options.leftOut ?? [])].map((n) => n.toLowerCase()));
        this.menus = options.menus ?? new Map();
        this.leftOutPrefixes = [...(options.leftOutPrefixes ?? [])].map((p) => p.toLowerCase());
        this.shownPrefixes = [...(options.shownPrefixes ?? [])].map((p) => p.toLowerCase());
        this.objectCalls = options.objects !== undefined && options.objects !== null;
        this.objects = new Map(options.objects ?? []);
        this.objectStates = [...this.objects.values()].some((v) => Array.isArray(v)); // THPS4's form
        this.full = options.full ?? false;
        const components = options.components ?? {};
        const byName = options.byName ?? {};
        this.safe = Object.fromEntries(
            CONTEXTS.map((c) => [c, new Set([...SAFE_COMPONENTS[c], ...(components[c] ?? [])])]),
        ) as Record<Context, Set<string>>;
        this.byName = Object.fromEntries(
            CONTEXTS.map((c) => [c, new Set([...BY_NAME[c], ...[...(byName[c] ?? [])].map((n) => n.toLowerCase())])]),
        ) as Record<Context, Set<string>>;
        this.animCheck = options.animCheck ?? false;
        this.keptIn = new Set([...(options.keptIn ?? [])].map((n) => n.toLowerCase()));
        this.ownKills = new Set(options.ownKills ?? []);
        this.strictConditions = options.strictConditions ?? false;
        this.railTriggers = options.railTriggers ?? false;
        this.auditPart = options.auditPart ?? "scripts";
        this.skaterLayer = options.skaterLayer ?? false;
        this.sharedLabels = new Set(options.sharedLabels ?? []);
        this.thug2 = thug2;
        this.scopeGame = options.scopeGlobals ?? null;
        this.inheritParams = options.inheritParams ?? false;
        this.proximInside = options.proximInside ?? false;
        this.undrawn = new Set(options.undrawn ?? []);
        // (round STARTNAMES: and the scripts the overlay's start-up files define - Thug2.startScripts)
        this.provided = new Set([...(options.provided ?? []), ...thug2.startScripts]);
        for (const n of options.created?.names ?? []) this.created.add(n);
        for (const p of options.created?.prefixes ?? []) this.createdPrefixes.add(p.toLowerCase());
        this.names = names;
        // (round PLATFORMTESTS: after the names - the rewrites name what they write)
        this.platformAnswers = platformConstants(options.platform ?? {});
        this.rewrites = new Map([
            ...this.platformStatements(options.platform ?? {}),
            ...(options.rewrites ?? new Map()),
        ]);
        this.levelLabels = options.levelLabels === undefined ? null : new Set(options.levelLabels);
        for (const s of sources) {
            for (const name of s.scripts.keys()) this.where.set(name, s);
            for (const [k, v] of s.globals) {
                this.globals.set(k, v);
                this.globalSource.set(k, s.label);
            }
            for (const [k, v] of s.names) if (!this.sourceNames.has(k)) this.sourceNames.set(k, v);
        }
        if (this.scopeGame !== null) this.startupValues();
        this.translatable = translatable;
        this.nodeNames = new Set(nodeNames);
        this.allNodeNames = new Set(allNodeNames);
        this.components = new Map(
            COMPONENT_NAMES.map((c) => [/^[0-9a-f]{8}$/.test(c) ? Number.parseInt(c, 16) : checksum(c), c]),
        );
        const allRenames = {
            ...RENAMES,
            ...FLAG_RENAMES,
            ...(options.objectExceptions === true ? OBJECT_EXCEPTION_RENAMES : {}),
            ...(options.renames ?? {}),
        };
        this.renames = new Map(Object.entries(allRenames).map(([a, b]) => [checksum(a), checksum(b)]));
        this.textureStrings = particleTextureStrings(options.renames);
        this.sourceText = options.text ?? null;
        this.trickClip = options.trickClip ?? null;
        this.textureNames = new Set([...this.textureStrings.keys()].map((n) => checksum(n)));
        const setDefault = (text: string): void => {
            if (!this.names.has(checksum(text))) this.names.set(checksum(text), text);
        };
        for (const b of Object.values(allRenames)) setDefault(b);
        for (const text of [NEVER, "GotParam", "IsAlive", "Wait", "frame", "Name"]) setDefault(text);
        this.skaters = new Set(["Skater", "Skater2"].map(checksum));
        this.findRuntimeObjects(sources);
    }

    // Whether the source's own script of this name addresses the skater by name (`Skater:command`): its body names the
    // skater followed by the `:` token.
    sourceAddressesSkater(name: number): boolean {
        const body = this.where.get(name)?.scripts.get(name);
        return (
            body !== undefined &&
            body.some((t, k) => t.t === 0x16 && this.skaters.has(t.name()!) && body[k + 1]?.t === 0x42)
        );
    }

    // The components of a context's objects, and the members they run by name: the context's own, or (a runtime
    // object's) the ones its creation statements named.
    safeOf(context: Context): ReadonlySet<string> {
        return this.safe[context] ?? runtimeComponents(context) ?? new Set();
    }

    byNameOf(context: Context): ReadonlySet<string> {
        return this.byName[context] ?? new Set();
    }

    // (round T1BRING2) `CreateCompositeObject {Components=[{component=X ...} ...] Params={Name=N ...}}` in any of the sources'
    // scripts: the object named N has the components X... (THUG1's createPlayerVehicle makes PlayerVehicle with vehicle,
    // vehiclesound, input...; its CreateGoalEditor makes GoalEditor with goaleditor). A name some statements make with
    // different components has all of them (one object of the name exists at a time; each statement's members are checked
    // against the union - they are the source's own calls).
    private findRuntimeObjects(sources: readonly Source[]): void {
        const create = checksum("CreateCompositeObject");
        const key = { component: checksum("component"), params: checksum("params"), name: checksum("name") };
        const found = new Map<number, Set<string>>();
        for (const source of sources) {
            for (const body of source.scripts.values()) {
                for (let k = 0; k < body.length; k++) {
                    if (body[k]!.t !== 0x16 || body[k]!.name() !== create) continue;
                    let depth = 0;
                    let end = k + 1;
                    for (; end < body.length; end++) {
                        const t = body[end]!.t;
                        if (depth === 0 && EOL.includes(t)) break;
                        if (t === 0x03 || t === 0x05) depth++;
                        else if (t === 0x04 || t === 0x06) {
                            depth--;
                            if (depth === 0) {
                                end++;
                                break;
                            }
                        }
                    }
                    const parts = body.slice(k + 1, end);
                    const components: string[] = [];
                    const ids: number[] = [];
                    let inParams = -1;
                    let level = 0;
                    parts.forEach((t, j) => {
                        if (t.t === 0x03 || t.t === 0x05) level++;
                        else if (t.t === 0x04 || t.t === 0x06) {
                            level--;
                            if (inParams >= 0 && level <= inParams) inParams = -1;
                        }
                        if (t.t !== 0x16 || parts[j + 1]?.t !== 0x07) return;
                        const value = parts[j + 2];
                        if (t.name() === key.params && parts[j + 2]?.t === 0x03) inParams = level;
                        else if (t.name() === key.component && value?.t === 0x16) {
                            const text = this.text(value.name()!).toLowerCase();
                            components.push(text.startsWith("#") ? text.slice(1) : text);
                        } else if (t.name() === key.name && value?.t === 0x16 && inParams >= 0) ids.push(value.name()!);
                    });
                    for (const id of ids) {
                        const have = found.get(id) ?? new Set<string>();
                        for (const c of components) have.add(c);
                        found.set(id, have);
                    }
                    k = end - 1;
                }
            }
        }
        for (const [id, components] of found) this.runtimeObjects.set(id, runtimeContext(components));
    }

    // (round CORE75) A source game's globals as they stand once its start-up script has run on the retail PC path -
    // not as they are declared. THPS4's startup.qb declares All_Levels_Unlocked = 1 (the debug builds' value) and
    // default_system_startup `Change`s it to 0 for a CD (retail) build and again in the Bootstrap branch; the game's
    // scripts read 0. The script is walked as the engine runs it: a statement runs when every `if` around it holds,
    // the engine's conditions (CD, Bootstrap, IsDemo, the platforms) at the retail PC build's answers (RETAIL_PATH),
    // `IsTrue <global>` the global's value so far, and a script of the source called by name (unlock_initial_boards)
    // is walked where it is called. A condition it can't decide (anything else) holds neither branch: the globals
    // changed under it are listed in startupUndecided and kept as declared. A game with no such script (THPS3's data
    // has none) has no changes. Only for a game scoped by scopeGlobals (its globals are its own copy).
    private startupValues(): void {
        const start = checksum(STARTUP_SCRIPT);
        if (!this.where.has(start)) return;
        const values = new Map(this.globals);
        const declared = new Map(this.globals);
        const walked = new Set<number>();
        const walk = (script: number): void => {
            const body = this.where.get(script)?.scripts.get(script);
            if (body === undefined || walked.has(script)) return;
            walked.add(script);
            const frames: { holds: boolean | null; inElse: boolean }[] = [];
            // (whether the statements here run: every frame's branch holds; null: some condition is undecided)
            const runs = (): boolean | null => {
                const out: boolean | null = true;
                for (const f of frames) {
                    if (f.holds === null) return null;
                    if (f.holds === f.inElse) return false;
                }
                return out;
            };
            let lineStart = true;
            let k = 0;
            while (k < body.length) {
                const tok = body[k]!;
                if (tok.t === 0x47 || tok.t === 0x25) {
                    let end = k + 1;
                    while (end < body.length && !EOL.includes(body[end]!.t)) end++;
                    frames.push({ holds: this.retailCondition(body.slice(k + 1, end), values), inElse: false });
                    k = end;
                    lineStart = false;
                    continue;
                }
                if (tok.t === 0x48 || tok.t === 0x26) {
                    const top = frames[frames.length - 1];
                    if (top) top.inElse = true;
                } else if (tok.t === 0x28) {
                    frames.pop();
                } else if (EOL.includes(tok.t)) {
                    lineStart = true;
                    k++;
                    continue;
                } else if (lineStart && tok.t === 0x16) {
                    const run = runs();
                    const name = tok.name()!;
                    const second = body[k + 1];
                    const change = checksum("change");
                    if (name === change && second?.t === 0x16 && body[k + 2]?.t === 0x07 && body[k + 3] !== undefined) {
                        const target = second.name()!;
                        const value = startupValue(body[k + 3]!);
                        if (declared.has(target)) {
                            if (run === null || value === null) this.startupUndecided.add(target);
                            else if (run) values.set(target, value);
                        }
                        k += 4;
                        lineStart = false;
                        continue;
                    }
                    if (second?.t !== 0x07 && this.where.has(name) && run === true) walk(name);
                }
                lineStart = false;
                k++;
            }
        };
        walk(start);
        for (const [name, value] of values) {
            const before = declared.get(name)!;
            if (valueText(value) === valueText(before) || this.startupUndecided.has(name)) continue;
            this.startupChanges.set(name, [before, value]);
            this.globals.set(name, value);
        }
    }

    // A start-up script's `if` condition (the tokens up to the line end) at the retail PC build: true / false, or null
    // when it isn't one of the engine's conditions this path knows - `[!] <condition>` or `[!] IsTrue <global>`.
    private retailCondition(toks: readonly Tok[], values: ReadonlyMap<number, qb.QbValue>): boolean | null {
        let rest = toks;
        let negate = false;
        if (rest[0]?.t === 0x39) {
            negate = true;
            rest = rest.slice(1);
        }
        const head = rest[0]?.name();
        if (head === null || head === undefined) return null;
        let holds: boolean | null = null;
        if (rest.length === 1) holds = this.platformAnswers.get(head) ?? RETAIL_PATH.get(head) ?? null;
        else if (rest.length === 2 && head === checksum("IsTrue") && rest[1]!.t === 0x16) {
            const v = values.get(rest[1]!.name()!);
            holds = typeof v === "number" ? v !== 0 : null;
        }
        return holds === null ? null : holds !== negate;
    }

    // (round CAREERGLOBALS) The globals the source's scripts change (`change <name> = ...`), by checksum.
    private changedGlobals(): Set<number> {
        if (this.changedMemo === null) this.changedMemo = changedIn(new Set(this.where.values()));
        return this.changedMemo;
    }

    // (round CAREERGLOBALS) The name a source global goes by in the port: its scoped copy's checksum, else null (kept as
    // it is). Round PORTGAP 4: every global of the source's, THUG2 having one of the name or not (before: only when
    // THUG2 had one and the source's differed or was changed - a global THUG2 hasn't was brought under its bare name,
    // which could be a THUG2 script's or the overlay's) - but a name a start file defines (the overlay's definition is
    // the port's own of the source's name: THUG1's level_NJ is the level list's level_nj), a THUG2 script's name and one
    // the source defines as a script too. A THUG2 global of the name is scoped as before: when the source's differs or
    // its scripts change it.
    scopeOf(name: number): number | null {
        if (this.scopeGame === null) return null;
        const memo = this.scopeMemo.get(name);
        if (memo !== undefined) return memo;
        let scoped: number | null = null;
        const value = this.globals.get(name);
        if (value === undefined) return null; // (not memoised: a later translation may bring it)
        if (
            !this.where.has(name) &&
            !this.thug2.scripts.has(name) &&
            // (the overlay's start-up files' names are the port's own definitions of the source's - Thug2.startGlobals)
            !this.thug2.startGlobals.has(name) &&
            !this.thug2.startScripts.has(name) &&
            // (a trick structure is known by its name, the trick set's - round T3TUT3: but one a brought skater script is
            // handed, trickClip, a copy with its local strings plain: trickClipsValue)
            (!(hasLocal(value) && value instanceof qb.Struct && isTrick(value)) || this.handedTrick(value)) &&
            // (a skater part's list keeps its name, the part's: `part=board`, the skater's appearance and the game's
            // Create-a-Skater all know it by that name - isPartList)
            !isPartList(value) &&
            valueText(value) !== "?" &&
            // (a global THUG2 has too: the game's own copy only when the two differ or the source's scripts change it -
            // the same constant stays THUG2's, which THUG2's own scripts may change: its music option ALWAYSPLAYMUSIC)
            (this.thug2.globalValue(name) === undefined ||
                valueText(value) !== this.thug2.globalValue(name) ||
                this.changedGlobals().has(name))
        ) {
            const text = scopedGlobalName(this.scopeGame, this.text(name));
            this.names.set(checksum(text), text);
            scoped = checksum(text);
        }
        this.scopeMemo.set(name, scoped);
        return scoped;
    }

    // The source's globals THUG2 hasn't that a statement's arguments name (a bare name or a key's value): used globals,
    // declared by globalsNs - a structure handed on by name (`GameStart FoundryGoalParams`) is read from its global.
    // Not THPS3's exception numbers EX_...: THUG2's events are names - left as names they stay distinct.
    // (round PORTGAP 4) Whether a name given as a command's argument is the source's global read through by THUG2's
    // getters: not a name-valued one (scopeReferences). Of a global THUG2 has too, only one the source's scripts change
    // (its state - `if IsTrue FirstTimeFromSkateshop` read THUG2's while `change` wrote the source's): a constant handed
    // to a command stays THUG2's, the value THUG2's engine reads it with (StartGap's Flags=[CANCEL_RAIL]).
    // (round PORTGAP 4) A compiled script brought from elsewhere (THUGPRO's, by reference) with its names of the source's
    // globals by the names the level declares them - in the positions scopeReferences renames: a key's value, a
    // command's argument (argumentGlobal); not a key, a parameter <x>, a member x:... The globals named are declared
    // (usedGlobals) when globalsNs runs after; once it has run, only those it declared are renamed (the others stay
    // as they were, undeclared by the level). The bytes keep their length.
    private declared: Set<number> | null = null; // (the globals the last globalsNs declared - scopeCompiled)

    // (round PORTGAP 4) The level's nodes naming the source's globals by the names the level declares them: a node's
    // field or parameter naming a global the source's scripts read through it - Alcatraz's bottles'
    // `CallbackParams={myFlag=ALC_FLAG01}`, handed to `Obj_SetFlag <myFlag>`. Not a node's Name, not a constant THUG2 has
    // too (argumentGlobal). Call before globalsNs: the globals named are declared with the level's. Returns how many
    // globals.
    scopeNodes(nodes: readonly qb.Struct[]): number {
        if (this.scopeGame === null) return 0;
        const nodeName = checksum("Name");
        const scoped = new Map<number, number>();
        const look = (v: qb.QbValue): void => {
            if (v instanceof qb.Name) {
                if (scoped.has(v.value)) return;
                const to = this.scopeOf(v.value);
                if (to !== null && this.argumentGlobal(v.value)) scoped.set(v.value, to);
            } else if (v instanceof qb.Struct) for (const [, x] of v.entries) look(x);
            else if (Array.isArray(v)) for (const x of v) look(x);
        };
        for (const node of nodes) for (const [k, v] of node.entries) if (k?.value !== nodeName) look(v);
        if (!scoped.size) return 0;
        for (const node of nodes)
            node.entries = node.entries.map(([k, v]) => (k?.value === nodeName ? [k, v] : [k, scopedValue(v, scoped)]));
        for (const g of scoped.keys()) this.usedGlobals.add(g);
        return scoped.size;
    }

    scopeCompiled(code: Buffer): Buffer {
        return scopeCompiledNames(code, (g, keyValue) => {
            const to = this.scopeOf(g);
            if (to === null || !(keyValue || this.argumentGlobal(g))) return undefined;
            if (this.declared !== null && !this.declared.has(g)) return undefined;
            this.usedGlobals.add(g);
            return to;
        });
    }

    argumentGlobal(v: number): boolean {
        const value = this.globals.get(v);
        return (
            value !== undefined &&
            !(value instanceof qb.Name) &&
            (this.thug2.globalValue(v) === undefined || this.changedGlobals().has(v)) &&
            !this.where.has(v) &&
            !this.text(v).toUpperCase().startsWith("EX_")
        );
    }

    argumentGlobals(args: readonly Arg[]): void {
        for (const [, value] of args) {
            const v = value.name();
            if (
                value.t === 0x16 &&
                this.globals.has(v!) &&
                !this.thug2.startUpDefines(v!) &&
                !this.where.has(v!) &&
                !this.text(v!).toUpperCase().startsWith("EX_")
            ) {
                this.usedGlobals.add(v!);
            } else if (value.t === 0x16) this.noteShadowedGlobal(v!);
        }
    }

    // (round T1STORY) The source's globals THUG2 hasn't that the right side of `name = value` reads - an expression,
    // where a bare name is the global's value (parse_expression; scopeReferences' rule: not a command's argument, a
    // parameter or an object): used globals, declared by globalsNs. A global read only there was never declared -
    // THUG1's goal_success, `<stage_struct> = ((CHAPTER_COMPLETION_SCRIPTS [<currentChapter>]) [<currentStage>])`: the
    // story's completion scripts, read nowhere else, were missing and the stage's script never found.
    assignedGlobals(values: readonly Tok[]): void {
        values.forEach((tok, k) => {
            if (tok.t !== 0x16) return;
            const v = tok.name()!;
            const before = values[k - 1];
            const next = values[k + 1];
            const argument = before?.t === 0x16 || before?.t === 0x2d || before?.t === 0x42 || next?.t === 0x42;
            if (
                !argument &&
                this.globals.has(v) &&
                !this.thug2.startUpDefines(v) &&
                !this.where.has(v) &&
                !this.text(v).toUpperCase().startsWith("EX_")
            )
                this.usedGlobals.add(v);
            else if (!argument) this.noteShadowedGlobal(v);
        });
    }

    // (shadowed) a source global read where THUG2 has a global of the same name - in a port that scopes its globals
    // (scopeGlobals) none: a differing one is renamed (scopeOf), an equal one is the same constant
    noteShadowedGlobal(v: number): void {
        if (this.scopeGame === null && this.globals.has(v) && this.thug2.globals.has(v) && !this.where.has(v))
            this.shadowed.set(v, "global");
    }

    // (round T3TUT3) Whether the source's global `name` is a trick: a structure whose Params say what it is and whose
    // Scr / Scripts / Template says what runs (the content pipeline's trick shape - career_tricks.ts).
    isTrickGlobal(name: number): boolean {
        const value = this.globals.get(name);
        return value instanceof qb.Struct && isTrick(value);
    }

    // (round T3TUT3) Whether `value` is a trick the translation hands on as the source's (TranslatorOptions.trickClip).
    handedTrick(value: qb.QbValue): boolean {
        return this.trickClip !== null && value instanceof qb.Struct && isTrick(value);
    }

    // (round T3TUT3) A brought trick's value with its animations - the values under animation keys in its Params - the
    // names trickClip loads them under (each one noted in trickClips), and its local strings plain ones (THPS3's trick
    // names, name="Christ Air": THUG2 reads either kind as the text - Struct::fetch_text).
    trickClipsValue(value: qb.QbValue): qb.QbValue {
        if (this.trickClip === null || !(value instanceof qb.Struct) || !isTrick(value)) return value;
        const plain = plainStrings(value) as qb.Struct;
        const keys = this.animationKeys();
        const params = (v: qb.QbValue): qb.QbValue => {
            if (!(v instanceof qb.Struct)) return v;
            return new qb.Struct(
                v.entries.map(([k, x]) => {
                    if (k === null || !keys.has(k.value) || !(x instanceof qb.Name)) return [k, x];
                    const source = this.text(x.value);
                    const ours = this.trickClip!(source);
                    this.trickClips.set(source, ours);
                    this.names.set(checksum(ours), ours);
                    return [k, new qb.Name(checksum(ours))];
                }),
            );
        };
        return new qb.Struct(plain.entries.map(([k, x]) => [k, k?.value === TRICK_PARAMS ? params(x) : x]));
    }

    // The references to scoped globals in a script's items renamed, each one a used global (declared by globalsNs). A
    // bare name is a global's value only in an expression (parse_expression: an `if` condition, parentheses, the
    // right side of `change name =` / `name =`), where it is not a command's argument (after another name) nor a
    // parameter (`<name>`) nor an object (`name:`); outside one it is a plain name, as it stays. `change name = ...`
    // names the global it writes: that key is renamed too.
    scopeReferences(items: readonly Item[]): Item[] {
        const out = items.map((item) => item);
        if (this.scopeGame === null) return out;
        const change = checksum("change");
        let inIf = false; // an `if` condition, up to its line end
        let rightSide = false; // the right side of an assignment, up to its line end
        let depth = 0;
        let defaults = true; // (round PORTGAP 4) the script's default parameters, its first line
        let lineStart = true;
        let before: Tok | null = null; // the token before this one on the line
        const tokens = out.map((item) => (item.kind === "tok" ? item.tok : null));
        out.forEach((item, k) => {
            if (item.kind === "if") {
                inIf = true;
                before = null;
                return;
            }
            if (item.kind !== "tok") {
                before = null;
                return;
            }
            const tok = item.tok;
            const next = tokens[k + 1] ?? null;
            if (EOL.includes(tok.t) && depth === 0) {
                inIf = false;
                rightSide = false;
                defaults = false;
                lineStart = true;
                before = null;
                return;
            }
            if (tok.t === 0x0e) depth += 1;
            else if (tok.t === 0x0f) depth -= 1;
            if (tok.t === 0x16) {
                const name = u32(tok.p);
                // (not the script's default parameters - `script X gapFlags=[PURE_AIR]`: keys, not an assignment)
                const assignment =
                    !defaults && next?.t === 0x07 && (lineStart || (before?.t === 0x16 && u32(before.p) === change));
                const key = before?.t === 0x16 && u32(before.p) === change && next?.t === 0x07;
                const scoped = this.scopeOf(name);
                const expression = inIf || rightSide || depth > 0;
                const argument = before?.t === 0x16 || before?.t === 0x2d || before?.t === 0x42 || next?.t === 0x42;
                // (round T3TUT3: a trick handed on by name - `Trick=Trick_ChristAir` - is the source's: trickClip)
                const handed = this.trickClip !== null && before?.t === 0x07 && !assignment && this.isTrickGlobal(name);
                // (round PORTGAP 4: a command's argument naming a global argumentGlobals declares - `params_Script=apm_X`,
                // `Obj_SetFlag OBJFLAG_X`: THUG2's typed getters read a name as the global of the type, Struct::get_hunt -
                // renamed with it, now every brought global is scoped. Not one whose value is a name: no getter reads that
                // one through, the argument is the name itself)
                // (an array's element too: THUG2 reads an array's names as the globals they name - Obj_FlagSet's
                // [FLAG_A FLAG_B], Entity::get_flag_mask)
                const value =
                    !assignment &&
                    next?.t !== 0x07 &&
                    next?.t !== 0x42 &&
                    // (after `=`, a structure's `{` - `{params={DefaultGoalParams <...>}}`, a script's default parameters
                    // `{DefaultCompParams}` -, another name or a value on the line)
                    // (any token of the statement before it but a parameter's `<`, an object's `:` or a NOT - a string:
                    // `SendFlag prefix="TRG_Crane02" OBJFLAG_CRANE_TURNLEFT`)
                    // (or a default parameter: `script GameStart DefaultGoalParams`)
                    (defaults || (before !== null && !lineStart)) &&
                    before?.t !== 0x2d &&
                    before?.t !== 0x42 &&
                    before?.t !== 0x39 &&
                    this.argumentGlobal(name);
                // (round PORTGAP 5: a global flag's name is the flag itself - namesGlobalFlag)
                const flag = namesGlobalFlag(k, (i) => {
                    const t = tokens[i] ?? null;
                    return t === null ? null : { t: t.t, name: t.t === 0x16 ? u32(t.p) : null };
                });
                if (scoped !== null && !flag && (key || handed || value || (expression && !argument))) {
                    this.usedGlobals.add(name);
                    out[k] = { ...item, tok: nameTok(scoped, tok.i) };
                }
                if (assignment) rightSide = true;
            }
            lineStart = false;
            before = tok;
        });
        return out;
    }

    text(value: number): string {
        // (round UNDEFHEADS: THUG2's own command names where the caller's names haven't the word - the translator's
        // decisions by command - SCRIPT_COMMANDS, isLeftOut... - read the text: THPS4's Hollywood had no "Goto" in its
        // names, and its ped states' `Goto Baildone` was never followed, the state never brought)
        // (round PORTGAP 4: then any source file's spelling - sourceNames)
        return this.names.get(value) ?? this.sourceNames.get(value) ?? COMMAND_TEXT.get(value) ?? `#${hex8(value)}`;
    }

    note(reason: string): void {
        this.leftOut.set(reason, (this.leftOut.get(reason) ?? 0) + 1);
        this.lastNote = reason;
    }

    // -- what's available --

    isThps3Script(name: number): boolean {
        // (THUG2's own command of the name wins: THPS3's Goto is a script, THUG2's a C function)
        return (
            this.where.has(name) &&
            !this.thug2.scripts.has(name) &&
            !this.thug2.cfuncs.has(name) &&
            !this.thug2.members.has(name) &&
            !this.provided.has(name)
        );
    }

    // (round NODROP) A name the source game defines nowhere as a script (in any of its files - knowGameScripts; a converter
    // that hasn't said has nothing defined nowhere) and THUG2 has no script, C function or member of.
    definedNowhere(name: number): boolean {
        return (
            GAME_SCRIPTS.known &&
            !GAME_SCRIPTS.names.has(name) &&
            !this.where.has(name) &&
            !this.thug2.scripts.has(name) &&
            !this.thug2.cfuncs.has(name) &&
            !this.thug2.members.has(name) &&
            !this.provided.has(name)
        );
    }

    canBring(name: number): boolean {
        if (!this.isThps3Script(name) || this.menus.has(name)) return false;
        const label = this.where.get(name)!.label;
        if (this.translatable(label) || this.objectScriptFiles.has(label)) return true;
        // (round PUSHPED) a skater state of the source game's skater files, or a script of them one reaches
        if (!this.inSkaterFile(name)) return false;
        if (this.skaterStates.has(name)) return true;
        if (this.translating === null || !this.skaterStates.has(this.translating)) return false;
        this.skaterStates.add(name);
        return true;
    }

    // (round GOALSWEEP) Whether a statement calls a script of the source game's skater files that THUG2 hasn't, on the
    // skater (a level's trigger script runs on whoever skates over it).
    isSkaterCall(name: number, contexts: ReadonlySet<Context>): boolean {
        return (
            this.isThps3Script(name) &&
            !this.translatable(this.where.get(name)!.label) &&
            this.inSkaterFile(name) &&
            (this.skaterLayer || !this.isLeftOut(this.text(name).toLowerCase())) &&
            contexts.size > 0 &&
            [...contexts].every((c) => c === SKATER)
        );
    }

    // (round PUSHPED) Whether the source game defines `name` in one of its skater files (SKATER_FILES).
    inSkaterFile(name: number): boolean {
        const source = this.where.get(name);
        return source !== undefined && SKATER_FILES.test(path.basename(source.label.replaceAll("\\", "/")));
    }

    // (round T3ANIMALS) The keys whose value is an animation: `Anim` (the games' animation commands' - Obj_PlayAnim,
    // Obj_CycleAnim, PlayAnim) and every parameter a source script passes on as `Anim = <parameter>` (THPS3's / THPS4's
    // bail definitions' Anim1 / AnimFall2 / DropInAnim, the peds' Idle / Walk / Rotate...) - read from the sources'
    // scripts, so a game's own spelling of them is found.
    animationKeys(): ReadonlySet<number> {
        if (this.animationKeysMemo !== null) return this.animationKeysMemo;
        const anim = checksum(ANIMATION_KEY);
        const out = new Set<number>([anim]);
        for (const source of new Set(this.where.values()))
            for (const body of source.scripts.values())
                for (let k = 0; k + 3 < body.length; k++) {
                    const t = body[k]!;
                    if (t.t !== 0x16 || u32(t.p) !== anim || body[k + 1]!.t !== 0x07) continue;
                    if (body[k + 2]!.t === 0x2d && body[k + 3]!.t === 0x16) out.add(u32(body[k + 3]!.p));
                }
        this.animationKeysMemo = out;
        return out;
    }

    // (round FREEANIMS2, port decision D-118) A state of the name THUG2's skater has that a brought skater state goes to
    // (sourceStates): the source game's own version where its skater files define one whose body differs from THUG2's
    // (scriptShape) - brought along under a port name, `<game>_<state>` (the source's scopeGlobals id), as a skater
    // state of its own (its clips THUG2's skater's - skaterClips; the states it goes to by this rule in turn); null
    // where THUG2's is the source's or the source's skater files have none (THUG2's runs, as before). Never for a state
    // of THUG2's skating move set (D-119: Thug2.skatingStates - the source's bails / flails come, its skating doesn't;
    // a brought state's way back to skating is THUG2's).
    ownState(name: number): number | null {
        const known = this.ownStates.get(name);
        if (known !== undefined) return known;
        let port: number | null = null;
        const source = this.where.get(name);
        // (round FREEANIMS3, D-119: never a state of THUG2's skating move set - skatingStates)
        if (
            this.thug2.scripts.has(name) &&
            source !== undefined &&
            this.inSkaterFile(name) &&
            !this.thug2.skatingStates().has(name)
        ) {
            const mine = source.scripts.get(name)!;
            const theirs = this.thug2.scriptBody(name);
            if (theirs === undefined || scriptShape(mine) !== scriptShape(theirs)) {
                // (the state's name as the source's file spells it, where the caller's names haven't it)
                const own =
                    this.names.get(name) ?? source.names.get(name) ?? this.thug2.scriptName(name) ?? this.text(name);
                const text = `${this.scopeGame ?? "source"}_${own}`;
                port = checksum(text);
                this.names.set(port, text);
                statePortNames.set(port, text);
                // (the port name's script: the source's body, read from the same file)
                const view = Object.create(source) as Source;
                Object.defineProperty(view, "scripts", { value: new Map([[port, mine]]) });
                this.where.set(port, view);
            }
        }
        this.ownStates.set(name, port);
        return port;
    }

    // (round PLATFORMTESTS, D-158) A script THUG2 hasn't that a port of ownState calls (THPS4's SkaterBloodOn -
    // thps4_SkaterBloodOn - calls skutils.qb's VerifyParam): brought under the port's name too, `<game>_<name>`, as the
    // rest of that closure - a source name of its own would be defined by each level that brings it, and the overlay's
    // start-up files may define it for another game's career (THUG1's VerifyParam), which a level's unload would take
    // away. Null where THUG2 or the level has it, or the source hasn't.
    ownCall(name: number): number | null {
        const known = this.ownCalls.get(name);
        if (known !== undefined) return known;
        let port: number | null = null;
        const source = this.where.get(name);
        if (source !== undefined && this.isThps3Script(name)) {
            const own = this.names.get(name) ?? source.names.get(name) ?? this.text(name);
            const text = `${this.scopeGame ?? "source"}_${own}`;
            port = checksum(text);
            this.names.set(port, text);
            statePortNames.set(port, text);
            const view = Object.create(source) as Source;
            Object.defineProperty(view, "scripts", { value: new Map([[port, source.scripts.get(name)!]]) });
            this.where.set(port, view);
        }
        this.ownCalls.set(name, port);
        return port;
    }

    // Whether `name` is one of ownState's / ownCall's ports.
    isOwnPort(name: number): boolean {
        for (const p of this.ownStates.values()) if (p === name) return true;
        for (const p of this.ownCalls.values()) if (p === name) return true;
        return false;
    }

    // (round FREEANIMS2, D-118) A statement with the states it sends the skater to made the source's own where ownState
    // brings it: in a brought skater state (`brought`) a script-running command's script (SCRIPT_COMMANDS: Goto,
    // MakeSkaterGoto, GotoRandomScript's list...) and a script parameter's (SCRIPT_KEYS: an exception's Scr=...); in any
    // other script MakeSkaterGoto's (a level's restart sending the skater to FlailingFall, DropIn...). Not with the
    // career's skater layer (it holds the source's states by their own names), nor in a script the career runs too
    // (sharedLabels).
    sourceStates(toks: readonly Tok[], brought: boolean): Tok[] {
        if (this.skaterLayer) return [...toks];
        const label = this.translating !== null ? this.where.get(this.translating)?.label : undefined;
        if (label !== undefined && this.sharedLabels.has(label)) return [...toks];
        if (!brought && statementCommand(toks) !== "makeskatergoto") return [...toks];
        const states = new Set(stateIndices(toks, true));
        // (round PLATFORMTESTS, D-158) and in a brought state the script it calls (the statement's command a script of
        // THUG2's name): the source's own where ownState brings it - THPS4's bails.qb BloodSmall / BloodTiny call
        // `BloodOn <...>`, THPS4's own script of the name (THPS3's BloodOn was its engine's: no script, THUG2's stays)
        let call = -1;
        if (brought) {
            const head = toks.findIndex((t) => !EOL.includes(t.t));
            const first = toks[head];
            if (first?.t === 0x16 && toks[head + 1]?.t !== 0x07) {
                if (this.thug2.scripts.has(first.name()!)) states.add(head);
                else if (this.translating !== null && this.isOwnPort(this.translating)) call = head;
            }
        }
        return toks.map((t, k) => {
            if (k === call) {
                const port = this.ownCall(t.name()!);
                return port === null ? t : nameTok(port, t.i);
            }
            if (!states.has(k)) return t;
            const port = this.ownState(t.name()!);
            return port === null ? t : nameTok(port, t.i);
        });
    }

    // (round FREEANIMS, port decision D-111) A statement of a source skater state brought along (skaterStates) with its
    // skater clips made THUG2's skater's: a name THUG2's skater loads stays its own clip; one it doesn't is the clip
    // kind SOURCE_CLIP_KINDS gives it - in an AnimEquals test every THUG2 clip of the kind, as a value under an
    // animation key (animationKeys: Anim, SmackAnim, Anim1, AnimFall2...) the first. A name the table hasn't, or gives
    // no kind (the source never played it), stays as it is. `count`: tally each name's outcome (skaterClipUses).
    skaterClips(toks: readonly Tok[], count: boolean): Tok[] {
        const has = this.thug2.skaterAnims();
        const keys = this.animationKeys();
        const animEquals = checksum("AnimEquals");
        const out: Tok[] = [];
        // (inside an AnimEquals' names: the brackets open in it, or -1 outside one)
        let testing = -1;
        const mapped = (t: Tok, test: boolean): Tok[] => {
            const name = t.name()!;
            const text = this.text(name);
            const tally = (what: string): void => {
                if (count) this.skaterClipUses.set(what, (this.skaterClipUses.get(what) ?? 0) + 1);
            };
            if (has.has(name)) {
                tally(`${text}: THUG2's clip of the name`);
                return [t];
            }
            const entry = Object.entries(SOURCE_CLIP_KINDS).find(([source]) => checksum(source) === name);
            if (entry === undefined || entry[1] === null) {
                tally(
                    `${text}: ${entry === undefined ? "NOT IN THE TABLE" : "never played by the source game"} - kept`,
                );
                return [t];
            }
            const kind: ClipKind = entry[1];
            const clips = THUG2_CLIPS[kind];
            const chosen = test ? clips : clips.slice(0, 1);
            tally(`${text} -> ${chosen.join(" ")} (${kind}, ${test ? "test" : "play"})`);
            return chosen.map((clip) => nameTok(checksum(clip), t.i));
        };
        for (let k = 0; k < toks.length; k++) {
            const t = toks[k]!;
            if (testing >= 0) {
                if (t.t === 0x05) testing += 1;
                else if (t.t === 0x06) testing -= 1;
                else if (t.t === 0x16) {
                    out.push(...mapped(t, true));
                    continue;
                } else testing = -1;
                out.push(t);
                continue;
            }
            if (t.t === 0x16 && t.name() === animEquals) {
                testing = 0;
                out.push(t);
                continue;
            }
            if (
                t.t === 0x16 &&
                k >= 2 &&
                toks[k - 1]!.t === 0x07 &&
                toks[k - 2]!.t === 0x16 &&
                keys.has(toks[k - 2]!.name()!)
            ) {
                out.push(...mapped(t, false));
                continue;
            }
            out.push(t);
        }
        return out;
    }

    scriptAvailable(name: number): boolean {
        return this.thug2.scripts.has(name) || this.provided.has(name) || this.canBring(name);
    }

    thug2ScriptOk(name: number, contexts: Iterable<Context>): boolean {
        // A THUG2 script run by these contexts' objects: every component it needs (Thug2.scriptNeeds) one of them has
        // (anyRunner).
        if (this.provided.has(name)) return true;
        // (this.callArgs: the parameters the calling statement passes - `if GotParam X` branches without X don't count;
        // null: not known, every branch counts)
        // (round PUSHPED: and a branch for another object type than the context's doesn't count - CONTEXT_OBJECT_TYPES)
        return anyRunner(contexts, (c) =>
            [...this.thug2.scriptNeeds(name, this.callArgs, undefined, CONTEXT_OBJECT_TYPES[c] ?? null)].every((n) =>
                n.split("|").some((w) => this.safeOf(c).has(w)),
            ),
        );
    }

    require(name: number, context: Context): boolean {
        // A script needed in a context: true when THUG2 has it (and the context's objects can run it) or it is
        // brought along (queued).
        if (this.provided.has(name)) return true;
        if (this.thug2.scripts.has(name)) {
            if (this.where.has(name)) this.shadowed.set(name, "script");
            return this.thug2ScriptOk(name, [context]);
        }
        if (!this.canBring(name)) return false;
        if (this.reachedByRoots?.has(name)) return true; // (brought for the roots: a kept script's call adds no context)
        let have = this.contexts.get(name);
        if (have === undefined) {
            have = new Set();
            this.contexts.set(name, have);
        }
        if (!have.has(context)) {
            have.add(context);
            this.todo.push(name);
            if (this.reachedByRoots !== null) {
                const added = this.keptContexts.get(name) ?? new Set<Context>();
                added.add(context);
                this.keptContexts.set(name, added);
            }
        }
        return true;
    }

    // -- one statement --

    command(toks: Tok[], contexts: ReadonlySet<Context>, discover: boolean): Tok[] | null {
        // The statement's tokens (no line end) as THUG2 tokens, or null to leave it out (noted). `discover`: also
        // queue the scripts it needs.
        toks = withoutFileExtensions(toks, (what) => this.note(what));
        // (round EMPTYPARAMS) A `=` where a value should be (`max = emitscript = ...`: THPS4's emitter scripts with their
        // fields left empty): the source game's parser never gets past it and the command is never called - THPS4's
        // 0x0040F3B0 / 0x0040E940, as THUG2's 0x00470F30 / 0x00470130 (qb_arguments.ts). Written as the source runs it:
        // the command doesn't run.
        if (strandedEquals(toks.map((t) => t.t)).length) {
            this.note('left out: a "=" where a value should be (the source game\'s parser never gets past it)');
            return null;
        }
        const first = toks[0]!;
        // (`<name> = value`: its value's globals read - assignedGlobals)
        if (first.t === 0x2d && toks.length > 3 && toks[1]!.t === 0x16 && toks[2]!.t === 0x07)
            this.assignedGlobals(toks.slice(3));
        if (first.t === 0x2d && this.objects.size && toks.length > 3 && toks[1]!.t === 0x16 && toks[2]!.t === 0x42) {
            // (<param>:command - an object the script was handed: of any kind (HANDED_OBJECTS), run while it's alive)
            if (toks[3]!.t !== 0x16) {
                this.note("object call form");
                return null;
            }
            if (this.skaterIds.has(toks[1]!.name()!)) {
                // (a local holding the skater's id - GetSkaterId's ObjId, or a copy of it: skaterIdLocals - checked as
                // the skater's member and run unguarded, as `Skater:command`: the skater is always there. THPS4's
                // goal_got_trigger `if <skaterId>:OnGround` - a goal ped's "talk" dialog; THUG2's own goal_utilities
                // does the same with its skaterId)
                const kept = this.command(toks.slice(3), new Set([SKATER]), discover);
                return kept === null ? null : [...toks.slice(0, 3), ...kept];
            }
            const kept = this.command(toks.slice(3), HANDED_OBJECTS, discover);
            if (kept === null) return null;
            this.guard = toks.slice(0, 2);
            this.guardById = true;
            return [...toks.slice(0, 3), ...kept];
        }
        if (toks.length > 1 && toks[1]!.t === 0x42) {
            if (!this.objectCalls) {
                // (`object:member ...` - THAW's, THPS3's: THUG2 runs the rest on the first skater when the object isn't
                // there, and crashes on a member the object hasn't)
                this.note("object member call");
                return null;
            }
            if (toks.length > 2 && this.objectStates) return this.onObject(toks, contexts, discover);
        }
        if (first.t !== 0x16) return toks;
        if (first.name() === checksum(DROPPED)) {
            this.note("left out by the converter's edit");
            return null;
        }
        // (round PLATFORMTESTS) the command the checks below take: the source's, or what a platform test (D-157) or
        // sourceStates (D-158) made of it - not another rewrite's (theirs are the converters' own calls, kept as checked
        // under the source's name)
        let head = first.name()!;
        const rewrite = this.rewrites.get(first.name()!);
        if (this.platformCommands.has(head) && rewrite !== undefined) {
            toks = rewrite(toks)!;
            head = toks[0]!.name()!;
        } else if (rewrite !== undefined) {
            const rewritten = rewrite(toks);
            if (rewritten === null) {
                this.note(`left out (rewrite): ${this.text(first.name()!)}`);
                return null;
            }
            toks = rewritten;
        }
        // (round FREEANIMS2, D-118: the states the statement sends the skater to, the source's own where they differ)
        const stated = this.sourceStates(toks, this.translating !== null && this.skaterStates.has(this.translating));
        if (stated[0] !== toks[0] && stated[0]!.t === 0x16) head = stated[0]!.name()!;
        toks = stated;
        if (toks[0]!.t === 0x16 && toks[0]!.name() === TRIGGER_TYPE) {
            // (every game's TriggerType made THUG2's array - THUG2's reads through a null without one)
            const made = triggerType(toks, this.railTriggers);
            if (typeof made === "string") {
                this.note(made);
                return null;
            }
            toks = made;
        }
        if (this.full && toks.length > 2 && toks[1]!.t === 0x07) {
            this.assignedGlobals(toks.slice(2));
            // `name = value` (a parameter set): a script as the value brought along (run as the caller's: goto <it>)
            for (const value of toks.slice(2)) {
                if (value.t === 0x16 && this.isThps3Script(value.name()!)) {
                    const ok = discover
                        ? [...contexts].every((c) => this.require(value.name()!, c))
                        : this.scriptAvailable(value.name()!);
                    if (!ok) {
                        this.note(`script not available: ${this.text(value.name()!)}`);
                        return null;
                    }
                }
            }
            return toks.map((_t, k) => this.renamedTok(toks, k));
        }
        const name = head;
        const text = this.text(name).toLowerCase();
        if (toks.length > 1 && toks[1]!.t === 0x07) {
            // (`name = value`: sets a parameter of the running script; with `full` handled above)
            this.assignedGlobals(toks.slice(2));
            return toks;
        }
        if (
            this.isLeftOut(text) &&
            !skaterStart(text, toks, (n) => this.text(n)) &&
            !this.skaterAnimation(text, toks, contexts)
        ) {
            this.note(`left out: ${this.text(name)}`);
            return null;
        }
        if (
            ON_RUNNING_SKATER.has(name) &&
            ![...contexts].every((c) => c === SKATER) &&
            !argsOf(toks.slice(1)).some(([k]) => k === checksum("skater"))
        ) {
            this.note(`run by an object that isn't the skater: ${this.text(name)}`);
            return null;
        }
        if (toks.length > 2 && toks[1]!.t === 0x42) return this.objectCall(toks, discover);
        if (this.animCheck) toks = this.checkedAnims(toks);
        const args = argsOf(toks.slice(1));
        if ((text === "invisible" || text === "kill") && this.hidesShown(args)) return null;
        // node / object names the level hasn't
        for (const [key, value] of args) {
            if (
                key !== null &&
                NODE_KEYS.has(this.text(key).toLowerCase()) &&
                value.t === 0x16 &&
                this.allNodeNames.has(value.name()!) &&
                !this.nodeNames.has(value.name()!)
            ) {
                this.note(`node not converted: ${this.text(value.name()!)}`);
                return null;
            }
        }
        if (this.full) {
            // (any parameter: THPS4's scripts pass node names on - SF2_CheckThenCreateCar carname=X does
            // `IsAlive name=<carname>`, which reads through a null for a node the array hasn't; and global
            // structures of them - CJR_SF2_Fisherman_Box_Hit Fisherman03Params)
            for (const [key, value] of args) {
                if (value.t !== 0x16) continue;
                let found = [value.name()!];
                const global = this.globals.get(value.name()!);
                if (key === null && global instanceof qb.Struct) {
                    found = global.entries.filter(([, v]) => v instanceof qb.Name).map(([, v]) => (v as qb.Name).value);
                }
                const missing = found.filter((n) => this.allNodeNames.has(n) && !this.nodeNames.has(n));
                // (round GOALSWEEP: only a command of the engine's is left out for it. A script is called as the source
                // calls it: it may never use the name - Hollywood's Hof_Collect_Got flag=got_1 spew=TRG_Spew_01 counts a
                // hydrant and reads only the flag, and the goal's five calls were left out with it, so it could never be
                // done -, and what it does with the name is checked in its own statements)
                if (missing.length && !this.where.has(name) && !this.thug2.scripts.has(name)) {
                    this.note(`node not converted (passed on): ${this.text(missing[0]!)}`);
                    return null;
                }
            }
        }
        // scripts passed as values
        // (not a parameter's name: `<ID>` is the `<` token and then the name, an unnamed value of argsOf's - round T1STORY:
        // `RunScriptOnObject ID=<ID> goal_counter_init_object2` took ID for the script and the statement was left out)
        const firstUnnamed = args.find(([k], i) => k === null && args[i - 1]?.[1].t !== 0x2d)?.[1];
        // (round PORTGAP) the unnamed name the command runs as its script, where it is one of SCRIPT_COMMANDS'
        // (scriptArgument: the first unnamed name not one of its flags)
        // (a parameter handed as the script - `SpawnScript <scr> ...` - stays the script: no name after it is)
        const paramScript = firstUnnamed !== undefined && firstUnnamed.t === 0x2d;
        const scriptAt =
            SCRIPT_COMMANDS.has(text) && !paramScript
                ? scriptArgument(
                      text,
                      args.length,
                      (i) => args[i]![0] === null && args[i - 1]?.[1].t !== 0x2d,
                      (i) => (args[i]![1].t === 0x16 ? args[i]![1].name()! : null),
                  )
                : -1;
        const scriptValue = scriptAt >= 0 ? args[scriptAt]![1] : undefined;
        const nestedValues = nestedTokens(toks);
        const handlers = eventHandlerScripts(toks, (n) => this.text(n));
        for (const [key, value] of args) {
            if (value.t !== 0x16) continue;
            const keyText = key !== null ? this.text(key).toLowerCase() : null;
            let runner = keyText ? (SCRIPT_KEYS.get(keyText) ?? null) : null;
            // (round GOTDECK2) a script key inside a structure or array the statement passes (`{id=X scr=Y}` of a goal's
            // list) is data handed on: whoever the list is given to runs it - not the caller. THUG1's collect goals'
            // goal_collect_objects scr= handlers run as each object's exception (set_goal_collect_exception); taken as
            // run by the goals script (no object), their last statement `Die` was left out and the collected objects
            // stayed: Help Eric's first part fired its handler every frame the skater stood under it, raising the next
            // part 500 more each time. The runner of such a value isn't known: one of the level's objects (as
            // stateIndices, which never counts a nested key as the caller's state).
            if (runner === "same" && nestedValues.has(value)) runner = ANY_OBJECT;
            // (round UNDEFHEADS) an event handler's script, run by the screen element - eventHandlerScripts
            if (handlers.has(value)) runner = ANY_OBJECT;
            if (key === null && SCRIPT_COMMANDS.has(text) && value === scriptValue) runner = SCRIPT_COMMANDS.get(text)!;
            // (round FREEANIMS2: GotoRandomScript's list - every name of it a script it may go to, run as the caller's;
            // before, only its first unnamed value counted, the list's opening bracket, and the scripts of the list
            // were neither checked nor brought: THPS4's DoingTrickBail chose among bails the port hadn't)
            const listing = STATE_COMMANDS.get(name);
            if (key === null && listing !== undefined && RANDOM_LISTS.has(listing))
                runner = SCRIPT_COMMANDS.get(listing)!;
            if (runner === null) {
                // (round T3ANIMALS) a value under an animation key is an animation, never a script: THPS3's
                // `Obj_CycleAnim Anim=StandIdle` names the skater set's clip, which mainmenu.qb also has a script of -
                // the statement was left out as a script value not brought (62 statements in THPS3's scripts: its pros'
                // idles, the skate shop rasta's; THPS4's bail definitions' AnimFall2=HeadFirstSplat...)
                if (
                    key !== null &&
                    !this.animationKeys().has(key) &&
                    key !== ASSET_KEY_VALUE &&
                    this.where.has(value.name()!) &&
                    !this.scriptAvailable(value.name()!)
                ) {
                    this.note(`script value not available: ${this.text(value.name()!)}`);
                    return null;
                }
                continue;
            }
            if (this.definedNowhere(value.name()!)) {
                // (round NODROP: a script neither game defines - THPS4's Sch_Float_FrontToBack1 `EndGap ...
                // trickscript=Sch_Float_FrontToBack`, Alc_Goal_Race3_Deactivate's `SpawnScript
                // Alc_Goal_Race3_DeactivateSpawn`: the source game ran the statement and its script lookup found nothing,
                // so nothing of it ran; THUG2's does the same - QbScript::bind_script 0x00474540 stops a script whose
                // name has no code. The statement is kept as it is)
                continue;
            }
            if (text === "makeskatergoto" && this.thug2.scripts.has(value.name()!)) {
                // (a state THUG2's skater has: its own, run as THUG2 runs it - skaterGotoRewrite)
                continue;
            }
            if (text === "makeskatergoto" && this.isThps3Script(value.name()!) && this.inSkaterFile(value.name()!)) {
                // (round PUSHPED, D-108: a state of the source game's skater files THUG2's skater lacks - the career's
                // skater layer's, by name, or brought along as the skater's state: skaterGotoRewrite's comment)
                if (this.skaterLayer) continue;
                this.skaterStates.add(value.name()!);
            } else if (
                text === "spawnskaterscript" &&
                runner === SKATER &&
                this.isThps3Script(value.name()!) &&
                this.inSkaterFile(value.name()!)
            ) {
                // (round T3TUT3) a script of the source game's skater files THUG2 hasn't, spawned on the skater (THPS3's
                // tutorials: `SpawnSkaterScript Remap_Trickslot Params={...}`, protricks.qb; its peds' CheckFor_PedProps:
                // `SpawnSkaterScript PedProps`, skater_misc.qb) is the skater's as MakeSkaterGoto's states are: the
                // career's skater layer's, by name, or brought along - run by the skater, as the source's ran it.
                // Before, the statement was left out ("script not available").
                if (this.skaterLayer) continue;
                this.skaterStates.add(value.name()!);
            } else if (
                text === "makeskatergoto" &&
                this.isThps3Script(value.name()!) &&
                this.translatable(this.where.get(value.name()!)!.label)
            ) {
                // (round T3TUT) a state of a file the translation brings (THPS3's tutorials.qb: SkaterWaitingForTurorial,
                // StartSkatingTutorial, EndOfTutorial - the skater held while the chapter list is up and sent on by a
                // chapter's start) is the skater's own state as well: run by the skater as its script, it does to the
                // skater what LEFT_OUT keeps level scripts from doing (isLeftOut) - its pad, camera, friction and
                // animations, as THPS3's skater runs it. Before, those statements were left out and the held skater
                // rolled on under the menu.
                this.skaterStates.add(value.name()!);
            }
            if (this.thug2.scripts.has(value.name()!) && this.isLeftOut(this.text(value.name()!).toLowerCase())) {
                // (a THUG2 script left out as a command is left out as a script to run too - THPS4's
                // maybe_auto_load_from_memory_card handed out as an exception script)
                this.note(`left out: ${this.text(value.name()!)}`);
                return null;
            }
            const v = value.name()!;
            const ok = [...contexts].map((context) => {
                const runs = runner === "same" ? context : runner;
                return discover
                    ? this.require(v, runs)
                    : this.scriptAvailable(v) && (!this.thug2.scripts.has(v) || this.thug2ScriptOk(v, [runs]));
            });
            if (ok.length && !ok.includes(true)) {
                this.note(`script not available: ${this.text(v)}`);
                return null;
            }
        }
        // the command itself
        if (this.isSkaterCall(name, contexts)) {
            // (a script of the source game's skater files its level's scripts run on the skater - the Zoo's loop,
            // TwoWayLoopCheck: the career's skater layer has it, by name; elsewhere it is brought as the states are)
            if (!this.skaterLayer) {
                this.skaterStates.add(name);
                if (discover) for (const context of contexts) this.require(name, context);
            }
        } else if (this.isThps3Script(name)) {
            if (this.menus.has(name)) {
                this.note(`a menu of the source game's, a career's only (D-197): ${this.text(name)}`);
                return null;
            }
            if (!this.canBring(name)) {
                this.note(`THPS3 script not brought: ${this.text(name)} (${this.where.get(name)!.label})`);
                return null;
            }
            if (discover) for (const context of contexts) this.require(name, context);
        } else if (this.thug2.cfuncs.has(name) || this.provided.has(name)) {
            // (THUG2's C function, or a script the level's .qb has)
        } else if (this.thug2.scripts.has(name)) {
            // (the parameters passed: its keys and flags; <...> passes the caller's own - not known here)
            this.callArgs = toks.some((t) => t.t === 0x2c)
                ? null
                : // (round PORTGAP 3: a key passes its parameter whatever its value - `objID=<proximtriggerid>` too)
                  args.flatMap(([k, v]) => (k !== null && k !== undefined ? [k] : v.t === 0x16 ? [v.name()!] : []));
            const ok = this.thug2ScriptOk(name, contexts);
            if (!ok && this.sourceAddressesSkater(name) && this.thug2ScriptOk(name, [SKATER])) {
                // (round T1BRING2) THUG2's script is the skater's own commands (SkaterAvoidGoalPed's Rotate / SetSpeed,
                // GetSkaterState's GetTags) and the source's definition of the same name addresses the skater explicitly
                // (`Skater:Rotate ...`): the source's call ran for the skater from any runner. As THUG2's own goal scripts
                // call them (`<skaterId>:SkaterAvoidGoalPed`): run by the skater.
                this.callArgs = null;
                return [nameTok(checksum("Skater"), first.i), new Tok(0x42, Buffer.alloc(0), first.i), ...toks];
            }
            this.callArgs = null;
            if (!ok) {
                this.note(`THUG2 script needing components the runner hasn't: ${this.text(name)}`);
                return null;
            }
        } else if (this.thug2.members.has(name)) {
            // (a table member: its component; one by name: any of the components that take it)
            const who = this.thug2.members.get(name)!;
            if (!anyRunner(contexts, (c) => who.some((w) => this.safeOf(c).has(w)) || this.byNameOf(c).has(text))) {
                this.note(`member of ${who.length ? who.join("/") : "no converted object"}: ${this.text(name)}`);
                return null;
            }
        } else if (anyRunner(contexts, (c) => this.byNameOf(c).has(text))) {
            // (run by the object itself by name)
        } else if (GAME_SCRIPTS.known && GAME_SCRIPTS.names.has(name)) {
            // (round PORTGAP) a script the source game defines in a file the translator wasn't given: the converter's
            // sources miss a file (THAW's script port read four of its game's files, THP8's / THPG's none). Not a THUG2
            // gap - counted apart (the drop audit's "source script not read"), so a converter's run shows it.
            this.note(`source script not read: ${this.text(name)}`);
            return null;
        } else {
            this.note(`not in THUG2: ${this.text(name)}`);
            return null;
        }
        this.argumentGlobals(args);
        if (discover) {
            for (const [, v] of args)
                if (v.t === 0x16 && this.allNodeNames.has(v.name()!)) this.referenced.add(v.name()!);
        }
        if (discover && text === "create") {
            for (const [k, v] of args) if (k === checksum("name") && v.t === 0x16) this.created.add(v.name()!);
            for (const [k, v] of args) {
                if (k === checksum("prefix") && (v.t === 0x1b || v.t === 0x1c)) {
                    this.createdPrefixes.add(decodeLatin1(qb.rstripNul(v.p)).toLowerCase());
                }
            }
        }
        // names THUG2 calls otherwise
        const out = toks.map((_tok, k) => this.renamedTok(toks, k));
        if (this.inheritParams && toks.length === 1 && this.isThps3Script(name))
            out.push(new Tok(0x2c, Buffer.alloc(0), first.i));
        return out;
    }

    onObject(toks: Tok[], contexts: ReadonlySet<Context>, discover: boolean): Tok[] | null {
        // `object:command args` (THPS4): the command checked as run by that object - one of `objects`, there at the
        // start or made by a kept Create (THUG2 runs a missing object's command on object 0, the skater: a member
        // function it hasn't crashes).
        void contexts;
        const target = toks[0]!.name();
        const found = target !== null ? this.objects.get(target) : undefined;
        if (found === undefined && target !== null && !this.allNodeNames.has(target))
            return this.runtimeObject(toks, discover);
        if (found === undefined) {
            this.note(`object not converted: ${target !== null ? this.text(target) : "<param>"}`);
            return null;
        }
        if (!Array.isArray(found)) throw new TypeError("objects: give [context, created at start] for every object");
        const [context, atStart] = found;
        const head = toks[2]!.t === 0x16 ? toks[2]!.name()! : null;
        if (
            head !== null &&
            context === SKATER &&
            contexts.size === 1 &&
            contexts.has(SKATER) &&
            this.thug2.cfuncs.has(head) &&
            !this.thug2.members.has(head) &&
            !this.thug2.scripts.has(head)
        ) {
            // (round TPCALLEES) the skater's own command, run by the skater on itself, that THUG2 has as a C function: the
            // statement without its `Skater:`. THUG2 runs a C function on an object not at all (run_command_on,
            // src/script_qb/cscript_exec.cpp: "C functions included: not run on an object") - its C function acts on the
            // running script's object, the same skater. THPS4's SkateshopGO, spawned on the skater (`skater:Obj_SpawnScript
            // SkateshopGO`), runs `Skater:PlaySkaterStream type="SSGo"`: a member of THPS4's skater (THPS4.exe
            // 0x004D5184), the voice of the skater it runs on; THUG2's PlaySkaterStream (0x005B4AF0) plays the running
            // script's skater's voice.
            return this.command(toks.slice(2), contexts, discover);
        }
        if (!discover && !atStart && !this.created.has(target!) && !this.createdByPrefix(target!)) {
            // (round NODROP) Nothing here creates the object: the source game ran such a statement on the script's own
            // object (THPS4's statement executor 0x00411CE0: the `name:` lookup 0x00425BF0 found nothing - the
            // script's object, +0x3DC, instead; none: false) - so does THUG2 for the statement without its `name:`.
            // (THUG2 itself would run it on object 0, the skater: execute_command, cscript_exec.cpp.)
            this.objectNotMade();
            return this.command(toks.slice(2), contexts, discover);
        }
        // (round PROGOALS: the object it runs on, for the rewrites - onTarget)
        const outer = this.onTarget;
        this.onTarget = target;
        let rest: Tok[] | null;
        try {
            rest = this.command(toks.slice(2), new Set([context]), discover);
        } finally {
            this.onTarget = outer;
        }
        return rest === null ? null : [...toks.slice(0, 2), ...rest];
    }

    // (round GOALSWEEP) A statement of the script being translated lost its `name:`, nothing here making the object: true
    // of this translation's world only. A converter that translates scripts again for a world with more objects in it (a
    // career) records the script.
    protected objectNotMade(): void {}

    // (round PROGOALS) Whether a kept `Create prefix=` makes the node (its name starts with one of the prefixes - any case,
    // as the game's prefix lookup): as much created as one a kept `Create name=` makes. THPS4's Kona pro challenge's
    // `Create prefix="TRG_BMX_"` makes its BMX rider and bike, whose `TRG_BMX_Rider:Obj_PlayAnim ...` were left out.
    createdByPrefix(target: number): boolean {
        const text = this.text(target).toLowerCase();
        for (const prefix of this.createdPrefixes) if (prefix && text.startsWith(prefix)) return true;
        return false;
    }

    runtimeObject(toks: Tok[], discover: boolean): Tok[] | null {
        // `id:command` on an id that is no node of the level: an object made at run time under an id of its own - a
        // screen element (THPS4's goal_got_trigger `root_window:GetTags`, as THUG2's own goal_utilities does), a
        // panel. What it is isn't known here: only the members every object has (ANY_OBJECT: CObject's), and run only
        // while it is there (`ObjectExists id=` - the tracker's lookup the call itself makes; THUG2 runs a missing
        // object's command on the skater). As a condition: false (the guard).
        if (toks[2]!.t !== 0x16) {
            this.note("object call form");
            return null;
        }
        // (round T1BRING2: an id a source script's CreateCompositeObject makes is an object of the components its statement
        // gave it - PlayerVehicle's vehicle, GoalEditor's goaleditor; any other id, any object)
        const context = this.runtimeObjects.get(toks[0]!.name()!) ?? ANY_OBJECT;
        const kept = this.command(toks.slice(2), new Set([context]), discover);
        if (kept === null) return null;
        this.guard = toks.slice(0, 1);
        this.guardById = true;
        return [...toks.slice(0, 2), ...kept];
    }

    // (round TWIN7, D-50) Whether a `key=<global>` animation parameter naming one of the source game's own lists (its
    // value a global THUG2 hasn't) is kept as it is: a port that knows who runs the statement and what each can play
    // (THUG1's: its own people's animations) says yes when every one of them plays every animation the list names -
    // the level then loads them. Here: no port knows, so the parameter goes (THUG2's scripts use their default).
    animListKept(_key: number, _list: number): boolean {
        return false;
    }

    checkedAnims(toks: Tok[]): Tok[] {
        // (animCheck) the statement without its key=<the other game's anim list> parameters, or none when it names
        // an animation THUG2 doesn't load.
        const out = toks.slice(0, 1);
        let k = 1;
        while (k < toks.length) {
            const t = toks[k]!;
            if (
                t.t === 0x16 &&
                k + 2 < toks.length &&
                toks[k + 1]!.t === 0x07 &&
                toks[k + 2]!.t === 0x16 &&
                this.text(t.name()!).toLowerCase().includes("anim")
            ) {
                const v = toks[k + 2]!.name()!;
                // (a single animation: dropped too, even one THUG2 has - it may be in a set the level doesn't load,
                // e.g. THPS6_human_unloadable, and playing an animation that isn't loaded crashes: 0x00482BA0 on a
                // null, seen with THUG1 Hawaii's peds)
                if (!this.thug2.startUpDefines(v) && !this.where.has(v)) {
                    // (round TWIN7, D-50: a list of the source game's own, kept - and brought, argumentGlobals - where
                    // the port knows every object running the statement plays each animation it names: animListKept)
                    if (this.globals.has(v) && this.animListKept(t.name()!, v)) {
                        this.note(`anim list kept: ${this.text(v)}`);
                        out.push(t, toks[k + 1]!, toks[k + 2]!);
                        k += 3;
                        continue;
                    }
                    this.note(
                        (this.globals.has(v) ? "anim list not in THUG2: " : "anim parameter dropped: ") + this.text(v),
                    );
                    k += 3;
                    continue;
                }
            }
            out.push(t);
            k += 1;
        }
        return out;
    }

    // (round LEFTOUT34B) The skater's own animation commands: kept where only the skater runs the script and every
    // animation the statement names is one THUG2 loads (an animation the skater hasn't crashes THUG2 - 0x00482BA0; one
    // passed in, `<anim>`, can't be checked and is left out). The source games' skater states (THPS3's comp sequences'
    // SkaterJudgedAnims_*, Player_1st_Idle...) cycle the skater's animations: THUG2's skater runs them on its own
    // animation component as their skater did.
    skaterAnimation(text: string, toks: readonly Tok[], contexts: ReadonlySet<Context>): boolean {
        if (!SKATER_ANIM_COMMANDS.has(text) || contexts.size === 0 || ![...contexts].every((c) => c === SKATER))
            return false;
        // (round ANIMAUDIT: a career's skater has every clip of its own game, by the game's names - the skater layer's
        // animation set. They were checked against THUG2's: the skaters of THPS3's competitions lost all they play while
        // waiting, being judged and on the podium - SitIdle, StandRaiseBoard, BoardClap)
        if (this.skaterLayer) return true;
        for (let k = 1; k < toks.length; k++) {
            const t = toks[k]!;
            if (t.t === 0x2d) return false; // (a local)
            if (t.t !== 0x16 || toks[k + 1]?.t !== 0x07 || !this.text(t.name()!).toLowerCase().includes("anim"))
                continue;
            const value = toks[k + 2];
            if (value === undefined || value.t === 0x2d) return false;
            if (value.t !== 0x16 && !RANDOMS.includes(value.t)) continue;
            // (the one value - a name or a random's choices; bare flags after it are flags: animValue)
            const named = animValue(toks, k + 2, randomChoices(toks));
            // (a parameter, or a random whose choices aren't read, can't be checked)
            if (named.params.length || !named.names.length || named.names.some((n) => !this.thug2.anims.has(n)))
                return false;
        }
        return true;
    }

    // (round T1BRING2) Whether the name token at `at` of an expression is a left-out command called there: not a
    // parameter's key (`name=`) and not a local read (`<oldskool_icon>` - THUG1's initialize_oldskool_icons names a local
    // after THUG2's OldSkool_Icon, which the condition took for the call: the icons were never killed once unlocked).
    // (round DROPROWS) Nor a parameter's value (`id=goal_cam_end`): data handed to the command, never called - THUG1's
    // `if NOT ScreenElementExists id=goal_cam_end` was decided false for the id's goal_ prefix, so Russia's pro-score
    // goal never showed "You are off-camera!".
    callsLeftOut(content: readonly Tok[], at: number): boolean {
        const t = content[at]!;
        return (
            t.t === 0x16 &&
            content[at - 1]?.t !== 0x2d &&
            content[at - 1]?.t !== 0x07 &&
            content[at + 1]?.t !== 0x07 &&
            this.isLeftOut(this.text(t.name()!).toLowerCase())
        );
    }

    isLeftOut(text: string): boolean {
        if (this.keptIn.has(text)) return false;
        // (round PUSHPED, D-108: a source game's skater state brought along - skaterStates - is the skater's own script:
        // what LEFT_OUT keeps level scripts from doing to the skater it does to itself, as the career's skater layer
        // keeps every such command THUG2 has - thug2-content-pipeline career_tricks.ts)
        if (this.translating !== null && this.skaterStates.has(this.translating)) {
            const k = checksum(text);
            if (this.thug2.cfuncs.has(k) || this.thug2.members.has(k) || this.thug2.scripts.has(k)) return false;
        }
        if (this.translating !== null && this.ownKills.has(this.translating) && KILL_COMMANDS_KEPT.has(text))
            return false;
        return (
            LEFT_OUT.has(text) ||
            this.extraLeftOut.has(text) ||
            (this.leftOutPrefixes.length > 0 && this.leftOutPrefixes.some((p) => text.startsWith(p)))
        );
    }

    objectCall(toks: Tok[], discover: boolean): Tok[] | null {
        // `object:command args` - on the skater (checked as run by the skater), or on one of the level's objects
        // (`objects`: checked as run by it; the statement is then run only while the object is alive - for a missing
        // object THUG2 runs the rest of the statement on object 0, the skater: this.guard asks for the IsAlive).
        const obj = toks[0]!.name()!;
        let context: Context;
        if (this.skaters.has(obj)) {
            context = SKATER;
        } else if (this.objects.has(obj)) {
            context = this.objects.get(obj) as Context;
        } else if (!this.allNodeNames.has(obj)) {
            return this.runtimeObject(toks, discover);
        } else {
            if (!this.nodeNames.has(obj)) this.note(`node not converted: ${this.text(obj)}`);
            else this.note(`object call on: ${this.text(obj)}`);
            return null;
        }
        if (toks[2]!.t !== 0x16) {
            this.note("object call form");
            return null;
        }
        // (round T1BRING2: the object of the call, as onObject has it - a rewrite or a converter's rule about the statement
        // looks at that object, not at the script's runners: THUG1's `TRG_G_Collect4_Pro:Obj_PlayAnim anim=Ped_M_Idle1`
        // in a script no object runs)
        const outer = this.onTarget;
        if (!this.skaters.has(obj)) this.onTarget = obj;
        let kept: Tok[] | null;
        try {
            kept = this.command(toks.slice(2), new Set([context]), discover);
        } finally {
            this.onTarget = outer;
        }
        if (kept === null) return null;
        this.guard = this.skaters.has(obj) ? null : toks.slice(0, 1);
        return [...toks.slice(0, 2), ...kept];
    }

    hidesShown(args: readonly Arg[]): boolean {
        // An Invisible / Kill whose prefix= covers sectors that must stay drawn (shownPrefixes), or names a part of
        // them (`prefix=SkWare_Light`, `prefix=SkWare_Light_Wall` or `prefix=SkWare`). name= of one sector is kept (a
        // glass pane's Kill before its Shatter).
        if (!this.shownPrefixes.length) return false;
        for (const [key, value] of args) {
            if (key === null || this.text(key).toLowerCase() !== "prefix") continue;
            if (value.t !== 0x1b && value.t !== 0x1c) continue;
            const prefix = decodeLatin1(qb.rstripNul(value.p)).toLowerCase();
            const shown = this.shownPrefixes.find((p) => p.startsWith(prefix) || prefix.startsWith(p));
            if (shown !== undefined) {
                this.note(`hides sectors kept shown: ${shown}`);
                return true;
            }
        }
        return false;
    }

    // (round PLATFORMTESTS, D-157) A statement calling one of the source's platform tests that THUG2 answers otherwise:
    // the source's answer in its place - a test as `IsTrue 1` / `IsTrue 0` (its arguments, none in the games' scripts,
    // dropped), GetPlatform as `AddParams platform=<name>`.
    private platformStatements(answers: PlatformAnswers): Map<number, (toks: Tok[]) => Tok[] | null> {
        const out = new Map<number, (toks: Tok[]) => Tok[] | null>();
        for (const [command, answer] of platformRewrites(answers)) {
            this.platformCommands.add(command);
            if (typeof answer === "boolean") {
                const isTrue = checksum("IsTrue");
                this.names.set(isTrue, "IsTrue");
                out.set(command, (toks) => [
                    nameTok(isTrue, toks[0]!.i),
                    new Tok(0x17, pack("<i", answer ? 1 : 0), toks[0]!.i),
                ]);
            } else {
                const add = checksum("AddParams");
                const key = checksum("platform");
                const value = checksum(answer.platform);
                this.names.set(add, "AddParams");
                this.names.set(key, "platform");
                this.names.set(value, answer.platform);
                out.set(command, (toks) => {
                    const i = toks[0]!.i;
                    return [nameTok(add, i), nameTok(key, i), new Tok(0x07, Buffer.alloc(0), i), nameTok(value, i)];
                });
            }
        }
        return out;
    }

    // (round T3TUT4) A condition whose test is a source engine's negation of THUG2's (NEGATED_TESTS) as `not <THUG2's
    // test>` - its arguments kept; a test THUG2 has itself is left as it is.
    private negatedTests(content: Tok[]): Tok[] {
        let k = 0;
        while (k < content.length && content[k]!.t === 0x39) k += 1;
        const head = content[k];
        if (head?.t !== 0x16 || content[k + 1]?.t === 0x42) return content;
        const name = head.name()!;
        const text = Object.keys(NEGATED_TESTS).find((n) => checksum(n) === name);
        if (text === undefined) return content;
        if (this.thug2.cfuncs.has(name) || this.thug2.members.has(name) || this.thug2.scripts.has(name)) return content;
        const to = NEGATED_TESTS[text]!;
        this.names.set(checksum(to), to);
        // (the negations before it and its own as one: `not <test>` or the test alone)
        const not = k % 2 === 0 ? [new Tok(0x39, Buffer.alloc(0), head.i)] : [];
        return [...not, nameTok(checksum(to), head.i), ...content.slice(k + 1)];
    }

    // (round DROPROWS) `if NOT <command>` decided false because the command is left out (left_out_tests.ts): noted, and
    // recorded by the final translation for the audit
    private leftOutTest(command: number, discover: boolean): void {
        const reason = this.lastNote;
        this.note(`negated test of something left out: ${this.text(command)}`);
        if (!discover && this.translating !== null)
            this.negatedLeftOut.push({
                script: this.text(this.translating),
                command: this.text(command),
                ...(reason === null ? {} : { reason }),
            });
    }

    // (round DROPROWS) A condition whose test is one of the engine's build conditions THUG2 hasn't (RETAIL_PATH: THPS4's
    // IsDemo) as the retail PC build answers it - the converter's decided marker (ALWAYS / NEVER), its negations kept.
    // Left out, `if NOT IsDemo` was decided false: THPS4's level select, reset_career, its save's Load and the start-up's
    // flags under it never ran.
    private retailTests(content: Tok[]): Tok[] {
        let k = 0;
        while (k < content.length && content[k]!.t === 0x39) k += 1;
        const head = content[k];
        if (head?.t !== 0x16 || content[k + 1]?.t === 0x42) return content;
        const name = head.name()!;
        const holds = RETAIL_PATH.get(name);
        if (holds === undefined) return content;
        if (this.thug2.cfuncs.has(name) || this.thug2.members.has(name) || this.thug2.scripts.has(name)) return content;
        const marker = holds ? ALWAYS : NEVER;
        this.names.set(checksum(marker), marker);
        return [...content.slice(0, k), nameTok(checksum(marker), head.i), ...content.slice(k + 1)];
    }

    protected never(i: number): Tok[] {
        return [nameTok(checksum("GotParam"), i), nameTok(checksum(NEVER), i)];
    }

    // (round PORTGAP) A condition's calls inside its expression (the name heading a parenthesised expression or one of
    // its `and` / `or` operands, as the pipeline's undefined_heads.ts finds them) of a name nothing defines for THUG2 -
    // not THUG2's command, member, script or global, not a script of the source's: THUG2's evaluator pushes such a name as
    // itself (the decomp's token_reader.cpp push_name), a name's value, and the test was true whatever the source's
    // command answered (THP8's Nail_EvaluateGoal2 always gave the SICK grade). Each is answered as a statement of it is:
    // a platform test by the source's PC answer (TranslatorOptions.platform), anything else false - left out, "not in
    // THUG2", counted, and negated it is a negated left-out test - written as `(IsTrue 0|1)`.
    missingCalls(content: Tok[], discover: boolean): Tok[] {
        const starts = new Set([0x0e, 0x32, 0x33]); // ( or and
        const operators = new Set([0x05, 0x07, 0x08, 0x0a, 0x0b, 0x0c, 0x0d, 0x12, 0x13, 0x14, 0x15, 0x42]);
        const numbers = new Set([0x17, 0x18, 0x1a]);
        const out: Tok[] = [];
        let depth = 0;
        for (let k = 0; k < content.length; k++) {
            const t = content[k]!;
            out.push(t);
            if (t.t === 0x0e) depth += 1;
            else if (t.t === 0x0f) depth = Math.max(0, depth - 1);
            if (depth === 0 || t.t !== 0x16) continue;
            let j = k - 1;
            let negated = false;
            while (content[j]?.t === 0x39) {
                negated = !negated;
                j -= 1;
            }
            const start = content[j]?.t ?? -1;
            if (!starts.has(start)) continue;
            const next = content[k + 1]?.t ?? -1;
            if (operators.has(next) || numbers.has(next)) continue;
            if (next === 0x0f || next === 0x32 || next === 0x33) {
                // (alone: a value unless the parentheses stand as a test of their own)
                if (next !== 0x0f || start !== 0x0e || j !== k - 1) continue;
                const before = content[j - 1]?.t ?? -1;
                const after = content[k + 2]?.t ?? -1;
                if (operators.has(before) || operators.has(after) || numbers.has(after) || before === 0x0e) continue;
            }
            const name = t.name()!;
            if (
                this.thug2.cfuncs.has(name) ||
                this.thug2.members.has(name) ||
                this.thug2.scripts.has(name) ||
                this.thug2.globals.has(name) ||
                this.thug2.startUpDefines(name) ||
                this.where.has(name) ||
                this.globals.has(name) ||
                this.provided.has(name) ||
                (GAME_SCRIPTS.known && GAME_SCRIPTS.names.has(name))
            )
                continue;
            // (the call's arguments: up to its operand's end - the closing parenthesis or an `and` / `or` at its level)
            let end = k + 1;
            for (let level = 0; end < content.length; end++) {
                const u = content[end]!.t;
                if (level === 0 && (u === 0x0f || u === 0x32 || u === 0x33)) break;
                if (u === 0x03 || u === 0x05 || u === 0x0e) level += 1;
                else if (u === 0x04 || u === 0x06 || u === 0x0f) level -= 1;
            }
            const answer = this.platformAnswers.get(name) ?? false;
            if (!this.platformAnswers.has(name)) {
                this.note(`not in THUG2: ${this.text(name)}`);
                if (negated) this.leftOutTest(name, discover);
            }
            out.pop();
            out.push(nameTok(checksum("IsTrue"), t.i), new Tok(0x17, pack("<i", answer ? 1 : 0), t.i));
            k = end - 1;
        }
        return out;
    }

    condition(toks: readonly Tok[], contexts: ReadonlySet<Context>, discover: boolean): Tok[] {
        // An if's condition: kept, or always false (`not <condition>`, 0x39, too).
        let content = this.retailTests(this.negatedTests(toks.filter((t) => !EOL.includes(t.t))));
        this.lastNote = null;
        // (round T1BRING) The source's globals THUG2 hasn't that the condition's expression reads - `if (TOD_ENABLED)`,
        // `if (Fog_on)`: used globals too (assignedGlobals' rule), declared by globalsNs. Read only there they were never
        // declared and the condition was false - THUG1's script_change_tod never set the scene's colour, fog or weather.
        this.assignedGlobals(content);
        let k = 0;
        let negate = false;
        while (k < content.length && content[k]!.t === 0x39) {
            negate = !negate;
            k += 1;
        }
        const decided = content[k]?.name();
        if (decided === checksum(ALWAYS) || decided === checksum(NEVER)) {
            // (a condition the converter decided - its arguments, if any, don't matter)
            const at = content[k]!.i;
            if ((decided === checksum(ALWAYS)) === negate) return this.never(at);
            return [new Tok(0x39, Buffer.alloc(0), at), ...this.never(at)];
        }
        if (content.length > 1 && content[0]!.t === 0x39 && (this.full || this.strictConditions)) {
            const kept = this.condition(content.slice(1), contexts, discover);
            const last = kept[kept.length - 1]!;
            const neverName = last.t === 0x16 && last.name() === checksum(NEVER);
            const head = content[1]!;
            if (neverName && head.t === 0x16 && head.name() !== checksum(NEVER) && head.name() !== checksum(ALWAYS))
                this.leftOutTest(head.name()!, discover);
            return neverName ? kept : [content[0]!, ...kept];
        }
        if (content.length > 1 && content[0]!.t === 0x39 && content[1]!.t === 0x16) {
            // `if NOT <command>`: the command checked as any other (left out: the condition is false)
            const kept = this.command(content.slice(1), contexts, discover);
            if (kept === null) {
                this.leftOutTest(content[1]!.name()!, discover);
                return this.never(content[0]!.i);
            }
            return [content[0]!, ...kept];
        }
        // (round PORTGAP) a command called inside the condition's expression that nothing defines for THUG2 - THP8's
        // `if (GMan_IsFlagSet goal=... flag=flag_1)`, THAW's `if ((IsXbox) or (IsPC))`, THPG's `(GMan_FlagFunc ...)`:
        // answered as the statement of it is (missingCalls)
        content = this.missingCalls(content, discover);
        if (this.strictConditions && content.some((t, j) => this.callsLeftOut(content, j))) {
            // (an expression calling something left out: GoalManager_HasWonGoal inside (... or ...))
            this.note("condition uses something left out");
            return this.never(toks.length ? toks[0]!.i : 0);
        }
        if (
            !this.proximInside &&
            content.length === 1 &&
            content[0]!.t === 0x16 &&
            this.text(content[0]!.name()!).toLowerCase() === "inside"
        ) {
            // (a THPS3 proximity node's script: `if inside` - our proximity ghost passes `inside`)
            return [nameTok(checksum("GotParam"), content[0]!.i), content[0]!];
        }
        this.guard = null;
        this.guardById = false;
        // (a member of one of the level's objects as a condition - `if <BusCreate>:Obj_FlagNotSet ...` - is asked of the
        // object as it stands: while the object isn't there the answer is false, the game's own (its interpreter tells a
        // statement on a missing object false - cscript_exec.cpp, cscript_ts.cpp). Round GOALSWEEP: they had all been made
        // false, object there or not: London's bus wallrides never counted)
        const kept = content.length ? this.command(content, contexts, discover) : null;
        this.guard = null;
        this.guardById = false;
        if (kept === null) return this.never(toks.length ? toks[0]!.i : 0);
        return kept;
    }

    // -- whole scripts --

    run(roots: Iterable<[number, Context]>, kept: Iterable<[number, Context]> = []): Map<number, Buffer> {
        // roots: (script, context) - the node scripts. Finds every script to bring along and its contexts.
        // kept: (round TRIGGERONLY) the scripts the source keeps and never runs (keptRoots) - brought after the roots'
        // scripts, never adding a context to one of those (a context more takes members off a script that runs:
        // translate keeps a member only when every context has it)
        this.todo = [];
        this.reachedByRoots = null;
        // (a run again - THUG1's, to a fixed point: the kept scripts' contexts are made again after the roots')
        for (const [name, added] of this.keptContexts) {
            const have = this.contexts.get(name);
            if (have === undefined) continue;
            for (const c of added) have.delete(c);
            if (!have.size) this.contexts.delete(name);
        }
        this.keptContexts.clear();
        this.objectScriptsOf.clear();
        const discoverAll = (): void => {
            do {
                while (this.todo.length) {
                    const name = this.todo.pop()!;
                    this.translate(name, true);
                }
                this.globalObjectScripts();
            } while (this.todo.length);
        };
        for (const [name, context] of roots) this.require(name, context);
        discoverAll();
        this.reachedByRoots = new Set(this.contexts.keys());
        for (const [name, context] of kept) if (!this.reachedByRoots.has(name)) this.require(name, context);
        discoverAll();
        this.keptOnly.clear();
        for (const name of this.contexts.keys()) if (!this.reachedByRoots.has(name)) this.keptOnly.add(name);
        this.reachedByRoots = null;
        this.leftOut = new Map();
        this.negatedLeftOut = [];
        this.usedGlobals = new Set();
        const out = new Map<number, Buffer>();
        for (const name of sortedNumbers(this.contexts.keys())) out.set(name, this.translate(name, false));
        recordDrops(this.auditPart, this.leftOut);
        // (round PORTGAP) a script whose every decided `if` has nothing in either branch (the source's then and else
        // both made only of statements left out - THPG's ScreenFlashOn: `if NOT screenFX_FXInstanceExists` choosing
        // between ScreenFX_AddFXInstance and ScreenFX_UpdateFXInstanceParams) runs the same whatever its tests would
        // answer: its tests decide nothing, and aren't listed
        const empty = new Set(
            [...out].filter(([, bytes]) => decidedIfsEmpty(bytes, checksum(NEVER))).map(([name]) => this.text(name)),
        );
        recordLeftOutTests(
            this.auditPart,
            this.negatedLeftOut.filter((t) => !empty.has(t.script)),
        );
        return out;
    }

    // (round TPCALLEES) The scripts the objects made from the used globals run: a structure of a global the brought
    // scripts read (globalsNs writes it) that an object is made from - `Class=GameObject`, its TriggerScript the object's
    // own script (THUG2's create_game_object switches the made object to it: src/engine/objects/node_objects.cpp
    // switch_to_node_script, 0x2CA8A299) - brings that script, run by the object. THPS4's specialitems_bmx.qb
    // bmx_collision_details (`TriggerScript=Bmx_Collision_Script`), which Kona's ALF_AI_BMX_Rider makes with
    // `CreateSpecialItem Params=bmx_collision_details`: the global was written, the script it names was defined nowhere.
    // Other classes' structures name no object script here. The script comes from the file that defines it, whichever
    // (a node's TriggerScript is brought so too - thps4_scripts.ts nodeScriptFiles), with that file's scripts it calls.
    private globalObjectScripts(): void {
        const cls = checksum("Class");
        const trigger = checksum("TriggerScript");
        const gameObject = checksum("GameObject");
        const visit = (v: qb.QbValue): void => {
            if (Array.isArray(v)) for (const x of v) visit(x);
            if (!(v instanceof qb.Struct)) return;
            const c = v.entries.find(([k]) => k?.value === cls)?.[1];
            const t = v.entries.find(([k]) => k?.value === trigger)?.[1];
            if (c instanceof qb.Name && c.value === gameObject && t instanceof qb.Name && this.isThps3Script(t.value)) {
                // (from the file that defines it, whichever: the structure hands the script to its object as a node's
                // TriggerScript does - THPS4's specialitems_bmx.qb, none of the files the level's scripts are brought from)
                this.objectScriptFiles.add(this.where.get(t.value)!.label);
                this.require(t.value, OBJECT);
            }
            for (const [, x] of v.entries) visit(x);
        };
        for (const g of [...this.usedGlobals]) {
            if (this.objectScriptsOf.has(g)) continue;
            this.objectScriptsOf.add(g);
            const v = this.globals.get(g);
            if (v !== undefined) visit(v);
        }
    }

    translate(name: number, discover: boolean): Buffer {
        // The script as THUG2 bytes (0x23 name ... 0x24).
        this.translating = name;
        const body = this.where.get(name)!.scripts.get(name)!;
        const own = this.contexts.get(name)!;
        // (round TWINTH29) THPS3's AttachToSkater makes the running script's object the skater until AttachToSkater End
        // (THPS3.exe 0x00425100: the script's +0x38C, which its member calls go to) - what it runs meanwhile is checked as
        // run by the skater (the engine's AttachToSkater does the same: game/skate/source_commands.cpp). Its competition
        // scripts do it around their skater commands (comp_scripts.qb Comp_Wait_RunStart_setup, judges.qb placing_screen).
        let contexts: ReadonlySet<Context> = own;
        const ATTACH = checksum("AttachToSkater");
        const items: Item[] = [];
        const stmts = statements(body);
        const skaterIds = this.objects.size ? this.skaterIdLocals(stmts) : null;
        const ifs: [number, boolean][] = [];
        const switches: Switch[] = [];
        const loops: boolean[] = []; // per open begin: whether a statement of it was left out
        // (per open begin: whether its body waits every time round - a Wait at the loop's own level, outside any if or
        // switch - and that level)
        const loopWaits: boolean[] = [];
        const loopLevels: number[] = [];
        const WAIT = checksum("Wait");
        let counter = 0;
        const tokItems = (toks: readonly Tok[]): void => {
            items.push(...Translator.tokenItems(toks));
        };
        stmts.forEach((source, n) => {
            // (round FREEANIMS, D-111: a brought skater state's clips made THUG2's skater's - in free skate only: a career's
            // skater layer plays the source game's own clips, so its states keep their names. Round GOALSWEEP: THPS4's
            // Junkyard mines and San Francisco's messenger sent the career's skater to Spasmodic with THUG2's spin bail)
            const st = this.skaterStates.has(name) && !this.skaterLayer ? this.skaterClips(source, !discover) : source;
            const content = st.filter((t) => !EOL.includes(t.t));
            const eol = st.filter((t) => EOL.includes(t.t)).slice(-1);
            const orig = st[0]!.i;
            this.skaterIds = skaterIds?.[n] ?? new Set();
            if (n === 0 || !content.length) {
                // (the default-parameters line, or an empty line; round SRCDEFS: a random in a default value re-encoded as
                // the others - THPS4's skutils ShatterAndDie's default `= Random(...)` kept the source's unweighted
                // layout, a token THUG2's reader misreads)
                // (round ENGINEPARTICLES: a default naming one of the renames' particle textures renamed - THPS4's and
                // THUG1's `script BloodOn_Down {... name = "blood_01"}` - defaultTextureTok)
                for (const [k, t] of st.entries())
                    items.push({
                        kind: RANDOMS.includes(t.t) ? "random" : "tok",
                        tok: n === 0 ? this.defaultTextureTok(st, k) : t,
                        orig: t.i,
                    });
                // (round REACH-T3GOALS2: the default parameters' globals - THPS3's `script GameStart DefaultGoalParams`,
                // the goals' default texts and cameras: undeclared, EndGame's CameraLevelEnd named nothing and its end
                // camera never played - the skater's camera below the level showed the sky)
                if (n === 0) this.argumentGlobals(argsOf(content));
                return;
            }
            const head = content[0]!;
            if (switches.length && ![0x3d, 0x3e, 0x3f].includes(head.t)) switches[switches.length - 1]!.empty = false;
            if (head.t === 0x25) {
                const cond = this.condition(content.slice(1), contexts, discover);
                counter += 1;
                ifs.push([counter, false]);
                items.push({ kind: "if", n: counter, orig });
                tokItems(cond);
            } else if (head.t === 0x26) {
                if (!ifs.length) throw new RangeError(`${this.text(name)}: else without if`);
                ifs[ifs.length - 1]![1] = true;
                items.push({ kind: "else", n: ifs[ifs.length - 1]![0], orig });
                items.push({ kind: "label", key: `else:${ifs[ifs.length - 1]![0]}`, orig });
            } else if (head.t === 0x28) {
                if (!ifs.length) throw new RangeError(`${this.text(name)}: endif without if`);
                const [number, hasElse] = ifs.pop()!;
                if (!hasElse) items.push({ kind: "label", key: `else:${number}`, orig });
                items.push({ kind: "label", key: `end:${number}`, orig });
                items.push({ kind: "tok", tok: head, orig });
            } else if ((head.t === 0x3e || head.t === 0x3f) && content.length > 1 && content[1]!.t === 0x49) {
                // (a THUG2-format case / default - THAW's: its jump already there, kept as a short jump)
                tokItems(content);
            } else if (RANDOMS.includes(head.t)) {
                items.push({ kind: "random", tok: head, orig });
                return;
            } else if (head.t === 0x2e) {
                items.push({ kind: "jump", tok: head, orig });
                return;
            } else if (head.t === 0x3c) {
                // switch <value> (THPS4's, THUG1's: no jumps - THUG2's cases jump to the next case, their bodies past
                // the endswitch: made here, as the ifs'; THAW's cases carry theirs - above)
                if (switches.length) switches[switches.length - 1]!.body += 1;
                counter += 1;
                switches.push({ id: counter, k: 0, open: null, body: 0, empty: true });
                tokItems(content);
                for (const t of eol) items.push({ kind: "tok", tok: t, orig: t.i });
                return;
            } else if (head.t === 0x3e || head.t === 0x3f || head.t === 0x3d) {
                if (!switches.length) throw new RangeError(`${this.text(name)}: case outside a switch`);
                const sw = switches[switches.length - 1]!;
                Translator.closeCase(sw, items, orig);
                if (head.t === 0x3e) {
                    sw.k += 1;
                    items.push({ kind: "case", id: sw.id, k: sw.k, orig });
                    tokItems(content.slice(1));
                    sw.open = "case";
                    sw.body = 0;
                    sw.empty = true;
                } else if (head.t === 0x3f) {
                    items.push({ kind: "default", n: sw.id, orig });
                    sw.open = "default";
                    sw.body = 0;
                } else {
                    items.push({ kind: "label", key: `end:${sw.id}`, orig });
                    items.push({ kind: "tok", tok: head, orig });
                    items.push({ kind: "label", key: `past:${sw.id}`, orig });
                    switches.pop();
                }
                for (const t of eol) items.push({ kind: "tok", tok: t, orig: t.i });
                return;
            } else if (CONTROL.includes(head.t)) {
                // (round PORTGAP) a repeat's count is an expression too (`repeat (cap_max_pieces_allowed)`, THPG's
                // crib_get_object_which_is_turned_on): the source globals it reads are used globals, declared
                if (head.t === 0x21) this.assignedGlobals(content.slice(1));
                if (head.t === 0x20) {
                    loops.push(false);
                    loopWaits.push(false);
                    loopLevels.push(ifs.length + switches.length);
                } else if (head.t === 0x21 && loops.length) {
                    const emptied = loops.pop()!;
                    const waits = loopWaits.pop()!;
                    loopLevels.pop();
                    // (round SCRIPTDIFF: not where the kept body still waits every time round - Junkyard's
                    // PC_CAS_RiccoChecker lost its particle commands, kept its `Wait 1 frames`, and was given a second)
                    if (emptied && !waits && content.length === 1) {
                        // (an endless loop that lost statements - its waits may have gone with them: THUG1's
                        // `while { random { Obj_PlayAnim ... } Obj_WaitAnimFinished }` became a loop that never yields
                        // and hung the game loading; a frame's wait keeps it from spinning)
                        tokItems([
                            nameTok(checksum("Wait"), orig),
                            new Tok(0x17, pack("<i", 1), orig),
                            nameTok(checksum("frame"), orig),
                            new Tok(0x01, Buffer.alloc(0), orig),
                        ]);
                    }
                }
                tokItems(content);
            } else {
                this.guard = null;
                this.guardById = false;
                const kept = this.command(content, contexts, discover);
                if (kept === null) {
                    loops.fill(true);
                    return;
                }
                if (content[0]?.t === 0x16 && content[0].name() === ATTACH)
                    contexts = content.some((t) => t.t === 0x16 && t.name() === checksum("End"))
                        ? own
                        : new Set([SKATER]);
                if (this.guard !== null) {
                    // (a member of one of the level's objects: only while it is alive. A node's object: `IsAlive
                    // name=<node>`. An object the script was handed (`<ObjID>:member`): `ObjectExists id=<ObjID>` -
                    // the object tracker's lookup, the one the call itself makes (THUG2's own scripts' guard).
                    // IsAlive would look the id up as a node (0x005A4EF0 -> GetNode, which asserts): THAW's
                    // `Obj_GetID` `<ObjID>:Obj_GetPosition` run by the skater hands it 0 - IsAlive crashed on the
                    // missing node (Hollywood's scaffolding / roof shatter scripts).)
                    counter += 1;
                    const number = counter;
                    items.push({ kind: "if", n: number, orig });
                    tokItems([
                        ...Translator.guardCondition(this.guard, orig, this.guardById),
                        new Tok(0x01, Buffer.alloc(0), orig),
                    ]);
                    // (round THUG1CAREER) the statement's own jumps to its end - an argument random's closing jumps,
                    // which go to the token after the statement, its line end - land on the guarded statement's line
                    // end, inside the guard (`inner`: just before the line end's index); a jump from outside to the
                    // line end still lands past the endif. Landing past it left the random's branches unjoined
                    // (THUG1's NJ_Goal_Collect5_GotDeck `<part>:Obj_Hover Amp=random(...) Freq=random(...)`: the TS
                    // translation refused the file)
                    const end = eol[0]?.i;
                    const inner = end === undefined ? orig : end - 0.5;
                    const own =
                        end === undefined
                            ? kept
                            : kept.map((t) =>
                                  t.targets?.includes(end)
                                      ? new Tok(
                                            t.t,
                                            t.p,
                                            t.i,
                                            t.targets.map((x) => (x === end ? inner : x)),
                                            t.weights,
                                            t.adjust,
                                        )
                                      : t,
                              );
                    tokItems([...own, new Tok(0x01, Buffer.alloc(0), inner)]);
                    items.push({ kind: "label", key: `else:${number}`, orig: inner });
                    items.push({ kind: "label", key: `end:${number}`, orig: inner });
                    items.push({ kind: "tok", tok: new Tok(0x28, Buffer.alloc(0), inner), orig: inner });
                    this.guard = null;
                    this.guardById = false;
                } else {
                    tokItems(kept);
                    const head = kept.find((t) => !EOL.includes(t.t));
                    if (
                        loops.length &&
                        head?.name() === WAIT &&
                        ifs.length + switches.length === loopLevels[loopLevels.length - 1]
                    )
                        loopWaits[loopWaits.length - 1] = true;
                }
            }
            if (switches.length) switches[switches.length - 1]!.body += 1;
            for (const t of eol) items.push({ kind: "tok", tok: t, orig: t.i });
        });
        this.skaterIds = new Set();
        if (ifs.length) throw new RangeError(`${this.text(name)}: if without endif`);
        if (switches.length) throw new RangeError(`${this.text(name)}: switch without endswitch`);
        return this.assemble(name, items);
    }

    // The locals that hold the skater's id before each statement of a script (by its index in `stmts`): set by
    // GetSkaterId (THUG2's 0x005AD6C0 puts the local skater's id - skater 0's with skater=0 - in ObjId; it's always
    // there in a game) and copied by `<a> = <b>`; until something else may set them: an assignment, Obj_GetID (ObjId:
    // the object's own id), a script called (its return may hand anything back). GetSkaterId skater=<n>, SkaterExists
    // and GetCurrentSkaterID set ObjId to a skater's id or leave it: kept as it was. C functions that copy data into
    // the parameters (GetTags, GoalManager_GetGoalParams) aren't counted: no THPS4 tag or goal parameter is called
    // ObjId or skaterId. Along the script's flow: what holds on every path into a statement (both sides of an if, every
    // case of a switch, a loop's way back and its breaks; a statement-level random, an elseif: nothing). Statement 0
    // (the default parameters) starts with none.
    skaterIdLocals(stmts: readonly Tok[][]): ReadonlySet<number>[] {
        type State = Set<number> | null; // (null: no path reaches it)
        const meet = (a: State, b: State): State =>
            a === null ? b : b === null ? a : new Set([...a].filter((n) => b.has(n)));
        const same = (a: State, b: State): boolean =>
            a === b || (a !== null && b !== null && a.size === b.size && [...a].every((n) => b.has(n)));
        const objId = checksum("ObjId");
        const getSkater = checksum("GetSkaterId");
        const getId = checksum("Obj_GetID");
        const skaterArg = checksum("skater");
        const isScript = (n: number): boolean =>
            this.thug2.scripts.has(n) ||
            this.provided.has(n) ||
            (this.where.has(n) && !this.thug2.cfuncs.has(n) && !this.thug2.members.has(n));
        // the state after a statement's (or a condition's) tokens run
        const effect = (content: readonly Tok[], state: Set<number>): Set<number> => {
            let k = 0;
            while (k < content.length && (content[k]!.t === 0x39 || content[k]!.t === 0x0e)) k += 1; // (not, '(')
            const c = content.slice(k);
            const target =
                c[0]?.t === 0x2d && c[2]?.t === 0x07
                    ? c[1]!.name()
                    : c[0]?.t === 0x16 && c[1]?.t === 0x07
                      ? c[0]!.name()
                      : null;
            if (target !== null) {
                // `<a> = <b>` / `a = <b>`: a holds the skater's id when b does; any other value: it doesn't
                const from = c[0]!.t === 0x2d ? 3 : 2;
                const value = c.slice(from);
                const copied = value.length === 2 && value[0]!.t === 0x2d && state.has(value[1]!.name()!);
                const out = new Set(state);
                if (copied) out.add(target);
                else out.delete(target);
                return out;
            }
            const command = c[0]?.t === 0x2d && c[2]?.t === 0x42 ? c[3] : c[1]?.t === 0x42 ? c[2] : c[0];
            const name = command?.t === 0x16 ? command.name()! : null;
            if (name === null) return state;
            if (name === getSkater) {
                const at = c.indexOf(command!);
                const args = argsOf(c.slice(at + 1));
                const index = args.find(([key]) => key === skaterArg)?.[1];
                if (index === undefined || (index.t === 0x17 && u32(index.p) === 0)) return new Set([...state, objId]);
                return state;
            }
            if (name === getId) {
                const out = new Set(state);
                out.delete(objId);
                return out;
            }
            return isScript(name) ? new Set() : state;
        };
        const before: State[] = stmts.map(() => null);
        const back = new Map<number, State>(); // loop start -> the state at its repeat (the last pass's)
        for (let pass = 0; pass < 32; pass++) {
            let state: State = new Set();
            const ifs: { pre: State; thenEnd: State; hasElse: boolean }[] = [];
            const switches: { pre: State; ends: State[]; started: boolean; hasDefault: boolean }[] = [];
            const loops: { at: number; breaks: State[] }[] = [];
            const nextBack = new Map<number, State>();
            stmts.forEach((st, n) => {
                before[n] = state;
                const content = st.filter((t) => !EOL.includes(t.t));
                if (n === 0 || !content.length) return;
                const head = content[0]!.t;
                if (head === 0x25) {
                    if (state !== null) state = effect(content.slice(1), state);
                    ifs.push({ pre: state, thenEnd: null, hasElse: false });
                } else if (head === 0x26 && ifs.length) {
                    const top = ifs[ifs.length - 1]!;
                    top.thenEnd = state;
                    top.hasElse = true;
                    state = top.pre;
                } else if (head === 0x28 && ifs.length) {
                    const top = ifs.pop()!;
                    state = top.hasElse ? meet(top.thenEnd, state) : meet(top.pre, state);
                } else if (head === 0x3c) {
                    switches.push({ pre: state, ends: [], started: false, hasDefault: false });
                } else if ((head === 0x3e || head === 0x3f) && switches.length) {
                    const top = switches[switches.length - 1]!;
                    if (top.started) top.ends.push(state);
                    top.started = true;
                    if (head === 0x3f) top.hasDefault = true;
                    state = top.pre;
                } else if (head === 0x3d && switches.length) {
                    const top = switches.pop()!;
                    if (top.started) top.ends.push(state);
                    if (!top.hasDefault) top.ends.push(top.pre);
                    state = top.ends.reduce<State>((a, b) => meet(a, b), null);
                } else if (head === 0x20) {
                    loops.push({ at: n, breaks: [] });
                    state = meet(state, back.get(n) ?? null);
                } else if (head === 0x21 && loops.length) {
                    const top = loops.pop()!;
                    nextBack.set(top.at, state);
                    state = top.breaks.reduce<State>((a, b) => meet(a, b), state);
                } else if (head === 0x22) {
                    if (loops.length) loops[loops.length - 1]!.breaks.push(state);
                    state = loops.length ? null : new Set();
                } else if (head === 0x29) {
                    state = null; // return
                } else if (RANDOMS.includes(head) || head === 0x2e || head === 0x27 || head === 0x47 || head === 0x48) {
                    state = new Set(); // (a random's branches, a jump, an elseif: not followed)
                } else if (state !== null) {
                    state = effect(content, state);
                }
            });
            const stable = [...nextBack].every(([k, v]) => same(back.get(k) ?? null, v));
            for (const [k, v] of nextBack) back.set(k, meet(back.get(k) ?? null, v) ?? v);
            if (stable) break;
        }
        return before.map((s) => s ?? new Set());
    }

    // The condition guarding `object:member` (this.guard: the object's tokens - a node's name, or `<param>`; byId: an
    // object made at run time, runtimeObject).
    static guardCondition(guard: readonly Tok[], orig: number, byId = guard[0]!.t === 0x2d): Tok[] {
        return [
            nameTok(checksum(byId ? "ObjectExists" : "IsAlive"), orig),
            nameTok(checksum(byId ? "id" : "name"), orig),
            new Tok(0x07, Buffer.alloc(0), orig),
            ...guard,
        ];
    }

    static closeCase(sw: Switch, items: Item[], orig: number): void {
        // The end of a case's body: a statement that does nothing when every statement of it was left out (THUG2 takes
        // case labels right after a matched one as fall-through labels), the jump past the endswitch, and where the
        // case's jump to the next case lands.
        // (round GOALSWEEP: a case the source left empty stays empty - its value shares the next case's statements, in
        // THPS4's and THUG1's engines (the case labels after a matched one skipped) as in THUG2's. Given the statement that
        // does nothing, all values but the last of such a group did nothing: 38 cases of THPS4's, the ranks of the
        // Carnival's shooting gallery among them - 100, 95, 90, 85 and 80 are one rank, and only 80 gave it)
        if (sw.open !== "case") return;
        if (sw.body === 0 && !sw.empty) {
            items.push({ kind: "tok", tok: nameTok(checksum("GotParam"), orig), orig });
            items.push({ kind: "tok", tok: nameTok(checksum(NEVER), orig), orig });
            items.push({ kind: "tok", tok: new Tok(0x01, Buffer.alloc(0), orig), orig });
        }
        items.push({ kind: "swjump", n: sw.id, orig });
        items.push({ kind: "label", key: `next:${sw.id}:${sw.k}`, orig });
    }

    static tokenItems(toks: readonly Tok[]): Item[] {
        // A statement's tokens as output items (an argument random's tokens re-encoded, jumps made again).
        return toks.map((t) => {
            const kind = RANDOMS.includes(t.t)
                ? "random"
                : t.t === 0x2e
                  ? "jump"
                  : t.t === 0x49 && t.targets && t.targets.length
                    ? "short"
                    : "tok";
            return { kind, tok: t, orig: t.i };
        });
    }

    assemble(name: number, unscoped: readonly Item[]): Buffer {
        const items = this.scopeReferences(unscoped).map((item) =>
            item.kind === "tok" ? { ...item, tok: this.textTok(item.tok) } : item,
        );
        const head = Buffer.concat([Buffer.from([0x23, 0x16]), pack("<I", name)]);
        const size: Record<string, number> = {
            if: 3,
            else: 3,
            jump: 5,
            label: 0,
            case: 4,
            default: 4,
            swjump: 3,
            short: 3,
        };
        const positions: number[] = [];
        let pos = head.length;
        for (const item of items) {
            positions.push(pos);
            if (item.kind === "tok") pos += item.tok.encode().length;
            else if (item.kind === "random") pos += 5 + 6 * item.tok.targets!.length;
            else pos += size[item.kind]!;
        }
        const end = pos;
        const labels = new Map<string, number>();
        items.forEach((item, k) => {
            if (item.kind === "label") labels.set(item.key, positions[k]!);
        });
        const label = (key: string): number => {
            const value = labels.get(key);
            if (value === undefined) throw new RangeError(`no label ${key}`); // (KeyError)
            return value;
        };
        const at = (target: number): number => {
            // where the first output item from the target token on lands
            for (let k = 0; k < items.length; k++) if (items[k]!.orig >= target) return positions[k]!;
            return end;
        };
        // (the source tokens that still have an item of their own: a jump's landing token that hasn't one was left out)
        const kept = new Set<number>();
        for (const item of items) if (item.kind !== "label") kept.add(item.orig);
        const out: Buffer[] = [head];
        items.forEach((item, k) => {
            const here = positions[k]!;
            switch (item.kind) {
                case "tok":
                    out.push(item.tok.encode());
                    break;
                case "if":
                    out.push(Buffer.from([0x47]), pack("<H", label(`else:${item.n}`) - (here + 1)));
                    break;
                case "else":
                    out.push(Buffer.from([0x48]), pack("<H", label(`end:${item.n}`) - (here + 1)));
                    break;
                case "jump":
                    out.push(Buffer.from([0x2e]), pack("<i", at(item.tok.targets![0]!) - (here + 5)));
                    break;
                case "case":
                    // 3E 49 <to the next case / default / endswitch> (the offset from its own field, as the ifs')
                    out.push(Buffer.from([0x3e, 0x49]), pack("<H", label(`next:${item.id}:${item.k}`) - (here + 2)));
                    break;
                case "default":
                    out.push(Buffer.from([0x3f, 0x49]), pack("<H", label(`end:${item.n}`) - (here + 2)));
                    break;
                case "swjump":
                    out.push(Buffer.from([0x49]), pack("<H", label(`past:${item.n}`) - (here + 1)));
                    break;
                case "short": {
                    // (a THUG2-format switch's own short jump - THAW's: its offset from the 0x49 itself.) The source
                    // lands ON a one-byte token (adjust 0) - or one byte before the next token (adjust 1): the
                    // interpreter goes on one byte past where it lands. When the token it lands on was left out (the
                    // line end of a case's last statement, itself left out: THPG's WORLD z_fdr_door_wait_move), at()
                    // slides to the next kept item and landing ON it would skip that item - the endswitch, so the
                    // reader took the jump for one past the switch: that token's place is the byte before the next
                    // kept item, as adjust 1 says.
                    const target = item.tok.targets![0]!;
                    const adjust = item.tok.adjust === 0 && !kept.has(target) ? 1 : item.tok.adjust;
                    out.push(Buffer.from([0x49]), pack("<H", at(target) - adjust - here));
                    break;
                }
                case "random": {
                    const targets = item.tok.targets!;
                    const n = targets.length;
                    const weights = item.tok.weights?.length ? item.tok.weights : new Array<number>(n).fill(1);
                    out.push(Buffer.from([item.tok.t]), pack("<I", n), pack(`<${n}H`, ...weights));
                    targets.forEach((target, m) => {
                        const field = here + 5 + 2 * n + 4 * m;
                        out.push(pack("<I", at(target) - (field + 4)));
                    });
                    break;
                }
                case "label":
                    break;
            }
        });
        out.push(Buffer.from([0x24, 0x01]));
        return Buffer.concat(out);
    }

    // (round TRIGGERONLY) A list global the source keeps - a level's TriggerScripts, every TriggerScript of its node
    // array - brought whole, run or not (a port drops nothing): the list written by globalsNs, and the roots of every
    // script in it (run's `kept`), in its node's context (`contexts`: the made nodes' triggers) or any object's. The
    // source engines run none of the list (THPS3's only unloads the scripts by it at a level change, THPS4's and
    // THUG1's never read it - the converters' reach audits, TRIGGER_SCRIPTS), so the scripts nothing else reaches are
    // brought and never run, as there. No global of the name: no roots.
    // `elsewhere`: the scripts the level writes by other means (a car's own trigger script, peds_cars): not brought
    // here - a second definition would take the place of that one.
    keptRoots(
        list: number,
        contexts: ReadonlyMap<number, Context> = new Map(),
        elsewhere: ReadonlySet<number> = new Set(),
    ): [number, Context][] {
        const value = this.globals.get(list);
        if (!Array.isArray(value)) return [];
        this.keptLists.add(list);
        const out: [number, Context][] = [];
        for (const v of value) {
            if (!(v instanceof qb.Name) || elsewhere.has(v.value) || !this.canBring(v.value)) continue;
            out.push([v.value, contexts.get(v.value) ?? ANY_OBJECT]);
        }
        return out;
    }

    // (round TRIGGERONLY) Who runs each brought script: `contexts` without the scripts only the kept pass brought
    // (keptOnly) - what a career translating the level's scripts again "in the contexts the level runs them in" reads.
    runContexts(): Map<number, ReadonlySet<Context>> {
        return new Map([...this.contexts].filter(([name]) => !this.keptOnly.has(name)));
    }

    // (round PORTGAP 4) Whether a used global is the source game's state (TranslatorOptions.levelLabels): a global of the
    // game's own files that its scripts change.
    private isStateGlobal(value: number): boolean {
        if (this.scopeGame === null || this.levelLabels === null || this.scopeOf(value) === null) return false;
        const label = this.globalSource.get(value);
        if (label === undefined || this.levelLabels.has(label)) return false;
        // (or one another of the game's level scripts changes - setGameChanged: a career's scripts that only read what
        // the levels' scripts change - THUG1's TOD_ENABLED - read the one global too)
        return this.changedGlobals().has(value) || GAME_CHANGED.has(value);
    }

    // (round PORTGAP 4) The game's state the scripts read (isStateGlobal), by its scoped name: NeverScript lines for the
    // levels' start-up file (ported_levels.ts Manifest.state_globals) - globalsNs leaves them out. Call after globalsNs.
    stateGlobals(): Map<string, string> {
        return new Map(this.stateLines);
    }
    private readonly stateLines = new Map<string, string>();

    globalsNs(): string {
        // The THPS3 globals the scripts use (THUG2 hasn't them), as NeverScript text.
        const lines: string[] = [];
        this.carriedProfiles();
        const used = sortedNumbers(new Set([...this.usedGlobals, ...this.keptLists]));
        this.declared = new Set(used);
        // (round PORTGAP 4: a declared global's value naming another declared one - a particle structure's
        // `Components=FastParticleComponents`, THPS4's `sch_goal_kill_midgoal = thps4_generic_pro_anims_midgoal` -
        // names it by its scoped name)
        const scopedRefs = new Map<number, number>();
        for (const g of used) {
            const scoped = this.scopeOf(g);
            // (not a constant THUG2 has too - argumentGlobal: THUG2's engine reads it with THUG2's value)
            if (scoped !== null && (this.thug2.globalValue(g) === undefined || this.changedGlobals().has(g)))
                scopedRefs.set(g, scoped);
        }
        for (const value of used) {
            const was = this.globals.get(value)!;
            // (a skater part's list is Create-a-Skater's, not a level's: a career's set has its game's while the career
            // runs - a level's own of the name would take its place, and be gone with the level)
            if (isPartList(was)) continue;
            // (round T3TUT3: a brought trick of the source's plays its skater's animations, its text plain - trickClipsValue)
            const v = this.handedTrick(was) && this.scopeOf(value) !== null ? this.trickClipsValue(was) : was;
            // (a global THUG2 has too, by name: the game's own copy - scopeOf - with the source's value)
            const scoped = this.scopeOf(value);
            // (round STARTNAMES) never a name the game's start-up files define - a script or a global, THUG2's or the
            // overlay's (Thug2.startUpDefines) -, whichever path made it a used global: the level file would replace
            // the start file's while it is loaded and take it away on unload. The reference reads the start file's -
            // for the overlay's, the port's own definition of the source's name (THUG1's level_NJ is the level list's
            // level_nj). (Round PORTGAP 3: a scoped copy's own name too - a `<game>_global_<name>` a start file defines is
            // the start file's.)
            if (scoped === null ? this.thug2.startUpDefines(value) : this.thug2.startUpDefines(scoped)) {
                this.startUpKept.add(value);
                continue;
            }
            try {
                // (round OWNPARTICLES: the renames reach the globals' names too - a particle structure's Texture, THAW's
                // particle_data.qb, names its game's own texture: particle_textures.ts)
                const line = `${qb.nameText(scoped ?? value, this.names)} = ${qb.toNs(this.renamedValue(v, scopedRefs), this.names)}`;
                // (round PORTGAP 4: the game's state once for every level - stateGlobals)
                if (this.isStateGlobal(value)) {
                    this.stateLines.set(qb.nameText(scoped!, this.names), line);
                    // (one line a global: two sources' spellings of it - THUG1's current_tod / Current_TOD - are one
                    // checksum, the first kept)
                    const text = qb.nameText(scoped!, this.names);
                    if (![...STATE_GLOBALS.keys()].some((k) => checksum(k) === scoped)) STATE_GLOBALS.set(text, line);
                } else lines.push(line);
            } catch (e) {
                if (e instanceof TypeError) continue;
                throw e;
            }
        }
        return lines.join("\n") + (lines.length ? "\n" : "");
    }

    // (round NETSCOPE) A carried global naming a ped's profile (`profile=<structure>`: Project 8's
    // story_mode_goal_info, a goal's peds) brings the source's structure: without it the level's data names a profile
    // nothing defines. Not one THUG2 or a start-up file defines (that is the one read).
    private carriedProfiles(): void {
        const key = checksum("profile");
        const todo = [...this.usedGlobals, ...this.keptLists];
        const visit = (v: qb.QbValue): void => {
            if (Array.isArray(v)) for (const x of v) visit(x);
            if (!(v instanceof qb.Struct)) return;
            for (const [k, x] of v.entries) {
                visit(x);
                if (k?.value !== key || !(x instanceof qb.Name) || this.usedGlobals.has(x.value)) continue;
                if (!(this.globals.get(x.value) instanceof qb.Struct)) continue;
                if (this.thug2.globalValue(x.value) !== undefined || this.thug2.startUpDefines(x.value)) continue;
                this.usedGlobals.add(x.value);
                todo.push(x.value);
            }
        };
        while (todo.length) {
            const v = this.globals.get(todo.pop()!);
            if (v !== undefined) visit(v);
        }
    }

    // A global's value with the renames made to its names (renamedValue) - and (round T3TUT3) its strings in THUG2's
    // writing (TranslatorOptions.text).
    renamedValue(v: qb.QbValue, scopedRefs: ReadonlyMap<number, number> = new Map()): qb.QbValue {
        const renamed = renamedValue(scopedValue(v, scopedRefs), this.renames, this.textureStrings);
        return this.sourceText === null ? renamed : textValue(renamed, this.sourceText);
    }

    // (round T3TUT3) A string token in THUG2's writing (TranslatorOptions.text); any other token as it is.
    textTok(tok: Tok): Tok {
        if (this.sourceText === null || (tok.t !== 0x1b && tok.t !== 0x1c)) return tok;
        const was = decodeLatin1(qb.rstripNul(tok.p));
        const now = this.sourceText(was);
        return now === was ? tok : new Tok(tok.t, Buffer.concat([encodeLatin1(now), Buffer.from([0])]), tok.i);
    }

    // A default-parameters token `k` given to a texture key (TEXTURE_STRING_KEYS) with the renames of a particle texture
    // made - a string's, a name's - and any other as it is (the line's other names keep their source spelling).
    private defaultTextureTok(toks: readonly Tok[], k: number): Tok {
        const tok = toks[k]!;
        const key = toks[k - 2];
        if (this.textureStrings.size === 0 || toks[k - 1]?.t !== 0x07 || key?.t !== 0x16) return tok;
        if (!TEXTURE_STRING_KEYS.has(key.name()!)) return tok;
        if (tok.t === 0x16 && !this.textureNames.has(tok.name()!)) return tok;
        return this.renamedTok(toks, k);
    }

    // A statement's token `k` with the renames made: a name renamed, and (round ENGINEPARTICLES, D-155) a string given
    // as a texture (TEXTURE_STRING_KEYS: `name="blood_01"`) naming one of the renames' particle textures.
    private renamedTok(toks: readonly Tok[], k: number): Tok {
        const tok = toks[k]!;
        if (tok.t === 0x16) return this.renames.has(tok.name()!) ? nameTok(this.renames.get(tok.name()!)!, tok.i) : tok;
        if ((tok.t !== 0x1b && tok.t !== 0x1c) || this.textureStrings.size === 0) return tok;
        const key = toks[k - 2];
        if (toks[k - 1]?.t !== 0x07 || key?.t !== 0x16 || !TEXTURE_STRING_KEYS.has(key.name()!)) return tok;
        const to = renamedTextureString(decodeLatin1(qb.rstripNul(tok.p)), this.textureStrings);
        return to === null ? tok : new Tok(tok.t, Buffer.concat([encodeLatin1(to), Buffer.from([0])]), tok.i);
    }
}

// (round OWNPARTICLES) A value with renames (by checksum) made to the names it holds - keys stay: a key names a
// parameter, not a thing. What the translator does to the globals it brings, for a caller that brings a source's
// globals itself (the content pipeline's career layers).
// (round ENGINEPARTICLES) `strings` (particleTextureStrings): a structure's string given as a texture
// (TEXTURE_STRING_KEYS) naming one of them renamed too.
export function renamedValue(
    v: qb.QbValue,
    renames: ReadonlyMap<number, number>,
    strings: ReadonlyMap<string, string> = new Map(),
): qb.QbValue {
    if (v instanceof qb.Name) {
        const to = renames.get(v.value);
        return to === undefined ? v : new qb.Name(to);
    }
    if (v instanceof qb.Struct)
        return new qb.Struct(
            v.entries.map(([k, x]) => [
                k,
                typeof x === "string" && k !== null && TEXTURE_STRING_KEYS.has(k.value)
                    ? (renamedTextureString(x, strings) ?? x)
                    : renamedValue(x, renames, strings),
            ]),
        );
    if (Array.isArray(v)) return v.map((x) => renamedValue(x, renames, strings));
    return v;
}

// (round PORTGAP 4) A global's value with its names of scoped globals renamed (Translator.globalsNs): the value itself,
// a structure's values, an array's elements (as scopeReferences an argument's).
// (round PORTGAP 4) A compiled script's names swapped by `scope` (Translator.scopeCompiled): each name token but a key
// (followed by = or :), a parameter (after <), a member (after :) or a script's own name; `keyValue` - it follows =,
// or it is `change`'s global.
// Undefined from scope: the name stays.
const CHANGE = checksum("change");

export function scopeCompiledNames(
    code: Buffer,
    scope: (name: number, keyValue: boolean) => number | undefined,
): Buffer {
    const out = Buffer.from(code);
    const toks = [...qb.tokens(Buffer.concat([code, Buffer.from([0])]), true)];
    for (let i = 0; i < toks.length; i++) {
        const [offset, t, p] = toks[i]!;
        if (t === 0x00) break;
        if (t !== 0x16) continue;
        const before = toks[i - 1]?.[1];
        const next = toks[i + 1]?.[1];
        // (`change X = ...`: the global itself, renamed as a key's value is)
        const changed = before === 0x16 && toks[i - 1]![2].readUInt32LE(0) === CHANGE && next === 0x07;
        if (!changed && (next === 0x07 || next === 0x42 || before === 0x2d || before === 0x42 || before === 0x23))
            continue;
        // (round PORTGAP 5: a global flag's name is the flag itself)
        const flag = namesGlobalFlag(i, (j) => {
            const x = toks[j];
            return x === undefined ? null : { t: x[1], name: x[1] === 0x16 ? x[2].readUInt32LE(0) : null };
        });
        if (flag) continue;
        const to = scope(p.readUInt32LE(0), changed || before === 0x07);
        if (to !== undefined) out.writeUInt32LE(to, offset + 1);
    }
    return out;
}

function scopedValue(v: qb.QbValue, scoped: ReadonlyMap<number, number>): qb.QbValue {
    if (scoped.size === 0) return v;
    if (v instanceof qb.Name) {
        const to = scoped.get(v.value);
        return to === undefined ? v : new qb.Name(to);
    }
    if (v instanceof qb.Struct) return new qb.Struct(v.entries.map(([k, x]) => [k, scopedValue(x, scoped)]));
    if (Array.isArray(v)) return v.map((x) => scopedValue(x, scoped));
    return v;
}

// (round T3TUT3) A value with its strings rewritten by `text` (TranslatorOptions.text).
export function textValue(v: qb.QbValue, text: (text: string) => string): qb.QbValue {
    if (typeof v === "string") return text(v);
    if (v instanceof qb.Local) return new qb.Local(text(v.text));
    if (v instanceof qb.Struct) return new qb.Struct(v.entries.map(([k, x]) => [k, textValue(x, text)]));
    if (Array.isArray(v)) return v.map((x) => textValue(x, text));
    return v;
}

// (round T3TUT3) A value with its local strings plain strings (Translator.trickClipsValue).
function plainStrings(v: qb.QbValue): qb.QbValue {
    if (v instanceof qb.Local) return v.text;
    if (v instanceof qb.Struct) return new qb.Struct(v.entries.map(([k, x]) => [k, plainStrings(x)]));
    if (Array.isArray(v)) return v.map(plainStrings);
    return v;
}

// (round T3TUT3) A trick structure (Translator.isTrickGlobal).
const TRICK_PARAMS = checksum("Params");
const TRICK_RUNS = ["Scr", "Scripts", "Template"].map(checksum);
function isTrick(value: qb.Struct): boolean {
    const keys = new Set(value.entries.map(([k]) => k?.value));
    return keys.has(TRICK_PARAMS) && TRICK_RUNS.some((k) => keys.has(k));
}

// A skater part's list (Create-a-Skater's `board`, `deck_graphic`, `hat_logo`...): an array of the part's choices, each
// a structure with the choice's desc_id.
const DESC_ID = checksum("desc_id");
export const isPartList = (value: qb.QbValue): boolean =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((v) => v instanceof qb.Struct && v.entries.some(([k]) => k?.value === DESC_ID));

function hasLocal(value: qb.QbValue): boolean {
    if (value instanceof qb.Local) return true;
    if (Array.isArray(value)) return value.some(hasLocal);
    if (value instanceof qb.Struct) return value.entries.some(([, v]) => hasLocal(v));
    return false;
}

// (round T4GOALS5) The names the translator itself writes into the source game's scripts - its renames' targets and the
// decomp's added members, the skater clips skaterClips writes - by checksum: appendScripts names them whatever names its caller read from the source game
// (THPS3's .qb files have no name for Obj_SetObjectException: its statements came out unnamed, cmd._0xd44ab774, in
// the game's script text).
let portNamesMade: Map<number, string> | null = null;
// (round FREEANIMS2) the port names of the source's own states Translator.ownState made (`<game>_<state>`): the caller's
// names map may not be the one it hands appendScripts
const statePortNames = new Map<number, string>();
function portNames(): ReadonlyMap<number, string> {
    portNamesMade ??= new Map(
        [
            ...Object.values(RENAMES),
            ...Object.values(FLAG_RENAMES),
            ...Object.values(OBJECT_EXCEPTION_RENAMES),
            ...ADDED_MEMBERS.map(([name]) => name),
            // (round FREEANIMS: THUG2's skater clips a brought skater state's are mapped to - skaterClips)
            ...Object.values(THUG2_CLIPS).flat(),
        ].map((n) => [checksum(n), n]),
    );
    return portNamesMade;
}

export function appendScripts(
    compiled: Buffer,
    scripts: ReadonlyMap<number, Uint8Array>,
    names: ReadonlyMap<number, string>,
): Buffer {
    // A NeverScript-compiled .qb (ends with 0x00) with the scripts' bytes added, and the names of the checksums they
    // use (0x2B entries: for reading the file back; the game notes them).
    if (!compiled.length || compiled[compiled.length - 1] !== 0)
        throw new RangeError("compiled .qb doesn't end with 0x00");
    // (the scripts before the file's checksum names, as NeverScript writes a file: its decompiler stops at them)
    let namesAt = compiled.length - 1;
    for (const [off, t] of qb.tokens(compiled, true)) {
        if (t === 0x2b || t === 0x00) {
            namesAt = off;
            break;
        }
    }
    const out: Buffer[] = [compiled.subarray(0, namesAt)];
    const tail = compiled.subarray(namesAt, compiled.length - 1);
    const used = new Set<number>();
    for (const code of scripts.values()) {
        out.push(Buffer.from(code));
        for (const [t, p] of plainTokens(code)) if (t === 0x16) used.add(u32(p));
    }
    for (const value of sortedNumbers(used)) {
        const text = names.get(value) ?? portNames().get(value) ?? statePortNames.get(value);
        if (text && checksum(text) === value) {
            out.push(Buffer.from([0x2b]), pack("<I", value), encodeLatin1(text), Buffer.from([0]));
        }
    }
    out.push(tail, Buffer.from([0]));
    return Buffer.concat(out);
}

export function doesSomething(code: Uint8Array): boolean {
    // Whether a translated script (Translator.run's bytes) has a statement left besides if / else and their
    // conditions: a name starting a line (after a line end, not after an `if`).
    let previous: number | null = null;
    for (const [, t] of qb.tokens(Buffer.concat([code.subarray(6), Buffer.from([0])]), true)) {
        if (t === 0x00) break;
        if (t === 0x16 && previous !== null && EOL.includes(previous)) return true;
        previous = t;
    }
    return false;
}

// (round T3TUT4) The loops of a translated script (Translator.run's bytes, THUG2 tokens) that can never end: a `while`
// with no repeat count that has a way out - a break of its own or a return - only in branches the port made dead (an
// `if` decided false, NEVER: `GotParam <never>`; the `else` of one decided true, `not GotParam <never>`). Such a loop was
// meant to end and now waits for ever: THPS3's GameFlow_Startup, `while { if IntroScriptFinished {break} wait 1
// gameframe }` with IntroScriptFinished left out, never ended - the game flow stopped there and Start never paused. A
// loop with no way out at all (WaitFrameLoop's `while { wait 1 gameframe }`) is the source's own endless wait and is
// not one. Returns, for each such loop, its index among the script's loops (0 the first).
export function endlessLoops(code: Uint8Array): number[] {
    return endlessLoopsIn(
        [...qb.tokens(Buffer.concat([code.subarray(6), Buffer.from([0])]), true)]
            .map(([, t, p]) => ({ t, p }))
            .filter((x) => x.t !== 0x00),
    );
}
// The same of a script's tokens (a Source's body: THUG2 tokens, or the source games' 0x25 / 0x26 if / else).
export function endlessLoopsIn(toks: readonly { readonly t: number; readonly p: Buffer }[]): number[] {
    const never = checksum(NEVER);
    const gotParam = checksum("GotParam");
    // the condition of the `if` at `k` (its tokens up to the line end): +1 decided true, -1 decided false, 0 kept
    const decided = (k: number): number => {
        let j = k + 1;
        let negate = false;
        while (toks[j]?.t === 0x39) {
            negate = !negate;
            j += 1;
        }
        const a = toks[j];
        const b = toks[j + 1];
        const end = toks[j + 2];
        const isNever =
            a?.t === 0x16 &&
            a.p.readUInt32LE(0) === gotParam &&
            b?.t === 0x16 &&
            b.p.readUInt32LE(0) === never &&
            (end === undefined || EOL.includes(end.t));
        if (!isNever) return 0;
        return negate ? 1 : -1;
    };
    interface Frame {
        kind: "if" | "loop";
        dead: boolean; // the branch being read can't run (this frame's or an outer one's)
        cond?: number; // (an if) its decided condition
        outerDead?: boolean;
        exits?: number; // (a loop) its live ways out
        planned?: number; // (a loop) its ways out, live or dead
        index?: number;
    }
    const frames: Frame[] = [];
    const out: number[] = [];
    let loops = 0;
    const deadNow = (): boolean => frames.length > 0 && frames[frames.length - 1]!.dead;
    const loopFrames = (): Frame[] => frames.filter((f) => f.kind === "loop");
    for (let k = 0; k < toks.length; k++) {
        const { t } = toks[k]!;
        if (t === 0x47 || t === 0x25) {
            const cond = decided(k);
            const outer = deadNow();
            frames.push({ kind: "if", cond, outerDead: outer, dead: outer || cond === -1 });
        } else if ((t === 0x48 || t === 0x26) && frames[frames.length - 1]?.kind === "if") {
            const f = frames[frames.length - 1]!;
            f.dead = f.outerDead! || f.cond === 1;
        } else if (t === 0x28 && frames[frames.length - 1]?.kind === "if") {
            frames.pop();
        } else if (t === 0x20) {
            frames.push({ kind: "loop", dead: deadNow(), exits: 0, planned: 0, index: loops });
            loops += 1;
        } else if (t === 0x21 && frames[frames.length - 1]?.kind === "loop") {
            const f = frames.pop()!;
            // (a repeat count after the loop's end: `while { ... } 120` - it ends)
            const counted = toks[k + 1]?.t === 0x17 || toks[k + 1]?.t === 0x2d;
            if (!counted && !f.dead && f.planned! > 0 && f.exits === 0) out.push(f.index!);
        } else if (t === 0x22) {
            const ls = loopFrames();
            const f = ls[ls.length - 1];
            if (f !== undefined) {
                f.planned! += 1;
                if (!deadNow()) f.exits! += 1;
            }
        } else if (t === 0x29) {
            // (a return leaves every loop it is in)
            for (const f of loopFrames()) {
                f.planned! += 1;
                if (!deadNow()) f.exits! += 1;
            }
        }
    }
    return out;
}

export function* plainTokens(code: Uint8Array): Generator<[number, Buffer]> {
    // (token, payload) of THUG2-format code (with the random weights).
    for (const [, t, p] of qb.tokens(Buffer.concat([code, Buffer.from([0])]), true)) {
        if (t === 0x00) break;
        if (t === 0x47 || t === 0x48 || t === 0x49) continue;
        yield [t, p];
    }
}

// (round NODROP) The objects compiled scripts (THUG2 tokens - a translation's output) create: `Create name=<x>` and
// `Create prefix="<text>"` (lower case) - for another translation's TranslatorOptions.created.
export function objectsCreated(codes: Iterable<Uint8Array>): { names: Set<number>; prefixes: Set<string> } {
    const names = new Set<number>();
    const prefixes = new Set<string>();
    const create = checksum("create");
    const nameKey = checksum("name");
    const prefixKey = checksum("prefix");
    for (const code of codes) {
        const toks = [...plainTokens(code)];
        let inCreate = false;
        toks.forEach(([t, p], k) => {
            if (t === 0x01 || t === 0x02) inCreate = false;
            else if (t === 0x16 && u32(p) === create && (k === 0 || [0x01, 0x02].includes(toks[k - 1]![0])))
                inCreate = true;
            else if (inCreate && t === 0x07 && k >= 1 && k + 1 < toks.length) {
                const [kt, kp] = toks[k - 1]!;
                const [vt, vp] = toks[k + 1]!;
                if (kt !== 0x16) return;
                if (u32(kp) === nameKey && vt === 0x16) names.add(u32(vp));
                else if (u32(kp) === prefixKey && (vt === 0x1b || vt === 0x1c))
                    prefixes.add(decodeLatin1(qb.rstripNul(Buffer.from(vp))).toLowerCase());
            }
        });
    }
    return { names, prefixes };
}

// (round NODROP) Every script the source game defines, in any of its files (scriptsDefinedIn over all of them): what
// Translator.definedNowhere decides against.
const GAME_SCRIPTS = { known: false, names: new Set<number>() };
export function knowGameScripts(names: Iterable<number>): void {
    GAME_SCRIPTS.known = true;
    for (const n of names) GAME_SCRIPTS.names.add(n);
}

// knowGameScripts of every .qb file under `folder` (a THPS-format game's data folder), read as `game` writes them
// (scriptsDefinedIn); returns how many files.
export function knowGameScriptsIn(folder: string, game: qb.QbGame): number {
    let files = 0;
    const names: number[] = [];
    const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.name.toLowerCase().endsWith(".qb")) {
                files += 1;
                names.push(...scriptsDefinedIn(fs.readFileSync(p), game));
            }
        }
    };
    walk(folder);
    knowGameScripts(names);
    return files;
}

// The scripts a THPS-format .qb file of `game` defines: `script <name>`, its tokens read as that game writes them
// (qb.RANDOM_WEIGHTS - round RNDTOK: THPS3's and THPS4's files read with THUG2's weighted randoms lost every script
// after a Random in the file). (A file the reader can't walk is searched for the bytes 0x23 0x16 <name> instead: a
// script name too many rather than one missed.)
export function scriptsDefinedIn(data: Uint8Array, game: qb.QbGame): number[] {
    const out: number[] = [];
    try {
        const toks = [...qb.tokens(data, qb.RANDOM_WEIGHTS[game])];
        // (a script inside a structure - a Create-a-Skater part's disqualify_script - is that structure's entry, not
        // a script the file defines: only depth 0 counts; a script's body is skipped whole)
        let depth = 0;
        for (let k = 0; k < toks.length; k++) {
            const t = toks[k]![1];
            if (t === 0x03 || t === 0x05) depth++;
            else if (t === 0x04 || t === 0x06) depth--;
            else if (t === 0x23 && toks[k + 1]?.[1] === 0x16) {
                if (depth === 0) out.push(u32(toks[k + 1]![2]));
                while (k < toks.length && toks[k]![1] !== 0x24) k++;
            }
        }
    } catch {
        for (let i = 0; i + 6 <= data.length; i++)
            if (data[i] === 0x23 && data[i + 1] === 0x16) out.push(u32(data, i + 2));
    }
    return out;
}

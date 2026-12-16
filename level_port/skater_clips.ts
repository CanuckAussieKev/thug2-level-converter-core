// (round FREEANIMS, port decision D-111) The source games' skater clips the skater states a ported level brings along
// in free skate test or play, and THUG2's skater's clips of the same kind.
//
// A state of THPS3's / THPS4's skater files a level sends the skater to (SkaterPushPed, SkaterBreakGlass, Loop,
// Spasmodic... - script_port's skaterStates) runs on THUG2's skater in free skate. Its animation names are the source
// skater's clips: a name THUG2's skater loads is its own clip of that name (THUG2's skater scripts descend from
// THPS4's and kept the names - CrouchIdle, PushCycle, MongoPushCycle, Land, RunOutQuick, Boneless...); a name it
// doesn't load is mapped by what the clip is (SOURCE_CLIP_KINDS) to THUG2's clips of that kind (THUG2_CLIPS). A test
// (AnimEquals) matches every THUG2 clip of the kind, a play (a value under an animation key) plays the first. THUG2's
// skater playing a clip it hasn't loaded crashes (0x00482BA0 - the decomp's anim_controller.cpp logs it first).

// THUG2's skater's clips by kind - read from THUG2's own skater scripts (game\skater\bails.qb / tricks.qb), the first
// the one THUG2 plays for it. Every name is in THUG2's skater's animation set (animload_THPS6_human*).
export const THUG2_CLIPS = {
    // Runout at speed 350 and over: `Random(Goto Bail_RunOut_New_A, Goto Bail_RunOut_Old)` (each its own Anim1)
    run_out: ["Bail_RunOut_New_A", "Bail_RunOut_Old"],
    // the wall smack of the bails that hit it upright - Runout's, NoseManualBail's (Bail_RunOut_*, NoseManualBailSlow /
    // Fast SmackAnim) and BailSmack's default SmackAnim
    wall_smack_upright: ["Bail_Wall_FWD_Regular"],
    // the wall smack of the bails that hit it lying, feet first - ManualBail's (ManualBailSlow / Fast SmackAnim)
    wall_smack_lying: ["Bail_Wall_BCK_Low"],
    // NutterBackwards: GotoRandomScript [Bail_Nutter_BCK]
    nutter_backward: ["Bail_Nutter_BCK"],
    // a fall onto the back (Bail_Falling_Bck's Anim1)
    fall_backward: ["Bail_Falling_BCK"],
    // a landing facing backwards (YawBail dir = tail: Bail_Spin_BCK - Bail_Spin_BCK_Regular / Hard / Fast, from vert
    // Bail_Ramp_Bk / Bail_Ramp_Bk_Hd)
    landed_backward: [
        "Bail_Spin_BCK_Regular",
        "Bail_Spin_BCK_Hard",
        "Bail_Spin_BCK_Fast",
        "Bail_Ramp_Bk",
        "Bail_Ramp_Bk_Hd",
    ],
    // a landing facing forwards (YawBail dir = nose: Bail_spin_FWD - Bail_Spin_FWD_Regular / Hard / Fast, from vert
    // Bail_Ramp_Ft / Bail_Ramp_Ft_Hd)
    landed_forward: [
        "Bail_Spin_FWD_Regular",
        "Bail_Spin_FWD_Hard",
        "Bail_Spin_FWD_Fast",
        "Bail_Ramp_Ft",
        "Bail_Ramp_Ft_Hd",
    ],
    // ManualBail: ManualBailSlow / ManualBailFast's Anim1
    manual_bail: ["Bail_Manual_BK", "Bail_Manual_BK_fast"],
    // falling with nothing under the skater: GroundGoneBail's AnimFall1 (its default)
    falling: ["Bail_Falling_Idle_FWD"],
    // falling backwards with nothing under the skater: FallBackwardAnims' AnimFall1
    falling_backward: ["Bail_Falling_Idle_BCK"],
    // hitting the ground after such a fall: GroundGoneBail's AnimFall2 (its default)
    fall_landing: ["Bail_falling_hit_med_Fwd"],
    // getting up off the back: FallForwardAnims' / FallBackwardAnims' AnimFallEnd, BailSmack's after Bail_Wall_BCK_*
    get_up_back: ["GetUp_HK_Bk"],
    // getting up from sitting: the forward landing bail's Endpose (Bail_Spin_FWD_Regular), BailSmack's after
    // Bail_Wall_FWD_Regular
    get_up_sitting: ["GetUp_Sit_FT"],
    // crouched rolling: CrouchIdles (GetCrouchIdle's choices)
    crouch_idle: ["CrouchIdle", "CrouchIdle2", "CrouchIdle4"],
} as const satisfies Record<string, readonly string[]>;

export type ClipKind = keyof typeof THUG2_CLIPS;

// The source skater's clips THUG2's skater doesn't load, by what each is - read from where THPS3's and THPS4's own
// skater scripts play them (both games name them alike: bails.qb, tricks.qb, groundtricks.qb). null: the source game
// never plays the clip (a test of it never matched there; it stays as it is).
export const SOURCE_CLIP_KINDS: Readonly<Record<string, ClipKind | null>> = {
    // tricks.qb's SkaterPushPed / SkaterBreakGlass test it beside CrouchIdle / Land / PushCycle, but no script of
    // either game plays it: their rolling skater plays Idle (tricks.qb just_coasting)
    SkateIdle: null,
    // bails.qb Runout: `GeneralBail {Anim1 = Runout ...}` at speed (RunOutQuick under it)
    Runout: "run_out",
    // the SmackAnim of Runout, NoseManualBail, NoseManualBail2, Shoulders, Facesmash
    Smackwallupright: "wall_smack_upright",
    // the SmackAnim of ManualBail, the backward bails (BackwardFaceSlam, BackwardsFall, FiftyFiftyFallBackward,
    // NutterBackward) and most others lying down
    SmackWallFeet: "wall_smack_lying",
    // NutterBackward's Anim1
    NutterFallBackward: "nutter_backward",
    // FiftyFiftyFallBackward's Anim1 (off a grind onto the back)
    FiftyFiftyFallBackward: "fall_backward",
    // the bails of a landing facing backwards: DoingTrickBail `if backwards` (THPS4 GotoRandomScript [BackwardFaceSlam
    // Shoulders], THPS3 [BackwardFaceSlam BackwardsFall]) - BackwardsFall's Anim1 is BackwardsTest
    BackwardFaceSlam: "landed_backward",
    BackwardsTest: "landed_backward",
    // a bail of a landing facing forwards: DoingTrickBail's (and YawBail's, FiftyFiftyFall's) random choices (THPS4)
    Spasmodic: "landed_forward",
    // ManualBail's `PlayAnim Anim = SlipBackwards` (and MaulBail's Anim1)
    SlipBackwards: "manual_bail",
    // GroundGoneBail's AnimFall1 (its default) and most bails'
    HeadFirstFall: "falling",
    // the backward bails' AnimFall1 (BackwardFaceSlam, BackwardsFall, FiftyFiftyFallBackward)
    FeetFirstFallFront: "falling_backward",
    // groundtricks.qb LoopOllie (off a loop: StretchtoFlailingFall, then FlailingFall cycling until the landing's
    // BackwardFaceSlam) - THUG2's skater's falling clip
    StretchtoFlailingFall: "falling",
    FlailingFall: "falling",
    // GroundGoneBail's AnimFall2 (its default) and every bail's
    HeadFirstSplat: "fall_landing",
    // the bails' AnimFall3 after the fall (and BailSmack's after Smackwallupright)
    GetUpBackwards: "get_up_back",
    // the backward bails' Anim2 (BackwardFaceSlam, Neckbreaker) and BailSmack's getup after SmackWallFeet
    GetUpFacing: "get_up_back",
    // Spasmodic's Anim2
    GetUpSpasmodic: "get_up_sitting",
    // groundtricks.qb Loop: `PlayAnim Anim = Loop_Range wobble` - the loop balance's range, played crouched (the
    // state's InitAnim / BalanceAnim = CrouchIdle); THUG2 has no loop balance
    Loop_Range: "crouch_idle",
};

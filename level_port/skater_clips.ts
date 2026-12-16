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
    // (round FREEANIMS2: the clips of the source's own states D-118 brings - its Land2, FlailLeft, BailSmack,
    // NoseManualBail, Runout, HandBrake)
    // a crouched landing facing backwards: tricks.qb Land2's `Random(CrouchedLandTurn4, CrouchedLandTurn5)`
    crouched_land_turn: ["CrouchedLandTurn4", "CrouchedLandTurn5"],
    // a standing landing from a little air: Land2's LittleAir StandingLand_Tiny
    little_land: ["StandingLand_Tiny"],
    // a crouched flail at speed: FlailLeft's `Random(FlailLeftCrouched_small, FlailLeftCrouched2)` over speed 400
    flail_crouched: ["FlailLeftCrouched_small", "FlailLeftCrouched2"],
    // a bail off a nose manual: NoseManualBailSlow / Fast's Anim1
    nose_manual_bail: ["Bail_Manual_FT", "Bail_Manual_FT_fast"],
    // getting up facing forwards: NoseManualBailSlow's Endpose
    get_up_front: ["GetUp_HK_Ft"],
    // a runout off a drop, falling: FallStandingAnims' AnimFall1 (the runouts')
    run_out_fall: ["RunOut_Drop_Idle"],
    // and landing: FallStandingAnims' AnimFall2
    run_out_fall_landing: ["RunOut_Drop_Land_Med"],
    // a crouched landing from a little air: Land2's LittleAir CrouchedLand_Tiny
    crouched_little_land: ["CrouchedLand_Tiny"],
    // a standing landing facing backwards: Land2's `Random(StandingLandTurn, StandingLandTurn1)`
    land_turn: ["StandingLandTurn", "StandingLandTurn1"],
    // stretching the legs for the landing, late in the air: Airborne's StretchLegsInit (THUG2 holds it; it has no idle
    // after it)
    stretch: ["StretchLegsInit"],
    // a pitch bail over the back: PitchBail's back_script Bail_Pitch_Back
    pitch_back: ["Bail_Pitch_Back"],
    // hitting the ground on the back after a fall: FallBackwardAnims' AnimFall2
    fall_landing_backward: ["Bail_Falling_Hit_Med_BCK"],
    // a fall forwards off a grind (Bail_Falling_Fwd's Anim1; the backward one is fall_backward)
    fall_forward: ["Bail_Falling_FWD"],
    // losing the balance off a grind, forwards: NutterForward's GotoRandomScript [Bail_Nutter_FWD]
    nutter_forward: ["Bail_Nutter_FWD"],
    // starting to skate: StartSkating1's StartSkating1
    start_skating: ["StartSkating1"],
    // standing on the board, still: the rolling idle (just_coasting's Idle)
    idle: ["Idle"],
    // braking, standing still: HandBrake's AnimEquals of the brake idles PlayBrakeIdle plays (those the skater loads)
    brake_idle: ["NewBrakeIdle", "NewBrakeIdle3", "NewBrakeIdle6", "NewBrakeIdle7", "NewBrakeIdle8"],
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
    // (round FREEANIMS2) tricks.qb Land2: crouched landing backwards `Random(CrouchedLandTurn, CrouchedLandTurn2,
    // CrouchedLandTurn3)` (THPS4 adds StretchLegsLand to the choice)
    CrouchedLandTurn: "crouched_land_turn",
    CrouchedLandTurn2: "crouched_land_turn",
    CrouchedLandTurn3: "crouched_land_turn",
    StretchLegsLand: "crouched_land_turn",
    // Land2's LittleAir landing
    IdleBump: "little_land",
    // FlailLeft crouched at speed (`Random(FlailLeftCrouched, FlailLeftCrouched2)`)
    FlailLeftCrouched: "flail_crouched",
    // BailSmack's default SmackAnim, and the getup after it
    SmackWall: "wall_smack_upright",
    GetUpFacesmash: "get_up_sitting",
    // NoseManualBail's `PlayAnim Anim = SlipForwards` and its getup
    SlipForwards: "nose_manual_bail",
    GetUpForwards: "get_up_front",
    // Runout's AnimFall1 / AnimFall2
    RunOutDropIdle: "run_out_fall",
    RunOutDrop: "run_out_fall_landing",
    // HandBrake's AnimEquals of the brake idles (THPS4)
    NewBrakeIdle5: "brake_idle",
    // THPS3's Land2: LittleAir crouched CrouchBump, backwards standing LandTurn
    CrouchBump: "crouched_little_land",
    LandTurn: "land_turn",
    // THPS3's Airborne: late in the air `PlayAnim Anim = Stretch`, then `StretchIdle Cycle`
    Stretch: "stretch",
    StretchIdle: "stretch",
    // THPS3's bails (bails.qb): Facesmash's fall (FaceFall, while off the ground) and its hit (FaceFallBigHit /
    // FaceFallSmallHit by speed)
    FaceFall: "falling",
    FaceFallBigHit: "fall_landing",
    FaceFallSmallHit: "fall_landing",
    // PitchBail's `GotoRandomScript [HeadFirstSplat Neckbreaker]` - Neckbreaker's Anim1
    NeckBreaker: "pitch_back",
    // DoingTrickBail's landing forward choices: LandPartiallyOnBoard's Anim1
    LandPartiallyOnBoard: "landed_forward",
    // YawBail's landing backward choices: Fallback's Anim1 (and its AnimFall1), Anim2 the getup
    Fallback: "landed_backward",
    Fallback_resume: "get_up_back",
    // MaulBail / NutterBackward: the getups (Anim2), the backward fall (AnimFall1) and its landing (AnimFall2 BigDrop)
    GetUpDarthMaul: "get_up_back",
    FaceSmash_resume: "get_up_back",
    HeadFirstFallBack: "falling_backward",
    BigDrop: "fall_landing_backward",
    // THPS4's bails the landing / grind bails choose among (bails.qb DoingTrickBail, YawBail, FiftyFiftyFall
    // GotoRandomScript lists): those landing facing forwards (Kneeslide, Faceplant, Hipper, TailslideOut, Splits,
    // Rolling, AnkleBust1 / 2) - their Anim1 - and Shoulders, a backward choice
    Kneeslide: "landed_forward",
    Faceplant: "landed_forward",
    Hips: "landed_forward",
    TailslideOut: "landed_forward",
    Splits: "landed_forward",
    Rolling: "landed_forward",
    AnkleBust1: "landed_forward",
    AnkleBust2: "landed_forward",
    Shoulders: "landed_backward",
    // FiftyFiftyFall's choices: FiftyFiftyFallForward's Anim1, MissBackFoot's (also a NutterFall choice)
    FiftyFiftyFallForward: "fall_forward",
    NSMissBackFoot: "nutter_forward",
    // their getups (Anim2): off the knees / the front, sitting
    Kneeslide_resume: "get_up_front",
    NSMissBackFoot_Resume: "get_up_front",
    GetUpHips: "get_up_sitting",
    GetUpTailslideOut: "get_up_sitting",
    // THPS3's StartSkating1: the hidden skater's start (`ProfileEquals is_named = skaterx`, out of a competition)
    XStartSkating: "start_skating",
    // THPS4's FreezeSkater `PlayAnim Anim = StandIdle Cycle` (THUG2's holds the current frame)
    StandIdle: "idle",
};

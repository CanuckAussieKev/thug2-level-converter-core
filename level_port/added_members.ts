// NOT ORIGINAL - the script member functions the decomp's engine adds to THUG2's (thug2_members.ts: the original's),
// in NAMED_MEMBERS' form: [name, the components / objects that take it]. Facts about the engine the converters' output
// runs on: a translator keeps a statement calling one of them where an object of its context has it.
//
// (round NODROP) The object variables THPS3's and THPS4's scripts keep numbers on objects with - every object takes
// them (the decomp's src/engine/objects/object_vars.h; THPS4's own: its moving objects' member function 0x00424690).
export const ADDED_MEMBERS: readonly (readonly [string, readonly string[]])[] = [
    ["Obj_VarSet", ["object"]],
    ["Obj_VarGet", ["object"]],
    ["Obj_VarInc", ["object"]],
    ["Obj_VarDec", ["object"]],
    ["Obj_VarNeg", ["object"]],
    ["Obj_VarAdd", ["object"]],
    ["Obj_VarEQ", ["object"]],
    ["Obj_VarGT", ["object"]],
    ["Obj_VarLT", ["object"]],
    ["Obj_VarPrint", ["object"]],
    // (round GOALSWEEP: the rest of THPS4's - Obj_VarGE is the Zoo's egg game's)
    ["Obj_VarGE", ["object"]],
    ["Obj_VarLE", ["object"]],
    ["Obj_VarNE", ["object"]],
    ["Obj_VarSub", ["object"]],
    ["Obj_VarAND", ["object"]],
    ["Obj_VarPrintf", ["object"]],
    // (round BATCH12) THPS3's Obj_SetGroundOffset - its vehicle scripts' (Los Angeles' cars): the model drawn that far
    // along the object's up axis (the decomp's src/engine/objects/model_component_members.cpp; THPS3.exe 0x0048E551).
    ["Obj_SetGroundOffset", ["model"]],
    // (round T4GOALS3) THPS4's exception commands as its objects' members: the handler on the object, not on the
    // script that runs the statement (the decomp's src/engine/objects/object_exceptions.h; THPS4.exe's member dispatch
    // 0x004A4620, the object's exception table at +0x348). THUG2's Obj_SetException / Obj_ClearException(s) are scripts
    // acting on the calling script's handlers. THPS3's too (round T4GOALS5): script_port OBJECT_EXCEPTION_RENAMES.
    ["Obj_SetObjectException", ["object"]],
    ["Obj_ClearObjectException", ["object"]],
    ["Obj_ClearObjectExceptions", ["object"]],
    // (round T3TUT3) THPS3's SetSlotTrick: a slot of the skater's trick mappings given a trick structure by name (the
    // decomp's src/game/rider/trick_member_functions.cpp; THPS3.exe's skater member 0x004AEAE0, the case at 0x004B0D19).
    // THUG2's SetSlotTrick maps a slot to a created trick's index; the THPS3 converter writes this one for THPS3's.
    ["PortedSetSlotTrick", ["trick"]],
    // (round TWINTH27, moved here from the THPS3 converter's TranslatorOptions.byName - TWINTH26) THPS3's
    // Obj_StopMovingAndRotating: every moving object's motion stopped (the decomp's src/engine/objects/motion_component.cpp;
    // THPS3.exe 0x0048E306, THPS4.exe 0x004A6739 - THUG2 has none), and its pedestrians' dodge Ped_AvoidSkater (the
    // decomp's src/game/world/ped_avoid.h, put on every ped beside its ped logic; THPS3.exe 0x00494710).
    ["Obj_StopMovingAndRotating", ["motion"]],
    ["Ped_AvoidSkater", ["pedlogic"]],
    // (round TWINTH27) THPS3's bouncy object's own members (THPS3.exe 0x00483230): the decomp's
    // src/game/world/bouncy_object.h, made in a rigid body's place for a node with THPS3's parameters (SourceBouncy - the
    // THPS3 converter's). THPS4's keep bouncy_object.ts's rigid-body rewrite.
    ["BouncyObj_Go", ["rigidbody"]],
    ["BouncyObj_PlayerCollisionOff", ["rigidbody"]],
    ["BouncyObj_PlayerCollisionOn", ["rigidbody"]],
];

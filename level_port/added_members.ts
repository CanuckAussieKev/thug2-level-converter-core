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
    // (round BATCH12) THPS3's Obj_SetGroundOffset - its vehicle scripts' (Los Angeles' cars): the model drawn that far
    // along the object's up axis (the decomp's src/engine/objects/model_component_members.cpp; THPS3.exe 0x0048E551).
    ["Obj_SetGroundOffset", ["model"]],
];

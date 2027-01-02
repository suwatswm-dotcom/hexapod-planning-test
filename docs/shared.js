// ============================================================
// APPLICATION CONSTANT
// ============================================================

const WORKFLOW = [
    "patient",
    "deformity",
    "frame",
    "mounting",
    "phases",
    "treatment",
    "reports"
];

const DEFORMITY_FIELDS = [
    "ap_translation",
    "ap_angulation",
    "lat_translation",
    "lat_angulation",
    "bone_length",
    "bone_rotation"
];

const TARGET_FIELDS = [
    "ap_translation",
    "ap_angulation",
    "lat_translation",
    "lat_angulation",
    "bone_length",
    "bone_rotation"

];

// ============================================================
// CALENDAR POLICY
// ============================================================
//
// true  = preserve the existing downstream calendar gap
// false = do not pull an already-later downstream phase
//
// This is currently a development setting.
// It should eventually come from treatment/settings UI.
//
const PRESERVE_CALENDAR_GAP = false;



// ============================================================
// R1172.9.23 — COMMITTED STAGE SNAPSHOTS — MODE ISOLATED
//
// Normal Planning and Prescription Verification can both
// operate on the same CASE phase IDs, but their prescriptions
// are different schedule products. Their rollback baselines
// must therefore never share a phase-ID-only snapshot slot.
//
// Runtime only; intentionally NOT stored inside CASE.
// ============================================================

window.savedStageSnapshotsByMode =
    window.savedStageSnapshotsByMode || {
        normal: {},
        verification: {}
    };

function getCommittedStageSnapshotStore(mode, caseRef = null){
    const activeCase = caseRef || window.currentCase || window.CASE || window.caseData || null;
    const modeKey = normalizePlannerMode(
        mode !== undefined && mode !== null
            ? mode
            : (activeCase && activeCase.metadata && activeCase.metadata.planner)
    );

    if(!window.savedStageSnapshotsByMode || typeof window.savedStageSnapshotsByMode !== "object"){
        window.savedStageSnapshotsByMode = { normal: {}, verification: {} };
    }

    // Snapshot IDs are CASE-local. If a different CASE object is installed,
    // discard the previous CASE's runtime snapshots before using its phase IDs.
    if(activeCase && window.savedStageSnapshotsOwnerCase !== activeCase){
        window.savedStageSnapshotsByMode = { normal: {}, verification: {} };
        window.savedStageSnapshotsOwnerCase = activeCase;
    }

    if(!window.savedStageSnapshotsByMode.normal || typeof window.savedStageSnapshotsByMode.normal !== "object"){
        window.savedStageSnapshotsByMode.normal = {};
    }
    if(!window.savedStageSnapshotsByMode.verification || typeof window.savedStageSnapshotsByMode.verification !== "object"){
        window.savedStageSnapshotsByMode.verification = {};
    }

    return window.savedStageSnapshotsByMode[modeKey];
}

// ============================================================
// ONE-LEVEL UNDO
//
// Holds the PREVIOUS committed state of the most recently
// successfully committed planning transaction.
//
// Runtime only.
// Never stored inside CASE.
// ============================================================

window.lastUndoTransaction =
    window.lastUndoTransaction || null;

// R1172.9.18: keep one-level Undo isolated by planner mode.
window.lastUndoTransactionsByMode =
    window.lastUndoTransactionsByMode || { normal: null, verification: null };

function normalizePlannerMode(mode){
    return mode === "verification" ? "verification" : "normal";
}

function activateUndoTransactionForMode(mode){
    const key = normalizePlannerMode(mode);
    window.lastUndoTransaction =
        window.lastUndoTransactionsByMode[key] || null;
    updateUndoButton();
}

function saveUndoTransactionForCurrentMode(transaction, mode = null){
    const c = window.currentCase || window.CASE || window.caseData;
    const key = normalizePlannerMode(
        mode !== null && mode !== undefined
            ? mode
            : (transaction && transaction.plannerMode) || (c && c.metadata && c.metadata.planner)
    );
    if(!window.lastUndoTransactionsByMode){
        window.lastUndoTransactionsByMode = { normal: null, verification: null };
    }
    transaction = transaction || null;
    if(transaction) transaction.plannerMode = key;
    window.lastUndoTransactionsByMode[key] = transaction;
    window.lastUndoTransaction = transaction;
    updateUndoButton();
}

function saveCommittedStageSnapshot(
    stage,
    mode = null
){

    if(!stage || !stage.id){
        return;
    }

    const snapshotStore = getCommittedStageSnapshotStore(mode);
    snapshotStore[stage.id] = structuredClone(stage);
}


function getCommittedStageSnapshot(
    stage,
    mode = null
){

    if(!stage || !stage.id){
        return null;
    }

    const snapshotStore = getCommittedStageSnapshotStore(mode);
    const snapshot = snapshotStore[stage.id];

    if(!snapshot){
        return null;
    }

    return structuredClone(snapshot);

}


function restoreCommittedStageSnapshot(
    stage,
    mode = null
){

    if(
        !stage ||
        !stage.id
    ){

        return false;

    }


    const snapshot =
        getCommittedStageSnapshot(
            stage,
            mode
        );


    if(!snapshot){

        return false;

    }


    Object.keys(stage)
        .forEach(
            key => {

                delete stage[key];

            }
        );


    Object.assign(
        stage,
        snapshot
    );


    return true;

}

function initializeCommittedStageSnapshots(
    c
){

    if(
        !c ||
        !c.treatment ||
        !Array.isArray(
            c.treatment.stages
        )
    ){

        return;

    }


    const snapshotMode = normalizePlannerMode(
        c.metadata && c.metadata.planner
    );
    const snapshotStore = getCommittedStageSnapshotStore(snapshotMode, c);

    c.treatment.stages.forEach(
        stage => {

            if(
                !stage ||
                !stage.id
            ){

                return;

            }


            // A phase with an existing prescription already
            // has a committed planning state.
            //
            // If no runtime snapshot exists yet, establish
            // the current CASE state as its rollback point.

            if(
                stage.prescription &&
                !snapshotStore[
                    stage.id
                ]
            ){

                saveCommittedStageSnapshot(
                    stage,
                    snapshotMode
                );

            }

        }
    );

}


function rollbackCascadeTransaction(
    cascadeContext
){

    if(
        !cascadeContext ||
        !Array.isArray(
            cascadeContext.stagesChanged
        )
    ){

        return false;

    }


    const c =
        window.currentCase;


    if(
        !c ||
        !c.treatment ||
        !Array.isArray(
            c.treatment.stages
        )
    ){

        return false;

    }


    // ----------------------------------------------------
    // Restore in reverse order.
    //
    // P3 → P2 → P1
    //
    // This is safer because a downstream phase may depend
    // on the preceding phase.
    // ----------------------------------------------------

    const stagesToRestore =
        [
            ...cascadeContext.stagesChanged
        ].reverse();


    for(
        const stageId
            of stagesToRestore
    ){

        const snapshot =
            cascadeContext.originalSnapshots[
                stageId
            ];


        if(
            !snapshot
        ){

            continue;

        }


        const index =
            c.treatment.stages.findIndex(
                stage =>
                    stage.id === stageId
            );


        if(
            index < 0
        ){

            continue;

        }


        // R1496: planner Undo must not demote an approved phase from a stale snapshot.
        const liveStage = c.treatment.stages[index];
        if(liveStage && liveStage.status === "approved" && snapshot.status !== "approved"){
            console.warn("R1496 Undo preserved current approval for phase", stageId);
            continue;
        }

        c.treatment.stages[
            index
        ] =
            structuredClone(
                snapshot
            );

    }


    return true;

}

function captureUndoTransaction(
    cascadeContext
){

    if(
        !cascadeContext ||
        !Array.isArray(
            cascadeContext.stagesChanged
        ) ||
        cascadeContext.stagesChanged.length === 0 ||
        !cascadeContext.originalSnapshots
    ){

        return null;

    }



    return {

        transactionId:
            cascadeContext.transactionId,

        plannerMode:
            normalizePlannerMode(
                cascadeContext.plannerMode ||
                (window.currentCase && window.currentCase.metadata && window.currentCase.metadata.planner) ||
                "normal"
            ),

        rootStageId:
            cascadeContext.rootStageId,

        stagesChanged:
            structuredClone(
                cascadeContext.stagesChanged
            ),

        originalSnapshots:
            structuredClone(
                cascadeContext.originalSnapshots
            )

    };

}


// ============================================================
// ONE-LEVEL UNDO BUTTON STATE
//
// The button itself is defined in the HTML.
// shared.js only controls its enabled/disabled state and
// connects its action.
// ============================================================

function updateUndoButton(){

    const undoButton =
        document.getElementById(
            "undoPlanningButton"
        );


    if(!undoButton){

        return;

    }


    undoButton.disabled =
        !window.lastUndoTransaction;


    undoButton.onclick =
        undoLastPlanningTransaction;

}

async function undoLastPlanningTransaction(){

    const undoTransaction =
        window.lastUndoTransaction;


    if(!undoTransaction){

        updateUndoButton();

        return false;

    }

    // R1172.9.19 safety guard: never apply a transaction captured
    // under a different planner mode. Re-activate the current mode's
    // own Undo slot instead of allowing cross-mode rollback.
    const activeCaseForUndo = window.currentCase || window.CASE || window.caseData;
    const activeUndoMode = normalizePlannerMode(
        activeCaseForUndo && activeCaseForUndo.metadata && activeCaseForUndo.metadata.planner
    );
    const transactionUndoMode = normalizePlannerMode(undoTransaction.plannerMode);
    if(transactionUndoMode !== activeUndoMode){
        activateUndoTransactionForMode(activeUndoMode);
        alert("Undo was blocked because this transaction belongs to a different planning mode. The correct mode-specific Undo state has been restored.");
        return false;
    }


    // --------------------------------------------------------
    // Restore the exact state that existed BEFORE the most
    // recently committed planning transaction.
    // --------------------------------------------------------

    const rollbackContext = {

        rootStageId:
            undoTransaction.rootStageId,

        stagesChanged:
            structuredClone(
                undoTransaction.stagesChanged
            ),

        originalSnapshots:
            structuredClone(
                undoTransaction.originalSnapshots
            )

    };


    const restored =
        rollbackCascadeTransaction(
            rollbackContext
        );

    // --------------------------------------------------------
    // IMPORTANT:
    //
    // Undo has restored the previous committed state into CASE.
    // The per-phase committed snapshots must now be synchronized
    // with that restored state.
    //
    // Otherwise the next planning transaction would still think
    // that the undone plan is the committed baseline.
    // --------------------------------------------------------

    const currentCase =
        await ensureCurrentCase();


    if(
        currentCase &&
        currentCase.treatment &&
        Array.isArray(
            currentCase.treatment.stages
        )
    ){

        for(
            const stageId of
            undoTransaction.stagesChanged
        ){

            const restoredStage =
                currentCase.treatment.stages.find(
                    s =>
                        s.id === stageId
                );


            if(restoredStage){

                saveCommittedStageSnapshot(
                    restoredStage,
                    undoTransaction.plannerMode
                );

            }

        }

    }



    if(!restored){

        alert(
            "Undo could not be completed safely.\n\n" +
            "The previous committed planning state " +
            "could not be restored."
        );

        updateUndoButton();

        return false;

    }


    const c =
        await ensureCurrentCase();


    // --------------------------------------------------------
    // IMPORTANT:
    //
    // Undo has restored the previous committed state into CASE.
    // Synchronize the active mode's committed snapshot store with that restored state.
    //
    // This is essential for the NEXT planning transaction.
    // --------------------------------------------------------

    for(
        const stageId of
        undoTransaction.stagesChanged
    ){

        const restoredStage =
            c.treatment.stages.find(
                s =>
                    s.id === stageId
            );


        if(restoredStage){

            saveCommittedStageSnapshot(
                restoredStage,
                undoTransaction.plannerMode
            );

        }

    }


    // --------------------------------------------------------
    // Restore the phase that started the transaction.
    // --------------------------------------------------------

    if(
        c &&
        c.treatment &&
        undoTransaction.rootStageId
    ){

        c.treatment.selected_stage_id =
            undoTransaction.rootStageId;

    }


    await syncCurrentCase();

    // R1172.6.2 — Undo is a committed CASE change too.
    // Notify the existing persistence listeners and republish the
    // restored treatment plan to an already-mounted Three.js viewer.
    emitCommittedCaseChange("treatment", "planning-undo");
    refreshThreePrototypeAfterPlanCommit();

    // --------------------------------------------------------
    // Refresh the visible Treatment Plan UI.
    // --------------------------------------------------------

    populatePhases();

    await populateTreatment();


    setPlannerStatus(
        "Undo completed"
    );


    // --------------------------------------------------------
    // One-level Undo:
    //
    // Once used, the Undo transaction is consumed.
    // --------------------------------------------------------

    const undoMode = normalizePlannerMode(undoTransaction.plannerMode);
    if(!window.lastUndoTransactionsByMode){
        window.lastUndoTransactionsByMode = { normal: null, verification: null };
    }
    window.lastUndoTransactionsByMode[undoMode] = null;
    window.lastUndoTransaction = null;

    updateUndoButton();


    alert(
        "Undo completed.\n\n" +
        "The previous committed planning state " +
        "has been restored."
    );


    return true;

}

// ============================================================
// BROWSER-OWNED CASE BOOTSTRAP — R1172.6
// ============================================================
let currentCaseBootstrapPromise = null;

function isR1172_6CaseObject(value){
    return !!(
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        value.metadata &&
        typeof value.metadata === "object" &&
        !Array.isArray(value.metadata)
    );
}

// R1487: one canonical initializer for every factory-created default CASE.
// This must only be called for fresh objects returned by r914BuildDefaultCase;
// imported/recovered CASEs never pass through this helper.
window.initializeFactoryDefaultCaseHardware = function(freshCase){
    if(!freshCase || typeof freshCase !== "object" || !freshCase.frame){
        throw new Error("Factory default CASE hardware initialization requires a fresh CASE with Frame data.");
    }
    // R1482: a factory-created browser default CASE is a known, controlled
    // initialization path. Seed its canonical ring topology from the exact
    // measured-standard catalog revision used by Frame commits. Do not infer
    // this for recovered/imported CASEs: those bypass this factory bootstrap.
    // Strut selections remain absent until the existing Frame collector has
    // resolved each physical S1-S6 selection against the strut catalog; the
    // legacy Day-0 lengths below are preserved without guessing ambiguous types.
    if(!freshCase.frame.hardwareConfiguration){
        const hardwareRef = freshCase.frame.hardwareRef || {
            hardwareId: "project.hexapod.measured-standard", revision: "2.0.3"
        };
        if(!window.HardwareConfiguration || typeof window.HardwareConfiguration.fromDefault !== "function"){
            throw new Error("Hardware configuration catalog is unavailable during default CASE initialization.");
        }
        const ringConfiguration = window.HardwareConfiguration.fromDefault(
            hardwareRef.hardwareId, hardwareRef.revision
        );
        if(!ringConfiguration || !ringConfiguration.validation || ringConfiguration.validation.valid !== true){
            throw new Error("Catalog default hardware topology failed validation; default CASE was not initialized.");
        }
        // The mechanical parameter translator requires all six canonical Day-0
        // lengths as S1-S6 records. Keep the physical strut type unresolved here:
        // the legacy factory provides calibrated lengths, not catalog type choices.
        const legacyLengths = freshCase.frame.initial_strut_lengths;
        const strutIds = ["S1", "S2", "S3", "S4", "S5", "S6"];
        if(!Array.isArray(legacyLengths) || legacyLengths.length !== 6 ||
           legacyLengths.some(value => !Number.isFinite(Number(value)) || Number(value) <= 0)){
            throw new Error("Default CASE factory must provide six positive finite Day-0 strut lengths in S1-S6 order.");
        }
        const unresolvedStruts = {};
        strutIds.forEach((id, index) => {
            unresolvedStruts[id] = { strutId: id, initialLengthMm: Number(legacyLengths[index]) };
        });
        const completeConfiguration = window.HardwareConfiguration.normalize({
            hardwareRef: ringConfiguration.hardwareRef,
            masterTabRingRole: ringConfiguration.masterTabRingRole,
            rings: ringConfiguration.rings,
            struts: unresolvedStruts
        });
        if(!completeConfiguration || !completeConfiguration.validation || completeConfiguration.validation.valid !== true ||
           strutIds.some(id => !completeConfiguration.struts[id] || !Number.isFinite(completeConfiguration.struts[id].initialLengthMm))){
            throw new Error("Catalog default hardware configuration failed complete S1-S6 validation; default CASE was not initialized.");
        }
        freshCase.frame.hardwareRef = JSON.parse(JSON.stringify(completeConfiguration.hardwareRef));
        freshCase.frame.hardwareConfiguration = JSON.parse(JSON.stringify(completeConfiguration));
    }
    return freshCase;
};

async function createAndCommitBrowserDefaultCase(){
    const factory = window.r914BuildDefaultCase;
    if(typeof factory !== "function"){
        throw new Error("Browser default CASE factory is unavailable. Check patient.js loading.");
    }

    const freshCase = factory(null);
    if(!isR1172_6CaseObject(freshCase) || !freshCase.frame || !freshCase.mounting || !freshCase.deformity || !freshCase.treatment){
        throw new Error("Browser default CASE factory returned an incomplete CASE.");
    }

    window.initializeFactoryDefaultCaseHardware(freshCase);

    try{
        window.currentCase = freshCase;
        await syncCurrentCase();
        if(!freshCase.debug_sync || freshCase.debug_sync.success !== true || freshCase.debug_sync.source !== "browser-js"){
            const detail = freshCase.debug_sync && freshCase.debug_sync.error;
            throw new Error("Default CASE parameter translation failed" + (detail ? ": " + detail : "."));
        }
        return freshCase;
    }catch(error){
        // Never leave an uncommitted in-memory CASE looking initialized.
        window.currentCase = null;
        throw error;
    }
}

async function ensureCurrentCase(){
    // A recovered/imported CASE already installed in the browser always wins.
    // Otherwise create the default CASE locally; there is no server CASE mirror.
    if(currentCaseBootstrapPromise){
        window.currentCase = await currentCaseBootstrapPromise;
    }else if(!isR1172_6CaseObject(window.currentCase)){
        currentCaseBootstrapPromise = createAndCommitBrowserDefaultCase().finally(function(){
            currentCaseBootstrapPromise = null;
        });
        window.currentCase = await currentCaseBootstrapPromise;
    }

    initializeCommittedStageSnapshots(window.currentCase);
    return window.currentCase;
}

// R1144.3.4: explicitly publish the CASE bootstrap API for workspace controllers.
// This preserves the existing implementation while making the cross-script
// dependency unambiguous in the browser global scope.
window.ensureCurrentCase = ensureCurrentCase;

async function initializeTreatmentIfNeeded(){

    const c = await ensureCurrentCase();

    // Ensure treatment object exists.
    if(!c.treatment){
        c.treatment = {};
    }

    // Ensure stages array exists.
    if(!Array.isArray(c.treatment.stages)){
        c.treatment.stages = [];
    }

    let changed = false;

    // Create Phase 1 if needed.
    if(c.treatment.stages.length === 0){

        c.treatment.stages.push({
        
            id:
                crypto.randomUUID(),
        
            name:
                "Phase 1",
        
            notes:
                "",
        
            startBoneState:
                null,
        
            target:
                createDefaultTarget(c),
        
            prescription:
                null,
        
            duration:
                null,
        
            startDate:
                null,
        
            endDate:
                null,
        
            status:
                "target",
        
            approvedAt:
                null
        });

        changed = true;
    }

    // Ensure a valid selected stage.
    const selectedExists =
        c.treatment.stages.some(
            s => s.id === c.treatment.selected_stage_id
        );

    if(!selectedExists){

        c.treatment.selected_stage_id =
            c.treatment.stages[0].id;

        changed = true;
    }

    if(changed){
        await syncCurrentCase();
    }

    return c;
}

function currentStage(){
    if(
        !window.currentCase ||
        !window.currentCase.treatment
    ){
        return null;
    }

    const id =
        window.currentCase
              .treatment
              .selected_stage_id;

    return window.currentCase
                 .treatment
                 .stages
                 .find(
                     stage => stage.id === id
                 );
}


function ensureStageDefaults(stage){
    if(!stage){
        return;
    }

    if(!stage.target){
        stage.target = {
            ap_translation:{
                value:0,
                direction:"lateral"
            },
            ap_angulation:{
                value:0,
                direction:"valgus"
            },
            lat_translation:{
                value:0,
                direction:"anterior"
            },
            lat_angulation:{
                value:0,
                direction:"anterior"
            },
            bone_length:{
                value:0,
                direction:"short"
            },
            bone_rotation:{
                value:0,
                direction:"internal"
            }
        };
    }

    if(!stage.prescription){
        stage.prescription={
            generated:false,
            total_days:0
        };
    }
}


// ============================================================
// CASE SYNCHRONIZATION GATE
//
// Browser CASE edits are synchronized to the application
// through a serialized/coalesced request queue.
//
// IMPORTANT:
// R1172.6 — Browser-owned CASE commit boundary.
// `window.currentCase` is the only active in-memory CASE authority.
// Durable recovery is handled separately by IndexedDB (Standalone) or
// Supabase (Connected); this function deliberately performs no HTTP request.
let caseSyncRequestedVersion = 0;
let caseSyncCompletedVersion = 0;

// ============================================================
// R1172.2 — BROWSER CASE → MECHANICAL PARAMETER TRANSLATION
// Mirrors simulation_ui.py::build_parameters_from_case().
// Flask now stores the already-translated CASE; Python retains
// the original translator as an offline/reference implementation.
// ============================================================
function getCaseClinicalPositiveDirection(field, laterality){
    // R1250: clinical-positive directions that reverse with the treated tibia.
    // These are clinical direction labels, not blanket coordinate reflections.
    // The mapping is grounded in the protected R257 reconstruction contract.
    const side = String(laterality || "right").trim().toLowerCase();
    const right = side !== "left";
    const directions = {
        // Preserve the established R1245 RIGHT mechanical-positive conventions.
        // LEFT reverses only the corresponding clinical direction labels.
        "mounting.ap_offset": right ? "lateral" : "medial",
        "mounting.ap_tilt": right ? "distal" : "proximal",
        "mounting.master_rotation": right ? "internal" : "external",
        "ap_translation": right ? "medial" : "lateral",
        "ap_angulation": right ? "valgus" : "varus",
        "bone_rotation": right ? "external" : "internal"
    };
    return Object.prototype.hasOwnProperty.call(directions, field) ? directions[field] : null;
}

function r1172_2SignedCaseValue(item, positiveDirection, label){
    if(!item || typeof item !== "object"){
        throw new TypeError(label + " is missing.");
    }
    const value = Number(item.value);
    if(!Number.isFinite(value)){
        throw new TypeError(label + ".value must be finite.");
    }
    return item.direction === positiveDirection ? value : -value;
}

function getCaseInitialStrutLengths(caseData, options={}){
    const frame = caseData && caseData.frame;
    if(!frame || typeof frame !== "object") throw new TypeError("CASE.frame is required to read initial strut lengths.");
    const ids = ["S1", "S2", "S3", "S4", "S5", "S6"];
    const cfg = frame.hardwareConfiguration || null;
    const canonical = cfg && cfg.struts;
    if(cfg && cfg.schemaVersion === "2.1.0" && (!canonical || typeof canonical !== "object")){
        throw new TypeError("CASE.frame.hardwareConfiguration.struts is required by schema 2.1.0.");
    }
    if(canonical && typeof canonical === "object"){
        const values = ids.map(id => Number(canonical[id] && canonical[id].initialLengthMm));
        if(values.some(v => !Number.isFinite(v) || v <= 0)){
            throw new TypeError("Canonical hardwareConfiguration.struts must contain six positive finite initialLengthMm values in S1-S6 order.");
        }
        return values;
    }
    if(options.allowLegacyFallback !== false && Array.isArray(frame.initial_strut_lengths) &&
       frame.initial_strut_lengths.length === 6 && frame.initial_strut_lengths.every(v => Number.isFinite(Number(v)) && Number(v) > 0)){
        return frame.initial_strut_lengths.map(Number);
    }
    throw new TypeError("CASE.frame.hardwareConfiguration.struts must contain six positive finite initial lengths.");
}

// H5.3.7.1: publish the canonical CASE reader immediately after its definition.
// Do not defer this export to the end of shared.js: a later initialization
// exception must not leave downstream scripts believing shared.js never loaded.
window.getCaseInitialStrutLengths = getCaseInitialStrutLengths;
window.getCaseClinicalPositiveDirection = getCaseClinicalPositiveDirection;

function buildBrowserCaseMechanicalParameters(caseData){
    const c = caseData;
    if(!c || typeof c !== "object") throw new TypeError("CASE object is required.");
    const frame = c.frame;
    const mounting = c.mounting;
    const deformity = c.deformity;
    if(!frame || !mounting || !deformity) {
        throw new TypeError("CASE.frame, CASE.mounting and CASE.deformity are required.");
    }
    if(!window.HardwareSpec || typeof window.HardwareSpec.resolveAnchorRadiusMm !== "function"){
        throw new Error("HardwareSpec.resolveAnchorRadiusMm() is unavailable.");
    }
    // H5.3.5: all mechanical consumers use this shared canonical reader.
    // The legacy array is consulted only for pre-2.1.0 CASE migration compatibility.
    const initialStruts = getCaseInitialStrutLengths(c);

    const params = {};
    params.ANCHOR_RADIUS = window.HardwareSpec.resolveAnchorRadiusMm(frame);
    params.PHASE1_DAY0_STRUTS = initialStruts.map(Number);

    params.BONE_PROX_ORIGIN = [
        r1172_2SignedCaseValue(mounting.ap_offset, getCaseClinicalPositiveDirection("mounting.ap_offset", c.laterality), "mounting.ap_offset"),
        r1172_2SignedCaseValue(mounting.lat_offset, "posterior", "mounting.lat_offset"),
        r1172_2SignedCaseValue(mounting.axial_offset, "distal", "mounting.axial_offset")
    ];

    // Preserve the legacy ZXY parameter order: master rotation, LAT tilt, AP tilt.
    params.R_PROX_ANGLES = [
        r1172_2SignedCaseValue(mounting.master_rotation, getCaseClinicalPositiveDirection("mounting.master_rotation", c.laterality), "mounting.master_rotation"),
        r1172_2SignedCaseValue(mounting.lat_tilt, "distal", "mounting.lat_tilt"),
        r1172_2SignedCaseValue(mounting.ap_tilt, getCaseClinicalPositiveDirection("mounting.ap_tilt", c.laterality), "mounting.ap_tilt")
    ];

    params.CLINICAL_OFFSET = [
        r1172_2SignedCaseValue(deformity.ap_translation, getCaseClinicalPositiveDirection("ap_translation", c.laterality), "deformity.ap_translation"),
        r1172_2SignedCaseValue(deformity.lat_translation, "anterior", "deformity.lat_translation"),
        r1172_2SignedCaseValue(deformity.bone_length, "short", "deformity.bone_length")
    ];

    params.CLINICAL_ANGLES = [
        r1172_2SignedCaseValue(deformity.bone_rotation, getCaseClinicalPositiveDirection("bone_rotation", c.laterality), "deformity.bone_rotation"),
        r1172_2SignedCaseValue(deformity.lat_angulation, "posterior", "deformity.lat_angulation"),
        r1172_2SignedCaseValue(deformity.ap_angulation, getCaseClinicalPositiveDirection("ap_angulation", c.laterality), "deformity.ap_angulation")
    ];

    const treatment = c.treatment || {};
    const stages = Array.isArray(treatment.stages) ? treatment.stages : [];
    const selectedStage = stages.find(stage => stage && stage.id === treatment.selected_stage_id);
    const target = selectedStage && selectedStage.target;
    if(target){
        params.TARGET_OFFSET = [
            r1172_2SignedCaseValue(target.ap_translation, getCaseClinicalPositiveDirection("ap_translation", c.laterality), "target.ap_translation"),
            r1172_2SignedCaseValue(target.lat_translation, "anterior", "target.lat_translation"),
            r1172_2SignedCaseValue(target.bone_length, "short", "target.bone_length")
        ];
        params.TARGET_ANGLES = [
            r1172_2SignedCaseValue(target.bone_rotation, getCaseClinicalPositiveDirection("bone_rotation", c.laterality), "target.bone_rotation"),
            r1172_2SignedCaseValue(target.lat_angulation, "posterior", "target.lat_angulation"),
            r1172_2SignedCaseValue(target.ap_angulation, getCaseClinicalPositiveDirection("ap_angulation", c.laterality), "target.ap_angulation")
        ];
    }

    const plannerMode = (c.metadata && c.metadata.planner) || "normal";
    if(plannerMode === "verification"){
        params.PRESCRIPTION_VERIFICATION = true;
        params.VERIFICATION_STRUT_ARRAY = getPrescriptionVerificationRows(c);
    } else {
        const merged = [];
        stages.forEach((stage, index) => {
            const rows = stage && stage.prescription && stage.prescription.strut_array;
            if(!Array.isArray(rows) || rows.length === 0) return;
            const start = index === 0 ? 0 : 1;
            for(let i = start; i < rows.length; i++){
                const row = rows[i];
                if(!Array.isArray(row) || row.length !== 6 || row.some(v => !Number.isFinite(Number(v)))){
                    throw new TypeError("Treatment stage " + index + " contains an invalid six-strut row.");
                }
                merged.push(row.map(Number));
            }
        });
        if(merged.length){
            params.STRUT_ARRAY_OVERRIDE = merged;
        } else {
            const fallback = Array.isArray(c.prescription) ? c.prescription : c.prescription?.strut_array;
            if(Array.isArray(fallback) && fallback.length){
                params.STRUT_ARRAY_OVERRIDE = fallback.map(row => row.map(Number));
            }
        }
    }
    return params;
}

function applyBrowserCaseParameterTranslation(caseData){
    try{
        caseData.parameters = buildBrowserCaseMechanicalParameters(caseData);
        caseData.debug_sync = { success:true, source:"browser-js", version:"R1172.2" };
        return true;
    }catch(err){
        caseData.debug_sync = {
            success:false,
            stage:"browser_case_parameter_translation",
            error:String(err && err.message || err),
            exception:(err && err.name) || "Error",
            source:"browser-js",
            version:"R1172.2"
        };
        return false;
    }
}

// ------------------------------------------------------------
// R1144.2 / R1172.6.1 — CENTRAL CASE CHANGE NOTIFICATION
// ------------------------------------------------------------
// Announces a successfully committed browser CASE edit to the existing
// coordinator. This is a notification only; persistence remains owned by
// ConnectedCaseAutosave or the Standalone recovery listener.
function emitCommittedCaseChange(source, reason, metadata = null){
    const coordinator = window.CaseChangeCoordinator;
    if (!coordinator || typeof coordinator.emit !== "function") {
        return { accepted: false, reason: "coordinator-unavailable" };
    }
    return coordinator.emit({
        domain: "case",
        operation: "update",
        source: source,
        reason: reason || "workspace-commit",
        ...(metadata && typeof metadata === "object" ? metadata : {})
    });
}

// ------------------------------------------------------------
// BROWSER-LOCAL CASE COMMIT BOUNDARY — R1172.6
// ------------------------------------------------------------
// Historical call sites continue to await syncCurrentCase(), but the commit
// now means: translate derived mechanics, verify JSON serializability, and
// advance the browser commit version. No Flask/server copy is created.
function syncCurrentCase(){
    const version = ++caseSyncRequestedVersion;
    return Promise.resolve().then(function(){
        const activeCase = window.currentCase;
        if(!activeCase || typeof activeCase !== "object" || Array.isArray(activeCase)){
            throw new Error("There is no valid browser CASE to commit.");
        }

        const translationSucceeded = applyBrowserCaseParameterTranslation(activeCase);
        const snapshot = JSON.parse(JSON.stringify(activeCase));
        if(!snapshot || !snapshot.metadata || typeof snapshot.metadata !== "object") {
            throw new Error("Browser CASE commit failed: CASE metadata is missing.");
        }

        caseSyncCompletedVersion = version;
        window.__CASE_SYNC_STATE = {
            status: "committed",
            source: "browser-memory",
            version: version,
            parameterTranslationSucceeded: translationSucceeded,
            committedAt: new Date().toISOString()
        };
        window.dispatchEvent(new CustomEvent("case-sync-completed", {
            detail: window.__CASE_SYNC_STATE
        }));

        return {
            status: "ok",
            source: "browser-memory",
            version: version,
            parameterTranslationSucceeded: translationSucceeded
        };
    });
}

// R1496: block leaving parameter workspaces when a non-zero value has no
// selected clinical direction. Exact zero is valid without a direction.
function validateWorkspaceDirectionsBeforeLeave(workspaceName){
    const checks = [];
    const add = (label, inputId, radioName) => checks.push({label, inputId, radioName});
    if(workspaceName === "deformity"){
        for(const field of DEFORMITY_FIELDS) add(field.replace(/_/g," "), field, field + "_direction");
        if(document.getElementById("loc_enabled")?.checked){
            add("LOC AP offset", "loc_ap_offset", "loc_ap_direction");
            add("LOC lateral offset", "loc_lat_offset", "loc_lat_direction");
            add("LOC axial offset", "loc_axial_offset", "loc_axial_direction");
        }
    }else if(workspaceName === "mounting"){
        [
            ["AP offset","mount_ap_offset","mount_ap_offset_dir"],
            ["AP tilt","mount_ap_tilt","mount_ap_tilt_dir"],
            ["Lateral offset","mount_lat_offset","mount_lat_offset_dir"],
            ["Lateral tilt","mount_lat_tilt","mount_lat_tilt_dir"],
            ["Axial offset","mount_axial_offset","mount_axial_offset_dir"],
            ["Master rotation","mount_master_rotation","mount_master_rotation_dir"]
        ].forEach(x=>add(...x));
    }else if(workspaceName === "phases"){
        for(const field of PHASE_TARGET_FIELDS) add(field.replace(/_/g," "), "phase_"+field+"_value", "phase_"+field+"_direction");
    }else return true;

    const missing = checks.filter(item=>{
        const input = document.getElementById(item.inputId);
        if(!input || String(input.value).trim() === "") return false;
        const value = Number(input.value);
        if(!Number.isFinite(value) || value === 0) return false;
        return !document.querySelector(`input[name="${item.radioName}"]:checked`);
    });
    if(!missing.length) return true;
    alert("Cannot leave this page yet. Select a direction for each non-zero parameter:\n\n• " +
        missing.map(item=>item.label).join("\n• ") + "\n\nZero values do not require a direction.");
    document.getElementById(missing[0].inputId)?.focus();
    return false;
}
window.validateWorkspaceDirectionsBeforeLeave = validateWorkspaceDirectionsBeforeLeave;

// ============================================================
// WORKFLOW NVIGATION 
// ============================================================

function currentWorkspace(){
    const path = window.location.pathname;
    return path.replace("/", "");
}


function nextWorkspace(){
    const current = currentWorkspace();
    const index = WORKFLOW.indexOf(current);
    if(index < 0) return null;
    if(index >= WORKFLOW.length - 1) return null;
    return WORKFLOW[index + 1];
}


function previousWorkspace(){
    const current = currentWorkspace();
    const index = WORKFLOW.indexOf(current);
    if(index <= 0) return null;
    return WORKFLOW[index - 1];
}

function goNextWorkspace(){
    const next = nextWorkspace();
    const current = currentWorkspace();
    if(next && validateWorkspaceDirectionsBeforeLeave(current)) window.location.href = "/" + next;
}


function goPreviousWorkspace(){
    const previous = previousWorkspace();
    const current = currentWorkspace();
    if(previous && validateWorkspaceDirectionsBeforeLeave(current)) window.location.href = "/" + previous;
}

function initializeWorkflowButtons(){
    const previous =document.getElementById("previousButton");
    if(previous){previous.onclick = goPreviousWorkspace;}
    const next =document.getElementById("nextButton");
    if(next){next.onclick = goNextWorkspace;}
}

//  triggered when current_case is updated..
//jul 9, 2026 currently only patient_workspace has load case
// so it is used in the page only.. the fuction might be needed on other pages in future
function refreshCurrentWorkflow(){ 
    const path = window.location.pathname;

    if(path == "/patient"){
        if(typeof refreshPatientWorkflow === "function"){refreshPatientWorkflow();}}

    else if(path == "/deformity"){
        if(typeof refreshDeformityWorkflow === "function"){refreshDeformityWorkflow();}}

    else if(path == "/mounting"){
        if(typeof refreshMountingWorkflow === "function"){refreshMountingWorkflow();}}

    else if(path == "/frame"){
        if(typeof refreshFrameWorkflow === "function"){refreshFrameWorkflow();}}

    else if(path == "/phases"){
        if(typeof refreshPhasesWorkflow === "function"){refreshPhaseWorkflow();}}

    else if(path == "/treatment"){
        if(typeof refreshTreatmentWorkflow === "function"){refreshTreatmentWorkflow();}}

}

// ============================================================
// HELPER FUNCTIONS
// ============================================================
// work for input snd checkbox
function setValue(id, value){
    const e = document.getElementById(id);
    if(!e) return;
    if(e.type === "checkbox"){
        e.checked = !!value;
    }else{
        e.value = value;
    }
}

function getValue(id){
    const e = document.getElementById(id);
    if(!e){return "";}
    return e.value;
}

function setText(id,text){
    const e = document.getElementById(id);
    if(e){e.textContent = text;}
}


function setRadio(name, value){
    const radios = document.getElementsByName(name);
    for(const radio of radios){
        radio.checked = (radio.value === value);
    }
}

function getRadio(name){
    const radios = document.getElementsByName(name);
    for(const radio of radios){
        if(radio.checked){return radio.value;}
    }
    return null;
}

// R1489 — canonical clinical zero semantics: exact zero has no direction.
function r1489IsNumericZero(value){
    return value !== null && value !== undefined && String(value).trim() !== "" &&
        Number.isFinite(Number(value)) && Number(value) === 0;
}
function r1489NormalizePairDirection(pair){
    if(pair && typeof pair === "object" && r1489IsNumericZero(pair.value)) pair.direction = null;
    return pair;
}
function r1489SetDirectionForValue(radioName, value, direction){
    const canonical = r1489IsNumericZero(value) ? null : direction;
    setRadio(radioName, canonical);
    return canonical;
}
function r1489BindZeroDirectionInput(inputId, radioName){
    const input = document.getElementById(inputId);
    if(!input) return;
    input.oninput = function(){
        if(r1489IsNumericZero(this.value)) setRadio(radioName, null);
    };
}

function capitalize(text){
    if(!text){return "";}
    return (text.charAt(0).toUpperCase() +text.slice(1));
}

function formatFileSize(bytes){
    if(bytes < 1024){return bytes + " B"; }
    if(bytes < 1024 * 1024){return (bytes / 1024).toFixed(1) + " KB";}
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}


function populateTargetSummary(

    containerId,

    target

){

    const container =

        document.getElementById(

            containerId

        );

    if(!container){

        return;

    }

    container.innerHTML = `

        <div class="summaryCard">

            <div class="summaryHeader">

                <div>

                    <b>Translation</b>

                </div>

                <div>

                    <b>Rotation</b>

                </div>

            </div>

            <div class="summaryRow">
            
                <div>
            
                    ${Math.abs(Number(target.ap_translation.value) || 0)}
                    mm
                    ${capitalize(target.ap_translation.direction)}
            
                </div>
            
                <div>
            
                    ${Math.abs(Number(target.ap_angulation.value) || 0)}°
                    ${capitalize(target.ap_angulation.direction)}
            
                </div>
            
            </div>
            
            <div class="summaryRow">
            
                <div>
            
                    ${Math.abs(Number(target.lat_translation.value) || 0)}
                    mm
                    ${capitalize(target.lat_translation.direction)}
            
                </div>
            
                <div>
            
                    ${Math.abs(Number(target.lat_angulation.value) || 0)}°
                    ${capitalize(target.lat_angulation.direction)}
            
                </div>
            
            </div>
            
            <div class="summaryRow">
            
                <div>
            
                    ${Math.abs(Number(target.bone_length.value) || 0)}
                    mm
                    ${capitalize(target.bone_length.direction)}
            
                </div>
            
                <div>
            
                    ${Math.abs(Number(target.bone_rotation.value) || 0)}°
                    ${capitalize(target.bone_rotation.direction)}
            
                </div>
            
            </div>

        </div>

    `;

}

function renumberStages(c){

    c.treatment.stages.forEach(

        function(stage,index){

            // Preserve only genuine user names.
            // Renumber anything that still looks like a default phase name.

            if(
                stage.name === "" ||
                /^Phase\s+\d+$/.test(stage.name)
            ){

                stage.name =
                    "Phase " + (index + 1);

            }

        }

    );

}



function showPlannerOverlay(titleText, messageText, hintText) {
    const overlay = document.getElementById("plannerOverlay");

    if (overlay) {
        // Update the text content dynamically
        overlay.querySelector(".plannerOverlayTitle").textContent = titleText;
        overlay.querySelector(".plannerOverlayMessage").textContent = messageText;
        overlay.querySelector(".plannerOverlayHint").textContent = hintText;

        // Show the overlay
        overlay.classList.add("show");
    }
}


function hidePlannerOverlay(){

    const overlay =
        document.getElementById(
            "plannerOverlay"
        );

    if(overlay){

        overlay.classList.remove(
            "show"
        );

    }

}

// Bind only the inputs owned by the workspace being initialized.
// In the SPA, pass its cached container ID (for example, "workspace_deformity").
// In the legacy MPA, omit workspaceRoot and use the page's #workspace container.
function bindWorkspaceInputs(callback, workspaceRoot){

    let root;

    if (typeof workspaceRoot === "string") {
        root = document.getElementById(workspaceRoot);
        // Fail closed: never fall back to #workspaceHost if an explicit
        // workspace container is missing, because that would bind every workspace.
        if (!root) return;
    } else if (workspaceRoot) {
        root = workspaceRoot;
    } else {
        root = document.getElementById("workspace");
    }

    if (!root) return;

    root
        .querySelectorAll("input, textarea, select")
        .forEach(control=>{
            // One commit event per control; avoid duplicate async CASE writes.
            control.onchange = callback;
        });

}

function getPhaseStartingBoneState(c, stage){

    if(!stage){
        return null;
    }

    // If this phase already has a frozen starting state,
    // preserve it.
    if(stage.startBoneState){
        return structuredClone(
            stage.startBoneState
        );
    }

    // Phase 1 starts from the patient's current deformity.
    if(
        !stage.startBoneState &&
        c.deformity
    ){

        return {
            apTranslation:
                structuredClone(
                    c.deformity.ap_translation
                ),

            apAngulation:
                structuredClone(
                    c.deformity.ap_angulation
                ),

            latTranslation:
                structuredClone(
                    c.deformity.lat_translation
                ),

            latAngulation:
                structuredClone(
                    c.deformity.lat_angulation
                ),

            boneLength:
                structuredClone(
                    c.deformity.bone_length
                ),

            boneRotation:
                structuredClone(
                    c.deformity.bone_rotation
                )
        };
    }

    return null;
}


// ============================================================
// PATIENT
// ============================================================

async function populatePatient(){
    const c = await ensureCurrentCase();
    
    setValue("case_name",c.metadata.case_name);
    setValue("planner_mode",c.metadata.planner);
    setValue("case_created",c.metadata.case_created);
    setValue("case_modified",c.metadata.case_modified);
    setValue("file_saved",c.metadata.file_saved);
    setValue("version",c.metadata.version);

    setValue("patient_name",c.patient.patient_name);
    setValue("patient_id",c.patient.patient_id);
    setValue("surgeon",c.patient.surgeon);
    setValue("hospital",c.patient.hospital);  
    if(document.getElementById("notes")){
        setValue("notes",c.patient.notes || "");
    }
}

function collectPatient(){

    window.currentCase.metadata.case_name = getValue("case_name");
    window.currentCase.patient.patient_name = getValue("patient_name");
    window.currentCase.patient.patient_id = getValue("patient_id");
    window.currentCase.patient.surgeon = getValue("surgeon");
    window.currentCase.patient.hospital = getValue("hospital");
    window.currentCase.patient.notes = getValue("notes");
}

async function commitPatient(){
    collectPatient();
    await syncCurrentCase();
}

function refreshPatientWorkflow(){
    populatePatient();
}


// R1172.9.103 — reconstructed/current parameter source controls.
// CASE.mounting / CASE.deformity remain the current editable values.
// CASE.reconstruction.reconstructedParameters stores the last applied 3D baseline.
const R1172_RECONSTRUCTED_PARAMETER_PATHS = {
    mounting: {
        ap_offset: "mount_ap_offset", ap_tilt: "mount_ap_tilt",
        lat_offset: "mount_lat_offset", lat_tilt: "mount_lat_tilt",
        axial_offset: "mount_axial_offset", master_rotation: "mount_master_rotation"
    },
    deformity: {
        ap_translation: "ap_translation", ap_angulation: "ap_angulation",
        lat_translation: "lat_translation", lat_angulation: "lat_angulation",
        bone_length: "bone_length",
        "loc.ap": "loc_ap_offset", "loc.lat": "loc_lat_offset", "loc.axial": "loc_axial_offset"
    }
};

function r1172ReadParameterPath(object, path){
    return String(path).split(".").reduce((value, key) => value?.[key], object);
}
function r1172WriteParameterPath(object, path, value){
    const keys = String(path).split(".");
    const leaf = keys.pop();
    const parent = keys.reduce((target, key) => target?.[key], object);
    if(parent && leaf) parent[leaf] = value;
}

function r1172ParameterPairEqual(a, b){
    if(!a || !b) return false;
    const av = Number(a.value), bv = Number(b.value);
    return Number.isFinite(av) && Number.isFinite(bv) &&
        Math.round(av) === Math.round(bv) &&
        String(a.direction || "").toLowerCase() === String(b.direction || "").toLowerCase();
}

function r1172GetParameterSource(section, field){
    const c = window.currentCase;
    const baseline = r1172ReadParameterPath(c?.reconstruction?.reconstructedParameters?.[section], field);
    if(!baseline) return "Manual";
    return r1172ParameterPairEqual(r1172ReadParameterPath(c?.[section], field), baseline) ? "3D" : "Manual";
}

function r1172RefreshParameterSourceControls(rootId){
    const root = document.getElementById(rootId);
    if(!root || !window.currentCase) return;
    for(const [section, fields] of Object.entries(R1172_RECONSTRUCTED_PARAMETER_PATHS)){
        for(const [field, inputId] of Object.entries(fields)){
            const input = root.querySelector("#" + inputId);
            const row = input?.closest(".mountingRow");
            if(!row) continue;
            let source = row.querySelector(".parameterSource");
            if(!source){
                source = document.createElement("span");
                source.className = "parameterSource";
                source.setAttribute("aria-live", "polite");
                row.appendChild(source);
            }
            let reset = row.querySelector(".parameterReset");
            if(!reset){
                reset = document.createElement("button");
                reset.type = "button";
                reset.className = "parameterReset";
                reset.textContent = "Reset to 3D";
                reset.addEventListener("click", () => r1172ResetParameterTo3D(section, field, rootId));
                row.appendChild(reset);
            }
            const hasBaseline = !!r1172ReadParameterPath(window.currentCase?.reconstruction?.reconstructedParameters?.[section], field);
            const is3D = hasBaseline && r1172GetParameterSource(section, field) === "3D";
            source.textContent = is3D ? "3D" : "Manual";
            source.classList.toggle("is-3d", is3D);
            source.classList.toggle("is-manual", !is3D);
            reset.disabled = !hasBaseline || is3D;
            reset.title = !hasBaseline ? "No reconstructed baseline is available" : (is3D ? "Already at reconstructed value" : "Restore reconstructed value and direction");
        }
    }
    // Bone axial rotation and LOC are intentionally manual / not reconstructed by this solver.
    const manualFields = ["bone_rotation"];
    for(const inputId of manualFields){
        const input = root.querySelector("#" + inputId);
        const row = input?.closest(".mountingRow");
        if(!row) continue;
        let source = row.querySelector(".parameterSource");
        if(!source){ source = document.createElement("span"); source.className = "parameterSource"; row.appendChild(source); }
        source.textContent = "Manual";
        source.classList.remove("is-3d");
        source.classList.add("is-manual");
    }
}

async function r1172ResetParameterTo3D(section, field, rootId){
    const c = window.currentCase;
    const baseline = r1172ReadParameterPath(c?.reconstruction?.reconstructedParameters?.[section], field);
    if(!baseline || !r1172ReadParameterPath(c?.[section], field)) return;
    // R1515.27: Mounting values retain full precision in CASE/reference records.
    // populateMounting() rounds only the visible input. Keep the established
    // whole-number CASE behaviour for Deformity reset values.
    const restored = structuredClone(baseline);
    if(section !== "mounting" && restored && Number.isFinite(Number(restored.value))){
        restored.value = Math.round(Number(restored.value));
    }
    r1172WriteParameterPath(c[section], field, restored);
    // Mounting workspace reads its active role record, not the legacy c.mounting alias.
    // Persist the restored pair before populateMounting reloads the controls.
    if(section === "mounting") saveActiveReferenceMounting(c);
    if(section === "mounting") await populateMounting();
    else await populateDeformity();
    await syncCurrentCase();
    emitCommittedCaseChange(section, section + "-reset-to-3d");
    r1172RefreshParameterSourceControls(rootId);
}

// ============================================================
// DEFORMITY
// ============================================================
function r1246ResolveCaseLaterality(caseData){
    const normalize = value => {
        const side = String(value ?? "").trim().toLowerCase();
        return side === "l" ? "left" : side === "r" ? "right" : side;
    };
    // The explicit CASE-level field is canonical. Legacy aliases are consulted
    // only when the canonical field is absent, allowing a user selection to
    // resolve conflicting historical patient/metadata values.
    if(caseData?.laterality !== null && caseData?.laterality !== undefined && String(caseData.laterality).trim() !== "") {
        const canonical = normalize(caseData.laterality);
        return canonical === "left" || canonical === "right" ? canonical : null;
    }
    const values = [caseData?.patient?.laterality, caseData?.metadata?.laterality]
        .filter(value => value !== null && value !== undefined && String(value).trim() !== "")
        .map(normalize);
    if(values.some(value => value !== "left" && value !== "right")) return null;
    const unique = [...new Set(values)];
    return unique.length === 1 ? unique[0] : null;
}

async function populateDeformity(){
    const c = await ensureCurrentCase();
    //alert(JSON.stringify(c, null, 2));
    
    const deformity = c.deformity;
    const selectedLaterality = r1246ResolveCaseLaterality(c);
    setRadio("treated_tibia_laterality", selectedLaterality);
    const anatomyStatus = document.getElementById("treatedAnatomyStatus");
    if(anatomyStatus){
        const legacyValues = [c?.patient?.laterality, c?.metadata?.laterality]
            .filter(value => value !== null && value !== undefined && String(value).trim() !== "")
            .map(value => String(value).trim().toLowerCase())
            .map(value => value === "l" ? "left" : value === "r" ? "right" : value);
        const hasLegacyConflict = legacyValues.some(value => !["left", "right"].includes(value)) ||
            new Set(legacyValues).size > 1;
        anatomyStatus.textContent = selectedLaterality
            ? `Existing CASE side: ${selectedLaterality === "left" ? "Left tibia" : "Right tibia"}.`
            : hasLegacyConflict ? "Legacy laterality values conflict or are invalid. Please select the treated side."
            : "Not confirmed — select the treated side.";
    }
    for(const field of DEFORMITY_FIELDS){
        r1489NormalizePairDirection(deformity[field]);
        setValue(field, Math.round(Number(deformity[field].value)));
        const radios = document.getElementsByName(
            field + "_direction"
        );

        for(const radio of radios){
            radio.checked =
                radio.value === deformity[field].direction;
        }
    }

    setValue(
        "loc_enabled",
        c.deformity.loc.enabled
    );
    
    document.getElementById(
        "locSection"
    ).style.display =
        c.deformity.loc.enabled
        ? "block"
        : "none";
    
    r1489NormalizePairDirection(c.deformity.loc.ap);
    setValue(
        "loc_ap_offset",
        Math.round(Number(c.deformity.loc.ap.value))
    );
    setRadio(
        "loc_ap_direction",
        c.deformity.loc.ap.direction
    );
    
    r1489NormalizePairDirection(c.deformity.loc.lat);
    setValue(
        "loc_lat_offset",
        Math.round(Number(c.deformity.loc.lat.value))
    );
    setRadio(
        "loc_lat_direction",
        c.deformity.loc.lat.direction
    );
    
    r1489NormalizePairDirection(c.deformity.loc.axial);
    setValue(
        "loc_axial_offset",
        Math.round(Number(c.deformity.loc.axial.value))
    );
    setRadio(
        "loc_axial_direction",
        c.deformity.loc.axial.direction
    );
    r1172RefreshParameterSourceControls("workspace_deformity");
}


function getApprovedTreatmentPhaseNames(caseData = window.currentCase){
    const stages = caseData?.treatment?.stages;
    if(!Array.isArray(stages)) return [];
    return stages.filter(stage => stage && stage.status === "approved")
        .map(stage => stage.name || "Unnamed phase");
}

function requireNoApprovedPhasesForEdit(actionLabel){
    const approved = getApprovedTreatmentPhaseNames();
    if(!approved.length) return true;
    alert(
        "Cannot " + (actionLabel || "change shared treatment inputs") +
        " while an approved phase exists. Remove Approval for: " +
        approved.join(", ") +
        ". Any revised prescriptions must be approved again."
    );
    return false;
}
window.requireNoApprovedPhasesForEdit = requireNoApprovedPhasesForEdit;

async function collectDeformity(){
    if(!window.currentCase){
        return;
    }
    //alert("in collectDeformity ")
    //alert(JSON.stringify(window.currentCase, null, 2));
    for(const field of DEFORMITY_FIELDS){
        window.currentCase.deformity[field].value =
            Math.round(Number(document.getElementById(field).value));

        const radios = document.getElementsByName(field + "_direction");

        for(const radio of radios){
            if(radio.checked){window.currentCase.deformity[field].direction = radio.value;}
        }
        r1489NormalizePairDirection(window.currentCase.deformity[field]);
        if(r1489IsNumericZero(window.currentCase.deformity[field].value)) setRadio(field + "_direction", null);
    }

    window.currentCase.deformity.loc.enabled =
        document.getElementById(
            "loc_enabled"
        ).checked;
    
    window.currentCase.deformity.loc.ap.value =
        Math.round(Number(getValue("loc_ap_offset")));
    
    window.currentCase.deformity.loc.ap.direction =
        getRadio("loc_ap_direction");
    r1489NormalizePairDirection(window.currentCase.deformity.loc.ap);
    if(r1489IsNumericZero(window.currentCase.deformity.loc.ap.value)) setRadio("loc_ap_direction", null);
    
    
    window.currentCase.deformity.loc.lat.value =
        Math.round(Number(getValue("loc_lat_offset")));
    
    window.currentCase.deformity.loc.lat.direction =
        getRadio("loc_lat_direction");
    r1489NormalizePairDirection(window.currentCase.deformity.loc.lat);
    if(r1489IsNumericZero(window.currentCase.deformity.loc.lat.value)) setRadio("loc_lat_direction", null);
    
    
    window.currentCase.deformity.loc.axial.value =
        Math.round(Number(getValue("loc_axial_offset")));
    
    window.currentCase.deformity.loc.axial.direction =
        getRadio("loc_axial_direction");
    r1489NormalizePairDirection(window.currentCase.deformity.loc.axial);
    if(r1489IsNumericZero(window.currentCase.deformity.loc.axial.value)) setRadio("loc_axial_direction", null);    
    
}

async function commitDeformity(){

    if(!requireNoApprovedPhasesForEdit("change deformity parameters")){
        await populateDeformity();
        return false;
    }
    await collectDeformity();
    await syncCurrentCase();
    emitCommittedCaseChange("deformity", "deformity-commit");
    r1172RefreshParameterSourceControls("workspace_deformity");
}

function refreshDeformityWorkflow(){
    populateDeformity();
}

// ============================================================
// FRAME
// ============================================================
function getFrameStrutCatalogEntry(typeOrId){
    const catalog = window.HardwareStrutCatalog;
    if (!catalog) throw new Error("HardwareStrutCatalog is unavailable.");
    return catalog.getByType(typeOrId) || catalog.getByComponentId(typeOrId) || null;
}

function updateFrameStrutIndicator(index){
    const typeControl = document.getElementById("strut_type_" + index);
    const lengthControl = document.getElementById("strut" + index);
    const panel = document.getElementById("strut_range_" + index);
    if (!typeControl || !lengthControl || !panel) return;
    const item = getFrameStrutCatalogEntry(typeControl.value);
    const status = panel.querySelector(".frameRangeStatus");
    if (!item) {
        status.textContent = "Select catalog type";
        panel.classList.remove("is-out-of-range", "is-in-range");
        panel.setAttribute("aria-label", "S" + index + ": catalog strut type requires selection.");
        return;
    }
    const value = Number(lengthControl.value);
    const valid = Number.isFinite(value);
    const inRange = valid && value >= item.minLengthMm && value <= item.maxLengthMm;
    const span = item.maxLengthMm - item.minLengthMm;
    const pct = valid ? Math.max(0, Math.min(100, ((value-item.minLengthMm)/span)*100)) : 0;
    panel.querySelector(".frameRangeFill").style.width = pct + "%";
    panel.querySelector(".frameRangeMarker").style.left = pct + "%";
    panel.querySelector(".frameRangeMin").textContent = item.minLengthMm + " mm";
    panel.querySelector(".frameRangeMax").textContent = item.maxLengthMm + " mm";
    status.textContent = !valid ? "Enter a length" : (inRange ? "Within range" : (value < item.minLengthMm ? "Below minimum" : "Above maximum"));
    panel.classList.toggle("is-out-of-range", valid && !inRange);
    panel.classList.toggle("is-in-range", valid && inRange);
    panel.setAttribute("aria-label", "S" + index + ": " + (valid ? value + " mm" : "length not set") + "; " + item.displayName + " range " + item.minLengthMm + " to " + item.maxLengthMm + " mm; " + status.textContent);
}

function isFrameRingMountAllowed(role, ringType, masterTabRole){
    const canonicalRole = String(role || "").toUpperCase();
    const canonicalType = String(ringType || "FULL").toUpperCase();
    const canonicalMasterRole = String(
        masterTabRole || getValue("master_tab_ring_role") || "PROXIMAL"
    ).toUpperCase();
    // The master-tab ring is TAB-mounted only for both FULL and provisional
    // 5/8 rings. The opposite ring permits RING mounting only when FULL.
    return canonicalRole !== canonicalMasterRole && canonicalType === "FULL";
}

function updateFrameMountAvailability(role, ringType, masterTabRole){
    const ringRadio = document.querySelector('input[name="' + role + '_mount_location"][value="RING"]');
    const tabRadio = document.querySelector('input[name="' + role + '_mount_location"][value="TAB"]');
    const ringSupported = isFrameRingMountAllowed(role, ringType, masterTabRole);
    if (ringRadio) {
        ringRadio.disabled = !ringSupported;
        const label = ringRadio.closest("label");
        if (label) {
            label.classList.toggle("is-disabled", !ringSupported);
            label.setAttribute("aria-disabled", ringSupported ? "false" : "true");
            label.title = ringSupported
                ? "Ring mounting is available for this FULL opposite ring."
                : (String(role).toUpperCase() === String(masterTabRole || getValue("master_tab_ring_role") || "PROXIMAL").toUpperCase()
                    ? "The master-tab ring must use TAB mounting."
                    : "5/8 rings support TAB mounting only.");
        }
    }
    if (!ringSupported && ringRadio && ringRadio.checked && tabRadio) {
        ringRadio.checked = false;
        tabRadio.checked = true;
    }
    return ringSupported;
}

function refreshFrameMountAvailability(){
    const masterRole = String(getValue("master_tab_ring_role") || "PROXIMAL").toUpperCase();
    for (const role of ["proximal", "distal"]) {
        const typeControl = document.getElementById(role + "_ring_type");
        const ringType = String(typeControl?.value || "FULL").toUpperCase();
        updateFrameMountAvailability(role, ringType, masterRole);
        const note = document.getElementById(role + "_mount_note");
        if (note) {
            if (role.toUpperCase() === masterRole) {
                note.textContent = "Master-tab ring: TAB mounting only for both Full and 5/8 rings.";
            } else if (ringType === "FIVE_EIGHTHS") {
                note.textContent = "5/8 ring: TAB mounting only in the current provisional catalog definition.";
            } else {
                note.textContent = "Opposite Full ring: TAB or RING mounting is available.";
            }
        }
    }
}

async function populateFrame(){

    const c = await ensureCurrentCase();
    const frame = c.frame || (c.frame = {});
    ensureReferenceParameterRecords(c);
    const activeReference = c.referenceParameters[resolveCaseReferenceRole(c)];
    const cfg = frame.hardwareConfiguration || {};
    const rings = cfg.rings || {};
    setValue("proximal_ring_diameter", frame.proximal_ring_diameter);
    setValue("distal_ring_diameter", frame.distal_ring_diameter);
    setValue("proximal_ring_type", (rings.proximal && rings.proximal.ringType) || "FULL");
    setValue("distal_ring_type", (rings.distal && rings.distal.ringType) || "FULL");
    setValue("master_tab_ring_role", resolveCaseMasterTabRole(c));
    for (const role of ["proximal", "distal"]) {
        const ring = rings[role] || {};
        const mount = String(ring.mountLocation || "TAB").toUpperCase();
        setRadio(role + "_mount_location", mount);
    }
    // Apply the role-specific TAB-only rule after both selections are loaded.
    // If a newly selected master ring had RING saved, force TAB before editing.
    refreshFrameMountAvailability();
    const canonicalStruts = cfg.struts && typeof cfg.struts === "object" ? cfg.struts : {};
    const savedStruts = Array.isArray(frame.strutConfigurations) ? frame.strutConfigurations : [];
    const verificationMode = c.metadata?.planner === "verification";
    const suppliedDayZero = verificationMode ? getVerificationPrescriptionDayZero(c) : null;
    const dayZeroNote = document.getElementById("frameDayZeroSourceNote");
    if(dayZeroNote){
        if(suppliedDayZero){
            dayZeroNote.textContent = "Prescription Verification Day 0 is supplied by the selected " +
                (suppliedDayZero.source === "built_in" ? "built-in prescription" : "imported prescription") +
                ". These six physical S1-S6 initial lengths are read-only.";
        }else if(verificationMode){
            dayZeroNote.textContent = "The saved prescription uses a retired Day-1-start format. Re-import it using the required Day, S1-S6 format beginning at Day 0. Frame initial lengths are not used for verification.";
        }else{
            dayZeroNote.textContent = "Normal Planning uses the active reference's editable Frame initial lengths as Day 0.";
        }
    }
    for(let i=0;i<6;i++){
        const n = i + 1;
        const strutId = "S" + n;
        const roleLengths = activeReference ? activeReference.initialStrutLengths : frame.initial_strut_lengths;
        const length = Number((suppliedDayZero ? suppliedDayZero.values : roleLengths || [])[i]);
        const saved = canonicalStruts[strutId] || savedStruts.find(x => String(x.strutId || "").toUpperCase() === strutId) || savedStruts[i] || null;
        const catalogItem = saved ? getFrameStrutCatalogEntry(saved.componentId || saved.type) : window.HardwareStrutCatalog.inferTypeForLength(length);
        const selected = catalogItem || null;
        const typeControl = document.getElementById("strut_type_" + n);
        if (typeControl && !typeControl.options.length) {
            const unresolved = document.createElement("option");
            unresolved.value = "";
            unresolved.textContent = "Select type — review";
            typeControl.appendChild(unresolved);
            for (const item of window.HardwareStrutCatalog.entries) {
                const option = document.createElement("option");
                option.value = item.type;
                option.textContent = item.displayName + " (" + item.minLengthMm + "–" + item.maxLengthMm + " mm)";
                typeControl.appendChild(option);
            }
        }
        if (typeControl) typeControl.value = selected ? selected.type : "";
        setValue("strut" + n, Number.isFinite(length) ? length : (activeReference ? "" : (saved && Number.isFinite(Number(saved.initialLengthMm)) ? saved.initialLengthMm : "")));
        const lengthControl=document.getElementById("strut"+n);
        if(lengthControl){
            lengthControl.readOnly=!!verificationMode;
            lengthControl.setAttribute("aria-readonly", verificationMode ? "true" : "false");
            lengthControl.title=verificationMode ? "Day 0 is supplied by the selected prescription." : "Editable Frame Day-0 initial length.";
        }
        updateFrameStrutIndicator(n);
    }
}

// Resolve a ring component without silently downgrading its catalog revision.
// Preserve the exact selected revision when the ring type is unchanged. If a
// validated hardware migration is recorded and the live CASE has regressed to
// that migration's source revision, recover the target only when the saved
// reconstruction hardware baseline agrees with the migration target.
function resolveFrameRingComponent(catalog, hardwareRef, caseData, role, ringType, previous){
    const previousId = previous && previous.componentId ? String(previous.componentId) : null;
    const previousRevision = previous && (previous.componentRevision || previous.revision)
        ? String(previous.componentRevision || previous.revision) : null;

    if (previousId && previousRevision && String(previous.ringType || "").toUpperCase() === ringType) {
        const frame = caseData && caseData.frame || {};
        const history = Array.isArray(frame.hardwareMigrationHistory) ? frame.hardwareMigrationHistory : [];
        const reconstruction = caseData && caseData.reconstruction || {};
        const baselineRings = reconstruction.hardwareBasis && reconstruction.hardwareBasis.configuration &&
            reconstruction.hardwareBasis.configuration.rings;
        const baselineRing = baselineRings && baselineRings[role];
        for (let i = history.length - 1; i >= 0; i--) {
            const record = history[i];
            const targetRef = record && record.toHardwareRef;
            const fromRing = record && record.fromRingComponents && record.fromRingComponents[role];
            const toRing = record && record.toRingComponents && record.toRingComponents[role];
            if (!targetRef || !toRing || !fromRing) continue;
            if (targetRef.hardwareId !== hardwareRef.hardwareId || String(targetRef.revision) !== String(hardwareRef.revision)) continue;
            if (toRing.componentId !== previousId || fromRing.componentId !== previousId) continue;
            if (previousRevision !== String(fromRing.componentRevision) && previousRevision !== String(toRing.componentRevision)) continue;
            if (baselineRing && (baselineRing.componentId !== toRing.componentId ||
                String(baselineRing.componentRevision) !== String(toRing.componentRevision))) continue;
            const migrated = catalog.getComponent(toRing.componentId, toRing.componentRevision);
            if (migrated && migrated.ringType === ringType) return migrated;
        }
    }

    if (previousId && previousRevision && String(previous.ringType || "").toUpperCase() === ringType) {
        const exact = catalog.getComponent(previousId, previousRevision);
        if (exact && exact.ringType === ringType) return exact;
    }

    // For a newly selected ring type, use the selected hardware definition's
    // explicit default revision. Never choose the first matching catalog row:
    // the catalog intentionally retains multiple immutable revisions.
    const hardware = catalog.getHardware(hardwareRef.hardwareId, hardwareRef.revision);
    const preferred = hardware && hardware.defaultConfiguration && hardware.defaultConfiguration[role];
    if (preferred && String(preferred.ringType || "").toUpperCase() === ringType) {
        const exactDefault = catalog.getComponent(preferred.componentId, preferred.revision);
        if (exactDefault && exactDefault.ringType === ringType) return exactDefault;
    }

    const candidates = catalog.catalog.components.filter(item => item.ringType === ringType);
    if (candidates.length === 1) return candidates[0];
    throw new Error("No unambiguous catalog revision is available for the selected " + role + " " + ringType + " ring. The existing revision was not silently replaced.");
}

function collectFrame(){
    const frame = window.currentCase.frame;
    frame.proximal_ring_diameter = Number(getValue("proximal_ring_diameter"));
    frame.distal_ring_diameter = Number(getValue("distal_ring_diameter"));
    const selectedStruts = {};
    for(let i=1;i<=6;i++){
        const strutId = "S" + i;
        const length = Number(getValue("strut"+i));
        const item = getFrameStrutCatalogEntry(getValue("strut_type_" + i));
        if (!item) throw new Error("A valid catalog strut type must be selected for " + strutId + ".");
        if (!Number.isFinite(length)) throw new Error("A finite initial length is required for " + strutId + ".");
        selectedStruts[strutId] = {
            strutId, componentId:item.componentId, componentRevision:item.revision,
            family:item.family, type:item.type, productCode:item.productCode,
            initialLengthMm:length, minLengthMm:item.minLengthMm, maxLengthMm:item.maxLengthMm,
            visualAssetRef: (function(){
                // H5.5.36: visual asset identity is derived from the selected
                // mechanical catalog type; there is no independent visual-size field.
                const mapping = {
                    SHORT: { assetId: "asset.strut.standard.procedural-baseline", revision: "1.0.0" },
                    MEDIUM: { assetId: "asset.strut.standard.visual-prototype-v3", revision: "2.0.2" }
                };
                const visualRef = mapping[item.type];
                if (!visualRef) return null;
                return { ...visualRef };
            })()
        };
        updateFrameStrutIndicator(i);
    }
    // The former global strut_size is superseded by per-strut catalog selections.
    delete frame.strut_size;

    // H5.3: the structured hardware configuration is authoritative for ring
    // selection. Proximal and distal component choices are independent.
    if (window.HardwareConfiguration && window.HardwareCatalogR2) {
        const hardwareRef = frame.hardwareRef || {
            hardwareId: "project.hexapod.measured-standard", revision: "2.0.3"
        };
        const catalog = window.HardwareCatalogR2;
        const current = frame.hardwareConfiguration ||
            window.HardwareConfiguration.fromDefault(hardwareRef.hardwareId, hardwareRef.revision);
        const currentRings = current.rings || {};
        const selections = {
            proximal: getValue("proximal_ring_type") || "FULL",
            distal: getValue("distal_ring_type") || "FULL"
        };
        const raw = {
            hardwareRef,
            masterTabRingRole: getValue("master_tab_ring_role") || "PROXIMAL",
            struts: selectedStruts
        };
        for (const role of ["proximal", "distal"]) {
            const ringType = selections[role];
            const previous = currentRings[role] || {};
            const component = resolveFrameRingComponent(catalog, hardwareRef, window.currentCase, role, ringType, previous);
            raw[role] = {
                componentId: component.componentId,
                componentRevision: component.revision,
                ringType,
                nominalDiameterMm: component.geometry.nominalDiameterSelector.valueMm,
                diameterBasis: component.geometry.nominalDiameterSelector.basis,
                mountLocation: getRadio(role + "_mount_location") || previous.mountLocation || "TAB"
            };
        }
        const normalized = window.HardwareConfiguration.normalize(raw);
        if (!normalized.validation.valid) {
            throw new Error("Frame hardware configuration is invalid: " + normalized.validation.errors.join("; "));
        }
        frame.hardwareRef = JSON.parse(JSON.stringify(normalized.hardwareRef));
        frame.hardwareConfiguration = JSON.parse(JSON.stringify(normalized));
        // Solver compatibility adapter: derived from canonical S1-S6 config.
        frame.initial_strut_lengths = ["S1","S2","S3","S4","S5","S6"]
            .map(id => normalized.struts[id].initialLengthMm);
        saveActiveReferenceStruts(window.currentCase, frame.initial_strut_lengths);
        delete frame.strutConfigurations;
        delete frame.masterTabRingRole;
        // The legacy diameter fields remain temporarily for old consumers, but
        // are mirrors of the catalog-selected diameters, not independent inputs.
        frame.proximal_ring_diameter = normalized.rings.proximal.nominalDiameterMm;
        frame.distal_ring_diameter = normalized.rings.distal.nominalDiameterMm;
    }
}

async function commitFrame(){

    if(!requireNoApprovedPhasesForEdit("change Frame hardware or mounting configuration")){
        await populateFrame();
        return false;
    }
    collectFrame();
    await syncCurrentCase();
    emitCommittedCaseChange("frame", "frame-commit");

    // R1502: re-evaluate Adjustment-tab warnings against the newly committed
    // selected strut sizes. The prescription itself is unchanged.
    try{
        const existingPlan = buildContinuousAdjustmentPlanResult(window.currentCase);
        if(existingPlan && Array.isArray(existingPlan.strut_array) && existingPlan.strut_array.length){
            renderAdjustmentPlan(existingPlan);
        }
    }catch(refreshError){
        console.warn("R1502: Adjustment emphasis refresh after Frame commit was skipped.", refreshError);
    }

    // R1172.9.81: publish committed Frame hardware selections to an
    // already-open Three.js viewer. This refreshes the selected S1-S6
    // visual assets without requiring an application reload.
    if(typeof window.refreshThreePrototypeAfterPlanCommit === "function"){
        window.refreshThreePrototypeAfterPlanCommit();
    }
    // R1262: refresh the isolated static hardware inspection view after CASE commit.
    const frameInspection = document.getElementById("frameInspectionViewer");
    if(frameInspection && frameInspection.contentWindow && typeof frameInspection.contentWindow.refreshFramePreview === "function"){
        frameInspection.contentWindow.refreshFramePreview();
    }

}

function refreshFrameWorkflow(){
    populateFrame();
}

// R1364: read-only CASE consistency audit. This reports provenance and
// topology conflicts without mutating or migrating saved CASE data.
function auditCaseConfigurationConsistency(caseData){
    const c = caseData || {};
    const cfg = c.frame && c.frame.hardwareConfiguration || {};
    const rawRole = cfg.masterTabRingRole;
    const canonicalRole = rawRole == null ? null : String(rawRole).trim().toUpperCase();
    const errors = [];
    const warnings = [];
    if(canonicalRole !== "PROXIMAL" && canonicalRole !== "DISTAL") {
        errors.push({code:"CASE_MASTER_ROLE_MISSING_OR_INVALID", field:"frame.hardwareConfiguration.masterTabRingRole", value:rawRole ?? null});
    }
    const legacyMountRole = c.mounting && c.mounting.reference_role;
    if(legacyMountRole != null && String(legacyMountRole).trim() !== "") {
        const legacy = String(legacyMountRole).trim().toUpperCase();
        if(legacy !== "PROXIMAL" && legacy !== "DISTAL") {
            warnings.push({code:"LEGACY_MOUNT_ROLE_INVALID", field:"mounting.reference_role", value:legacyMountRole});
        } else if(canonicalRole && legacy !== canonicalRole) {
            warnings.push({code:"LEGACY_MOUNT_ROLE_STALE", field:"mounting.reference_role", value:legacyMountRole, canonicalRole});
        }
    }
    const expectedLayouts = canonicalRole === "DISTAL"
        ? {proximal:"THREE_STANDARD",distal:"MASTER_PLUS_TWO_STANDARD"}
        : {proximal:"MASTER_PLUS_TWO_STANDARD",distal:"THREE_STANDARD"};
    const rings = cfg.rings || {};
    for(const slot of ["proximal","distal"]) {
        const actual = rings[slot] && rings[slot].tabLayoutId;
        if(actual != null && String(actual).trim().toUpperCase() !== expectedLayouts[slot]) {
            errors.push({code:"RING_TAB_LAYOUT_ROLE_MISMATCH",field:"frame.hardwareConfiguration.rings."+slot+".tabLayoutId",value:actual,expected:expectedLayouts[slot],canonicalRole});
        }
    }
    const referenceRoleRaw = c.referenceRole || c.mounting?.reference_role || null;
    const referenceRole = referenceRoleRaw == null ? null : String(referenceRoleRaw).trim().toUpperCase();
    if(referenceRole !== "PROXIMAL" && referenceRole !== "DISTAL") {
        warnings.push({code:"MECHANICAL_REFERENCE_ROLE_MISSING_OR_INVALID",field:"referenceRole",value:referenceRoleRaw});
    }
    const stages = c.treatment && Array.isArray(c.treatment.stages) ? c.treatment.stages : [];
    stages.forEach((stage,index)=>{
        const prescription = stage && stage.prescription;
        // A newly created phase may carry an ungenerated placeholder such as
        // {generated:false,total_days:0}. It has no prescription provenance
        // yet and must not block animation of an already-generated phase.
        // Only inspect committed/generated prescriptions with trajectory rows.
        if(
            !prescription ||
            prescription.generated === false ||
            !Array.isArray(prescription.strut_array)
        ) return;
        const raw = prescription.reference_role;
        const role = raw == null || String(raw).trim()==="" ? null : String(raw).trim().toUpperCase();
        if(!role || (role !== "PROXIMAL" && role !== "DISTAL") || (referenceRole && role !== referenceRole)) {
            errors.push({code:"PRESCRIPTION_REFERENCE_ROLE_MISMATCH",field:"treatment.stages["+index+"].prescription.reference_role",value:raw ?? null,expected:referenceRole,phaseIndex:index,phaseName:String(stage.name || ("Phase "+(index+1)))});
        }
    });
    return {schemaVersion:"1.1.0",masterTabRingRole:canonicalRole,referenceRole,errors,warnings,valid:errors.length===0};
}
window.auditCaseConfigurationConsistency = auditCaseConfigurationConsistency;

// R1460: mechanical reference role and physical master-tab location are independent.
function resolveCaseMasterTabRole(caseData){
    const cfg = caseData && caseData.frame && caseData.frame.hardwareConfiguration;
    const canonical = cfg && cfg.masterTabRingRole;
    const legacyFrame = caseData && caseData.frame && caseData.frame.masterTabRingRole;
    const value = String(canonical || legacyFrame || "PROXIMAL").toUpperCase();
    if(value !== "PROXIMAL" && value !== "DISTAL") throw new Error("Master tab ring role must be PROXIMAL or DISTAL.");
    return value;
}
window.resolveCaseMasterTabRole = resolveCaseMasterTabRole;

function resolveCaseReferenceRole(caseData){
    const c = caseData || window.currentCase || {};
    const value = String(c.referenceRole || c.mounting?.reference_role || "PROXIMAL").toUpperCase();
    if(value !== "PROXIMAL" && value !== "DISTAL") throw new Error("Mechanical reference role must be PROXIMAL or DISTAL.");
    return value;
}
window.resolveCaseReferenceRole = resolveCaseReferenceRole;

// R1481: every committed phase prescription carries explicit provenance from
// the CASE reference-role record. Missing metadata may be filled at this
// commit boundary; contradictory metadata is rejected, never overwritten.
function stampPhasePrescriptionReferenceRole(prescription, caseData){
    if(!prescription || typeof prescription !== "object"){
        throw new Error("Cannot commit a phase prescription without a prescription object.");
    }
    const expected = resolveCaseReferenceRole(caseData);
    const topLevel = prescription.reference_role == null || String(prescription.reference_role).trim() === ""
        ? null : String(prescription.reference_role).trim().toUpperCase();
    const nestedRaw = prescription.mounting && prescription.mounting.reference_role;
    const nested = nestedRaw == null || String(nestedRaw).trim() === ""
        ? null : String(nestedRaw).trim().toUpperCase();
    if(topLevel && topLevel !== expected){
        throw new Error("Planner prescription reference role " + topLevel + " conflicts with CASE mechanical reference role " + expected + ".");
    }
    if(nested && nested !== expected){
        throw new Error("Planner prescription mounting reference role " + nested + " conflicts with CASE mechanical reference role " + expected + ".");
    }
    prescription.reference_role = expected;
    return prescription;
}
window.stampPhasePrescriptionReferenceRole = stampPhasePrescriptionReferenceRole;

function cloneReferenceMounting(m){
    if(!m || typeof m !== "object") return null;
    const fields=["ap_offset","ap_tilt","lat_offset","lat_tilt","axial_offset","master_rotation"];
    if(fields.some(k=>!m[k] || !Number.isFinite(Number(m[k].value)) || !m[k].direction)) return null;
    const out={}; fields.forEach(k=>out[k]={value:Number(m[k].value),direction:String(m[k].direction)});
    return out;
}

// R1463: one-time, evidence-backed DISTAL record for the exact default RIGHT
// FULL TAB/TAB construction. Values were obtained by reciprocal physical-frame
// inversion from the production PROXIMAL FK pose, including the -60/0 degree
// component clocking transfer, then verified through the production DISTAL FK.
// This is a stored case record, not a special solver interpretation path.
const R1463_DEFAULT_PROXIMAL_MOUNTING={
    ap_offset:{value:16,direction:"lateral"}, ap_tilt:{value:1,direction:"proximal"},
    lat_offset:{value:34,direction:"posterior"}, lat_tilt:{value:11,direction:"distal"},
    axial_offset:{value:46,direction:"proximal"}, master_rotation:{value:5,direction:"internal"}
};
const R1463_DEFAULT_DEFORMITY={
    ap_translation:{value:22,direction:"medial"}, ap_angulation:{value:6,direction:"valgus"},
    lat_translation:{value:1,direction:"posterior"}, lat_angulation:{value:14,direction:"anterior"},
    bone_length:{value:2,direction:"short"}, bone_rotation:{value:5,direction:"internal"}
};
const R1463_DEFAULT_STRUTS=[146,155,179,132,180,141];
const R1463_DISTAL_MOUNTING={
    ap_offset:{value:9.212073282751398,direction:"medial"},
    lat_offset:{value:24.37121386921667,direction:"posterior"},
    axial_offset:{value:113.0732927863516,direction:"distal"},
    ap_tilt:{value:2.9577426896472074,direction:"distal"},
    lat_tilt:{value:1.69581111959761,direction:"proximal"},
    master_rotation:{value:13.192586425250708,direction:"external"}
};
const R1463_DISTAL_STRUTS=[153.07863283113056,157.3286253969772,145.10100781151993,189.2768725864697,129.7791574276662,158.6788238379127];
function r1463SameMounting(a,b){
    const left=cloneReferenceMounting(a),right=cloneReferenceMounting(b);
    return !!left && !!right && JSON.stringify(left)===JSON.stringify(right);
}
function r1463SameFields(a,b){
    if(!a||!b)return false;
    return Object.keys(b).every(k=>a[k] && Number(a[k].value)===Number(b[k].value) && String(a[k].direction)===String(b[k].direction));
}
function r1463SameLengths(a,b){
    return Array.isArray(a)&&a.length===6&&a.every((v,i)=>Number.isFinite(Number(v))&&Math.abs(Number(v)-b[i])<1e-9);
}
function r1463CaseMatchesDefaultBasis(c,proxRecord){
    const cfg=c?.frame?.hardwareConfiguration||{};
    const hw=cfg.hardwareRef||c?.frame?.hardwareRef||c?.hardwareRef||{};
    const rings=cfg.rings||{};
    if(String(c?.laterality||'').toLowerCase()!=='right')return false;
    if(hw.hardwareId!=='project.hexapod.measured-standard'||String(hw.revision)!=='2.0.3')return false;
    if(!rings.proximal||!rings.distal)return false;
    if([rings.proximal,rings.distal].some(r=>String(r.ringType).toUpperCase()!=='FULL'||String(r.mountLocation).toUpperCase()!=='TAB'||r.componentId!=='project.ring.full-measured'||String(r.componentRevision)!=='1.0.4'||Number(r.nominalDiameterMm)!==180))return false;
    const struts=cfg.struts||{};
    if(['S1','S2','S3','S4','S5','S6'].some(id=>!struts[id]||struts[id].componentId!=='project.strut.standard.medium'||String(struts[id].componentRevision)!=='1.0.0'||String(struts[id].type).toUpperCase()!=='MEDIUM'||Number(struts[id].minLengthMm)!==126||Number(struts[id].maxLengthMm)!==193))return false;
    if(!r1463SameMounting(proxRecord?.mounting,R1463_DEFAULT_PROXIMAL_MOUNTING))return false;
    if(!r1463SameLengths(proxRecord?.initialStrutLengths,R1463_DEFAULT_STRUTS))return false;
    if(!r1463SameFields(c.deformity,R1463_DEFAULT_DEFORMITY))return false;
    return true;
}
function r1463DistalRecordHasUserData(record){
    if(!record || typeof record!=="object") return false;
    if(record.configured===true || record.migratedFromLegacy===true || record.calculationProvenance) return true;
    const mounting=record.mounting;
    if(mounting && typeof mounting==="object" && Object.values(mounting).some(field=>{
        if(field===null || field===undefined) return false;
        if(typeof field!=="object") return String(field).trim()!=="";
        return field.value!==null && field.value!==undefined && String(field.value).trim()!=="";
    })) return true;
    const lengths=record.initialStrutLengths;
    if(Array.isArray(lengths) && lengths.some(value=>value!==null && value!==undefined && String(value).trim()!=="")) return true;
    return false;
}
function r1463SeedCalculatedDistalRecord(c,records){
    const existing=records.DISTAL;
    if(r1463DistalRecordHasUserData(existing))return false;
    const proximal=records.PROXIMAL;
    if(!proximal || !proximal.configured || !r1463CaseMatchesDefaultBasis(c,proximal))return;
    records.DISTAL={
        mounting:JSON.parse(JSON.stringify(R1463_DISTAL_MOUNTING)),
        initialStrutLengths:R1463_DISTAL_STRUTS.slice(),
        configured:true,
        migratedFromLegacy:false,
        calculationProvenance:{
            method:"R1463_RECIPROCAL_PHYSICAL_COMPONENT_INVERSION",
            sourceReferenceRole:"PROXIMAL",targetReferenceRole:"DISTAL",laterality:"right",
            hardwareId:"project.hexapod.measured-standard",hardwareRevision:"2.0.3",
            componentClockingTransferDeg:{proximalFrom:0,distalFrom:-60,proximalTo:-60,distalTo:0},
            sourceMounting:JSON.parse(JSON.stringify(R1463_DEFAULT_PROXIMAL_MOUNTING)),
            sourceDeformity:JSON.parse(JSON.stringify(R1463_DEFAULT_DEFORMITY)),
            sourceInitialStrutLengths:R1463_DEFAULT_STRUTS.slice(),
            verifiedDistalDay0StrutLengths:R1463_DISTAL_STRUTS.slice(),
            validation:{manualTransformMaxAbsMatrixResidual:1.5e-14,day0FkMaxStrutResidualMm:2e-12,canonicalBoneMaxAbsMatrixResidual:2e-14,physicalRingToBoneLoopPreserved:true,componentClockingResolvedByHardwareAdapter:true}
        }
    };
    return true;
}
function r1463CalculatedPresetIsCurrent(c,record){
    const p=record?.calculationProvenance;
    if(!p || p.method!=="R1463_RECIPROCAL_PHYSICAL_COMPONENT_INVERSION")return true;
    const records=c.referenceParameters||{};
    return r1463CaseMatchesDefaultBasis(c,records.PROXIMAL) &&
        r1463SameMounting(record.mounting,R1463_DISTAL_MOUNTING) &&
        r1463SameLengths(record.initialStrutLengths,R1463_DISTAL_STRUTS) &&
        String(c.laterality||'').toLowerCase()===p.laterality &&
        p.hardwareId===(c.frame?.hardwareConfiguration?.hardwareRef?.hardwareId||c.frame?.hardwareRef?.hardwareId) &&
        String(p.hardwareRevision)==String(c.frame?.hardwareConfiguration?.hardwareRef?.revision||c.frame?.hardwareRef?.revision);
}

function getR1463DistalTestPresetStatus(caseData){
    const c=caseData || window.currentCase;
    if(!c) return {eligible:false,reason:"No active CASE is available."};
    const records=ensureReferenceParameterRecords(c);
    if(String(c.laterality||"").toLowerCase()!=="right") return {eligible:false,reason:"The development preset is only defined for the default RIGHT tibia case."};
    if(r1463DistalRecordHasUserData(records.DISTAL)) return {eligible:false,reason:"The DISTAL record already contains data; it will not be overwritten."};
    if(!records.PROXIMAL || !records.PROXIMAL.configured || !r1463CaseMatchesDefaultBasis(c,records.PROXIMAL)) return {eligible:false,reason:"The current case no longer matches the exact default RIGHT PROXIMAL test basis."};
    return {eligible:true,reason:"Eligible exact default RIGHT tibia test case."};
}
window.getR1463DistalTestPresetStatus=getR1463DistalTestPresetStatus;

function applyR1463DistalTestPreset(caseData){
    const c=caseData || window.currentCase;
    if(!c) throw new Error("No active CASE is available.");
    const status=getR1463DistalTestPresetStatus(c);
    if(!status.eligible) throw new Error(status.reason);
    const records=c.referenceParameters;
    if(!r1463SeedCalculatedDistalRecord(c,records)) throw new Error("The DISTAL test preset was not applied because the record is no longer empty.");
    const record=records.DISTAL;
    if(!record || !record.calculationProvenance || !r1463CalculatedPresetIsCurrent(c,record)) throw new Error("The calculated DISTAL test preset failed its post-application provenance check.");
    if(resolveCaseReferenceRole(c)==="DISTAL") activateReferenceParameterRecord(c,"DISTAL");
    return record;
}
window.applyR1463DistalTestPreset=applyR1463DistalTestPreset;

function ensureReferenceParameterRecords(caseData){
    const c=caseData || window.currentCase;
    if(!c) throw new Error("No active CASE is available.");
    // Legacy releases coupled the reference to the master-tab ring. Use that
    // value only once during migration when no explicit legacy reference exists.
    const activeLegacyRole=String(c.referenceRole || c.mounting?.reference_role || c.frame?.hardwareConfiguration?.masterTabRingRole || "PROXIMAL").toUpperCase();
    if(!c.referenceRole) c.referenceRole=(activeLegacyRole==="DISTAL"?"DISTAL":"PROXIMAL");
    if(!c.referenceParameters || typeof c.referenceParameters!=="object") c.referenceParameters={};
    for(const role of ["PROXIMAL","DISTAL"]){
        const existing=c.referenceParameters[role];
        if(existing && typeof existing==="object") continue;
        c.referenceParameters[role]=null;
    }
    // One-time legacy migration: assign the existing shared values only to the
    // role they actually represented. Never populate the opposite role.
    const role=String(activeLegacyRole)==="DISTAL"?"DISTAL":"PROXIMAL";
    if(!c.referenceParameters[role]){
        const mounting=cloneReferenceMounting(c.mounting);
        const lengths=Array.isArray(c.frame?.initial_strut_lengths) && c.frame.initial_strut_lengths.length===6
            ? c.frame.initial_strut_lengths.map(Number) : null;
        c.referenceParameters[role]={
            mounting,
            initialStrutLengths:lengths && lengths.every(Number.isFinite)?lengths:null,
            configured:!!(mounting && lengths && lengths.every(Number.isFinite)),
            migratedFromLegacy:true
        };
    }
    // R1466: calculated DISTAL example values are never seeded implicitly.
    // They remain available only through the explicit Developer Diagnostics action.
    return c.referenceParameters;
}
window.ensureReferenceParameterRecords=ensureReferenceParameterRecords;

function activateReferenceParameterRecord(caseData, role){
    const c=caseData || window.currentCase;
    const selected=String(role || c.referenceRole || "PROXIMAL").toUpperCase();
    if(selected!=="PROXIMAL" && selected!=="DISTAL") throw new Error("Invalid mechanical reference role.");
    const records=ensureReferenceParameterRecords(c);
    c.referenceRole=selected;
    const record=records[selected];
    if(!record){
        c.referenceParameters[selected]={mounting:null,initialStrutLengths:null,configured:false,migratedFromLegacy:false};
    }
    const active=c.referenceParameters[selected];
    if(active.mounting) c.mounting=JSON.parse(JSON.stringify(active.mounting));
    else c.mounting={ap_offset:{value:"",direction:"lateral"},ap_tilt:{value:"",direction:"proximal"},lat_offset:{value:"",direction:"posterior"},lat_tilt:{value:"",direction:"distal"},axial_offset:{value:"",direction:"proximal"},master_rotation:{value:"",direction:"internal"}};
    if(!c.frame) c.frame={};
    if(Array.isArray(active.initialStrutLengths)) {
        c.frame.initial_strut_lengths=active.initialStrutLengths.slice();
        const canonical=c.frame.hardwareConfiguration?.struts;
        if(canonical && typeof canonical==="object") ["S1","S2","S3","S4","S5","S6"].forEach((id,i)=>{
            if(canonical[id]) canonical[id].initialLengthMm=active.initialStrutLengths[i];
        });
    } else c.frame.initial_strut_lengths=[null,null,null,null,null,null];
    return active;
}
window.activateReferenceParameterRecord=activateReferenceParameterRecord;

function saveActiveReferenceMounting(caseData){
    const c=caseData || window.currentCase; const role=resolveCaseReferenceRole(c);
    const records=ensureReferenceParameterRecords(c); const current=cloneReferenceMounting(c.mounting);
    if(!current) throw new Error("Complete all six mounting parameters before committing this reference.");
    const record=records[role] || (records[role]={});
    const changed=!r1463SameMounting(record.mounting,current);
    record.mounting=current; record.configured=!!(record.initialStrutLengths && record.initialStrutLengths.length===6);
    if(changed) delete record.calculationProvenance;
}
window.saveActiveReferenceMounting=saveActiveReferenceMounting;

function saveActiveReferenceStruts(caseData, lengths){
    const c=caseData || window.currentCase; const role=resolveCaseReferenceRole(c);
    if(!Array.isArray(lengths) || lengths.length!==6 || !lengths.every(v=>Number.isFinite(Number(v)))) throw new Error("Six finite initial strut lengths are required.");
    const records=ensureReferenceParameterRecords(c); const record=records[role] || (records[role]={});
    const nextLengths=lengths.map(Number);
    const changed=!r1463SameLengths(record.initialStrutLengths,nextLengths);
    record.initialStrutLengths=nextLengths; record.configured=!!cloneReferenceMounting(record.mounting);
    if(changed) delete record.calculationProvenance;
    c.frame.initial_strut_lengths=record.initialStrutLengths.slice();
    const canonical=c.frame.hardwareConfiguration?.struts;
    if(canonical && typeof canonical==="object") ["S1","S2","S3","S4","S5","S6"].forEach((id,i)=>{
        if(canonical[id]) canonical[id].initialLengthMm=record.initialStrutLengths[i];
    });
}
window.saveActiveReferenceStruts=saveActiveReferenceStruts;

function assertActiveReferenceConfigured(caseData){
    const c=caseData || window.currentCase; const role=resolveCaseReferenceRole(c); const records=ensureReferenceParameterRecords(c); const r=records[role];
    if(!r || !r.configured || !cloneReferenceMounting(r.mounting) || !Array.isArray(r.initialStrutLengths) || r.initialStrutLengths.length!==6){
        throw new Error(role+" reference is not configured. Enter its own mounting parameters and six initial strut lengths before running the solver.");
    }
    if(!r1463CalculatedPresetIsCurrent(c,r)) throw new Error(role+" calculated reference preset is stale for the current laterality, proximal mounting, deformity, or hardware basis. Recalculate or edit and commit this reference before running the solver.");
    return true;
}
window.assertActiveReferenceConfigured=assertActiveReferenceConfigured;

// R1362: map physical tab layouts to anatomical ring slots for the selected
// master-tab role. Asset IDs identify layout geometry, not a permanent slot.
function resolveRingVisualAssetSelection(masterTabRingRole, ringType = "FULL"){
    const masterRole = String(masterTabRingRole || "PROXIMAL").toUpperCase();
    if(masterRole !== "PROXIMAL" && masterRole !== "DISTAL"){
        throw new Error("Master tab ring role must be PROXIMAL or DISTAL.");
    }
    const type = String(ringType || "FULL").toUpperCase();
    const fiveEighths = type === "FIVE_EIGHTHS";
    const masterAsset = fiveEighths
        ? { assetId: "asset.ring.proximal.master-tab.5-8", revision: "1.0.0" }
        : { assetId: "asset.ring.proximal.master-tab", revision: "1.0.0" };
    const standardAsset = fiveEighths
        ? { assetId: "asset.ring.distal.standard-tabs.5-8", revision: "1.0.0" }
        : { assetId: "asset.ring.distal.standard-tabs", revision: "1.0.0" };
    return {
        proximal: { ...(masterRole === "PROXIMAL" ? masterAsset : standardAsset), ringType: type,
            physicalLayout: masterRole === "PROXIMAL" ? "MASTER_PLUS_TWO_STANDARD" : "THREE_STANDARD" },
        distal: { ...(masterRole === "DISTAL" ? masterAsset : standardAsset), ringType: type,
            physicalLayout: masterRole === "DISTAL" ? "MASTER_PLUS_TWO_STANDARD" : "THREE_STANDARD" }
    };
}
window.resolveRingVisualAssetSelection = resolveRingVisualAssetSelection;


// ============================================================
// MOUNTING
// ============================================================

async function populateMounting(){
    const c = await ensureCurrentCase();
    ensureReferenceParameterRecords(c);
    const role=resolveCaseReferenceRole(c);
    const record=c.referenceParameters[role];
    const m=record && record.mounting;
    const selector=document.getElementById("mechanical_reference_role");
    if(selector) selector.value=role;
    const fields=[
      ["mount_ap_offset","ap_offset"],["mount_ap_tilt","ap_tilt"],
      ["mount_lat_offset","lat_offset"],["mount_lat_tilt","lat_tilt"],
      ["mount_axial_offset","axial_offset"],["mount_master_rotation","master_rotation"]
    ];
    for(const [id,key] of fields){
      if(m?.[key]) r1489NormalizePairDirection(m[key]);
      // R1515.27: retain the exact role-record value internally; round only
      // the Mounting workspace presentation to whole millimetres/degrees.
      const rawValue = m?.[key]?.value;
      setValue(id, m?.[key] && Number.isFinite(Number(rawValue)) ? Math.round(Number(rawValue)) : "");
    }
    r1489SetDirectionForValue("mount_ap_offset_dir",m?.ap_offset?.value,m?.ap_offset?.direction || "lateral");
    r1489SetDirectionForValue("mount_ap_tilt_dir",m?.ap_tilt?.value,m?.ap_tilt?.direction || "proximal");
    r1489SetDirectionForValue("mount_lat_offset_dir",m?.lat_offset?.value,m?.lat_offset?.direction || "posterior");
    r1489SetDirectionForValue("mount_lat_tilt_dir",m?.lat_tilt?.value,m?.lat_tilt?.direction || "distal");
    r1489SetDirectionForValue("mount_axial_offset_dir",m?.axial_offset?.value,m?.axial_offset?.direction || "proximal");
    r1489SetDirectionForValue("mount_master_rotation_dir",m?.master_rotation?.value,m?.master_rotation?.direction || "internal");
    r1172RefreshParameterSourceControls("workspace_mounting");
}

function collectMounting(){
    const c=window.currentCase; ensureReferenceParameterRecords(c);
    const ids=["mount_ap_offset","mount_ap_tilt","mount_lat_offset","mount_lat_tilt","mount_axial_offset","mount_master_rotation"];
    const raw=ids.map(id=>getValue(id));
    // An unconfigured reference may be selected and inspected before data entry.
    // Do not turn blank fields into zeroes or overwrite its record.
    if(raw.some(v=>v===null || v===undefined || String(v).trim()==="" || !Number.isFinite(Number(v)))) return false;
    const pairFromControls=(inputId,radioName)=>{
      const value=Number(getValue(inputId));
      const direction=r1489SetDirectionForValue(radioName,value,getRadio(radioName));
      return {value,direction};
    };
    c.mounting={
      ap_offset:pairFromControls("mount_ap_offset","mount_ap_offset_dir"),
      lat_offset:pairFromControls("mount_lat_offset","mount_lat_offset_dir"),
      axial_offset:pairFromControls("mount_axial_offset","mount_axial_offset_dir"),
      ap_tilt:pairFromControls("mount_ap_tilt","mount_ap_tilt_dir"),
      lat_tilt:pairFromControls("mount_lat_tilt","mount_lat_tilt_dir"),
      master_rotation:pairFromControls("mount_master_rotation","mount_master_rotation_dir")
    };
    saveActiveReferenceMounting(c);
    return true;
}

// R1463: changing the master-tab ring swaps each physical strut's proximal
// and distal attachment features. S1-S6 remain the same physical struts.
function transferReferenceAttachmentRoleSelection(configuration,fromRole,toRole){
    const from=String(fromRole||"").toUpperCase(),to=String(toRole||"").toUpperCase();
    if(from===to)return configuration?.strutAttachments||null;
    if(!configuration || !configuration.strutAttachments)return null;
    if(!["PROXIMAL","DISTAL"].includes(from)||!["PROXIMAL","DISTAL"].includes(to))throw new Error("Attachment role transfer requires PROXIMAL and DISTAL roles.");
    const ids=["S1","S2","S3","S4","S5","S6"],source=configuration.strutAttachments,next={};
    for(const id of ids){
        const pair=source[id];
        if(!pair || typeof pair.proximalFeatureId!=="string" || typeof pair.distalFeatureId!=="string" ||
           !pair.proximalFeatureId.startsWith("PROXIMAL_") || !pair.distalFeatureId.startsWith("DISTAL_")){
            throw new Error("Cannot switch master-tab reference: "+id+" does not have a complete anatomical proximal/distal attachment identity.");
        }
        next[id]={
            proximalFeatureId:pair.distalFeatureId.replace(/^DISTAL_/,"PROXIMAL_"),
            distalFeatureId:pair.proximalFeatureId.replace(/^PROXIMAL_/,"DISTAL_")
        };
    }
    return next;
}
window.transferReferenceAttachmentRoleSelection=transferReferenceAttachmentRoleSelection;

// R1463: the Frame workspace's existing Master Tab Location selector is the
// single user-facing control for both physical master-tab location and the
// active mechanical-reference parameter record. The two concepts remain
// separate in CASE data, but this workflow intentionally keeps them aligned.
async function changeFrameReferenceRole(nextRole){
    if(!requireNoApprovedPhasesForEdit("change the master-tab reference role")){
        await populateFrame();
        return false;
    }
    const c=window.currentCase; if(!c) return;
    const selected=String(nextRole || "").toUpperCase();
    if(selected!=="PROXIMAL" && selected!=="DISTAL") throw new Error("Reference / Master Tab Location must be PROXIMAL or DISTAL.");
    const currentReference=resolveCaseReferenceRole(c);
    const currentMaster=resolveCaseMasterTabRole(c);
    if(selected===currentReference && selected===currentMaster){
        if(typeof populateFrame==="function") await populateFrame();
        return;
    }

    // Persist the outgoing record from the still-visible controls before
    // changing either selector-backed CASE role.
    collectMounting();
    const outgoingLengths=Array.from({length:6},(_,i)=>{
        const raw=getValue("strut"+(i+1));
        return raw===null || raw===undefined || String(raw).trim()==="" ? NaN : Number(raw);
    });
    if(outgoingLengths.every(Number.isFinite)) saveActiveReferenceStruts(c,outgoingLengths);

    if(!c.frame) c.frame={};

    // R1465: a fresh CASE can display valid legacy Frame defaults before its
    // canonical hardwareConfiguration has ever been committed. Build that
    // canonical record from the live controls before transferring roles.
    // Temporarily restore the outgoing role in the selector so collectFrame()
    // records the current physical topology, not the user's requested target.
    if(!c.frame.hardwareConfiguration){
        const selector=document.getElementById("master_tab_ring_role");
        const requestedSelectorValue=selector ? selector.value : selected;
        try {
            if(selector) selector.value=currentMaster;
            collectFrame();
        } finally {
            if(selector) selector.value=requestedSelectorValue;
        }
        if(!c.frame.hardwareConfiguration){
            throw new Error("Frame hardware configuration could not be initialized from the current Frame selections. Check ring and strut selections, then try again.");
        }
    }

    // A configuration created by the older Frame collector may have canonical
    // rings/struts but no explicit attachment profile yet. In that case only,
    // derive the catalog-declared default physical endpoints. Never replace an
    // existing complete or partial user-selected profile.
    if(!c.frame.hardwareConfiguration.strutAttachments){
        const resolver=window.HardwareGeometryResolver;
        if(!resolver || typeof resolver.buildDefaultAttachmentProfile!=="function"){
            throw new Error("Frame attachment defaults are unavailable; cannot safely change Master Tab Location.");
        }
        const defaults=resolver.buildDefaultAttachmentProfile(c.frame.hardwareConfiguration);
        c.frame.hardwareConfiguration.strutAttachments=JSON.parse(JSON.stringify(defaults));
    }

    if(currentMaster!==selected){
        const transferred=transferReferenceAttachmentRoleSelection(c.frame.hardwareConfiguration,currentMaster,selected);
        if(!transferred) throw new Error("Frame attachment identities are unavailable; cannot safely change Master Tab Location.");
        c.frame.hardwareConfiguration.strutAttachments=transferred;
    }
    c.frame.hardwareConfiguration.masterTabRingRole=selected;
    const rings=c.frame.hardwareConfiguration.rings || {};
    const selectedRing=rings[selected.toLowerCase()];
    if(selectedRing && String(selectedRing.mountLocation || "TAB").toUpperCase()==="RING") selectedRing.mountLocation="TAB";

    // Activate only the selected role's own record. An unconfigured record
    // remains blank and is deliberately not populated from the other side.
    activateReferenceParameterRecord(c,selected);
    await populateFrame();
    await populateMounting();
    await syncCurrentCase();
    emitCommittedCaseChange("reference", "frame-master-tab-reference-change");
}
window.changeFrameReferenceRole=changeFrameReferenceRole;

// Retain the old callable name for any external integration, but route it
// through the single Frame selector workflow.
function changeMechanicalReferenceRole(nextRole){ return changeFrameReferenceRole(nextRole); }
window.changeMechanicalReferenceRole=changeMechanicalReferenceRole;

async function commitMounting(){

    if(!requireNoApprovedPhasesForEdit("change mounting parameters")){
        await populateMounting();
        return false;
    }
    collectMounting();
    await syncCurrentCase();
    emitCommittedCaseChange("mounting", "mounting-commit");
    r1172RefreshParameterSourceControls("workspace_mounting");
}

function refreshMountingWorkflow(){
    populateMounting();
}


// ============================================================
// TREATMENT
// ============================================================

// create default target
function createDefaultTarget(c){
    const stages =
        c.treatment.stages;
    
    // First stage
    if(stages.length === 0){
        return structuredClone(
            c.deformity
        );
    }
    // Otherwise copy previous stage
    return structuredClone(
        stages[
            stages.length - 1
        ].target
    );
}


async function addStage(){

    const c =
        await ensureCurrentCase();

    c.treatment.stages.push({

        id:
            crypto.randomUUID(),

        name:
            "",

        notes:
            "",

        // Actual bone state when this phase begins.
        // Filled when the phase is committed/approved.
        startBoneState:
            null,
        
        // Calculated final state produced by the planner.
        // This is used as the starting reference for
        // a later phase without recalculating this phase.
        recoveredFinalState:
            null,
        
        target:
            createDefaultTarget(c),
            
        // Generated prescription for this phase.
        prescription:
            null,

        duration:
            null,

        // Calendar dates for this phase.
        startDate:
            null,

        endDate:
            null,

        // target → planned → approved
        status:
            "target",

        // Timestamp when the plan is approved.
        approvedAt:
            null
    });

    renumberStages(c);

    c.treatment.selected_stage_id =
        c.treatment.stages[
            c.treatment.stages.length - 1
        ].id;

    await syncCurrentCase();
    emitCommittedCaseChange("phases", "phase-create");
    
    populatePhases();
    
    await populateTreatment();
}



async function deleteCurrentStage(){
    const c = await ensureCurrentCase();
    const stages =
        c.treatment.stages;
    if(stages.length===0){
        return;
    }

    const stage = currentStage();
    if(!stage){return;}
    if(stage.status === "approved"){
        alert("Remove Approval before deleting this phase.");
        return;
    }

    if(stages.length === 1){alert("At least one phase is required.");
        return;
    }
    
    const ok = confirm("Delete " +stage.name +" ?");

    if(!ok){return;}

    const index = stages.findIndex(s=>s.id===stage.id);

    stages.splice(index,1);
    renumberStages(c);
    if(stages.length===0){
        c.treatment.selected_stage_id =
            null;
    }else{
        const newIndex =
            Math.max(
                0,
                index-1
            );

        c.treatment.selected_stage_id =
            stages[newIndex].id;
    }

    await syncCurrentCase();
    emitCommittedCaseChange("phases", "phase-delete");
    populatePhases();

}

function bindNumericField(
    elementId,
    getter,
    setter
){

    document.getElementById(
        elementId
    ).oninput = async function(){

        const stage = currentStage();

        if(!stage){
            return;
        }
        if(stage.status === "approved"){
            this.value = getter(stage);
            alert("Remove Approval before changing phase targets.");
            return;
        }

        const numericValue = Number(this.value);
        setter(stage, numericValue);
        const targetField = elementId.replace(/^phase_/, "").replace(/_value$/, "");
        if(r1489IsNumericZero(this.value) && stage.target?.[targetField]){
            stage.target[targetField].direction = null;
            setRadio("phase_" + targetField + "_direction", null);
        }

        await syncCurrentCase();
        emitCommittedCaseChange("phases", "phase-target-value-change");

    };

}

function bindDirectionField(

    radioName,

    getter,

    setter

){

    const radios =
        document.getElementsByName(
            radioName
        );

    radios.forEach(

        function(radio){

            radio.onchange = async function(){

                if(!this.checked){
                    return;
                }

                const stage =
                    currentStage();

                if(!stage){
                    return;
                }
                if(stage.status === "approved"){
                    populatePhaseEditor();
                    alert("Remove Approval before changing phase targets.");
                    return;
                }

                const targetField = radioName.replace(/^phase_/, "").replace(/_direction$/, "");
                if(r1489IsNumericZero(stage.target?.[targetField]?.value)){
                    stage.target[targetField].direction = null;
                    setRadio(radioName, null);
                }else{
                    setter(stage, this.value);
                }

                await syncCurrentCase();
                emitCommittedCaseChange("phases", "phase-target-direction-change");

            };

        }

    );

}

function populatePhaseEditor(){

    const stage = currentStage();

    if(!stage){
        return;
    }

    document.getElementById(
        "stage_name"
    ).value = stage.name;

    document.getElementById(
        "stage_notes"
    ).value = stage.notes;


    document.getElementById(
        "phase_ap_translation_value"
    ).value =
        stage.target.ap_translation.value;
    
    document.getElementById(
        "phase_ap_angulation_value"
    ).value =
        stage.target.ap_angulation.value;
    
    document.getElementById(
        "phase_lat_translation_value"
    ).value =
        stage.target.lat_translation.value;
    
    document.getElementById(
        "phase_lat_angulation_value"
    ).value =
        stage.target.lat_angulation.value;
    
    document.getElementById(
        "phase_bone_length_value"
    ).value =
        stage.target.bone_length.value;
    
    document.getElementById(
        "phase_bone_rotation_value"
    ).value =
        stage.target.bone_rotation.value;
        
    for(const field of PHASE_TARGET_FIELDS) r1489NormalizePairDirection(stage.target[field]);
    const directionFields = [
        ["phase_ap_translation_direction", stage.target.ap_translation.direction],
        ["phase_ap_angulation_direction", stage.target.ap_angulation.direction],
        ["phase_lat_translation_direction", stage.target.lat_translation.direction],
        ["phase_lat_angulation_direction", stage.target.lat_angulation.direction],
        ["phase_bone_length_direction", stage.target.bone_length.direction],
        ["phase_bone_rotation_direction", stage.target.bone_rotation.direction]
    ];

    // Clear every group first. A null direction must visibly mean no selection;
    // otherwise the browser can retain a checked radio from the previously shown phase.
    for(const [radioName, direction] of directionFields){
        document.querySelectorAll(`input[name="${radioName}"]`).forEach(radio => {
            radio.checked = false;
        });
        if(direction !== null && direction !== undefined && direction !== ""){
            const selected = document.querySelector(
                `input[name="${radioName}"][value="${direction}"]`
            );
            if(selected) selected.checked = true;
        }
    }

    const isApprovedPhase = stage.status === "approved";
    for(const field of PHASE_TARGET_FIELDS){
        const valueInput = document.getElementById(`phase_${field}_value`);
        if(valueInput) valueInput.disabled = isApprovedPhase;
        const directionName = `phase_${field}_direction`;
        document.querySelectorAll(`input[name="${directionName}"]`).forEach(radio => {
            radio.disabled = isApprovedPhase;
        });
    }
    const zeroButton = document.getElementById("phase_zero_targets");
    if(zeroButton) zeroButton.disabled = isApprovedPhase;

    const stages = window.currentCase?.treatment?.stages || [];
    const stageIndex = stages.findIndex(item => item && item.id === stage.id);
    const isFirstPhase = stageIndex === 0;
    const deformity = window.currentCase?.deformity || {};
    for(const field of PHASE_TARGET_FIELDS){
        const button = document.getElementById(`phase_restore_${field}`);
        if(button){
            const sourceAvailable = isFirstPhase
                ? !!(deformity[field] && typeof deformity[field] === "object")
                : stageIndex > 0 && !!(stages[stageIndex - 1]?.target?.[field]);
            button.disabled = isApprovedPhase || !sourceAvailable;
            button.title = isFirstPhase
                ? (sourceAvailable ? "Restore this target from the corresponding deformity parameter" : "The corresponding deformity parameter is unavailable")
                : (sourceAvailable ? "Restore this target from the immediately preceding phase" : "No preceding phase target is available");
        }
    }
}

const PHASE_TARGET_FIELDS = [
    "ap_translation", "ap_angulation", "lat_translation",
    "lat_angulation", "bone_length", "bone_rotation"
];

async function zeroCurrentPhaseTargets(){
    const c = await ensureCurrentCase();
    const stage = currentStage();
    if(!stage) return false;
    if(stage.status === "approved"){
        alert("Remove Approval before changing phase targets.");
        return false;
    }
    ensureStageDefaults(stage);

    for(const field of PHASE_TARGET_FIELDS){
        stage.target[field].value = 0;
        stage.target[field].direction = null;
    }

    await syncCurrentCase();
    emitCommittedCaseChange("phases", "phase-targets-zeroed");
    populatePhaseEditor();
    return true;
}

async function restoreCurrentPhaseTarget(field){
    if(!PHASE_TARGET_FIELDS.includes(field)) return false;
    const c = await ensureCurrentCase();
    const stages = c.treatment.stages;
    const stage = currentStage();
    if(!stage) return false;
    if(stage.status === "approved"){
        alert("Remove Approval before changing phase targets.");
        return false;
    }

    // Resolve the restore source from the live ordered array at click time.
    // Phase 1 restores from the matching deformity parameter. Later phases
    // restore from the immediately preceding phase in the current order.
    // Stable IDs identify the selected phase; no Phase-N arithmetic is used.
    const index = stages.findIndex(item => item && item.id === stage.id);
    if(index < 0) return false;

    let sourceTarget = null;
    if(index === 0){
        sourceTarget = c.deformity?.[field] || null;
    }else{
        const previousStage = stages[index - 1];
        if(!previousStage) return false;
        ensureStageDefaults(previousStage);
        sourceTarget = previousStage.target?.[field] || null;
    }
    if(!sourceTarget || typeof sourceTarget !== "object") return false;

    ensureStageDefaults(stage);
    stage.target[field] = structuredClone(sourceTarget);

    await syncCurrentCase();
    emitCommittedCaseChange("phases", "phase-target-restored");
    populatePhaseEditor();
    return true;
}


function initializePhaseEditor(){

    const zeroTargetsButton = document.getElementById("phase_zero_targets");
    if(zeroTargetsButton){
        zeroTargetsButton.onclick = zeroCurrentPhaseTargets;
    }
    for(const field of PHASE_TARGET_FIELDS){
        const restoreButton = document.getElementById(`phase_restore_${field}`);
        if(restoreButton){
            restoreButton.onclick = () => restoreCurrentPhaseTarget(field);
        }
    }

    document.getElementById(
        "stage_name"
    ).oninput = async function(){

        const stage = currentStage();

        if(!stage){
            return;
        }

        stage.name = this.value;

        await syncCurrentCase();
        emitCommittedCaseChange("phases", "phase-name-change");

        populatePhases();

    };

    const stageNotesField = document.getElementById("stage_notes");

    // Keep the working CASE value synchronized while the user types.
    // Do not emit a semantic CASE event for every input keystroke.
    stageNotesField.oninput = async function(){

        const stage = currentStage();

        if(!stage){
            return;
        }

        stage.notes = this.value;

        await syncCurrentCase();

    };

    // A native change event fires once the edited value is committed
    // (normally when the user leaves the textarea).
    stageNotesField.onchange = async function(){

        const stage = currentStage();

        if(!stage){
            return;
        }

        stage.notes = this.value;

        await syncCurrentCase();
        emitCommittedCaseChange("phases", "phase-notes-change");

    };

    bindNumericField(
    
        "phase_ap_translation_value",
    
        stage => stage.target.ap_translation.value,
    
        (stage,value)=>{
            stage.target.ap_translation.value =
                value;
        }
    
    );
    
    bindNumericField(
    
        "phase_ap_angulation_value",
    
        stage => stage.target.ap_angulation.value,
    
        (stage,value)=>{
            stage.target.ap_angulation.value =
                value;
        }
    
    );
    
    bindNumericField(
    
        "phase_lat_translation_value",
    
        stage => stage.target.lat_translation.value,
    
        (stage,value)=>{
            stage.target.lat_translation.value =
                value;
        }
    
    );
    
    bindNumericField(
    
        "phase_lat_angulation_value",
    
        stage => stage.target.lat_angulation.value,
    
        (stage,value)=>{
            stage.target.lat_angulation.value =
                value;
        }
    
    );
    
    bindNumericField(
    
        "phase_bone_length_value",
    
        stage => stage.target.bone_length.value,
    
        (stage,value)=>{
            stage.target.bone_length.value =
                value;
        }
    
    );
    
    bindNumericField(
    
        "phase_bone_rotation_value",
    
        stage => stage.target.bone_rotation.value,
    
        (stage,value)=>{
            stage.target.bone_rotation.value =
                value;
        }
    
    );

    bindDirectionField(
    
        "phase_ap_translation_direction",
    
        stage => stage.target.ap_translation.direction,
    
        (stage,value)=>{
            stage.target.ap_translation.direction =
                value;
        }
    
    );
    
    bindDirectionField(
    
        "phase_ap_angulation_direction",
    
        stage => stage.target.ap_angulation.direction,
    
        (stage,value)=>{
            stage.target.ap_angulation.direction =
                value;
        }
    
    );
    
    bindDirectionField(
    
        "phase_lat_translation_direction",
    
        stage => stage.target.lat_translation.direction,
    
        (stage,value)=>{
            stage.target.lat_translation.direction =
                value;
        }
    
    );
    
    bindDirectionField(
    
        "phase_lat_angulation_direction",
    
        stage => stage.target.lat_angulation.direction,
    
        (stage,value)=>{
            stage.target.lat_angulation.direction =
                value;
        }
    
    );
    
    bindDirectionField(
    
        "phase_bone_length_direction",
    
        stage => stage.target.bone_length.direction,
    
        (stage,value)=>{
            stage.target.bone_length.direction =
                value;
        }
    
    );
    
    bindDirectionField(
    
        "phase_bone_rotation_direction",
    
        stage => stage.target.bone_rotation.direction,
    
        (stage,value)=>{
            stage.target.bone_rotation.direction =
                value;
        }
    
    );    
    
    
}



async function populatePhases(){
    //const c = await ensureCurrentCase();
    const c = await initializeTreatmentIfNeeded();
    const stages = c.treatment.stages;

    const container = document.getElementById("phase_tabs");
    container.innerHTML = "";
    //alert(JSON.stringify(stages, null, 2)); //******
    for(const stage of stages){
        const button = document.createElement("button");
        button.className = "moduleButton";
        button.innerText = stage.name;
        if(stage.id === c.treatment.selected_stage_id){
            button.classList.add("selectedTab");
        }
        button.onclick =
            async function(){
                c.treatment.selected_stage_id =
                    stage.id;
                await syncCurrentCase();
                populatePhases();
            };
        container.appendChild(button);
    }

    const addButton = document.createElement("button");
    addButton.className = "moduleButton";
    addButton.innerText = "+";
    addButton.onclick = addStage;
    container.appendChild(addButton);

    const deleteButton = document.createElement("button");
    deleteButton.className = "moduleButton";
    deleteButton.innerText = "🗑";
    deleteButton.onclick = deleteCurrentStage;
    container.appendChild(deleteButton);
    
    populatePhaseEditor();
    
    document.getElementById("plannerButton").onclick = function(){
            window.location.href = "/planner";
        };
}


function CollectPhases(){

    // nothing to collect yet

}

async function commitPhases(){
    CollectPhases();
    await syncCurrentCase();
    emitCommittedCaseChange("phases", "phases-commit");
}

function refreshPhasesWorkflow(){
    populatePhases();
}

// ============================================================
// STAGE
// ============================================================

async function populateStage(){

    await ensureCurrentCase();
    const stage = currentStage();
    if(!stage){
        return;
    }
    ensureStageDefaults(stage);
    await syncCurrentCase();
    setValue("stage_name",stage.name);
    setValue("stage_notes",stage.notes || "");
    //alert(JSON.stringify(stage.target, null, 2));
    for(const field of TARGET_FIELDS){
        r1489NormalizePairDirection(stage.target[field]);
        setValue("target_" + field,stage.target[field].value);
        setRadio("target_" + field + "_direction",stage.target[field].direction);
    }
    
}

function collectStage(){
    const stage = currentStage();
    if(!stage){
        return;
    }
    ensureStageDefaults(stage);

    stage.name = getValue("stage_name");
    stage.notes = getValue("stage_notes");
    for(const field of TARGET_FIELDS){
        stage.target[field].value = Number(getValue("target_" + field));
        stage.target[field].direction = r1489SetDirectionForValue(
            "target_" + field + "_direction", stage.target[field].value,
            getRadio("target_" + field + "_direction")
        );
    }
}

async function commitStage(){;
    collectStage();
    await syncCurrentCase();
    emitCommittedCaseChange("phases", "phase-stage-commit");

    // R1172.6: the committed CASE remains browser-owned; no server read-back.
    return window.currentCase;
}

function refreshStageWorkflow(){

    populateStage();

}

// ============================================================
// PLANNER
// ============================================================

async function populatePlanner(){
    await ensureCurrentCase();
    const stage = currentStage();
    if(!stage){
        return;
    }
    setText(
        "planner_stage_name",
        stage.name
    );
    setText(
        "planner_stage_notes",
        stage.notes || ""
    );
}

// ============================================================
// TREATEMENT PLAN
// ============================================================

function getVerificationPrescriptionSource(caseData){
    const api = window.HexapodPrescriptionVerification;
    if(!api || typeof api.fixedStrutRows !== "function"){
        throw new Error("Browser Prescription Verification rows are unavailable.");
    }
    const imported = caseData && caseData.treatment
        ? caseData.treatment.verification_prescription : null;
    if(imported){
        if(!Array.isArray(imported.strut_rows) || !imported.strut_rows.length){
            throw new TypeError("The imported Verification prescription is present but its strut_rows are missing or invalid.");
        }
        // Historical Day-0-inclusive records remain readable. R1470 Day-1-start
        // records are not silently reinterpreted: they must be re-imported using
        // the mandatory explicit Day column and Day-0-first contract.
        if(imported.day_zero_included === false){
            return {kind:"imported_legacy_day1", record:imported, rows:imported.strut_rows, includesDayZero:false};
        }
        if(Array.isArray(imported.day_numbers) && (
            imported.day_numbers.length !== imported.strut_rows.length ||
            imported.day_numbers.some((day,index)=>Number(day)!==index)
        )){
            throw new Error("The saved prescription Day column is inconsistent with its S1-S6 rows. Re-import the file using the required Day, S1, S2, S3, S4, S5, S6 format.");
        }
        return {kind:"imported", record:imported, rows:imported.strut_rows, includesDayZero:true};
    }
    const rows=api.fixedStrutRows();
    return {kind:"built_in", record:null, rows, includesDayZero:true};
}

function getVerificationPrescriptionDayZero(caseData){
    const source=getVerificationPrescriptionSource(caseData);
    if(!source.includesDayZero) return null;
    const row=source.rows[0];
    if(!Array.isArray(row) || row.length!==6) throw new TypeError("Verification Day 0 must contain exactly six strut lengths.");
    const values=row.map((value,index)=>Number(value));
    if(values.some(value=>!Number.isFinite(value)||value<=0)) throw new TypeError("Verification Day 0 must contain six positive finite physical S1-S6 lengths.");
    return {source:source.kind, values};
}

// R1470: a supplied prescription Day 0 is committed as the active Frame
// reference's explicit initial state. Keep the role record, legacy mirror and
// canonical resolver configuration synchronized before fingerprinting.
function syncVerificationDayZeroToCase(caseData){
    const c=caseData || window.currentCase;
    if(!c || c.metadata?.planner!=="verification") return false;
    const dayZero=getVerificationPrescriptionDayZero(c);
    if(!dayZero) return false; // Day 0 comes from the editable Frame fields.
    const before=Array.isArray(c.referenceParameters?.[resolveCaseReferenceRole(c)]?.initialStrutLengths)
        ? c.referenceParameters[resolveCaseReferenceRole(c)].initialStrutLengths.map(Number) : null;
    const changed=!before || before.length!==6 || before.some((value,index)=>value!==dayZero.values[index]);
    saveActiveReferenceStruts(c,dayZero.values);
    return changed;
}
window.getVerificationPrescriptionDayZero=getVerificationPrescriptionDayZero;
window.syncVerificationDayZeroToCase=syncVerificationDayZeroToCase;

function getPrescriptionVerificationRows(caseData){
    const source=getVerificationPrescriptionSource(caseData);
    if(!source.includesDayZero){
        throw new Error("This saved prescription uses the retired Day-1-start format. Re-import it with the required Day, S1, S2, S3, S4, S5, S6 columns beginning at Day 0.");
    }
    const sourceRows=source.rows;
    const validated=sourceRows.map((row,rowIndex)=>{
        if(!Array.isArray(row)||row.length!==6) throw new TypeError("Verification row "+rowIndex+" must contain exactly six strut lengths.");
        return row.map((value,strutIndex)=>{
            const number=Number(value);
            if(!Number.isFinite(number)||number<=0) throw new TypeError("Verification row "+rowIndex+", Strut "+(strutIndex+1)+" must be a positive finite number.");
            return number;
        });
    });
    if(validated.length>500) throw new Error("Prescription Verification is limited to 500 daily rows per import.");
    return validated;
}

function validateR1171_2PrescriptionVerificationResult(result, expectedRows){
    const fail = message => { throw new Error("Browser Prescription Verification returned an invalid result: " + message); };
    if(!result || typeof result !== "object") fail("result is not an object.");
    if(result.mode !== "prescription_verification") fail("mode is not prescription_verification.");

    const rows = result.strut_array;
    const physicalRows = result.physical_strut_array || rows;
    const physicalIds = result.physical_strut_ids || ["S1","S2","S3","S4","S5","S6"];
    const solverIds = result.strut_ids || ["S1","S2","S3","S4","S5","S6"];
    if(!Array.isArray(expectedRows) || !expectedRows.length) fail("the selected verification prescription is unavailable.");
    if(!Array.isArray(rows) || rows.length !== expectedRows.length || !Array.isArray(physicalRows) || physicalRows.length !== expectedRows.length) fail("row count does not match the selected verification prescription.");
    if(!Array.isArray(solverIds) || solverIds.length!==6 || new Set(solverIds).size!==6 || solverIds.some(id=>!/^S[1-6]$/.test(String(id)))) fail("solver strut_ids must be a permutation of S1-S6.");
    if(!Array.isArray(physicalIds) || physicalIds.length!==6 || physicalIds.some((id,i)=>id!=="S"+(i+1))) fail("physical prescription identity order must be S1-S6.");
    if(physicalRows.some((row,index) => !Array.isArray(row) || row.length !== 6 || row.some(value => !Number.isFinite(Number(value))))) fail("each physical prescription row must contain six finite strut lengths.");
    if(rows.some((row,index) => !Array.isArray(row) || row.length !== 6 || row.some(value => !Number.isFinite(Number(value))))) fail("each solver prescription row must contain six finite strut lengths.");
    if(physicalRows.some((row,index) => row.some((value,strutIndex) => Number(value) !== Number(expectedRows[index][strutIndex])))) fail("physical strut rows differ from the selected verification prescription.");
    const physicalIndex = Object.fromEntries(physicalIds.map((id,index)=>[id,index]));
    if(rows.some((row,index)=>row.some((value,strutIndex)=>Number(value)!==Number(physicalRows[index][physicalIndex[solverIds[strutIndex]]])))) fail("solver-order rows do not match their S1-S6 identity mapping.");

    const rowFields = ["daily_poses", "daily_ring_poses", "daily_bone_poses", "daily_ring_to_bone_poses", "clinical_metrics", "clinical_directions"];
    for(const key of rowFields){
        if(!Array.isArray(result[key]) || result[key].length !== rows.length){
            fail(key + " row count does not match the prescription.");
        }
    }

    const validMatrix = matrix => Array.isArray(matrix) && matrix.length === 4 &&
        matrix.every(row => Array.isArray(row) && row.length === 4 && row.every(value => Number.isFinite(Number(value))));
    if(!result.daily_poses.every(validMatrix)) fail("daily_poses contains an invalid 4×4 transform.");
    if(!result.daily_ring_poses.every(validMatrix)) fail("daily_ring_poses contains an invalid 4×4 transform.");
    if(!result.daily_bone_poses.every(validMatrix)) fail("daily_bone_poses contains an invalid 4×4 transform.");
    if(!result.daily_ring_to_bone_poses.every(validMatrix)) fail("daily_ring_to_bone_poses contains an invalid 4×4 transform.");
    if(!validMatrix(result.recovered_final_pose)) fail("recovered_final_pose is not a finite 4×4 transform.");

    if(result.days_needed !== rows.length - 1) fail("days_needed does not match the selected prescription.");
    if(result.number_of_days !== rows.length) fail("number_of_days does not match the selected prescription.");

    const check = result.prescription_check;
    if(!check || check.counts_match !== true || check.six_struts_each_day !== true || check.days_needed_check !== true){
        fail("prescription_check did not pass its structural checks.");
    }

    const diagnostics = result._r1170_1_diagnostics;
    if(!diagnostics || !Array.isArray(diagnostics.solver_diagnostics) || diagnostics.solver_diagnostics.length !== rows.length){
        fail("per-day FK diagnostics are missing or incomplete.");
    }
    if(diagnostics.solver_diagnostics.some(row => !row || row.success !== true)){
        fail("one or more daily FK solves did not report success.");
    }
    if(diagnostics.solver_diagnostics.some(row => !Number.isFinite(Number(row.residualRms)) || !Number.isFinite(Number(row.residualMaxAbs)))){
        fail("one or more daily FK residual diagnostics are missing or non-finite.");
    }
    return result;
}

// R1172.9.1249 — visible LEFT/RIGHT planner-to-animation diagnostic.
// This records the actual selected-phase result before the existing commit
// transaction. It does not alter planner inputs, poses, prescriptions, or CASE.
function renderR1249LateralityPlannerDiagnostic(caseData, stage, phaseResult, params){
    try{
        const side = String(caseData && caseData.laterality || "unknown").trim().toLowerCase();
        const key = side === "left" ? "left" : (side === "right" ? "right" : "unknown");
        const matrixX = matrix => Array.isArray(matrix) && Array.isArray(matrix[0])
            ? Number(matrix[0][3]) : NaN;
        const vector = value => Array.isArray(value)
            ? "[" + value.map(v => Number.isFinite(Number(v)) ? Number(v).toFixed(3) : String(v)).join(", ") + "]"
            : "not available";
        const field = (obj, name) => obj && obj[name] && typeof obj[name] === "object" ? obj[name] : null;
        const fieldText = item => item ? String(item.direction || "direction missing") + " " + String(item.value ?? "") : "not set";
        const direction = name => typeof getCaseClinicalPositiveDirection === "function"
            ? getCaseClinicalPositiveDirection(name, caseData && caseData.laterality) : "resolver unavailable";
        const rows = Array.isArray(phaseResult && phaseResult.strut_array) ? phaseResult.strut_array : [];
        const daily = Array.isArray(phaseResult && phaseResult.daily_poses) ? phaseResult.daily_poses : [];
        const m = caseData && caseData.mounting || {};
        const d = caseData && caseData.deformity || {};
        const t = stage && stage.target || {};
        const snapshot = {
            laterality:key,
            phase:String(stage && stage.name || stage && stage.id || "Phase"),
            clinical:{
                mounting_ap_offset:fieldText(field(m,"ap_offset")), mounting_ap_tilt:fieldText(field(m,"ap_tilt")),
                mounting_master_rotation:fieldText(field(m,"master_rotation")),
                deformity_ap_translation:fieldText(field(d,"ap_translation")), deformity_ap_angulation:fieldText(field(d,"ap_angulation")),
                deformity_bone_rotation:fieldText(field(d,"bone_rotation")),
                target_ap_translation:fieldText(field(t,"ap_translation")), target_ap_angulation:fieldText(field(t,"ap_angulation")),
                target_bone_rotation:fieldText(field(t,"bone_rotation"))
            },
            positive:{
                mounting_ap_offset:direction("mounting.ap_offset"), mounting_ap_tilt:direction("mounting.ap_tilt"),
                mounting_master_rotation:direction("mounting.master_rotation"), ap_translation:direction("ap_translation"),
                ap_angulation:direction("ap_angulation"), bone_rotation:direction("bone_rotation")
            },
            mechanical:{
                bone_prox_origin:params && params.BONE_PROX_ORIGIN ? params.BONE_PROX_ORIGIN.slice() : null,
                r_prox_angles:params && params.R_PROX_ANGLES ? params.R_PROX_ANGLES.slice() : null,
                clinical_offset:params && params.CLINICAL_OFFSET ? params.CLINICAL_OFFSET.slice() : null,
                clinical_angles:params && params.CLINICAL_ANGLES ? params.CLINICAL_ANGLES.slice() : null,
                target_offset:params && params.TARGET_OFFSET ? params.TARGET_OFFSET.slice() : null,
                target_angles:params && params.TARGET_ANGLES ? params.TARGET_ANGLES.slice() : null
            },
            startX:matrixX(phaseResult && phaseResult.start_pose),
            targetX:matrixX(phaseResult && phaseResult.target_pose),
            finalX:matrixX(phaseResult && phaseResult.recovered_final_pose),
            day0Struts:rows.length ? rows[0].slice() : null,
            finalStruts:rows.length ? rows[rows.length-1].slice() : null,
            fullStrutSchedule:rows.map(row=>row.slice()),
            days:Math.max(0,rows.length-1), dailyPoseCount:daily.length,
            complete:phaseResult && phaseResult.complete===true,
            dailyStrutSchedulePresent:rows.length>0 && rows.every(row=>Array.isArray(row)&&row.length===6&&row.every(v=>Number.isFinite(Number(v)))),
            explicitScheduleGeneratedFlag:phaseResult && phaseResult.schedule_generated===true,
            plannerMode:phaseResult && phaseResult.planner_mode || "not reported",
            status:phaseResult && phaseResult.status || "not reported",
            capturedAt:new Date().toISOString()
        };
        const history=window.__R1251_LATERALITY_PLANNER_HISTORY__||(window.__R1251_LATERALITY_PLANNER_HISTORY__={});
        history[key]=snapshot; window.__R1251_LATERALITY_PLANNER_LAST__=snapshot;
        let panel=document.getElementById("r1249LateralityPlannerDiagnosticPanel");
        if(!panel){
            panel=document.createElement("div"); panel.id="r1249LateralityPlannerDiagnosticPanel"; panel.setAttribute("data-developer-diagnostic", "true");
            panel.setAttribute("role","status"); panel.setAttribute("aria-live","polite");
            panel.style.cssText="font:12px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;padding:10px;margin:8px 0;border:2px solid #64748b;border-radius:6px;background:#f8fafc;color:#111827;";
            const anchor=document.getElementById("plannerRuntimeDiagnosticPanel");
            if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(panel,anchor.nextSibling);else document.body.appendChild(panel);
        }
        const fmt=v=>Number.isFinite(Number(v))?Number(v).toFixed(3):"not available";
        const vec=v=>vector(v);
        const describe=(label,item)=>{
            if(!item)return label+" | not run yet";
            const c=item.clinical,p=item.positive,mx=item.mechanical;
            return [
                label+" | Phase: "+item.phase+" | CASE laterality: "+item.laterality,
                "  MOUNTING AP offset: "+c.mounting_ap_offset+" | positive "+p.mounting_ap_offset+" | BONE_PROX_ORIGIN[0] "+fmt(mx.bone_prox_origin&&mx.bone_prox_origin[0]),
                "  MOUNTING AP tilt: "+c.mounting_ap_tilt+" | positive "+p.mounting_ap_tilt+" | R_PROX_ANGLES[2] "+fmt(mx.r_prox_angles&&mx.r_prox_angles[2]),
                "  MASTER rotation: "+c.mounting_master_rotation+" | positive "+p.mounting_master_rotation+" | R_PROX_ANGLES[0] "+fmt(mx.r_prox_angles&&mx.r_prox_angles[0]),
                "  DEFORMITY AP translation: "+c.deformity_ap_translation+" | positive "+p.ap_translation+" | CLINICAL_OFFSET[0] "+fmt(mx.clinical_offset&&mx.clinical_offset[0]),
                "  DEFORMITY AP angulation: "+c.deformity_ap_angulation+" | positive "+p.ap_angulation+" | CLINICAL_ANGLES[2] "+fmt(mx.clinical_angles&&mx.clinical_angles[2]),
                "  DEFORMITY bone rotation: "+c.deformity_bone_rotation+" | positive "+p.bone_rotation+" | CLINICAL_ANGLES[0] "+fmt(mx.clinical_angles&&mx.clinical_angles[0]),
                "  FULL MOUNTING: BONE_PROX_ORIGIN="+vec(mx.bone_prox_origin)+" R_PROX_ANGLES="+vec(mx.r_prox_angles),
                "  FULL DEFORMITY: CLINICAL_OFFSET="+vec(mx.clinical_offset)+" CLINICAL_ANGLES="+vec(mx.clinical_angles),
                "  PHASE TARGET: AP="+c.target_ap_translation+" | AP angle="+c.target_ap_angulation+" | bone rotation="+c.target_bone_rotation,
                "  TARGET MECHANICS: TARGET_OFFSET="+vec(mx.target_offset)+" TARGET_ANGLES="+vec(mx.target_angles),
                "  Start X: "+fmt(item.startX)+" | Target X: "+fmt(item.targetX)+" | Final X: "+fmt(item.finalX),
                "  Day-0 struts: "+vec(item.day0Struts)+" | Final struts: "+vec(item.finalStruts),
                "  Days: "+item.days+" | Daily poses: "+item.dailyPoseCount+" | Complete: "+item.complete,
                "  Daily strut rows present: "+item.dailyStrutSchedulePresent+" | explicit schedule_generated: "+item.explicitScheduleGeneratedFlag+" | planner mode: "+item.plannerMode+" | status: "+item.status
            ].join("\n");
        };
        const right=history.right||null,left=history.left||null;
        let comparison="\n\nRIGHT / LEFT COMPARISON\n";
        if(right&&left){
            for(const [label,path] of [["BONE_PROX_ORIGIN","bone_prox_origin"],["R_PROX_ANGLES","r_prox_angles"],["CLINICAL_OFFSET","clinical_offset"],["CLINICAL_ANGLES","clinical_angles"]]){
                const a=right.mechanical[path]||[],b=left.mechanical[path]||[];
                comparison+="  "+label+" LEFT-RIGHT: "+vec(a.map((v,i)=>Number(b[i])-Number(v)))+"\n";
            }
            comparison+="  Final pose X LEFT-RIGHT: "+fmt(left.finalX-right.finalX)+"\n";
            comparison+="  Full daily strut schedules identical: "+(JSON.stringify(left.fullStrutSchedule)===JSON.stringify(right.fullStrutSchedule)?"YES":"NO")+"\n";
            comparison+="  Full snapshots: window.__R1251_LATERALITY_PLANNER_HISTORY__";
        }else comparison+="Run the opposite laterality without refreshing this page to capture both sides.";
        panel.textContent="R1172.9.1251 · SIX-FIELD LATERALITY / MOUNTING DIAGNOSTIC\n\n"+describe("RIGHT",right)+"\n\n"+describe("LEFT",left)+"\n\nCURRENT RUN\n"+describe(key.toUpperCase(),snapshot)+comparison;
        panel.dataset.laterality=key; panel.dataset.phase=snapshot.phase;
    }catch(error){window.__R1251_LATERALITY_DIAGNOSTIC_ERROR__=String(error&&error.stack||error);}
}

// R1285 — visible Day-0 versus Planner start-pose and failed-FK trace.
// Diagnostic only: never mutates CASE, prescription, or planner inputs.
function renderR1285PlannerStartPoseDiagnostics(stage, diagnostics, fkDiagnostics = null){
    const source = diagnostics || {};
    const consistency = source.phaseStartConsistency || source;
    const fk = fkDiagnostics || source.fkDiagnostics || {};
    const lastFailure = fk.lastFkFailure || null;
    const lastAttempt = fk.lastFkAttempt || null;
    const payload = {
        phaseId: stage?.id || source.phaseId || null,
        phaseName: stage?.name || source.phaseName || null,
        phaseStartConsistency: consistency,
        day0DistalBonePose: source.day0DistalBonePose || null,
        boneToRingAnchor: source.boneToRingAnchor || null,
        ringToBone: source.ringToBone || null,
        day0StrutLengths: source.day0StrutLengths || null,
        fkDiagnostics: fk,
        lastFailedFkInputStruts: lastFailure?.struts || source.lastFailedFkInputStruts || lastAttempt?.struts || null
    };
    window.__R1285_PLANNER_START_POSE_DIAGNOSTICS__ = payload;

    let panel = document.getElementById('r1285PlannerStartPoseDiagnosticPanel');
    if(!panel){
        panel = document.createElement('pre');
        panel.id = 'r1285PlannerStartPoseDiagnosticPanel';
        panel.setAttribute('data-developer-diagnostic', 'true');
        panel.setAttribute('role', 'status');
        panel.setAttribute('aria-live', 'polite');
        panel.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;margin:8px 0;padding:10px;border:2px solid #b45309;border-radius:6px;background:#fffbeb;color:#292524;font:11px/1.45 monospace;';
        const anchor = document.getElementById('tp_planner_status') || document.getElementById('plannerRuntimeDiagnosticPanel');
        if(anchor?.parentNode) anchor.insertAdjacentElement('afterend', panel);
        else if(document.body) document.body.appendChild(panel);
    }

    const fmt = value => value == null ? 'not available' : JSON.stringify(value);
    panel.textContent = [
        'R1285 DAY-0 / PLANNER START-POSE CHECK',
        'Phase: ' + String(payload.phaseName || payload.phaseId || 'unknown'),
        'Reference role: ' + String(consistency.referenceRole || 'not reported'),
        'Start-state source: ' + String(consistency.startStateSource || 'not reported'),
        'Hardware fingerprint: ' + String(consistency.hardwareConfigurationFingerprint || 'not reported'),
        'Hardware resolver: ' + String(consistency.hardwareResolverVersion || 'not reported'),
        'Day-0 ring FK pose: ' + fmt(consistency.day0RingFkPose),
        'Day-0 ring transform: ' + fmt(consistency.day0RingTransform),
        'Planner start bone pose: ' + fmt(consistency.plannerStartBonePose),
        'Planner start ring transform: ' + fmt(consistency.plannerStartRingTransform),
        'Planner start ring FK pose: ' + fmt(consistency.plannerStartRingFkPose),
        'Day-0 versus Planner ring-pose difference: ' + fmt(consistency.day0VsPlannerRingPose),
        'Day-0 strut lengths: ' + fmt(payload.day0StrutLengths),
        'FK calls: ' + String(fk.fkCalls ?? 'not reported') + ' | failed FK calls: ' + String(fk.failedFkCalls ?? 'not reported'),
        'Last FK failure: ' + fmt(lastFailure),
        'Last failed FK input struts: ' + fmt(payload.lastFailedFkInputStruts),
        'Last FK attempt: ' + fmt(lastAttempt)
    ].join('\n');
    return payload;
}

async function runPlanner(phaseId){

// CASE synchronization remains part of the existing application contract.
// The normal planner calculation itself now runs in browser JavaScript.
await syncCurrentCase();

const c = await ensureCurrentCase();
if(!c){
    throw new Error("The current CASE is not available.");
}

// R1471: make a supplied Day 0 the active Frame/CASE state before the
// verification recovery context calculates its hardware fingerprint.
if(syncVerificationDayZeroToCase(c)){
    await syncCurrentCase();
    if(typeof window.noteCaseCommitted === "function") window.noteCaseCommitted("R1471 verification Day-0 synchronization");
    emitCommittedCaseChange("frame", "verification-day0-sync");
}

// R1172.9.16: Verification is a standalone prescription schedule. It does
// not require, select, or mutate a normal treatment phase.
if((c.metadata && c.metadata.planner) === "verification"){
    const api = window.HexapodPrescriptionVerification;
    if(!api || typeof api.run !== "function"){
        throw new Error("Browser Prescription Verification is unavailable. Check prescription_verification.js loading.");
    }

    const verificationRows = getPrescriptionVerificationRows(c);
    const result = validateR1171_2PrescriptionVerificationResult(api.run(c, { strutRows: verificationRows }), verificationRows);
    window.__R1171_2_PRESCRIPTION_VERIFICATION_RESULT__ = result;

    return result;
}

if(!c.treatment || !Array.isArray(c.treatment.stages)){
    throw new Error("The current CASE has no treatment phases.");
}

const requestedPhaseId = phaseId || c.treatment.selected_stage_id;
const stage = c.treatment.stages.find(s => s && s.id === requestedPhaseId);
if(!stage){
    throw new Error("No current phase is selected or the requested phase was not found.");
}

const executor = window.HexapodCasePhaseExecutor;
if(!executor || typeof executor.runTreatment !== "function"){
    throw new Error(
        "Browser planner modules are not ready. " +
        "Check that R1160/R1163/R1166/R1167/R1168 scripts loaded before app.js."
    );
}

// Run exactly the selected phase. The existing updateAdjustmentPlan()
// transaction remains responsible for approval, active-replan splicing,
// calendar decisions, downstream cascade, rollback, Undo and persistence.
let execution;
try{
    execution = await executor.runTreatment(c, { phaseId: stage.id });
}catch(plannerError){
    // R1285 failures can occur inside daily FK before runTreatment returns a
    // phase result. The executor attaches the exact failed inputs to the error.
    if(plannerError && plannerError._r1285_diagnostics){
        try{
            renderR1285PlannerStartPoseDiagnostics(
                stage,
                plannerError._r1285_diagnostics,
                plannerError._r1168_diagnostics
            );
        }catch(traceError){
            window.__R1285_PLANNER_START_POSE_DIAGNOSTIC_ERROR__ = String(traceError && traceError.stack || traceError);
        }
    }
    throw plannerError;
}
const phaseResult = Array.isArray(execution && execution.phase_results)
    ? execution.phase_results.find(item => item && item.phase_id === stage.id)
    : null;

if(!phaseResult){
    throw new Error("Browser planner returned no result for " + (stage.name || "the selected phase") + ".");
}

if(phaseResult._r1285_diagnostics){
    try{
        renderR1285PlannerStartPoseDiagnostics(stage, phaseResult._r1285_diagnostics, phaseResult._r1168_diagnostics);
    }catch(traceError){
        window.__R1285_PLANNER_START_POSE_DIAGNOSTIC_ERROR__ = String(traceError && traceError.stack || traceError);
    }
}

// Capture the real planner output before updateAdjustmentPlan commits it.
// Diagnostic failures are isolated and cannot block prescription generation.
try{
    const diagnosticParams = executor.buildParametersFromCase(c);
    renderR1249LateralityPlannerDiagnostic(c, stage, phaseResult, diagnosticParams);
}catch(diagnosticError){
    window.__R1249_LATERALITY_DIAGNOSTIC_ERROR__ = String(diagnosticError && diagnosticError.stack || diagnosticError);
}

// Strict-JS incomplete results are rejected. Python-compatibility mode may
// return a successfully generated fixed-duration schedule without claiming
// clinical target attainment; that schedule is allowed into the existing
// transaction, while phaseResult.complete remains false when target residuals
// remain.
if(phaseResult.complete !== true && phaseResult.schedule_generated !== true){
    const reason = phaseResult.termination_message || phaseResult.termination_reason || phaseResult.status || "unknown reason";
    const reports = Array.isArray(phaseResult.day_reports) ? phaseResult.day_reports : [];
    const fmt = value => Number.isFinite(Number(value)) ? Number(value).toFixed(6) : String(value);
    const fmtVector = values => Array.isArray(values) ? "[" + values.map(v => fmt(v)).join(", ") + "]" : "not reported";
    const dayTrace = reports.length
        ? reports.map(row => {
            const attempts = Array.isArray(row.candidate_attempts) ? row.candidate_attempts : [];
            const attemptText = attempts.map((attempt, attemptIndex) => {
                const candidates = Array.isArray(attempt.candidates) ? attempt.candidates : [];
                const candidateText = candidates.slice(0,3).map(candidate =>
                    "    " + candidate.method +
                    " | struts=" + fmtVector(candidate.prescription) +
                    " | movement=" + fmt(candidate.actualDailyTranslationMm) + " mm / " + fmt(candidate.actualDailyRotationDeg) + " deg" +
                    " | feasible=" + candidate.feasible +
                    " | target error=" + fmt(candidate.targetTranslationErrorMm) + " mm / " + fmt(candidate.targetRotationErrorDeg) + " deg" +
                    " | score=" + fmt(candidate.score) +
                    (candidate.selected ? " | SELECTED" : "")
                ).join("\n");
                return "  Attempt " + (attemptIndex + 1) + " | step scale=" + fmt(attempt.stepScale) +
                    " | proposed translation=" + fmtVector(attempt.proposedTranslation) +
                    " | ideal struts=" + fmtVector(attempt.idealStruts) + "\n" + candidateText;
            }).join("\n");
            return "Day " + row.day + " | accepted=" + (row.method || "candidate") +
                " | actual movement=" + fmt(row.actual_daily_translation_mm) + " mm / " + fmt(row.actual_daily_rotation_degrees) + " deg" +
                " | translation progress=" + fmt(row.translation_progress_mm) + " mm" +
                " | remaining=" + fmt(row.remaining_translation_mm) + " mm" +
                " | struts=" + fmtVector(row.prescription) +
                (attemptText ? "\n" + attemptText : "\n  Candidate-attempt details unavailable.");
          }).join("\n")
        : "No daily candidate reports were returned.";
    const failedAttemptTrace = phaseResult.failure_report && Array.isArray(phaseResult.failure_report.candidateAttempts)
        ? phaseResult.failure_report.candidateAttempts.map((attempt, attemptIndex) => {
            const candidates = Array.isArray(attempt.candidates) ? attempt.candidates : [];
            const finiteRange = values => {
                const valid = values.map(Number).filter(Number.isFinite);
                return valid.length ? fmt(Math.min(...valid)) + "–" + fmt(Math.max(...valid)) : "n/a";
            };
            const translationValues = candidates.map(candidate => candidate.actualDailyTranslationMm);
            const rotationValues = candidates.map(candidate => candidate.actualDailyRotationDeg);
            const translationLimit = Number(phaseResult.planner_configuration?.daily_movement_limit?.translation_mm ?? 1);
            const rotationLimit = Number(phaseResult.planner_configuration?.daily_movement_limit?.rotation_degrees ?? 1);
            const overTranslationCount = candidates.filter(candidate => Number(candidate.actualDailyTranslationMm) > translationLimit + 1e-6).length;
            const overRotationCount = candidates.filter(candidate => Number(candidate.actualDailyRotationDeg) > rotationLimit + 1e-6).length;
            const candidateText = candidates.slice(0,3).map(candidate =>
                "    " + candidate.method +
                " | struts=" + fmtVector(candidate.prescription) +
                " | movement=" + fmt(candidate.actualDailyTranslationMm) + " mm / " + fmt(candidate.actualDailyRotationDeg) + " deg" +
                " | feasible=" + candidate.feasible +
                " | target residual=" + fmt(candidate.finalTargetTranslationResidualMm) + " mm / " + fmt(candidate.finalTargetRotationResidualDeg) + " deg" +
                " | progress=" + fmt(candidate.translationProgressMm) + " mm / " + fmt(candidate.rotationProgressDeg) + " deg" +
                " | completed-dimension protection=" + [candidate.preservesCompletedTranslation, candidate.preservesCompletedRotation].join("/")
            ).join("\n") + (candidates.length > 3 ? "\n    ... " + (candidates.length - 3) + " additional candidates retained in the structured failure report." : "");
            return "FAILED DAY " + phaseResult.failure_report.day + " | attempt " + (attemptIndex + 1) +
                " | level=" + attempt.searchLevel + " | step scale=" + fmt(attempt.stepScale) +
                " | candidates=" + fmt(attempt.candidateCount) + " | feasible=" + fmt(attempt.feasibleCandidateCount) +
                " | movement ranges: translation=" + finiteRange(translationValues) + " mm, rotation=" + finiteRange(rotationValues) + " deg" +
                " | daily limits: translation=" + fmt(translationLimit) + " mm, rotation=" + fmt(rotationLimit) + " deg" +
                " | over-limit counts: translation=" + overTranslationCount + ", rotation=" + overRotationCount +
                " | completed dimensions: translation=" + !!attempt.completedDimensionsAtSearch?.translation + ", rotation=" + !!attempt.completedDimensionsAtSearch?.rotation +
                " | previous translation=" + fmtVector(attempt.previousTranslation) +
                " | proposed translation=" + fmtVector(attempt.proposedTranslation) +
                " | ideal struts=" + fmtVector(attempt.idealStruts) + "\n" + candidateText;
        }).join("\n")
        : "No failed-day candidate trace was returned.";
    const fk = phaseResult._r1168_diagnostics || {};
    const diagnostic = {
        phaseId: stage.id,
        phaseName: stage.name,
        target: stage.target || null,
        startPose: phaseResult.start_pose || null,
        day0Struts: Array.isArray(phaseResult.strut_array) ? phaseResult.strut_array[0] : null,
        completion: phaseResult.completion || null,
        dayReports: reports,
        failureReport: phaseResult.failure_report || null,
        fkDiagnostics: fk,
        terminationReason: reason
    };
    // Keep the complete structured trace available for inspection without
    // changing CASE data or the existing rollback/commit transaction.
    window.__R1169_BROWSER_PLANNER_LAST_FAILURE__ = diagnostic;
    throw new Error(
        "Browser planner did not complete " + (stage.name || "the selected phase") + ".\n\n" +
        "Reason: " + reason + "\n" +
        "Remaining translation: " + (phaseResult.completion && phaseResult.completion.remaining_translation_mm != null
            ? phaseResult.completion.remaining_translation_mm + " mm" : "not reported") + "\n" +
        "Remaining rotation: " + (phaseResult.completion && phaseResult.completion.remaining_rotation_degrees != null
            ? phaseResult.completion.remaining_rotation_degrees + "°" : "not reported") + "\n\n" +
        "R1169.7 CANDIDATE ATTEMPT TRACE\n" +
        "Phase target fields: " + JSON.stringify(stage.target || null) + "\n" +
        "Start pose translation: " + (phaseResult.start_pose ? fmtVector(phaseResult.start_pose.slice(0,3).map(r => r[3])) : "not reported") + "\n" +
        "Day-0 struts: " + fmtVector(diagnostic.day0Struts) + "\n" +
        dayTrace + "\n" + failedAttemptTrace + "\n" +
        "FK calls: " + (fk.fkCalls == null ? "not reported" : fk.fkCalls) +
        " | maximum FK RMS: " + (fk.maxFkRms == null ? "not reported" : fmt(fk.maxFkRms)) + " mm"
    );
}

return phaseResult;
}


async function populateTreatment(){

    const c =
        await initializeTreatmentIfNeeded();

    const stage =
        currentStage();


    if(
        !stage ||
        !stage.target ||
        Object.keys(
            stage.target
        ).length === 0
    ){

        document.getElementById(
            "phase_target_summary"
        ).innerHTML =
            "No target defined.<br><br>" +
            "Edit Phase to define the target.";

        return;

    }


    const startDateInput =
        document.getElementById(
            "tp_start_date"
        );

    if(startDateInput){

        // ----------------------------------------------------
        // Display the authoritative planned start date when
        // this phase is already planned.
        //
        // If the phase is not yet planned, display only the
        // current proposed date for the UI.
        //
        // The displayed value is NOT written to stage.startDate
        // merely by populating this field.
        // ----------------------------------------------------

        let displayDate =
            stage.startDate ||
            "";

        if(!displayDate){

            if(
                getCurrentPhaseIndex() === 0
            ){

                displayDate =
                    formatDateInputValue(
                        new Date()
                    );

            }
            else{

                const earliestDate =
                    getEarliestValidPhaseStartDate();

                if(earliestDate){

                    displayDate =
                        formatDateInputValue(
                            earliestDate
                        );

                }

            }

        }

        startDateInput.value =
            displayDate;

    }

    renderCurrentPhase();

    const approveButton = document.getElementById("approvePlanButton");
    const removeApprovalButton = document.getElementById("removeApprovalButton");
    const isApproved = stage.status === "approved";
    if(approveButton){
        approveButton.style.display = isApproved ? "none" : "";
        approveButton.disabled = isApproved;
    }
    if(removeApprovalButton){
        removeApprovalButton.style.display = isApproved ? "" : "none";
        removeApprovalButton.disabled = !isApproved;
    }
    if(startDateInput){
        startDateInput.disabled = isApproved;
        startDateInput.title = isApproved ? "Remove Approval before changing the approved treatment start date." : "";
    }
    const splitAdjustmentCheckbox = document.getElementById("splitAdjustmentCheckbox");
    if(splitAdjustmentCheckbox) splitAdjustmentCheckbox.disabled = isApproved;
    const dayNReplanCheckbox = document.getElementById("activeDayNReplanCheckbox");
    if(dayNReplanCheckbox){
        dayNReplanCheckbox.checked = stage.approvalWithdrawal?.replanMode === "dayN";
        dayNReplanCheckbox.disabled = !(isApproved || stage.approvalWithdrawal || stage.approvedAt);
        dayNReplanCheckbox.title = "Check to preserve existing treatment progress and use Day-N. Leave unchecked for a full Day-0 plan.";
    }
    const updatePlanButton = document.getElementById("updateAdjustmentPlanButton");
    if(updatePlanButton){
        updatePlanButton.disabled = isApproved;
        updatePlanButton.title = isApproved ? "Remove Approval before replanning. The revised plan must be approved again." : "";
    }

    // --------------------------------------------------------
    // Render the plan belonging to the selected phase only.
    // --------------------------------------------------------

    // R1333: a saved prescription whose reference role no longer matches
    // the CASE must not prevent the Treatment workspace from opening. Keep
    // the prescription untouched, show the exact mismatch, and do not build
    // or publish a viewer plan until the user regenerates it.
    const referenceRoleIssues = getTreatmentReferenceRoleIssues(c);
    renderTreatmentReferenceRoleStatus(referenceRoleIssues);

    const continuousPlan = referenceRoleIssues.length
        ? null
        : buildContinuousAdjustmentPlanResult(c);

    // R1172.9.23: capture the schedule resolved by Treatment itself.
    // This checkpoint runs even when the Three.js iframe has never been opened.

    if(
        continuousPlan
    ){
    
        renderAdjustmentPlan(
            continuousPlan
        );
    
    }
    else{
    
        const container =
            document.getElementById(
                "adjustmentPlanContainer"
            );
    
        if(container){
    
            container.innerHTML = "";
    
        }
    
    }

    populateTargetSummary(
        "current_state_summary",
        stage.target
    );

    populateTargetSummary(
        "phase_target_summary",
        stage.target
    );
setText(
        "tp_phase_name",
        stage.name
    );

}


function buildPlannerRecords(c){

    const planner = [];

    c.treatment.stages.forEach(

        (stage,index)=>{

            planner.push({

                phaseIndex:
                    index,

                phaseId:
                    stage.id,

                phaseName:
                    stage.name ||
                    ("Phase " + (index + 1)),

                target:
                    structuredClone(
                        stage.target
                    ),

                currentBoneState:
                    null,

                residual:
                    null,

                warnings:
                    [],

                status:
                    "Pending"

            });

        }

    );

    return planner;
}

function renderCurrentPhase(){

    const el =
        document.getElementById(
            "currentPhaseLink"
        );

    if(!el){
        return;
    }

    const stage =
        currentStage();

    if(!stage){

        el.textContent =
            "No phase";

        return;

    }

    const stages =
        window.currentCase
              .treatment
              .stages;

    const index =
        stages.findIndex(
            s => s.id === stage.id
        );

    el.textContent =
        `${stage.name} (${index + 1}/${stages.length}) ✎`;

}
function setPlannerStatus(message){

    const el =
        document.getElementById(
            "tp_planner_status"
        );

    if(!el){
        return;
    }

    el.textContent = message;

}

// R1327 — temporary, visible distal-planner transaction trace.
// Diagnostic only: does not change planner inputs or calculations.
function r1327PlannerTrace(message, detail = null){

    const state = window.__R1327_PLANNER_TRACE__ || (window.__R1327_PLANNER_TRACE__ = {
        startedAt: null,
        lastCheckpoint: null,
        entries: [],
        heartbeat: null,
        active: false
    });

    const now = new Date();
    const elapsed = state.startedAt ? ((now.getTime() - state.startedAt) / 1000).toFixed(1) + "s" : "—";
    const line = "[" + now.toLocaleTimeString() + " | +" + elapsed + "] " + message +
        (detail === null || detail === undefined ? "" : "\n" + (typeof detail === "string" ? detail : JSON.stringify(detail, null, 2)));

    if(!String(message).startsWith("HEARTBEAT")) state.lastCheckpoint = message;
    state.entries.push(line);
    if(state.entries.length > 24) state.entries.shift();

    let panel = document.getElementById("r1327PlannerTracePanel");
    const status = document.getElementById("tp_planner_status");
    if(!panel && status && status.parentNode){
        panel = document.createElement("pre");
        panel.id = "r1327PlannerTracePanel";
        panel.setAttribute("data-developer-diagnostic", "true");
        panel.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto;margin:8px 0 0;padding:8px;border:1px solid #b58b32;border-radius:5px;background:#fff8df;color:#332600;font:11px/1.4 monospace;";
        status.insertAdjacentElement("afterend", panel);
    }
    if(panel){
        panel.textContent = "R1327 PLANNER TRACE — diagnostic only\n" +
            "APP_BUILD: " + String(window.APP_BUILD || "unknown") + "\n" +
            "shared.js: " + ((Array.from(document.scripts).find(x => /shared\.js/.test(x.src) && x.src) || {}).src || "not found") + "\n" +
            "CASE role: " + (() => { try { return resolveCaseReferenceRole(window.currentCase); } catch (_) { return "missing"; } })() + "\n" +
            state.entries.join("\n\n");
        panel.scrollTop = panel.scrollHeight;
    }

    try { console.info("R1327 PLANNER TRACE", message, detail || ""); } catch(_) {}
}

function r1327StartPlannerTrace(){
    const state = window.__R1327_PLANNER_TRACE__ || (window.__R1327_PLANNER_TRACE__ = {entries:[]});
    state.startedAt = Date.now();
    state.entries = [];
    state.active = true;
    if(state.heartbeat) clearInterval(state.heartbeat);
    r1327PlannerTrace("TRANSACTION ENTERED");
    state.heartbeat = setInterval(() => {
        if(state.active) r1327PlannerTrace("HEARTBEAT — awaiting/current checkpoint: " + String(state.lastCheckpoint || "none"));
    }, 5000);
}

function r1327StopPlannerTrace(){
    const state = window.__R1327_PLANNER_TRACE__;
    if(!state) return;
    state.active = false;
    if(state.heartbeat){ clearInterval(state.heartbeat); state.heartbeat = null; }
}



function renderPlannerStatus(result){

    const warnings =
        document.getElementById("tp_warnings");

    if(!warnings){
        return;
    }

    let text =
        "<b>Planner Status</b><br>";

    text +=
        "Treatment Start: " +
        (
            result.treatment.start_date ||
            "(not set)"
        ) +
        "<br><br>";

    result.planner.forEach(
        p => {

            text +=
                "<b>" +
                p.phaseName +
                "</b><br>";

            text +=
                "Status : " +
                p.status +
                "<br><br>";

        }
    );

    warnings.innerHTML =
        text;
}

// ============================================================
// R1172.9.10 — COMPLETE ALL-DAYS SIMULATION FRAME INSPECTOR
//
// The inspector retains the exact prepared renderer contract by reference.
// It does not follow animation-day changes, duplicate the daily array, or
// recalculate geometry. Capture is an explicit developer action only.
// ============================================================
function publishSimulationDiagnosticsSnapshot(frameContract, caseData){
    const config = window.APP_CONFIG?.diagnostics;
    if(!config?.enabled || !config?.captureSimulationContract) return null;
    if(!frameContract || frameContract.contract !== "SimulationFrameV1" || !Array.isArray(frameContract.days)) return null;

    const c = caseData || window.currentCase || window.CASE || window.caseData || null;
    const stages = c?.treatment?.stages || [];
    const provenance = {
        case: "CASE STORED — patient/case parameters and treatment-stage prescriptions remain authoritative in window.currentCase.",
        contract: "DERIVED — SimulationFrameV1 is assembled by shared.js from the current CASE and simulation geometry.",
        static: {
            ring: "DERIVED FROM CASE — static ring radius is read from CASE parameters (ANCHOR_RADIUS).",
            bone: "APPLICATION / HARDWARE CONFIG — bone radius and section height come from DEFAULT_SIMULATION_HARDWARE.",
            proximalBoneOrigin: "CASE STORED — copied from CASE parameters (BONE_PROX_ORIGIN)."
        },
        phases: "DERIVED FROM CASE — phase identity, names, colors and dates are mapped from treatment stages.",
        days: "DERIVED FROM CASE — daily frames combine stored prescription rows/pose arrays and resolved mechanical geometry; strut endpoints and lengths are generated for renderer handoff."
    };

    const snapshot = {
        schema: "SimulationDiagnosticsV2",
        build: "R1172.9.10",
        source: "shared.js / prepareBrowserSimulationFrameV1",
        capturedAt: new Date().toISOString(),
        provenance,
        // Exact original contract reference. No field selection or daily-array copy.
        contractReference: frameContract,
        dayCount: frameContract.days.length,
        totalDays: Math.max(0, frameContract.days.length - 1),
        plannerHealth: (function(){
            const selectedId = c?.treatment?.selected_stage_id;
            let stage = stages.find(item => item && item.id === selectedId) || null;
            if(!stage){
                for(let i = stages.length - 1; i >= 0; i--){
                    if(stages[i]?.prescription?.planner_health){ stage = stages[i]; break; }
                }
            }
            return stage?.prescription?.planner_health || null;
        })()
    };

    window.SimulationDiagnostics = window.SimulationDiagnostics || {};
    window.SimulationDiagnostics.getSnapshot = function(){ return snapshot; };
    window.SimulationDiagnostics.getDiagnostics = function(){
        return {
            schema: snapshot.schema,
            build: snapshot.build,
            source: snapshot.source,
            capturedAt: snapshot.capturedAt,
            contract: snapshot.contractReference.contract,
            version: snapshot.contractReference.version,
            dayCount: snapshot.dayCount,
            totalDays: snapshot.totalDays,
            hasPlannerHealth: !!snapshot.plannerHealth
        };
    };
    window.dispatchEvent(new CustomEvent("simulation-diagnostics-updated", { detail: { captured: true, dayCount: snapshot.dayCount } }));
    return snapshot;
}

// Explicit developer action: capture the complete currently prepared contract.
window.SimulationDiagnostics = window.SimulationDiagnostics || {};
window.SimulationDiagnostics.captureCurrent = function(){
    const config = window.APP_CONFIG?.diagnostics;
    if(!config?.enabled || !config?.captureSimulationContract) {
        throw new Error("Simulation contract inspection is disabled in app_config.js.");
    }
    const contract = window.__CURRENT_SIMULATION_FRAME_V1__ || null;
    if(!contract) throw new Error("No prepared SimulationFrameV1 is available. Open the simulation first.");
    const caseData = window.currentCase || window.CASE || window.caseData || null;
    return publishSimulationDiagnosticsSnapshot(contract, caseData);
};

// ============================================================
// R1172.1 — LIVE PLAN-TO-ANIMATION REFRESH
//
// Builds and publishes SimulationFrameV1 without looking up an
// iframe, SVG Viewer, DOM element, or renderer API.
// Three.js consumes the renderer-neutral `frames` output through SimulationFrameV1.
// ============================================================
// R1407 — read-only all-day DISTAL physical rigid-assembly audit.
// Captures the exact renderer-neutral physical component poses produced by
// the geometry builder. It does not alter CASE, plans, poses, or viewer frames.
function captureR1366DistalTransformAudit(c, plan, frames, solverReferenceRingToReferenceBone, physicalReferenceRingToReferenceBone){
    if(String(resolveCaseReferenceRole(c)||'').toUpperCase()!=='DISTAL') return;
    const rawMode=String(plan?.mode || (c?.metadata?.planner==='verification'?'prescription_verification':'normal_planning'));
    const mode=rawMode==='verification'?'prescription_verification':(rawMode==='normal'?'normal_planning':rawMode);
    const expectedDayCount=Array.isArray(plan?.strut_array)?plan.strut_array.length:0;
    const dailyPoseCount=Array.isArray(plan?.daily_poses)?plan.daily_poses.length:0;
    const dailyRingPoseCount=Array.isArray(plan?.daily_ring_poses)?plan.daily_ring_poses.length:0;
    const planArraysAligned=expectedDayCount>0&&dailyPoseCount===expectedDayCount&&dailyRingPoseCount===expectedDayCount;
    const captureComplete=planArraysAligned&&Array.isArray(frames)&&frames.length===expectedDayCount;
    const matrix = v => Array.isArray(v) ? v.map(row=>Array.isArray(row)?row.map(Number):row) : null;
    const vector = v => Array.isArray(v) ? v.map(Number) : null;
    const valid4 = m => Array.isArray(m) && m.length===4 && m.every(r=>Array.isArray(r)&&r.length===4&&r.every(x=>Number.isFinite(Number(x))));
    const det3 = m => m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
    const rotationError = m => {
        if(!valid4(m)) return null;
        let e=0;
        for(let i=0;i<3;i++) for(let j=0;j<3;j++){
            let dot=0; for(let k=0;k<3;k++) dot+=Number(m[k][i])*Number(m[k][j]);
            e=Math.max(e,Math.abs(dot-(i===j?1:0)));
        }
        return e;
    };
    const relative = (bone,ring) => valid4(bone)&&valid4(ring) ? simMat4Multiply(simInverseRigid(bone),ring) : null;
    const samples = (frames||[]).map((f,day)=>{
        const bone=matrix(f?.proximalBonePose), ring=matrix(f?.proximalRingPose);
        const rel=relative(bone,ring);
        return {
            day:Number.isInteger(f?.day)?f.day:day,
            strutLengths:vector(plan?.strut_array?.[day]),
            dailyPose:matrix(plan?.daily_poses?.[day]),
            dailyRingPose:matrix(plan?.daily_ring_poses?.[day]),
            solverRingToBoneAnchor:matrix(plan?.solver_ring_to_bone_anchor),
            solverBoneToRingAnchor:matrix(plan?.solver_bone_to_ring_anchor),
            solverReferenceRingToReferenceBone:matrix(solverReferenceRingToReferenceBone),
            physicalReferenceRingToReferenceBone:matrix(physicalReferenceRingToReferenceBone),
            solverBonePose:matrix(f?.matrix_db),
            physicalProximalBonePose:bone,
            physicalProximalRingPose:ring,
            physicalRingToBoneRelative:rel,
            physicalBoneRotationDeterminant:valid4(bone)?det3(bone):null,
            physicalRingRotationDeterminant:valid4(ring)?det3(ring):null,
            relativeRotationDeterminant:valid4(rel)?det3(rel):null,
            physicalBoneOrthogonalityMaxError:rotationError(bone),
            physicalRingOrthogonalityMaxError:rotationError(ring),
            relativeOrthogonalityMaxError:rotationError(rel),
            frameMatrixDr:matrix(f?.matrix_dr),
            struts:(f?.struts||[]).map(pair=>Array.isArray(pair)?pair.map(vector):null)
        };
    });
    const maxMatrixDelta=(a,b)=>{
        if(!valid4(a)||!valid4(b)) return null;
        let value=0; for(let r=0;r<4;r++) for(let c=0;c<4;c++) value=Math.max(value,Math.abs(Number(a[r][c])-Number(b[r][c])));
        return value;
    };
    for(const sample of samples){
        const R=sample.solverRingToBoneAnchor,Q=sample.dailyRingPose,A=sample.solverBoneToRingAnchor;
        const solverComposition=valid4(R)&&valid4(Q)&&valid4(A)?simMat4Multiply(simMat4Multiply(R,Q),A):null;
        const reconstructed=valid4(solverComposition)?simInverseRigid(solverComposition):null;
        sample.solverComposition=solverComposition;
        sample.solverCanonicalPoseReconstructed=reconstructed;
        sample.solverCanonicalPoseMaxAbsError=maxMatrixDelta(reconstructed,sample.dailyPose);
    }
    const baseline=samples.find(x=>x.day===0)?.physicalRingToBoneRelative||null;
    const drift=(a,b)=>{
        if(!valid4(a)||!valid4(b)) return {translationMm:null,rotationDeg:null,maxAbsMatrixElement:null};
        let max=0; for(let r=0;r<4;r++)for(let c=0;c<4;c++)max=Math.max(max,Math.abs(a[r][c]-b[r][c]));
        const dx=a[0][3]-b[0][3],dy=a[1][3]-b[1][3],dz=a[2][3]-b[2][3];
        let trace=0; for(let r=0;r<3;r++)for(let k=0;k<3;k++)trace+=a[k][r]*b[k][r];
        const angle=Math.acos(Math.max(-1,Math.min(1,(trace-1)/2)))*180/Math.PI;
        return {translationMm:Math.hypot(dx,dy,dz),rotationDeg:angle,maxAbsMatrixElement:max};
    };
    let maxTranslation=0,maxRotation=0,firstInvalidRotation=null,firstDriftDay=null;
    const translationToleranceMm=1e-4,rotationToleranceDeg=1e-4;
    for(const sample of samples){
        sample.driftFromDay0=drift(baseline,sample.physicalRingToBoneRelative);
        if(Number.isFinite(sample.driftFromDay0.translationMm)) maxTranslation=Math.max(maxTranslation,sample.driftFromDay0.translationMm);
        if(Number.isFinite(sample.driftFromDay0.rotationDeg)) maxRotation=Math.max(maxRotation,sample.driftFromDay0.rotationDeg);
        if(firstDriftDay===null && (sample.driftFromDay0.translationMm>translationToleranceMm || sample.driftFromDay0.rotationDeg>rotationToleranceDeg)) firstDriftDay=sample.day;
        if(firstInvalidRotation===null && (!sample.physicalRingToBoneRelative || Math.abs((sample.relativeRotationDeterminant??0)-1)>1e-5 || (sample.relativeOrthogonalityMaxError??Infinity)>1e-5)) firstInvalidRotation=sample.day;
    }
    const canonicalResiduals=samples.map(x=>x.solverCanonicalPoseMaxAbsError).filter(Number.isFinite);
    const record={build:'R1428',mode,referenceRole:'DISTAL',capturedAt:new Date().toISOString(),dayCount:samples.length,expectedDayCount,dailyPoseCount,dailyRingPoseCount,planArraysAligned,captureComplete,
        solverAnchorContract:{ringToBoneAnchor:matrix(plan?.solver_ring_to_bone_anchor),boneToRingAnchor:matrix(plan?.solver_bone_to_ring_anchor),ringToBoneDeterminant:valid4(plan?.solver_ring_to_bone_anchor)?det3(plan.solver_ring_to_bone_anchor):null,boneToRingDeterminant:valid4(plan?.solver_bone_to_ring_anchor)?det3(plan.solver_bone_to_ring_anchor):null,frameTransfer:matrix(plan?._r1285_diagnostics?.frame_transfer||plan?._r1170_1_diagnostics?.recovery_context?.frame_transfer),canonicalPoseEquation:'inverse(ringToBoneAnchor * dailyRingPose * boneToRingAnchor) = dailyPose',maxCanonicalPoseReconstructionError:canonicalResiduals.length?Math.max(...canonicalResiduals):null},
        physicalReferenceRingToReferenceBone:matrix(physicalReferenceRingToReferenceBone),
        rigidAssemblyAudit:{definition:'inverse(physicalProximalBonePose) * physicalProximalRingPose',baselineDay:0,translationToleranceMm,rotationToleranceDeg,maxTranslationDriftMm:maxTranslation,maxRotationDriftDeg:maxRotation,firstDriftDay,firstInvalidRelativeRotationDay:firstInvalidRotation},samples};
    const history=window.__R1366_DISTAL_TRANSFORM_AUDIT__||(window.__R1366_DISTAL_TRANSFORM_AUDIT__={});
    history[mode]=record;
    const normal=history.normal_planning, verification=history.prescription_verification;
    const maxDelta=(a,b)=>{
        if(!Array.isArray(a)||!Array.isArray(b)) return null;
        let m=0,n=0; const walk=(x,y)=>{if(Array.isArray(x)&&Array.isArray(y)){for(let i=0;i<Math.min(x.length,y.length);i++)walk(x[i],y[i]);}else if(Number.isFinite(Number(x))&&Number.isFinite(Number(y))){m=Math.max(m,Math.abs(Number(x)-Number(y)));n++;}};
        walk(a,b);return n?m:null;
    };
    let lines=['R1428 DISTAL ALL-DAY SOLVER-ANCHOR + PHYSICAL RIGID-ASSEMBLY AUDIT','Mode: '+mode,'Captured: '+record.capturedAt,'Days captured: '+samples.length,'Relative transform: inverse(proximalBonePose) * proximalRingPose','Maximum translation drift from Day 0 (mm): '+maxTranslation,'Maximum rotation drift from Day 0 (deg): '+maxRotation,'Expected/captured days: '+expectedDayCount+'/'+samples.length+' | bone poses='+dailyPoseCount+' | ring poses='+dailyRingPoseCount+' | aligned='+planArraysAligned+' | complete='+captureComplete,'First rigid-assembly drift day (tol '+translationToleranceMm+' mm / '+rotationToleranceDeg+' deg): '+(firstDriftDay===null?'none':firstDriftDay),'First invalid relative rotation day: '+(firstInvalidRotation===null?'none':firstInvalidRotation),'Solver anchors present: ringToBone='+!!plan?.solver_ring_to_bone_anchor+' | boneToRing='+!!plan?.solver_bone_to_ring_anchor,'Solver anchor determinants: ringToBone='+record.solverAnchorContract.ringToBoneDeterminant+' | boneToRing='+record.solverAnchorContract.boneToRingDeterminant,'Max |inverse(R*Q*A) - dailyPose|: '+record.solverAnchorContract.maxCanonicalPoseReconstructionError];
    for(const day of [0,samples.length-1]){
        const x=samples.find(v=>v.day===day); if(!x)continue;
        lines.push('Day '+day+': translation drift mm='+x.driftFromDay0.translationMm+', rotation drift deg='+x.driftFromDay0.rotationDeg+', det(relative)='+x.relativeRotationDeterminant+', orthogonality error='+x.relativeOrthogonalityMaxError);
    }
    if(normal&&verification){
        lines.push('','Normal Planning vs Prescription Verification:');
        for(let day=0;day<Math.min(normal.samples.length,verification.samples.length);day++){
            const a=normal.samples[day],b=verification.samples[day];
            lines.push('Day '+day+': struts='+maxDelta(a.strutLengths,b.strutLengths)+', bonePose='+maxDelta(a.dailyPose,b.dailyPose)+', ringPose='+maxDelta(a.dailyRingPose,b.dailyRingPose)+', physicalRelative='+maxDelta(a.physicalRingToBoneRelative,b.physicalRingToBoneRelative));
        }
    }else lines.push('','Run the other DISTAL planning mode on this page to compare modes.');
    lines.push('Full snapshots: window.__R1366_DISTAL_TRANSFORM_AUDIT__');
    const comparison=lines.join('\n');
    window.__R1366_DISTAL_TRANSFORM_AUDIT_TEXT__=comparison;
    let panel=document.getElementById('r1366DistalTransformAudit');
    if(!panel){panel=document.createElement('pre');panel.id='r1366DistalTransformAudit';panel.setAttribute('data-developer-diagnostic','true');panel.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto;margin:8px;padding:10px;border:2px solid #2563eb;border-radius:6px;background:#eff6ff;color:#111827;font:11px/1.45 monospace;';(document.getElementById('tp_planner_status')||document.body).insertAdjacentElement('afterend',panel);}
    panel.textContent=comparison;
    // R1413 iPad/Safari-friendly full audit export; no developer console required.
    let tools=panel.querySelector('#r1409AuditActions');
    if(!tools){
        tools=document.createElement('div');
        tools.id='r1409AuditActions';
        tools.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin:10px 0;';
        const copy=document.createElement('button');
        copy.type='button'; copy.textContent='Copy full audit';
        copy.style.cssText='font-size:16px;padding:10px 14px;';
        copy.addEventListener('click',async()=>{
            const text=JSON.stringify(window.__R1366_DISTAL_TRANSFORM_AUDIT__||{},null,2);
            const area=panel.querySelector('#r1409AuditJson');
            area.value=text; area.focus(); area.select();
            try{
                if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);status.textContent='Audit copied. Paste it into this chat.';}
                else {status.textContent='Audit selected below. Touch and hold the selected text, then choose Copy.';}
            }catch(e){status.textContent='Audit selected below. Touch and hold the selected text, then choose Copy.';}
        });
        const download=document.createElement('button');
        download.type='button'; download.textContent='Download audit JSON';
        download.style.cssText='font-size:16px;padding:10px 14px;';
        download.addEventListener('click',()=>{
            const text=JSON.stringify(window.__R1366_DISTAL_TRANSFORM_AUDIT__||{},null,2);
            const blob=new Blob([text],{type:'application/json'});
            const url=URL.createObjectURL(blob);
            const a=document.createElement('a');a.href=url;a.download='R1428_DISTAL_ALL_DAY_AUDIT.json';
            document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
            status.textContent='Download requested. Check Safari Downloads / Files.';
        });
        tools.append(copy,download);
        const status=document.createElement('div');status.id='r1409AuditExportStatus';
        status.style.cssText='font:13px/1.4 sans-serif;margin:6px 0;';
        tools.appendChild(status);
        const area=document.createElement('textarea');area.id='r1409AuditJson';area.readOnly=true;
        area.setAttribute('aria-label','Full DISTAL audit JSON');
        area.placeholder='Full audit JSON will appear here when you tap Copy full audit.';
        area.style.cssText='display:block;box-sizing:border-box;width:100%;height:220px;margin-top:8px;font:11px/1.35 monospace;white-space:pre;';
        panel.appendChild(tools);panel.appendChild(area);
    }
    const jsonArea=panel.querySelector('#r1409AuditJson');
    if(jsonArea && jsonArea.value) jsonArea.value=JSON.stringify(window.__R1366_DISTAL_TRANSFORM_AUDIT__||{},null,2);
}

function resolvePhysicalFrameDay0StrutLengths(c, plan){
    // Prescription Verification is a fixed-prescription FK check. Its Day-0
    // physical S1-S6 row is authoritative; Frame-page initial lengths remain
    // authoritative only for Normal Planning.
    if(String(plan?.mode || '').toLowerCase() === 'prescription_verification'){
        const ids = plan.physical_strut_ids;
        const row = plan.physical_strut_array?.[0];
        const expectedIds = ['S1','S2','S3','S4','S5','S6'];
        if(!Array.isArray(ids) || ids.length !== 6 || ids.some((id,i)=>String(id).toUpperCase() !== expectedIds[i])){
            throw new Error('Prescription Verification viewer handoff requires the Day-0 physical strut identity order S1-S6.');
        }
        if(!Array.isArray(row) || row.length !== 6 || row.some(value=>!Number.isFinite(Number(value)) || Number(value) <= 0)){
            throw new Error('Prescription Verification viewer handoff requires six positive finite physical Day-0 prescription lengths.');
        }
        return row.map(Number);
    }
    return window.getCaseInitialStrutLengths(c);
}

function prepareBrowserSimulationFrameV1(){

    const c =
        window.currentCase ||
        window.CASE ||
        window.caseData;

    if(!c){
        throw new Error("Current CASE not available.");
    }

    if(!c.parameters){
        throw new Error("Current CASE parameters are not available.");
    }

    // Treatment planning has already produced the stage prescriptions.
    // This function assembles the continuous result; it does not run a planner.
    const plan = buildContinuousAdjustmentPlanResult(c);

    if(
        !plan ||
        !Array.isArray(plan.strut_array) ||
        !Array.isArray(plan.daily_poses) ||
        !Array.isArray(plan.daily_ring_poses) ||
        plan.strut_array.length === 0
    ){
        throw new Error("Continuous treatment plan is incomplete.");
    }

    const viewerPhases = Array.isArray(plan.viewer_phases)
        ? plan.viewer_phases
        : (c.treatment?.stages || []);

    const hardwareProvider = window.HardwareGeometryProvider;
    if(!hardwareProvider || typeof hardwareProvider.getResolvedHardware !== "function"){
        throw new Error("SimulationFrameV1 hardware resolution failed: ResolvedHardware provider is unavailable.");
    }
    const hardwareResult = hardwareProvider.getResolvedHardware({
        anchorRadius: Number(c.parameters.ANCHOR_RADIUS),
        hardware: DEFAULT_SIMULATION_HARDWARE
    });
    if(!hardwareResult || !hardwareResult.supported || !hardwareResult.resolvedHardware){
        throw new Error("SimulationFrameV1 hardware resolution failed: " +
            String(hardwareResult?.reason || "ResolvedHardware was not returned."));
    }
    const resolvedHardware = hardwareResult.resolvedHardware;

    assertActiveReferenceConfigured(c);
    const referenceRole=resolveCaseReferenceRole(c);
    if(String(plan.reference_role||'PROXIMAL').toUpperCase()!==referenceRole){
        throw new Error('Continuous plan reference role does not match the selected CASE reference ring.');
    }

    // R1413: derive the renderer's physical frame from the persisted,
    // provenance-checked reconstruction basis. Keep the solver compatibility
    // solver anchors are published under explicit names; legacy physical-looking aliases remain null.
    let physicalReferenceFrame = null;
    const mechanicsBasis = c.reconstruction?.mechanicsBasis || null;
    if(mechanicsBasis){
        if(!window.ReconstructionMechanicsBasis || typeof window.ReconstructionMechanicsBasis.validateAgainstCase !== 'function'){
            throw new Error('R1413 physical rendering requires ReconstructionMechanicsBasis v1.1.0; the basis validator is unavailable.');
        }
        if(!window.PhysicalReferenceFrameV1 || typeof window.PhysicalReferenceFrameV1.derive !== 'function'){
            throw new Error('R1413 PhysicalReferenceFrameV1 module is unavailable. Reload the application before preparing the viewer.');
        }
        const initialStrutLengths = window.getCaseInitialStrutLengths(c);
        physicalReferenceFrame = window.PhysicalReferenceFrameV1.derive({
            mechanicsBasis,
            referenceRole,
            resolvedHardware,
            adapter: window.HexapodReferenceGeometryAdapter,
            caseData: c,
            initialStrutLengths
        });
        if(physicalReferenceFrame.referenceRole !== referenceRole){
            throw new Error('R1413 physical frame role does not match the selected CASE reference role.');
        }
        // Record Day-0 parity against the planner FK pose. This is diagnostic
        // evidence, not a new FK input and not a hidden pose substitution.
        const expectedDay0 = physicalReferenceFrame.solverRelativeRingPose;
        const actualDay0 = plan.daily_ring_poses[0];
        const valid4 = value => Array.isArray(value) && value.length === 4 &&
            value.every(row => Array.isArray(row) && row.length === 4 && row.every(v => Number.isFinite(Number(v))));
        if(valid4(expectedDay0) && valid4(actualDay0)){
            let maxAbsMatrixElement = 0;
            for(let r=0;r<4;r++) for(let col=0;col<4;col++){
                maxAbsMatrixElement = Math.max(maxAbsMatrixElement, Math.abs(Number(expectedDay0[r][col])-Number(actualDay0[r][col])));
            }
            const translationResidualMm = Math.hypot(
                Number(expectedDay0[0][3])-Number(actualDay0[0][3]),
                Number(expectedDay0[1][3])-Number(actualDay0[1][3]),
                Number(expectedDay0[2][3])-Number(actualDay0[2][3])
            );
            const relativeRotation = [
                [0,0,0],[0,0,0],[0,0,0]
            ];
            for(let r=0;r<3;r++) for(let col=0;col<3;col++){
                for(let k=0;k<3;k++) relativeRotation[r][col] += Number(expectedDay0[k][r]) * Number(actualDay0[k][col]);
            }
            const trace = relativeRotation[0][0]+relativeRotation[1][1]+relativeRotation[2][2];
            const rotationResidualDeg = Math.acos(Math.max(-1,Math.min(1,(trace-1)/2))) * 180 / Math.PI;
            physicalReferenceFrame.day0PlannerParity = {
                source: 'PhysicalReferenceFrameV1.solverRelativeRingPose vs continuousPlan.daily_ring_poses[0]',
                maxAbsMatrixElement,
                translationResidualMm,
                rotationResidualDeg,
                toleranceStatus: 'RECORDED_ONLY — no clinical or engineering acceptance threshold is implied'
            };
        }else{
            physicalReferenceFrame.day0PlannerParity = {status:'UNAVAILABLE',reason:'Day-0 solver pose matrix was not a finite 4x4 matrix.'};
        }
    }else if(referenceRole === 'DISTAL'){
        // R1413: manual CASE entry is a supported source of physical
        // mechanics. H_D is constructed independently from CASE.mounting and
        // the canonical clinical distal axis/anterior direction. Day-0 poses
        // initialize only R_P (the moving proximal ring/bone attachment) and
        // validate the reciprocal loop; they do not calibrate the reference mount.
        if(!window.PhysicalReferenceFrameV1 || typeof window.PhysicalReferenceFrameV1.deriveFromManualCase !== 'function'){
            throw new Error('R1413 manual-input physical-frame module is unavailable. Reload the application before preparing the viewer.');
        }
        const freshManualParams = buildBrowserCaseMechanicalParameters(c);
        const mechanicalKeys = ['ANCHOR_RADIUS','CLINICAL_OFFSET','CLINICAL_ANGLES','PHASE1_DAY0_STRUTS'];
        for(const key of mechanicalKeys){
            const current = c.parameters[key];
            const fresh = freshManualParams[key];
            if(Array.isArray(fresh)){
                if(!Array.isArray(current) || current.length!==fresh.length || fresh.some((v,i)=>!Number.isFinite(Number(current[i])) || Math.abs(Number(current[i])-Number(v))>1e-8)){
                    throw new Error('R1413 manual CASE parameters are stale for '+key+'. Re-run the Treatment Planner after committing the current manual CASE values.');
                }
            }else if(!Number.isFinite(Number(current)) || Math.abs(Number(current)-Number(fresh))>1e-8){
                throw new Error('R1413 manual CASE parameters are stale for '+key+'. Re-run the Treatment Planner after committing the current manual CASE values.');
            }
        }
        const initialStrutLengths = resolvePhysicalFrameDay0StrutLengths(c, plan);
        physicalReferenceFrame = window.PhysicalReferenceFrameV1.deriveFromManualCase({
            caseData:c,
            params:freshManualParams,
            resolvedHardware,
            adapter:window.HexapodReferenceGeometryAdapter,
            day0BonePose:plan.daily_poses[0],
            day0SolverRingPose:plan.daily_ring_poses[0],
            initialStrutLengths,
            day0StrutRow:plan.strut_array[0],
            day0StrutIds:plan.strut_ids,
            planMode:plan.mode
        });
        if(physicalReferenceFrame.referenceRole!==referenceRole || physicalReferenceFrame.provenance?.sourceType!=='CASE_MANUAL_MECHANICS'){
            throw new Error('R1413 manual physical frame provenance does not match the selected DISTAL reference CASE.');
        }
    }

    const frames = buildContinuousSimulationGeometry(
        plan,
        c.parameters,
        DEFAULT_SIMULATION_HARDWARE,
        viewerPhases,
        resolvedHardware,
        referenceRole,
        physicalReferenceFrame
    );

    captureR1366DistalTransformAudit(c, plan, frames, physicalReferenceFrame?.solverReferenceRingToReferenceBone || null, physicalReferenceFrame?.physicalReferenceRingToReferenceBone || null);

    if(
        !Array.isArray(frames) ||
        frames.length !== plan.strut_array.length
    ){
        throw new Error(
            "Simulation frame count does not match the continuous adjustment plan."
        );
    }
    if(physicalReferenceFrame){
        const determinant3 = matrix => {
            const a=matrix[0],b=matrix[1],d=matrix[2];
            return a[0]*(b[1]*d[2]-b[2]*d[1])-a[1]*(b[0]*d[2]-b[2]*d[0])+a[2]*(b[0]*d[1]-b[1]*d[0]);
        };
        for(let dayIndex=0;dayIndex<frames.length;dayIndex++){
            for(const key of ['matrix_pr','matrix_dr']){
                const matrix=frames[dayIndex]?.[key];
                if(!Array.isArray(matrix)||matrix.length!==4||matrix.some(row=>!Array.isArray(row)||row.length!==4||row.some(v=>!Number.isFinite(Number(v)))))
                    throw new Error('R1413 physical rendering frame Day '+dayIndex+' is missing a valid '+key+' matrix.');
                const det=determinant3(matrix);
                if(!Number.isFinite(det)||Math.abs(det-1)>1e-7)
                    throw new Error('R1413 physical rendering frame Day '+dayIndex+' '+key+' is not a proper physical transform (determinant '+det+').');
            }
        }
    }

    const planFingerprints = Array.isArray(plan.hardwareConfigurationFingerprints)
        ? plan.hardwareConfigurationFingerprints.filter(Boolean)
        : (plan.hardwareConfigurationFingerprint ? [plan.hardwareConfigurationFingerprint] : []);
    const planResolverVersions = Array.isArray(plan.hardwareResolverVersions)
        ? plan.hardwareResolverVersions.filter(Boolean)
        : (plan.hardwareResolverVersion ? [plan.hardwareResolverVersion] : []);
    const uniquePlanFingerprints = [...new Set(planFingerprints)];
    const uniquePlanResolverVersions = [...new Set(planResolverVersions)];
    if(uniquePlanFingerprints.length > 1){
        throw new Error('Continuous treatment plan contains multiple hardware configuration fingerprints. Re-run the Treatment Planner with one committed Frame configuration.');
    }
    if(uniquePlanResolverVersions.length > 1){
        throw new Error('Continuous treatment plan contains multiple hardware resolver versions. Re-run the Treatment Planner before animation.');
    }
    if(uniquePlanFingerprints.length === 0 || uniquePlanResolverVersions.length === 0){
        throw new Error('Treatment plan hardware provenance is missing. Re-run the Treatment Planner (or rebuild Prescription Verification) after the current Frame configuration is committed.');
    }
    if(plan.hardwarePlanTrackingStatus === 'PARTIAL' || (plan.mode !== 'prescription_verification' && plan.hardwarePlanTrackingStatus !== 'VERIFIED')){
        throw new Error('At least one treatment stage lacks complete hardware provenance. Re-run every Treatment Planner stage with the current R1304 build before animation.');
    }
    if(uniquePlanFingerprints[0] !== resolvedHardware.configurationFingerprint){
        throw new Error('Treatment plan was generated for a different Frame hardware configuration. Current fingerprint: ' + resolvedHardware.configurationFingerprint + '; plan fingerprint: ' + uniquePlanFingerprints[0] + '. Re-run the Treatment Planner after changing proximal/distal mounting.');
    }
    if(uniquePlanResolverVersions[0] !== resolvedHardware.resolverVersion){
        throw new Error('Treatment plan uses hardware resolver ' + uniquePlanResolverVersions[0] + ' but the current resolver is ' + resolvedHardware.resolverVersion + '. Re-run the Treatment Planner to regenerate poses with the current mounting transforms.');
    }
    const frameContract = buildSimulationFrameContractV1(
        frames,
        c.parameters,
        DEFAULT_SIMULATION_HARDWARE,
        viewerPhases,
        resolvedHardware,
        c.laterality,
        {
            hardwareConfigurationFingerprints: uniquePlanFingerprints,
            hardwareResolverVersions: uniquePlanResolverVersions,
            hardwarePlanTrackingStatus: plan.hardwarePlanTrackingStatus || 'VERIFIED'
        },
        referenceRole,
        physicalReferenceFrame
    );

    if(
        !frameContract ||
        !Array.isArray(frameContract.days) ||
        frameContract.days.length !== plan.strut_array.length
    ){
        throw new Error("SimulationFrameV1 could not be created for every treatment day.");
    }

    for(let i = 0; i < frameContract.days.length; i++){
        const day = frameContract.days[i];
        if(!day || !Array.isArray(day.struts) || day.struts.length !== 6){
            throw new Error("SimulationFrameV1 Day " + i + " does not contain exactly six struts.");
        }
        for(let j = 0; j < 6; j++){
            const strut = day.struts[j];
            if(
                !strut ||
                !Array.isArray(strut.proximal) ||
                !Array.isArray(strut.distal) ||
                !Number.isFinite(Number(strut.length))
            ){
                throw new Error("SimulationFrameV1 Day " + i + " has an invalid strut endpoint pair.");
            }
        }
    }

    // R1172.9.10: retain the prepared contract by reference for optional,
    // user-initiated inspection. No diagnostic snapshot is created automatically.
    window.__CURRENT_SIMULATION_FRAME_V1__ = frameContract;

    // Preserve the established handoff key consumed by three_test.html.
    localStorage.setItem(
        "simulationFrameV1",
        JSON.stringify(frameContract)
    );

    return { c, plan, frames, frameContract };
}

function getTreatmentReferenceRoleIssues(c){
    const audit = auditCaseConfigurationConsistency(c);
    return audit.errors.map(issue => ({
        phaseIndex: Number.isInteger(issue.phaseIndex) ? issue.phaseIndex : -1,
        phaseName: issue.phaseName || issue.field || issue.code,
        caseRole: audit.masterTabRingRole || "MISSING",
        prescriptionRole: issue.value == null ? "MISSING" : String(issue.value),
        code: issue.code,
        expected: issue.expected || null
    }));
}

// R1365: one blocking CASE gate shared by Normal Planning and Prescription Verification.
function assertCaseConfigurationConsistentForAnimation(c){
    const issues = getTreatmentReferenceRoleIssues(c);
    if(issues.length){
        const first = issues[0];
        throw new Error('CASE configuration inconsistency: CASE master-tab ring role=' + first.caseRole +
            '; ' + first.phaseName + ' prescription reference role=' + first.prescriptionRole +
            (first.expected ? '; expected mechanical reference role=' + first.expected : '') +
            '. Regenerate the affected phase prescription before animation.');
    }
    return true;
}
window.assertCaseConfigurationConsistentForAnimation = assertCaseConfigurationConsistentForAnimation;

function renderTreatmentReferenceRoleStatus(issues){
    const planContainer = document.getElementById("adjustmentPlanContainer");
    if(!planContainer) return;
    let panel = document.getElementById("treatmentReferenceRoleStatus");
    if(!panel){
        panel = document.createElement("section");
        panel.id = "treatmentReferenceRoleStatus";
        panel.style.cssText = "margin:12px 0;padding:12px;border:1px solid #c58b32;border-radius:8px;background:#fff8e8;color:#493719;font-size:14px;line-height:1.45;";
        planContainer.parentNode.insertBefore(panel, planContainer);
    }
    if(!issues.length){
        panel.style.display = "none";
        panel.textContent = "";
        return;
    }
    panel.style.display = "block";
    panel.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = "CASE configuration inconsistency — animation is blocked";
    panel.appendChild(heading);
    const intro = document.createElement("p");
    intro.textContent = "The Treatment workspace is open, but CASE topology or prescription provenance does not agree with the canonical hardware configuration. No CASE or prescription data has been changed.";
    panel.appendChild(intro);
    issues.forEach(issue => {
        const line = document.createElement("div");
        line.style.cssText = "margin-top:6px;font-family:monospace;";
        line.textContent = issue.code + " — " + issue.phaseName +
            " | CASE role: " + issue.caseRole +
            " | stored value: " + issue.prescriptionRole +
            (issue.expected ? " | expected: " + issue.expected : "");
        panel.appendChild(line);
    });
    const instruction = document.createElement("p");
    instruction.style.marginBottom = "0";
    instruction.textContent = "To restore animation, select the intended master-tab ring in Frame and regenerate the affected phase prescription. The existing prescription is preserved until you do so.";
    panel.appendChild(instruction);
}

function buildContinuousAdjustmentPlanResult(c){

    // R1365: apply the CASE consistency gate before either planner-mode branch.
    // Prescription Verification must not bypass saved reference-role checks.
    assertCaseConfigurationConsistentForAnimation(c);

    if(c && c.metadata && c.metadata.planner === "verification"){
        syncVerificationDayZeroToCase(c);
        const api = window.HexapodPrescriptionVerification;
        if(!api || typeof api.run !== "function" || typeof api.fixedStrutRows !== "function"){
            throw new Error("Browser Prescription Verification is unavailable for the viewer schedule.");
        }
        const verificationRows = getPrescriptionVerificationRows(c);
        const verification = validateR1171_2PrescriptionVerificationResult(
            api.run(c, { strutRows: verificationRows }), verificationRows
        );
        const count = verification.strut_array.length;
        const repeat = value => Array.from({length:count}, () => value);
        // Verification uses the same treatment start-date control as Normal
        // Planning. Initial is undated; Day 1 is the selected date.
        const dateInput = document.getElementById("tp_start_date");
        const startDate = dateInput && dateInput.value ? dateInput.value : null;
        const rowDates = repeat(null);
        if(startDate){
            const base = parseLocalDate(startDate);
            if(base){
                for(let i=1;i<count;i++){
                    const d = new Date(base.getTime());
                    d.setDate(d.getDate() + i - 1);
                    rowDates[i] = formatDateInputValue(d);
                }
            }
        }
        return {
            mode: "prescription_verification",
            // Preserve the CASE reference role across the renderer-neutral
            // handoff contract. Without this field the downstream role check
            // defaults to PROXIMAL and rejects valid DISTAL verification.
            reference_role: verification.reference_role || resolveCaseReferenceRole(c),
            strut_array: verification.strut_array,
            strut_ids: verification.strut_ids,
            physical_strut_array: verification.physical_strut_array,
            physical_strut_ids: verification.physical_strut_ids,
            physical_prescription: verification.physical_prescription,
            daily_poses: verification.daily_poses,
            daily_ring_poses: verification.daily_ring_poses,
            clinical_metrics: verification.clinical_metrics,
            clinical_directions: verification.clinical_directions,
            clinical_targets: repeat(null),
            phase_ids: repeat("prescription-verification"),
            phase_indices: repeat(0),
            phase_names: repeat("Prescription Verification"),
            row_dates: rowDates,
            start_date: startDate,
            days_needed: verification.days_needed,
            hardwareConfigurationFingerprint: verification._r1170_1_diagnostics?.recovery_context?.hardware_configuration_fingerprint || null,
            hardwareResolverVersion: verification._r1170_1_diagnostics?.recovery_context?.hardware_resolver_version || null,
            hardwareConfigurationFingerprints: verification._r1170_1_diagnostics?.recovery_context?.hardware_configuration_fingerprint
                ? [verification._r1170_1_diagnostics.recovery_context.hardware_configuration_fingerprint] : [],
            hardwareResolverVersions: verification._r1170_1_diagnostics?.recovery_context?.hardware_resolver_version
                ? [verification._r1170_1_diagnostics.recovery_context.hardware_resolver_version] : [],
            hardwarePlanTrackingStatus: 'VERIFIED_CURRENT_VERIFICATION',
            // R1413: keep solver anchors separate from the physical reference transform.
            solver_ring_to_bone_anchor: verification._r1170_1_diagnostics?.recovery_context?.solver_ring_to_bone_anchor || null,
            solver_bone_to_ring_anchor: verification._r1170_1_diagnostics?.recovery_context?.solver_bone_to_ring_anchor || null,
            physical_reference_ring_to_reference_bone: verification._r1170_1_diagnostics?.recovery_context?.physical_reference_ring_to_reference_bone || null,
            reference_ring_to_reference_bone: null,
            bone_to_reference_ring: null,
            viewer_phases: [{
                id: "prescription-verification",
                name: "Prescription Verification",
                startDate: startDate,
                endDate: null
            }]
        };
    }

    if(
        !c ||
        !c.treatment ||
        !Array.isArray(
            c.treatment.stages
        )
    ){

        return null;

    }


    const stages =
        c.treatment.stages;

    // R1333.1 HOTFIX: declare the role in this function's local scope.
    const selectedReferenceRole = resolveCaseReferenceRole(c);

    const mergedStruts = [];
    // R1329: strut_array remains in solver/reference-frame slot order.
    // strutIds maps each slot to its physical hardware identity (S1-S6).
    let mergedStrutIds = null;
    
    const mergedDailyPoses = [];
    
    const mergedDailyRingPoses = [];

    const mergedClinicalMetrics = [];

    const mergedClinicalDirections = [];

    const mergedClinicalTargets = [];
    
    const phaseIds = [];
    
    const phaseIndices = [];
    
    const phaseNames = [];
    
    const rowDates = [];

    let firstStartDate = null;
    const mergedHardwareFingerprints = new Set();
    const mergedHardwareResolverVersions = new Set();
    let untrackedHardwarePlanCount = 0;
    // R1361: retain the authoritative FK recovery transform used by the
    // phase solver. For DISTAL this is reference-ring -> reference-bone.
    // R1413: retain reciprocal FK anchors under explicit solver names.
    let continuousSolverRingToBoneAnchor = null;
    let continuousSolverBoneToRingAnchor = null;

    let treatmentDay = 0;


    stages.forEach(
        (stage, phaseIndex) => {

            const plan =
                stage?.prescription;
            const phaseRingToBone = plan?._r1285_diagnostics?.solverRingToBoneAnchor || plan?._r1285_diagnostics?.ringToBone || plan?.solver_ring_to_bone_anchor || null;
            const phaseBoneToRing = plan?._r1285_diagnostics?.solverBoneToRingAnchor || plan?._r1285_diagnostics?.boneToRingAnchor || plan?.solver_bone_to_ring_anchor || null;
            const retainConsistentAnchor = (current, candidate, label) => {
                if(!candidate) return current;
                if(!current) return structuredClone(candidate);
                if(!Array.isArray(candidate) || !Array.isArray(current) || candidate.length!==4 || current.length!==4 || candidate.some((row,i)=>!Array.isArray(row)||!Array.isArray(current[i])||row.length!==4||current[i].length!==4))
                    throw new Error('Treatment phases contain an invalid '+label+' matrix.');
                const delta=candidate.flat().reduce((sum,value,index)=>sum+Math.abs(Number(value)-Number(current.flat()[index])),0);
                if(delta>1e-6) throw new Error('Treatment phases have inconsistent '+label+' values; regenerate prescriptions from a consistent CASE recovery context.');
                return current;
            };
            continuousSolverRingToBoneAnchor=retainConsistentAnchor(continuousSolverRingToBoneAnchor,phaseRingToBone,'solver ring-to-bone anchor');
            continuousSolverBoneToRingAnchor=retainConsistentAnchor(continuousSolverBoneToRingAnchor,phaseBoneToRing,'solver bone-to-ring anchor');
            // Physical reference transforms are published only by PhysicalReferenceFrameV1.
            // Solver anchors must never be copied into this physical-frame field.
            if(plan && Array.isArray(plan.strut_ids) && plan.strut_ids.length===6){
                const ids=plan.strut_ids.map(x=>String(x).toUpperCase());
                if(new Set(ids).size!==6 || ids.some(id=>!/^S[1-6]$/.test(id)))
                    throw new Error('Stored prescription strut_ids must be a permutation of S1-S6.');
                if(mergedStrutIds && mergedStrutIds.some((id,i)=>id!==ids[i]))
                    throw new Error('Treatment phases use inconsistent physical strut identity order.');
                mergedStrutIds=ids;
            }
            const stageHardwareFingerprint = plan?._r1285_diagnostics?.phaseStartConsistency?.hardwareConfigurationFingerprint || null;
            const stageHardwareResolverVersion = plan?._r1285_diagnostics?.phaseStartConsistency?.hardwareResolverVersion || null;
            if(stageHardwareFingerprint) mergedHardwareFingerprints.add(stageHardwareFingerprint);
            if(stageHardwareResolverVersion) mergedHardwareResolverVersions.add(stageHardwareResolverVersion);
            if(plan && Array.isArray(plan.strut_array) && plan.strut_array.length && (!stageHardwareFingerprint || !stageHardwareResolverVersion)){
                untrackedHardwarePlanCount++;
            }

            // Normal treatment phase targets use the signed clinical
            // coordinate convention used by the mechanical parameter builder.
            const stageTarget = stage?.target;
            const targetKeys = [
                "ap_translation", "ap_angulation", "lat_translation",
                "lat_angulation", "bone_length", "bone_rotation"
            ];
            const hasCompleteClinicalTarget = !!stageTarget && targetKeys.every(key =>
                    stageTarget[key] && typeof stageTarget[key] === "object" &&
                    Number.isFinite(Number(stageTarget[key].value))
                );
            const clinicalTarget = !hasCompleteClinicalTarget
                ? null
                : {
                    ap_translation: r1172_2SignedCaseValue(stageTarget.ap_translation, getCaseClinicalPositiveDirection("ap_translation", c.laterality), "stage.target.ap_translation"),
                    ap_angulation: r1172_2SignedCaseValue(stageTarget.ap_angulation, getCaseClinicalPositiveDirection("ap_angulation", c.laterality), "stage.target.ap_angulation"),
                    lat_translation: r1172_2SignedCaseValue(stageTarget.lat_translation, "anterior", "stage.target.lat_translation"),
                    lat_angulation: r1172_2SignedCaseValue(stageTarget.lat_angulation, "posterior", "stage.target.lat_angulation"),
                    bone_length: r1172_2SignedCaseValue(stageTarget.bone_length, "short", "stage.target.bone_length"),
                    bone_rotation: r1172_2SignedCaseValue(stageTarget.bone_rotation, getCaseClinicalPositiveDirection("bone_rotation", c.laterality), "stage.target.bone_rotation")
                };


            if(
                !plan ||
                !Array.isArray(
                    plan.strut_array
                ) ||
                plan.strut_array.length === 0
            ){

                return;

            }


            const phaseStartDate =
                stage.startDate ||
                null;


            if(
                firstStartDate === null &&
                phaseStartDate
            ){

                firstStartDate =
                    phaseStartDate;

            }


            /*
             * Day 0 is included only once in the
             * continuous treatment.
             *
             * Every later phase begins from the
             * previous phase's final pose, so its
             * own Day 0 is the same transition pose.
             */

            const startIndex =
                phaseIndex === 0
                ? 0
                : 1;


            for(
                let i = startIndex;
                i < plan.strut_array.length;
                i++
            ){

                const isInitial =
                    (
                        phaseIndex === 0 &&
                        i === 0
                    );


                if(
                    !isInitial
                ){

                    treatmentDay++;

                }


                mergedStruts.push(
                    structuredClone(
                        plan.strut_array[i]
                    )
                );

                // --------------------------------------------------------
                // Continuous simulation pose data.
                //
                // Use the exact same phase/day selection as the
                // continuous strut rows above.
                //
                // This deliberately does NOT create another timeline.
                // The simulation follows the Adjustment Plan row order.
                // --------------------------------------------------------
                
                mergedDailyPoses.push(
                    Array.isArray(plan.daily_poses)
                        ?
                        structuredClone(
                            plan.daily_poses[i]
                        )
                        :
                        null
                );
                
                mergedDailyRingPoses.push(
                    Array.isArray(plan.daily_ring_poses)
                        ?
                        structuredClone(
                            plan.daily_ring_poses[i]
                        )
                        :
                        null
                );

                mergedClinicalMetrics.push(
                    Array.isArray(plan.clinical_metrics)
                        ?
                        structuredClone(
                            plan.clinical_metrics[i]
                        )
                        :
                        null
                );

                mergedClinicalDirections.push(
                    Array.isArray(plan.clinical_directions)
                        ?
                        structuredClone(
                            plan.clinical_directions[i]
                        )
                        :
                        null
                );

                mergedClinicalTargets.push(
                    clinicalTarget ? structuredClone(clinicalTarget) : null
                );

                phaseIds.push(
                    stage.id
                );


                phaseIndices.push(
                    phaseIndex
                );

                phaseNames.push(
                    stage?.name ?? null
                );


                /*
                 * IMPORTANT:
                 *
                 * The calendar date belongs to the
                 * phase, not to the continuous row number.
                 *
                 * Phase Day 1 = phase.startDate.
                 * Phase Day 2 = startDate + 1 day.
                 *
                 * The later continuous timeline may have
                 * a calendar gap between phases.
                 */

                let rowDate = null;


                if(
                    phaseStartDate
                ){

                    const d =
                        parseLocalDate(
                            phaseStartDate
                        );


                    if(d){

                        /*
                         * i = 1 means Phase Day 1.
                         * i = 2 means Phase Day 2.
                         */

                        d.setDate(
                            d.getDate() +
                            i -
                            1
                        );


                        rowDate =
                            formatDateInputValue(
                                d
                            );

                    }

                }


                rowDates.push(
                    rowDate
                );

            }

        }
    );


    if(
        mergedStruts.length === 0
    ){

        return null;

    }


    if(!mergedStrutIds){
        if(selectedReferenceRole==='DISTAL'){
            // Use the browser global explicitly: this function is not inside
            // a root/globalThis IIFE and has no local `root` binding.
            const adapter=window.HexapodReferenceGeometryAdapter;
            const provider=window.HardwareGeometryProvider;
            const resolved=provider?.getResolvedHardware?.({anchorRadius:Number(c.parameters?.ANCHOR_RADIUS||113.5),hardware:window.DEFAULT_SIMULATION_HARDWARE});
            if(!adapter || !resolved?.supported || !resolved.resolvedHardware)
                throw new Error('Cannot determine distal physical strut identity order from the current resolved hardware.');
            mergedStrutIds=adapter.build(resolved.resolvedHardware,'DISTAL').newToOldStrutIds.slice();
        }else{
            mergedStrutIds=['S1','S2','S3','S4','S5','S6'];
        }
    }

    return {
        reference_role:selectedReferenceRole,
        // Legacy ambiguous transform names remain null. The independent physical
        // reference frame is published separately by PhysicalReferenceFrameV1.
        reference_ring_to_reference_bone:null,
        physical_reference_ring_to_reference_bone:null,
        solver_ring_to_bone_anchor:continuousSolverRingToBoneAnchor,
        solver_bone_to_ring_anchor:continuousSolverBoneToRingAnchor,
        strut_ids:mergedStrutIds.slice(),
    
        strut_array:
            mergedStruts,
    
        daily_poses:
            mergedDailyPoses,
    
        daily_ring_poses:
            mergedDailyRingPoses,
    
        phase_ids:
            phaseIds,
            
        phase_indices:
            phaseIndices,

        phase_names:
            phaseNames,

        row_dates:
            rowDates,

        clinical_metrics:
            mergedClinicalMetrics,

        clinical_directions:
            mergedClinicalDirections,

        clinical_targets: mergedClinicalTargets,

        start_date:
            firstStartDate,

        days_needed:
            Math.max(
                0,
                mergedStruts.length - 1
            ),
        hardwareConfigurationFingerprints: [...mergedHardwareFingerprints],
        hardwareResolverVersions: [...mergedHardwareResolverVersions],
        hardwarePlanTrackingStatus: untrackedHardwarePlanCount > 0 ? 'PARTIAL' :
            (mergedHardwareFingerprints.size && mergedHardwareResolverVersions.size ? 'VERIFIED' : 'UNVERIFIED'),
        untrackedHardwarePlanCount

    };

}

// ============================================================
// BROWSER SIMULATION GEOMETRY
//
// Converts stored CASE poses directly into the geometry
// renderer-neutral geometry vocabulary consumed by SimulationFrameV1.
//
// IMPORTANT:
//   No FK / IK is performed here.
//
//   daily_poses      = T_db_bone
//   daily_ring_poses = T_dr_ring
//
// Hardware-specific dimensions are currently development
// defaults. They are passed through an explicit hardware
// definition so they can later come from CASE.
// ============================================================

const DEFAULT_SIMULATION_HARDWARE = {

    boneRadius: 16.0,

    boneSectionHeight: 120.0,

    markerLength: 30.0,

    markerOffset: 1.0,

    holeStepDeg: 7.5,

    proxTabTopDeg: 90.0,
    proxTabLeftDeg: 210.0,
    proxTabRightDeg: 330.0,

    distTabTopRightDeg: 30.0,
    distTabTopLeftDeg: 150.0,
    distTabBottomDeg: 270.0,

    mountingOffset: -17.0,

    pinOffset: 0.0

};

// ============================================================
// Three.js / Renderer-neutral static frame definition
//
// Static = geometry/definitions that do not change by day.
//
// Dynamic daily state remains inside frames[].
// SVG's existing frames[] interface is unchanged.
// ============================================================

const SIMULATION_RENDER_STATIC = {

    contract:
        "SimulationFrameV1",

    version:
        1,

    coordinateSystem: {

        x:
            "right",

        y:
            "towardViewer",

        z:
            "up"

    },

    units:
        "mm",

    ring: {

        radius:
            113.5

    },

    bone: {

        radius:
            16,

        sectionHeight:
            120

    },

    struts: [

        { id: 0 },
        { id: 1 },
        { id: 2 },
        { id: 3 },
        { id: 4 },
        { id: 5 }

    ]

};

// ============================================================
// MATRIX HELPERS
// ============================================================

function simMat4Multiply(A, B){

    const C = [
        [0,0,0,0],
        [0,0,0,0],
        [0,0,0,0],
        [0,0,0,0]
    ];

    for(let i = 0; i < 4; i++){

        for(let j = 0; j < 4; j++){

            for(let k = 0; k < 4; k++){

                C[i][j] +=
                    A[i][k] * B[k][j];

            }

        }

    }

    return C;

}


function simTransformPoint(T, p){

    return [

        T[0][0] * p[0] +
        T[0][1] * p[1] +
        T[0][2] * p[2] +
        T[0][3],

        T[1][0] * p[0] +
        T[1][1] * p[1] +
        T[1][2] * p[2] +
        T[1][3],

        T[2][0] * p[0] +
        T[2][1] * p[1] +
        T[2][2] * p[2] +
        T[2][3]

    ];

}


function simTransformSegment(T, seg){

    return [

        simTransformPoint(T, seg[0]),

        simTransformPoint(T, seg[1])

    ];

}


function simTransformGeometry(T, geometry){

    return geometry.map(
        seg =>
            simTransformSegment(T, seg)
    );

}


// ============================================================
// RIGID 4x4 INVERSE
//
// T = [ R  t ]
//     [ 0  1 ]
//
// inverse = [ Rᵀ   -Rᵀt ]
//           [ 0       1 ]
// ============================================================

function simInverseRigid(T){

    const Rt = [

        [T[0][0], T[1][0], T[2][0]],

        [T[0][1], T[1][1], T[2][1]],

        [T[0][2], T[1][2], T[2][2]]

    ];

    const t = [
        T[0][3],
        T[1][3],
        T[2][3]
    ];

    const ti = [

        -(
            Rt[0][0] * t[0] +
            Rt[0][1] * t[1] +
            Rt[0][2] * t[2]
        ),

        -(
            Rt[1][0] * t[0] +
            Rt[1][1] * t[1] +
            Rt[1][2] * t[2]
        ),

        -(
            Rt[2][0] * t[0] +
            Rt[2][1] * t[1] +
            Rt[2][2] * t[2]
        )

    ];

    return [

        [
            Rt[0][0],
            Rt[0][1],
            Rt[0][2],
            ti[0]
        ],

        [
            Rt[1][0],
            Rt[1][1],
            Rt[1][2],
            ti[1]
        ],

        [
            Rt[2][0],
            Rt[2][1],
            Rt[2][2],
            ti[2]
        ],

        [0,0,0,1]

    ];

}


// ============================================================
// STATIC GEOMETRY
//
// Direct JS equivalent of simulation.py:
//     build_static_geometry()
//
// Geometry remains local to each bone/ring coordinate system.
// ============================================================

function buildSimulationStaticGeometry(
    anchorRadius,
    hardware = DEFAULT_SIMULATION_HARDWARE
){

    const t_s = [];

    for(let i = 0; i < 49; i++){

        t_s.push(
            2 * Math.PI * i / 48
        );

    }


    // --------------------------------------------------------
    // RING
    // --------------------------------------------------------

    const ringSegmentsLocal = [];

    for(let i = 0; i < 48; i++){

        ringSegmentsLocal.push([

            [
                anchorRadius * Math.cos(t_s[i]),
                anchorRadius * Math.sin(t_s[i]),
                0
            ],

            [
                anchorRadius * Math.cos(t_s[i + 1]),
                anchorRadius * Math.sin(t_s[i + 1]),
                0
            ]

        ]);

    }


    // --------------------------------------------------------
    // BONES
    // --------------------------------------------------------

    const proxBoneRaw = [];
    const distBoneRaw = [];

    for(let ti = 0; ti < 48; ti++){

        proxBoneRaw.push([

            [
                hardware.boneRadius *
                    Math.cos(t_s[ti]),

                hardware.boneRadius *
                    Math.sin(t_s[ti]),

                0
            ],

            [
                hardware.boneRadius *
                    Math.cos(t_s[ti]),

                hardware.boneRadius *
                    Math.sin(t_s[ti]),

                hardware.boneSectionHeight
            ]

        ]);


        distBoneRaw.push([

            [
                hardware.boneRadius *
                    Math.cos(t_s[ti]),

                hardware.boneRadius *
                    Math.sin(t_s[ti]),

                -hardware.boneSectionHeight
            ],

            [
                hardware.boneRadius *
                    Math.cos(t_s[ti]),

                hardware.boneRadius *
                    Math.sin(t_s[ti]),

                0
            ]

        ]);

    }


    // --------------------------------------------------------
    // SURFACE MARKERS
    // --------------------------------------------------------

    const proxMarkerRaw = {

        ap: [],
        lat: [],
        ap_opp: [],
        lat_opp: []

    };

    const distMarkerRaw = {

        ap: [],
        lat: [],
        ap_opp: [],
        lat_opp: []

    };


    const markerAngles = {

        ap: 0,

        lat: Math.PI / 2,

        ap_opp: Math.PI,

        lat_opp: 3 * Math.PI / 2

    };


    const zMidProx =
        hardware.boneSectionHeight / 2;

    const z1Prox =
        zMidProx -
        hardware.markerLength / 2;

    const z2Prox =
        zMidProx +
        hardware.markerLength / 2;


    const zMidDist =
        -hardware.boneSectionHeight / 2;

    const z1Dist =
        zMidDist -
        hardware.markerLength / 2;

    const z2Dist =
        zMidDist +
        hardware.markerLength / 2;


    for(
        const name in markerAngles
    ){

        const a =
            markerAngles[name];


        const r =
            hardware.boneRadius +
            hardware.markerOffset;


        const x =
            r * Math.cos(a);

        const y =
            r * Math.sin(a);


        proxMarkerRaw[name].push([

            [x, y, z1Prox],

            [x, y, z2Prox]

        ]);


        distMarkerRaw[name].push([

            [x, y, z1Dist],

            [x, y, z2Dist]

        ]);

    }


    return {

        ringSegmentsLocal,

        proxBoneRaw,

        distBoneRaw,

        proxMarkerRaw,

        distMarkerRaw

    };

}


// ============================================================
// FRAME ATTACHMENT POINTS
//
// Direct equivalent of simulation.py build_frame_geometry().
//
// Returned in:
//     proximal-ring coordinates for ptsPAbs
//     distal-ring coordinates for ptsDLocal
// ============================================================

function buildSimulationAttachmentPointsLegacy(
    anchorRadius,
    hardware = DEFAULT_SIMULATION_HARDWARE
){

    const hs =
        hardware.holeStepDeg *
        Math.PI / 180;


    const proxTop =
        hardware.proxTabTopDeg *
        Math.PI / 180;

    const proxLeft =
        hardware.proxTabLeftDeg *
        Math.PI / 180;

    const proxRight =
        hardware.proxTabRightDeg *
        Math.PI / 180;


    const distTopRight =
        hardware.distTabTopRightDeg *
        Math.PI / 180;

    const distTopLeft =
        hardware.distTabTopLeftDeg *
        Math.PI / 180;

    const distBottom =
        hardware.distTabBottomDeg *
        Math.PI / 180;


    function polar(angle, z){

        return [

            anchorRadius * Math.cos(angle),

            anchorRadius * Math.sin(angle),

            z

        ];

    }


    const proxMap = {

        S2:
            polar(
                proxTop - hs,
                hardware.mountingOffset +
                hardware.pinOffset
            ),

        S1:
            polar(
                proxTop + hs,
                hardware.mountingOffset +
                hardware.pinOffset
            ),

        S6:
            polar(
                proxLeft - hs,
                hardware.mountingOffset +
                hardware.pinOffset
            ),

        S5:
            polar(
                proxLeft + hs,
                hardware.mountingOffset +
                hardware.pinOffset
            ),

        S4:
            polar(
                proxRight - hs,
                hardware.mountingOffset +
                hardware.pinOffset
            ),

        S3:
            polar(
                proxRight + hs,
                hardware.mountingOffset +
                hardware.pinOffset
            )

    };


    const distMap = {

        S2:
            polar(
                distTopRight + hs,
                -hardware.mountingOffset
            ),

        S1:
            polar(
                distTopLeft - hs,
                -hardware.mountingOffset
            ),

        S6:
            polar(
                distTopLeft + hs,
                -hardware.mountingOffset
            ),

        S5:
            polar(
                distBottom - hs,
                -hardware.mountingOffset
            ),

        S4:
            polar(
                distBottom + hs,
                -hardware.mountingOffset
            ),

        S3:
            polar(
                distTopRight - hs,
                -hardware.mountingOffset
            )

    };


    return {

        ptsPAbs: [

            proxMap.S1,
            proxMap.S2,
            proxMap.S3,
            proxMap.S4,
            proxMap.S5,
            proxMap.S6

        ],

        ptsDLocal: [

            distMap.S1,
            distMap.S2,
            distMap.S3,
            distMap.S4,
            distMap.S5,
            distMap.S6

        ]

    };

}


// ============================================================
// H5.1 HARDWARE CATALOG GEOMETRY PROVIDER
//
// The catalog resolver is now the production attachment-geometry provider
// for the supported measured-standard configuration. The legacy formula is
// retained as a guarded fallback for unsupported legacy/custom configurations.
// FK/IK mathematics and the solver interface are unchanged.
// ============================================================

function buildSimulationAttachmentPoints(
    anchorRadius,
    hardware = DEFAULT_SIMULATION_HARDWARE,
    resolvedHardware = null
){
    // SimulationFrameV1 supplies the one immutable ResolvedHardware object
    // prepared for this treatment. Never re-resolve or fall back in this path.
    if(resolvedHardware){
        const solver = resolvedHardware.solverInterface;
        const validPairs = value => Array.isArray(value) && value.length === 6 &&
            value.every(point => Array.isArray(point) && point.length === 3 &&
                point.every(coordinate => Number.isFinite(Number(coordinate))));
        if(!solver || !validPairs(solver.ptsPAbs) || !validPairs(solver.ptsDLocal)){
            throw new Error("ResolvedHardware must contain six valid solver attachment pairs.");
        }
        return {
            ptsPAbs: solver.ptsPAbs.map(point => point.slice()),
            ptsDLocal: solver.ptsDLocal.map(point => point.slice())
        };
    }

    // Compatibility path retained for non-SimulationFrameV1 callers.
    if (
        window.HardwareGeometryProvider &&
        typeof window.HardwareGeometryProvider.resolveForCurrentCase === "function"
    ) {
        const resolved = window.HardwareGeometryProvider.resolveForCurrentCase({
            anchorRadius,
            hardware
        });
        if (resolved && resolved.supported && resolved.geometry) {
            return {
                ptsPAbs: resolved.geometry.ptsPAbs.map(p => p.slice()),
                ptsDLocal: resolved.geometry.ptsDLocal.map(p => p.slice())
            };
        }
    }
    return buildSimulationAttachmentPointsLegacy(anchorRadius, hardware);
}


// ============================================================
// COMPLETE ONE-DAY POSE → GEOMETRY
//
// bonePose:
//     T_db_bone
//
// ringPose:
//     T_dr_ring
//
// Both are already supplied by the planner.
// ============================================================

// R1365: component-local ring models must receive the resolver-owned
// component-to-attachment clocking exactly once. Resolver hinge coordinates
// are already rotated into the attachment frame; this pose maps the GLB
// component frame into that same physical frame.
function simApplyComponentClocking(attachmentPose, angleDeg){
    const angle = Number(angleDeg) * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle);
    const rotation = [
        [c,-s,0,0],
        [s, c,0,0],
        [0, 0,1,0],
        [0, 0,0,1]
    ];
    return simMat4Multiply(attachmentPose, rotation);
}
window.simApplyComponentClocking = simApplyComponentClocking;

function buildSimulationFrameGeometryDistal(
    bonePose,
    ringPose,
    params,
    hardware,
    resolvedHardware,
    solverReferenceRingToReferenceBone = null,
    physicalReferenceRingToReferenceBone = null
){
    if(!resolvedHardware || !window.HexapodReferenceGeometryAdapter){
        throw new Error('Distal-reference SimulationFrameV1 requires ResolvedHardware and reference_geometry_adapter.js.');
    }
    const adapter=window.HexapodReferenceGeometryAdapter.build(resolvedHardware,'DISTAL');
    const referenceGeometry=adapter.geometry;
    const anchorRadius=Number(params?.ANCHOR_RADIUS);
    if(!Array.isArray(solverReferenceRingToReferenceBone) || solverReferenceRingToReferenceBone.length!==4){
        throw new Error('DISTAL viewer geometry requires the physical-frame solverReferenceRingToReferenceBone transform.');
    }
    const T_referenceRing_solverToReferenceBone=structuredClone(solverReferenceRingToReferenceBone); // H_D * F^-1
    const T_proximalRing_to_referenceBone=simMat4Multiply(T_referenceRing_solverToReferenceBone,ringPose);
    if(!Array.isArray(adapter.frameTransfer) || adapter.frameTransfer.length!==4){
        throw new Error('DISTAL reference_geometry_adapter must publish its canonical F=GJ frameTransfer.');
    }
    const F=structuredClone(adapter.frameTransfer);
    const proximalComponentAngle=Number(resolvedHardware.assembly?.proximalComponentToAttachmentFrameAngleDeg||0);
    const distalComponentAngle=Number(resolvedHardware.assembly?.distalComponentToAttachmentFrameAngleDeg||0);
    const rotationZ=(angleDeg)=>{const a=angleDeg*Math.PI/180,c=Math.cos(a),s=Math.sin(a);return [[c,-s,0,0],[s,c,0,0],[0,0,1,0],[0,0,0,1]];};
    // Solver points use H_D*F^-1 and H_D*F^-1*Q. Physical ring meshes
    // additionally cross F into their component-local attachment frames.
    const T_referenceRing_physicalToBone=simMat4Multiply(T_referenceRing_solverToReferenceBone,F);
    if(Array.isArray(physicalReferenceRingToReferenceBone) && Math.max(...T_referenceRing_physicalToBone.flatMap((row,i)=>row.map((value,j)=>Math.abs(value-physicalReferenceRingToReferenceBone[i][j]))))>1e-7){
        throw new Error('DISTAL physical reference ring-to-bone transform disagrees with the solver frame transfer H_D*F^-1*F.');
    }
    const T_proximalRing_physicalPose=simMat4Multiply(simMat4Multiply(T_proximalRing_to_referenceBone,F),rotationZ(proximalComponentAngle));
    const T_referenceRing_physicalPose=simMat4Multiply(T_referenceRing_physicalToBone,rotationZ(distalComponentAngle));
    const T_proximalBone_to_referenceBone=simInverseRigid(bonePose);
    const T_distalBone_to_referenceBone=[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]];
    const staticGeometry=buildSimulationStaticGeometry(anchorRadius,hardware);

    const bpSegs=simTransformGeometry(T_proximalBone_to_referenceBone,staticGeometry.proxBoneRaw);
    const bdSegs=staticGeometry.distBoneRaw.map(seg=>[[...seg[0]],[...seg[1]]]);
    const transformMarkerSet=(set,T)=>({
        ap:simTransformGeometry(T,set.ap),
        lat:simTransformGeometry(T,set.lat),
        ap_opp:simTransformGeometry(T,set.ap_opp),
        lat_opp:simTransformGeometry(T,set.lat_opp)
    });
    const bp=transformMarkerSet(staticGeometry.proxMarkerRaw,T_proximalBone_to_referenceBone);
    const bd=transformMarkerSet(staticGeometry.distMarkerRaw,T_distalBone_to_referenceBone);
    const wpSegs=simTransformGeometry(T_proximalRing_physicalPose,staticGeometry.ringSegmentsLocal);
    const wdSegs=simTransformGeometry(T_referenceRing_physicalPose,staticGeometry.ringSegmentsLocal);
    const ptsP=referenceGeometry.ptsDLocal.map(p=>simTransformPoint(T_proximalRing_to_referenceBone,p));
    const ptsD=referenceGeometry.ptsPAbs.map(p=>simTransformPoint(T_referenceRing_solverToReferenceBone,p));
    const struts=ptsP.map((p,i)=>[p,ptsD[i]]);
    const axisProx=[
        simTransformPoint(T_proximalBone_to_referenceBone,[0,0,0]),
        simTransformPoint(T_proximalBone_to_referenceBone,[0,0,hardware.boneSectionHeight])
    ];
    const axisDist=[[0,0,0],[0,0,-hardware.boneSectionHeight]];

    const tx=Number(bonePose[0][3]),ty=Number(bonePose[1][3]),tz=Number(bonePose[2][3]);
    const translationMag=Math.sqrt(tx*tx+ty*ty+tz*tz);
    const r00=bonePose[0][0],r01=bonePose[0][1],r10=bonePose[1][0],r11=bonePose[1][1],r20=bonePose[2][0],r21=bonePose[2][1],r22=bonePose[2][2];
    const xAngle=Math.asin(Math.max(-1,Math.min(1,r21))),cosX=Math.cos(xAngle);
    let zAngle,yAngle;
    if(Math.abs(cosX)>1e-10){zAngle=Math.atan2(-r01,r11);yAngle=Math.atan2(-r20,r22);}
    else{zAngle=Math.atan2(r10,r00);yAngle=0;}
    const rx=xAngle*180/Math.PI,ry=yAngle*180/Math.PI,rz=zAngle*180/Math.PI;
    return {
        referenceRole:'DISTAL',referenceFrameRotationDeg:adapter.frameRotationDeg,
        strutPermutationNewToOld:adapter.newToOldStrutIds,
        matrix_bone_to_ring:simInverseRigid(T_referenceRing_physicalToBone),
        bp_segs:bpSegs,bd_segs:bdSegs,wp_segs:wpSegs,wd_segs:wdSegs,
        bp_ap:bp.ap,bp_lat:bp.lat,bp_ap_opp:bp.ap_opp,bp_lat_opp:bp.lat_opp,
        bd_ap:bd.ap,bd_lat:bd.lat,bd_ap_opp:bd.ap_opp,bd_lat_opp:bd.lat_opp,
        axis_prox:axisProx,axis_dist:axisDist,struts,
        tx,ty,tz,rx,ry,rz,translation_mag:translationMag,lengths:null,day:0,rot_seq:'ZXY',
        bp_offset:(params.BONE_PROX_ORIGIN||[0,0,0]).map(Number),
        bp_tilt:(params.R_PROX_ANGLES||[0,0,0]).map(Number),
        bd_offset:[Number(params.CLINICAL_OFFSET?.[0]||0),Number(params.CLINICAL_OFFSET?.[1]||0),Number(params.CLINICAL_OFFSET?.[2]||0)],
        bd_tilt:[Number(params.CLINICAL_ANGLES?.[0]||0),Number(params.CLINICAL_ANGLES?.[1]||0),Number(params.CLINICAL_ANGLES?.[2]||0)],
        coords:[tx,ty,tz],
        matrix_db:structuredClone(bonePose),
        matrix_pr:structuredClone(T_proximalRing_physicalPose),
        matrix_dr:structuredClone(T_referenceRing_physicalPose),
        proximalBonePose:structuredClone(T_proximalBone_to_referenceBone),
        distalBonePose:structuredClone(T_distalBone_to_referenceBone),
        proximalRingPose:structuredClone(T_proximalRing_physicalPose),
        distalRingPose:structuredClone(T_referenceRing_physicalPose)
    };
}

function buildSimulationFrameGeometry(

    bonePose,

    ringPose,

    params,

    hardware =
        DEFAULT_SIMULATION_HARDWARE,

    resolvedHardware = null,

    caseLaterality = null,
    referenceRole = 'PROXIMAL',
    solverReferenceRingToReferenceBone = null,
    physicalReferenceRingToReferenceBone = null

){

    if(
        !Array.isArray(bonePose) ||
        bonePose.length !== 4 ||
        !Array.isArray(ringPose) ||
        ringPose.length !== 4
    ){

        return null;

    }


    const anchorRadius =
        Number(
            params?.ANCHOR_RADIUS
        );


    if(
        !Number.isFinite(anchorRadius)
    ){

        return null;

    }

    const selectedReferenceRole=String(referenceRole||params?.REFERENCE_ROLE||'PROXIMAL').toUpperCase();
    if(selectedReferenceRole==='DISTAL'){
        return buildSimulationFrameGeometryDistal(bonePose,ringPose,params,hardware,resolvedHardware,solverReferenceRingToReferenceBone,physicalReferenceRingToReferenceBone);
    }

    // T_ring_to_bone is the fixed transform used
    // throughout simulation.py.
    //
    // Build T_bone_to_ring from the CASE mounting
    // parameters, then invert it.

    const origin =
        params.BONE_PROX_ORIGIN ||
        [0,0,0];

    const angles =
        params.R_PROX_ANGLES ||
        [0,0,0];


    const z =
        angles[0] *
        Math.PI / 180;

    const x =
        angles[1] *
        Math.PI / 180;

    const y =
        angles[2] *
        Math.PI / 180;


    const cz = Math.cos(z);
    const sz = Math.sin(z);

    const cx = Math.cos(x);
    const sx = Math.sin(x);

    const cy = Math.cos(y);
    const sy = Math.sin(y);


    const Rz = [

        [cz,-sz,0],
        [sz, cz,0],
        [0,  0, 1]

    ];

    const Rx = [

        [1,0,0],
        [0,cx,-sx],
        [0,sx,cx]

    ];

    const Ry = [

        [cy,0,sy],
        [0,1,0],
        [-sy,0,cy]

    ];


    function mm3(A,B){

        const C = [
            [0,0,0],
            [0,0,0],
            [0,0,0]
        ];

        for(let i=0;i<3;i++){

            for(let j=0;j<3;j++){

                for(let k=0;k<3;k++){

                    C[i][j] +=
                        A[i][k] *
                        B[k][j];

                }

            }

        }

        return C;

    }


    const R =
        mm3(
            mm3(Rz,Rx),
            Ry
        );


    const T_bone_to_ring = [

        [
            R[0][0],
            R[0][1],
            R[0][2],
            origin[0]
        ],

        [
            R[1][0],
            R[1][1],
            R[1][2],
            origin[1]
        ],

        [
            R[2][0],
            R[2][1],
            R[2][2],
            origin[2]
        ],

        [0,0,0,1]

    ];


    const T_ring_to_bone = Array.isArray(physicalReferenceRingToReferenceBone)
        ? structuredClone(physicalReferenceRingToReferenceBone)
        : simInverseRigid(T_bone_to_ring);
    // Keep the inverse metadata consistent with the selected physical transform.
    const T_bone_to_ring_effective = simInverseRigid(T_ring_to_bone);


    const T_dr_bone =
        simMat4Multiply(
            T_ring_to_bone,
            ringPose
        );

    // R1365: the resolver has already rotated each selected hinge coordinate
    // into its attachment frame. Apply the same resolver-owned component angle
    // to each displayed GLB ring pose, but do not rotate the endpoint coordinates
    // again. This is the proximal-reference counterpart of the distal path.
    const proximalComponentAngle = Number(resolvedHardware?.assembly?.proximalComponentToAttachmentFrameAngleDeg || 0);
    const distalComponentAngle = Number(resolvedHardware?.assembly?.distalComponentToAttachmentFrameAngleDeg || 0);
    const T_proximalRing_physicalPose = simApplyComponentClocking(T_ring_to_bone, proximalComponentAngle);
    const T_distalRing_physicalPose = simApplyComponentClocking(T_dr_bone, distalComponentAngle);


    const staticGeometry =
        buildSimulationStaticGeometry(
            anchorRadius,
            hardware
        );


    const attachments =
        buildSimulationAttachmentPoints(
            anchorRadius,
            hardware,
            resolvedHardware
        );


    // --------------------------------------------------------
    // PROXIMAL BONE
    // --------------------------------------------------------

    const bpSegs =
        staticGeometry.proxBoneRaw.map(
            seg => [
                [...seg[0]],
                [...seg[1]]
            ]
        );


    // --------------------------------------------------------
    // DISTAL BONE
    // --------------------------------------------------------

    const bdSegs =
        simTransformGeometry(
            bonePose,
            staticGeometry.distBoneRaw
        );


    // --------------------------------------------------------
    // PROXIMAL MARKERS
    // --------------------------------------------------------

    const bpAp =
        staticGeometry.proxMarkerRaw.ap.map(
            seg => [
                [...seg[0]],
                [...seg[1]]
            ]
        );

    const bpLat =
        staticGeometry.proxMarkerRaw.lat.map(
            seg => [
                [...seg[0]],
                [...seg[1]]
            ]
        );

    const bpApOpp =
        staticGeometry.proxMarkerRaw.ap_opp.map(
            seg => [
                [...seg[0]],
                [...seg[1]]
            ]
        );

    const bpLatOpp =
        staticGeometry.proxMarkerRaw.lat_opp.map(
            seg => [
                [...seg[0]],
                [...seg[1]]
            ]
        );


    // --------------------------------------------------------
    // DISTAL MARKERS
    // --------------------------------------------------------

    const bdAp =
        simTransformGeometry(
            bonePose,
            staticGeometry.distMarkerRaw.ap
        );

    const bdLat =
        simTransformGeometry(
            bonePose,
            staticGeometry.distMarkerRaw.lat
        );

    const bdApOpp =
        simTransformGeometry(
            bonePose,
            staticGeometry.distMarkerRaw.ap_opp
        );

    const bdLatOpp =
        simTransformGeometry(
            bonePose,
            staticGeometry.distMarkerRaw.lat_opp
        );


    // --------------------------------------------------------
    // RINGS
    // --------------------------------------------------------

    const wpSegs =
        simTransformGeometry(
            T_proximalRing_physicalPose,
            staticGeometry.ringSegmentsLocal
        );


    const wdSegs =
        simTransformGeometry(
            T_distalRing_physicalPose,
            staticGeometry.ringSegmentsLocal
        );


    // --------------------------------------------------------
    // STRUT ENDPOINTS
    // --------------------------------------------------------

    const ptsPBone =
        attachments.ptsPAbs.map(
            p =>
                simTransformPoint(
                    T_ring_to_bone,
                    p
                )
        );


    const ptsDBone =
        attachments.ptsDLocal.map(
            p =>
                simTransformPoint(
                    T_dr_bone,
                    p
                )
        );


    const struts =
        ptsPBone.map(
            (p,i) => [

                p,

                ptsDBone[i]

            ]
        );


    // --------------------------------------------------------
    // AXES
    // --------------------------------------------------------

    const axisProx = [

        [0,0,0],

        [0,0,hardware.boneSectionHeight]

    ];


    const axisDist = [
    
        simTransformPoint(
            bonePose,
            [0,0,hardware.boneSectionHeight]
        ),
    
        simTransformPoint(
            bonePose,
            [0,0,-hardware.boneSectionHeight]
        )
    
    ];

    // --------------------------------------------------------
    // VIEWER-COMPATIBLE DAILY STATE
    //
    // These values correspond to the fields produced by
    // simulation.py all_days_data.
    //
    // No FK is performed here.
    // The pose already comes from CASE.
    // --------------------------------------------------------

    const tx =
        Number(bonePose[0][3]);

    const ty =
        Number(bonePose[1][3]);

    const tz =
        Number(bonePose[2][3]);


    const translationMag =
        Math.sqrt(
            tx * tx +
            ty * ty +
            tz * tz
        );


    // --------------------------------------------------------
    // ZXY Euler angles.
    //
    // This matches the rotation construction used above:
    //
    // R = Rz * Rx * Ry
    // --------------------------------------------------------

    const r00 = bonePose[0][0];
    const r01 = bonePose[0][1];
    const r02 = bonePose[0][2];

    const r10 = bonePose[1][0];
    const r11 = bonePose[1][1];
    const r12 = bonePose[1][2];

    const r20 = bonePose[2][0];
    const r21 = bonePose[2][1];
    const r22 = bonePose[2][2];


    const clamp =
        Math.max(
            -1,
            Math.min(
                1,
                r21
            )
        );


    const xAngle =
        Math.asin(clamp);


    const cosX =
        Math.cos(xAngle);


    let zAngle;
    let yAngle;


    if(
        Math.abs(cosX) > 1e-10
    ){

        zAngle =
            Math.atan2(
                -r01,
                r11
            );

        yAngle =
            Math.atan2(
                -r20,
                r22
            );

    }
    else{

        // Gimbal-lock fallback.
        zAngle =
            Math.atan2(
                r10,
                r00
            );

        yAngle = 0;

    }


    const rx =
        xAngle *
        180 / Math.PI;

    const ry =
        yAngle *
        180 / Math.PI;

    const rz =
        zAngle *
        180 / Math.PI;


    return {

        // --------------------------------------------------------
        // Renderer-neutral world transform
        //
        // Converts proximal-bone coordinates back into the
        // proximal-ring/world coordinate system.
        //
        // This is the same transform already calculated above.
        // No new mathematics is introduced.
        // --------------------------------------------------------
    
        referenceRole:'PROXIMAL',
        referenceFrameRotationDeg:0,
        proximalBonePose:[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]],
        distalBonePose:structuredClone(bonePose),
        proximalRingPose:structuredClone(T_proximalRing_physicalPose),
        distalRingPose:structuredClone(T_distalRing_physicalPose),

        matrix_bone_to_ring:
            structuredClone(
                T_bone_to_ring_effective
            ),

        // ----------------------------------------------------
        // Geometry
        // ----------------------------------------------------

        bp_segs: bpSegs,

        bd_segs: bdSegs,

        wp_segs: wpSegs,

        wd_segs: wdSegs,

        bp_ap: bpAp,

        bp_lat: bpLat,

        bp_ap_opp: bpApOpp,

        bp_lat_opp: bpLatOpp,

        bd_ap: bdAp,

        bd_lat: bdLat,

        bd_ap_opp: bdApOpp,

        bd_lat_opp: bdLatOpp,

        axis_prox: axisProx,

        axis_dist: axisDist,

        struts: struts,


        // ----------------------------------------------------
        // Daily viewer state
        // ----------------------------------------------------

        tx: tx,

        ty: ty,

        tz: tz,

        rx: rx,

        ry: ry,

        rz: rz,

        translation_mag:
            translationMag,


        lengths:
            null,

        day:
            0,

        rot_seq:
            "ZXY",


        bp_offset:
            [
                Number(origin[0]),
                Number(origin[1]),
                Number(origin[2])
            ],

        bp_tilt:
            [
                Number(angles[0]),
                Number(angles[1]),
                Number(angles[2])
            ],


        bd_offset:
            [
                Number(
                    params.CLINICAL_OFFSET?.[0] ||
                    0
                ),
                Number(
                    params.CLINICAL_OFFSET?.[1] ||
                    0
                ),
                Number(
                    params.CLINICAL_OFFSET?.[2] ||
                    0
                )
            ],

        bd_tilt:
            [
                Number(
                    params.CLINICAL_ANGLES?.[0] ||
                    0
                ),
                Number(
                    params.CLINICAL_ANGLES?.[1] ||
                    0
                ),
                Number(
                    params.CLINICAL_ANGLES?.[2] ||
                    0
                )
            ],


        coords:
            [
                tx,
                ty,
                tz
            ],


        matrix_db:
            structuredClone(
                bonePose
            ),
        
        matrix_pr:
            structuredClone(
                T_proximalRing_physicalPose
            ),
        
        matrix_dr:
            structuredClone(
                T_distalRing_physicalPose
            )

    };

}

// ============================================================
// SIMULATION FRAME CONTRACT V1
//
// Renderer-neutral output produced by the existing adaptor.
//
// STATIC:
//     Geometry and definitions that do not change by day.
//
// DYNAMIC:
//     Poses, attachment locations and strut state that change
//     by day.
//
// IMPORTANT:
//     This is an extension of the existing browser adaptor.
//     It is NOT a second simulation or geometry engine.
// ============================================================

function buildSimulationFrameContractV1(

    frames,

    params,

    hardware =
        DEFAULT_SIMULATION_HARDWARE,

    treatmentStages =
        [],

    resolvedHardware = null,

    caseLaterality = null,

    planHardwareProvenance = null,

    referenceRole = 'PROXIMAL',

    physicalReferenceFrame = null

){



    if(
        !Array.isArray(frames) ||
        frames.length === 0
    ){

        return null;

    }


    const anchorRadius =
        Number(
            params?.ANCHOR_RADIUS
        );



    // R1336.1: reference role and physical strut identity are one contract.
    const contractReferenceRole = String(referenceRole || 'PROXIMAL').toUpperCase();
    const identityStrutIds = ['S1','S2','S3','S4','S5','S6'];
    const firstFramePermutation = frames[0]?.strutPermutationNewToOld;
    const contractStrutPermutation = Array.isArray(firstFramePermutation)
        ? structuredClone(firstFramePermutation)
        : identityStrutIds.slice();
    if (!['PROXIMAL','DISTAL'].includes(contractReferenceRole)) {
        throw new Error('SimulationFrameV1 has an unsupported reference role: ' + contractReferenceRole);
    }
    if (contractStrutPermutation.length !== 6 ||
        new Set(contractStrutPermutation).size !== 6 ||
        contractStrutPermutation.some(id => !identityStrutIds.includes(String(id).toUpperCase()))) {
        throw new Error('SimulationFrameV1 strut identity permutation must contain S1-S6 exactly once.');
    }
    if (contractReferenceRole === 'PROXIMAL' &&
        contractStrutPermutation.some((id, index) => String(id).toUpperCase() !== identityStrutIds[index])) {
        throw new Error('PROXIMAL reference frames must publish identity strut order S1-S6.');
    }
    if (contractReferenceRole === 'DISTAL' && !Array.isArray(firstFramePermutation)) {
        throw new Error('DISTAL reference frame is missing its physical strut identity permutation.');
    }
    for (let dayIndex = 0; dayIndex < frames.length; dayIndex++) {
        const dayPermutation = frames[dayIndex]?.strutPermutationNewToOld;
        if (Array.isArray(dayPermutation) &&
            dayPermutation.map(id => String(id).toUpperCase()).join('|') !== contractStrutPermutation.map(id => String(id).toUpperCase()).join('|')) {
            throw new Error('SimulationFrameV1 strut identity permutation changes on day ' + dayIndex + '.');
        }
        const frameRole = frames[dayIndex]?.referenceRole;
        if (frameRole && String(frameRole).toUpperCase() !== contractReferenceRole) {
            throw new Error('SimulationFrameV1 reference role disagrees with day ' + dayIndex + '.');
        }
    }

    return {

        contract:
            "SimulationFrameV1",

        version:
            1,


        // ----------------------------------------------------
        // Coordinate convention
        // ----------------------------------------------------

        coordinateSystem: {

            x:
                "right",

            y:
                "towardViewer",

            z:
                "up"

        },


        units:
            "mm",

        hardwareProvenance: resolvedHardware ? {
            hardwareRef: structuredClone(resolvedHardware.hardwareRef),
            resolverVersion: resolvedHardware.resolverVersion,
            configurationFingerprint: resolvedHardware.configurationFingerprint,
            contractVersion: resolvedHardware.contractVersion,
            configuration: structuredClone(resolvedHardware.configuration),
            assembly: structuredClone(resolvedHardware.assembly),
            planConfigurationFingerprints: structuredClone(planHardwareProvenance?.hardwareConfigurationFingerprints || []),
            planResolverVersions: structuredClone(planHardwareProvenance?.hardwareResolverVersions || []),
            planTrackingStatus: planHardwareProvenance?.hardwarePlanTrackingStatus || 'UNKNOWN'
        } : null,

        proximalResolverPoints: "proximal-attachment-local",
        distalResolverPoints: "distal-attachment-local",
        coordinateMapping: {
            viewerLeft: "patient-right (-X)",
            viewerRight: "patient-left (+X)"
        },

        attachmentCenterRadiusMm: anchorRadius,
        radiusMeaning: "attachment centre radius; not ring-body radius",

        // ----------------------------------------------------
        // Static mechanical definition
        // ----------------------------------------------------

        static: {

            referenceRole:contractReferenceRole,
            referenceFrameRotationDeg:Number(frames[0]?.referenceFrameRotationDeg||0),
            physicalReferenceFrame: physicalReferenceFrame ? {
                schema: physicalReferenceFrame.schema,
                schemaVersion: physicalReferenceFrame.schemaVersion,
                status: physicalReferenceFrame.status,
                referenceRole: physicalReferenceFrame.referenceRole,
                physicalReferenceRingToReferenceBone: structuredClone(physicalReferenceFrame.physicalReferenceRingToReferenceBone),
                normalizedViewerReferenceRingToBone: structuredClone(physicalReferenceFrame.normalizedViewerReferenceRingToBone),
                solverReferenceRingToReferenceBone: structuredClone(physicalReferenceFrame.solverReferenceRingToReferenceBone),
                physicalRelativeRingPose: structuredClone(physicalReferenceFrame.physicalRelativeRingPose),
                solverRelativeRingPose: structuredClone(physicalReferenceFrame.solverRelativeRingPose),
                determinants: structuredClone(physicalReferenceFrame.determinants),
                provenance: structuredClone(physicalReferenceFrame.provenance),
                day0PlannerParity: structuredClone(physicalReferenceFrame.day0PlannerParity || null)
            } : null,
            strutPermutationNewToOld:contractStrutPermutation,
        
            ring: {
        
                radius:
                    anchorRadius
        
            },
        
        
            bone: {
        
                radius:
                    Number(
                        hardware.boneRadius
                    ),
        
                sectionHeight:
                    Number(
                        hardware.boneSectionHeight
                    )
        
            },
        
            proximalBoneOrigin:
                structuredClone(
                    params.BONE_PROX_ORIGIN
                ),        
                
            // Renderer-neutral physical dimensions only.
            // Graphical ring/bone meshes belong to the renderer.
            // SVG segment arrays remain available to the legacy SVG adapter,
            // but are deliberately not copied into SimulationFrameV1.
        
        },

        // ----------------------------------------------------
        // Treatment / phase metadata
        // ----------------------------------------------------

        treatment: {

            // CASE-level treated tibia side. This is descriptive metadata for
            // renderer/view selection; it does not transform poses or geometry.
            laterality: (function(){
                const side = String(caseLaterality ?? "").trim().toLowerCase();
                return side === "left" || side === "right" ? side : null;
            })(),

            phases:
                Array.isArray(treatmentStages)
                    ? treatmentStages.map(
                        (phase, index) => ({
                            index: index,
                            id: phase?.id ?? null,
                            name: phase?.name ?? null,
                            color:
                                [
                                    "#4A90E2",
                                    "#50B83C",
                                    "#9B59B6",
                                    "#F5A623",
                                    "#E45C5C",
                                    "#00A6A6",
                                    "#7B61A8",
                                    "#D97706"
                                ][
                                    index % 8
                                ],
                            startDate: phase?.startDate ?? null,
                            endDate: phase?.endDate ?? null
                        })
                    )
                    : []

        },
        // ----------------------------------------------------
        // Dynamic daily state
        // ----------------------------------------------------

        days:
        
            frames.map(
                frame => ({
        
                    day:
                        frame.day,

                    date:
                        frame.date ?? null,

                    phaseId:
                        frame.phaseId ?? null,

                    phaseIndex:
                        frame.phaseIndex ?? null,

                    phaseName:
                        frame.phaseName ?? null,

                    clinicalMetrics:
                        frame.clinicalMetrics ?? null,

                    clinicalDirections:
                        frame.clinicalDirections ?? null,

                    clinicalTargets:
                        frame.clinicalTargets ?? null,
        
                    proximalRingPose:structuredClone(frame.proximalRingPose||frame.matrix_pr),
                    distalRingPose:structuredClone(frame.distalRingPose||frame.matrix_dr),
                    proximalBonePose:structuredClone(frame.proximalBonePose||[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]),
                    distalBonePose:structuredClone(frame.distalBonePose||frame.matrix_db),
                    canonicalBonePose:structuredClone(frame.matrix_db),
        
                    struts:
                        frame.struts.map(
                            (pair, i) => ({
        
                                id:
                                    i,
        
                                proximal:
                                    structuredClone(
                                        pair[0]
                                    ),
        
                                distal:
                                    structuredClone(
                                        pair[1]
                                    ),
        
                                length:
                                    Number(
                                        frame.lengths[i]
                                    )
        
                            })
                        )
        
                })
            )
    };

}

// ============================================================
// CONTINUOUS POSE → GEOMETRY
//
// IMPORTANT:
// The pose arrays and strut rows use the same continuous
// Adjustment Plan ordering.
// ============================================================

function buildContinuousSimulationGeometry(

    continuousPlan,

    params,

    hardware =
        DEFAULT_SIMULATION_HARDWARE,

    treatmentStages =
        [],

    resolvedHardware = null,
    referenceRole = 'PROXIMAL',
    physicalReferenceFrame = null

){

    if(
        !continuousPlan ||
        !Array.isArray(
            continuousPlan.daily_poses
        ) ||
        !Array.isArray(
            continuousPlan.daily_ring_poses
        )
    ){

        return [];

    }


    const count =
        Math.min(

            continuousPlan.daily_poses.length,

            continuousPlan.daily_ring_poses.length

        );


    const frames = [];


    for(let i = 0; i < count; i++){

        const frame =
            buildSimulationFrameGeometry(

                continuousPlan.daily_poses[i],

                continuousPlan.daily_ring_poses[i],

                params,

                hardware,

                resolvedHardware,
                null,
                referenceRole,
                physicalReferenceFrame?.solverReferenceRingToReferenceBone || null,
                physicalReferenceFrame?.physicalReferenceRingToReferenceBone || null

            );


        if(frame){
        
            frame.lengths =
                structuredClone(
                    continuousPlan.strut_array[i]
                );
        
            frame.day =
                i;

            frame.date =
                continuousPlan.row_dates?.[i] ?? null;

            frame.phaseId =
                continuousPlan.phase_ids?.[i] ?? null;

            frame.phaseIndex =
                continuousPlan.phase_indices?.[i] ?? null;

            frame.phaseName =
                continuousPlan.phase_names?.[i] ?? null;

            frame.clinicalMetrics =
                continuousPlan.clinical_metrics?.[i] ?? null;

            frame.clinicalDirections =
                continuousPlan.clinical_directions?.[i] ?? null;

            frame.clinicalTargets =
                continuousPlan.clinical_targets?.[i] ?? null;
        
            frames.push(frame);
        
        }

    }

    
    frames.renderStatic = {
    
        contract:
            "SimulationFrameV1",
    
        version:
            1,
    
        coordinateSystem: {
    
            x:
                "right",
    
            y:
                "towardViewer",
    
            z:
                "up"
    
        },
    
        units:
            "mm",
    
        ring: {
    
            radius:
                Number(
                    params.ANCHOR_RADIUS
                )
    
        },
    
        bone: {
        
            radius:
                Number(
                    hardware.boneRadius
                ),
        
            sectionHeight:
                Number(
                    hardware.boneSectionHeight
                )
        
        },
    
        strutCount:
            6,
        physicalReferenceFrame: physicalReferenceFrame ? {
            schema: physicalReferenceFrame.schema,
            schemaVersion: physicalReferenceFrame.schemaVersion,
            referenceRole: physicalReferenceFrame.referenceRole,
            normalizedViewerReferenceRingToBone: structuredClone(physicalReferenceFrame.normalizedViewerReferenceRingToBone),
                solverReferenceRingToReferenceBone: structuredClone(physicalReferenceFrame.solverReferenceRingToReferenceBone),
            physicalReferenceRingToReferenceBone: structuredClone(physicalReferenceFrame.physicalReferenceRingToReferenceBone),
            provenance: structuredClone(physicalReferenceFrame.provenance),
            day0PlannerParity: structuredClone(physicalReferenceFrame.day0PlannerParity || null)
        } : null
    
    };
    
    
    return frames;

}

// ============================================================
// R1172.1 — THREE.JS TREATMENT HANDOFF
//
// Publishes the current renderer-neutral contract and the two
// temporary compatibility captures consumed by three_test.html.
// This function has no dependency on the SVG iframe.
// ============================================================
function publishThreePrototypeHandoff(preparedData){

    const prepared = preparedData || prepareBrowserSimulationFrameV1();
    const c = prepared.c;
    const plan = prepared.plan;
    const frames = prepared.frames;
    const frameContract = prepared.frameContract;

    if(!c || !plan || !Array.isArray(frames) || !frameContract){
        throw new Error("Prepared SimulationFrameV1 data is incomplete.");
    }

    if(
        frameContract.contract !== "SimulationFrameV1" ||
        !Array.isArray(frameContract.days) ||
        frameContract.days.length !== frames.length ||
        frameContract.days.length === 0
    ){
        throw new Error("Three.js handoff requires a complete SimulationFrameV1 contract.");
    }

    // The contract itself is published by prepareBrowserSimulationFrameV1().
    // Verify the storage handoff before allowing the iframe to start.
    const storedContractJSON = localStorage.getItem("simulationFrameV1");
    if(!storedContractJSON){
        throw new Error("SimulationFrameV1 was not published to localStorage.");
    }

    let storedContract;
    try{
        storedContract = JSON.parse(storedContractJSON);
    }catch(error){
        throw new Error("Published SimulationFrameV1 could not be parsed: " + error.message);
    }

    if(
        !storedContract ||
        storedContract.contract !== "SimulationFrameV1" ||
        !Array.isArray(storedContract.days) ||
        storedContract.days.length !== frameContract.days.length
    ){
        throw new Error("Published SimulationFrameV1 does not match the prepared treatment frames.");
    }

    // H5.5.36: publish visual asset references derived from the CASE mechanical type selections separately
    // from SimulationFrameV1. This keeps visual identity out of the mechanical
    // solver contract while allowing the Three.js viewer to resolve each S1-S6.
    const visualStruts = (c.frame && c.frame.hardwareConfiguration && c.frame.hardwareConfiguration.struts) || {};
    const visualSelection = { schemaVersion: "1.1.0", source: "CASE.frame.hardwareConfiguration.struts", sizeMapping: { SHORT: "asset.strut.standard.procedural-baseline@1.0.0", MEDIUM: "asset.strut.standard.visual-prototype-v3@2.0.2" }, struts: {} };
    for (const id of ["S1","S2","S3","S4","S5","S6"]) {
        const item = visualStruts[id] || {};
        const ref = item.visualAssetRef;
        if (ref && ref.assetId) {
            visualSelection.struts[id] = { mechanicalType: item.type || null, assetId: ref.assetId, revision: ref.revision || "1.0.0" };
        } else {
            visualSelection.struts[id] = { mechanicalType: item.type || null, unresolved: true };
        }
    }
    localStorage.setItem("hardwareVisualSelectionV1", JSON.stringify(visualSelection));

    // R1362: select ring meshes from the physical master-tab role, not from
    // the anatomical slot name. The two registered GLBs encode the two tab
    // layouts; a DISTAL-master assembly transfers those layouts between slots.
    const configuredRings = (c.frame && c.frame.hardwareConfiguration && c.frame.hardwareConfiguration.rings) || {};
    const masterTabRingRole = resolveCaseMasterTabRole(c);
    const ringVisualSelection = {
        schemaVersion: "1.1.0",
        source: "CASE.frame.hardwareConfiguration.masterTabRingRole + rings",
        masterTabRingRole,
        rings: {}
    };
    for (const role of ["proximal", "distal"]) {
        const ring = configuredRings[role] || {};
        const ringType = String(ring.ringType || "FULL").toUpperCase();
        const selected = resolveRingVisualAssetSelection(masterTabRingRole, ringType)[role];
        ringVisualSelection.rings[role] = selected;
    }
    localStorage.setItem("hardwareRingVisualSelectionV1", JSON.stringify(ringVisualSelection));

    // Retain the established temporary plan capture used by the prototype.
    window.__threeTestPlan = structuredClone(plan);
    localStorage.setItem("threeTestPlan", JSON.stringify(plan));

    // Temporary compatibility capture for the existing Three.js prototype.
    // These values are copied from the same prepared frames; no second
    // geometry calculation occurs.
    const threeTestFrames = frames.map(frame => ({
        day: frame.day,
        struts: structuredClone(frame.struts),
        axis_prox: structuredClone(frame.axis_prox),
        axis_dist: structuredClone(frame.axis_dist),
        matrix_db: structuredClone(frame.matrix_db),
        matrix_dr: structuredClone(frame.matrix_dr),
        lengths: structuredClone(frame.lengths)
    }));

    localStorage.setItem("threeTestFrames", JSON.stringify(threeTestFrames));


    return { c, plan, frames, frameContract, threeTestFrames };
}

// R1468 — explicit parent/iframe daily-frame refresh handshake.
// A published contract is not considered viewer-updated until the iframe
// confirms the exact daily-frame count after its hardware assets are refreshed.
let r1468ViewerRefreshSequence = 0;
function r1468PostPendingViewerRefresh(iframe){
    if(!iframe || !iframe.contentWindow) return false;
    let ready = iframe.dataset.viewerLoaded === "true";
    if(!ready){
        try{
            ready = iframe.contentDocument?.readyState === "complete";
            if(ready) iframe.dataset.viewerLoaded = "true";
        }catch(_){}
    }
    if(!ready) return false;
    const message = iframe.__r1468PendingViewerRefresh || null;
    if(!message) return false;
    iframe.contentWindow.postMessage(message, window.location.origin);
    iframe.__r1468PendingViewerRefresh = null;
    const trace = window.__THREE_PROTOTYPE_REFRESH_DIAGNOSTICS__ || (window.__THREE_PROTOTYPE_REFRESH_DIAGNOSTICS__ = {});
    if(trace.requestId === message.requestId){
        trace.status = "sent";
        trace.sentAt = new Date().toISOString();
    }
    return true;
}
function r1468QueueViewerRefresh(iframe, frameContract){
    if(!iframe || !frameContract || !Array.isArray(frameContract.days) || !frameContract.days.length){
        throw new Error("Cannot refresh Three.js: the prepared SimulationFrameV1 daily frames are unavailable.");
    }
    if(!iframe.__r1468ViewerLoadListenerInstalled){
        iframe.addEventListener("load", function(){
            iframe.dataset.viewerLoaded = "true";
            r1468PostPendingViewerRefresh(iframe);
        });
        iframe.__r1468ViewerLoadListenerInstalled = true;
    }
    const requestId = "R1468-" + (++r1468ViewerRefreshSequence) + "-" + Date.now();
    const message = {
        type: "simulationFrameV1Updated",
        requestId,
        expectedDayCount: frameContract.days.length,
        expectedReferenceRole: frameContract.static?.referenceRole || null,
        sourceBuild: window.APP_BUILD || "unknown"
    };
    iframe.__r1468PendingViewerRefresh = message;
    window.__THREE_PROTOTYPE_REFRESH_DIAGNOSTICS__ = {
        build: "R1468",
        requestId,
        status: "queued",
        expectedDayCount: frameContract.days.length,
        expectedTotalDays: frameContract.days.length - 1,
        referenceRole: message.expectedReferenceRole,
        queuedAt: new Date().toISOString(),
        acknowledgement: null
    };
    r1468PostPendingViewerRefresh(iframe);
    return requestId;
}
(function installR1468ViewerRefreshAcknowledgement(){
    if(window.__R1468_VIEWER_ACK_LISTENER_INSTALLED__) return;
    window.__R1468_VIEWER_ACK_LISTENER_INSTALLED__ = true;
    window.addEventListener("message", function(event){
        if(event.origin !== window.location.origin || !event.data || event.data.type !== "simulationFrameV1UpdateAck") return;
        const iframe = document.getElementById("threePrototypeFrame");
        if(!iframe || event.source !== iframe.contentWindow) return;
        const trace = window.__THREE_PROTOTYPE_REFRESH_DIAGNOSTICS__;
        if(!trace || String(event.data.requestId) !== String(trace.requestId)) return;
        trace.acknowledgement = event.data;
        trace.acknowledgedAt = new Date().toISOString();
        const status = document.getElementById("threePrototypeStatus");
        const actual = Number(event.data.actualDayCount ?? event.data.dayCount);
        const expected = Number(trace.expectedDayCount);
        const expectedRole = String(trace.referenceRole || "").toUpperCase();
        const actualRole = String(event.data.referenceRole || "").toUpperCase();
        const roleMatches = !expectedRole || expectedRole === actualRole;
        if(event.data.status === "complete" && actual === expected && roleMatches){
            trace.status = "confirmed";
            trace.actualDayCount = actual;
            trace.actualTotalDays = Number(event.data.totalDays);
            trace.actualReferenceRole = actualRole || null;
            if(status){ status.textContent = ""; status.style.display = "none"; }
        }else{
            trace.status = "error";
            trace.actualDayCount = Number.isFinite(actual) ? actual : null;
            trace.actualReferenceRole = actualRole || null;
            if(status){
                status.style.display = "block";
                status.textContent = "Three.js viewer refresh was not confirmed. Expected " + expected +
                    " daily frames" + (expectedRole ? " / " + expectedRole : "") + "; viewer reported " +
                    (Number.isFinite(actual) ? actual : "no count") + (actualRole ? " / " + actualRole : "") +
                    ". Status: " + String(event.data.status || "unknown") +
                    (event.data.reason ? " · " + String(event.data.reason) : "");
            }
            console.error("R1468 SimulationFrameV1 viewer refresh acknowledgement mismatch", event.data, trace);
        }
    });
})();

// Called by the Treatment workspace only after the user opens the Three.js tab.
// The iframe is assigned its URL only after all required data has been published.
function loadThreePrototypeFromTreatment(options = {}){

    const iframe = document.getElementById("threePrototypeFrame");
    const status = document.getElementById("threePrototypeStatus");
    if(status){ status.textContent = ""; status.style.display = "none"; }

    if(!iframe){
        if(status){ status.style.display = "block"; status.textContent = "Three.js cannot start: iframe element is missing."; }
        return false;
    }

    // Permit the embedded Three.js document to request browser fullscreen.
    iframe.setAttribute("allowfullscreen", "");
    const existingAllow = (iframe.getAttribute("allow") || "")
        .split(";").map(part => part.trim()).filter(Boolean);
    if(!existingAllow.some(part => part === "fullscreen" || part.startsWith("fullscreen "))){
        existingAllow.push("fullscreen");
        iframe.setAttribute("allow", existingAllow.join("; "));
    }

    try{
        // R1349: an isolated engineering result may be published before the
        // Treatment workspace (and its iframe) is mounted. Retain that exact
        // prepared payload until the viewer tab is opened. Normal planning
        // transactions clear this pending override when they begin.
        const pending = window.__PENDING_THREE_PROTOTYPE_HANDOFF__ || null;
        const prepared = options.preparedData || pending || prepareBrowserSimulationFrameV1();
        const handoff = publishThreePrototypeHandoff(prepared);
        if(pending && prepared === pending){
            window.__PENDING_THREE_PROTOTYPE_HANDOFF__ = null;
        }

        // Do not recreate an existing viewer when Treatment tabs change.
        if(iframe.hasAttribute("src")){
            // Routine tab re-entry is not a CASE change. Keep the existing
            // loaded GLB scene intact. A committed plan/hardware change queues
            // an identified refresh even if the iframe is still loading.
            if(options.refresh === true){
                r1468QueueViewerRefresh(iframe, handoff.frameContract);
                if(status){ status.textContent = "Three.js viewer refresh queued · " + handoff.frameContract.days.length + " daily frames."; status.style.display = "block"; }
            }
            return true;
        }

        iframe.dataset.viewerLoaded = "false";
        if(!iframe.__r1468ViewerLoadListenerInstalled){
            iframe.addEventListener("load", function(){
                iframe.dataset.viewerLoaded = "true";
                r1468PostPendingViewerRefresh(iframe);
            });
            iframe.__r1468ViewerLoadListenerInstalled = true;
        }
        iframe.onload = function(){
            iframe.dataset.viewerLoaded = "true";
            r1468PostPendingViewerRefresh(iframe);
            if(status){ status.textContent = ""; status.style.display = "none"; }
        };
        iframe.onerror = function(){
            iframe.dataset.viewerLoaded = "false";
            iframe.removeAttribute("src");
            if(status){ status.style.display = "block"; status.textContent = "Three.js document failed to load. Confirm three_test.html is present in the deployed site at the application base path, then reopen this tab to retry."; }
        };

        // First visit only. Resolve the viewer relative to the application base
        // so this works both at a domain root (preview/Flask) and under a
        // repository subpath (GitHub Pages project sites).
        const viewerUrl = typeof window.appAssetUrl === "function"
            ? window.appAssetUrl("three_test.html")
            : new URL("three_test.html", document.baseURI).href;
        iframe.src = viewerUrl + "?v=R1511";
        return true;

    }catch(error){
        if(status){ status.style.display = "block"; status.textContent = "Three.js handoff not started: " + String(error && error.message || error); }
        return false;
    }
}

// R1172.1 — refresh an already-mounted Three.js viewer after a
// successful Treatment plan transaction. Do not start the iframe here:
// if it has never been opened, its first visit will publish the latest CASE.
function refreshThreePrototypeAfterPlanCommit(){

    const iframe = document.getElementById("threePrototypeFrame");

    if(!iframe || !iframe.hasAttribute("src")){
        return false;
    }

    // loadThreePrototypeFromTreatment republishes the latest contract.
    // If the iframe is loaded it receives the update message; if it is
    // still loading, its startup read sees the newly published contract.
    return loadThreePrototypeFromTreatment({ refresh: true });
}

// R1331: convert one solver/reference-slot row into canonical physical S1-S6 order.
// `strutIds[slot]` identifies the physical strut represented by each solver slot.
// This is presentation-only: never mutate or reorder the stored prescription.
function mapPlannerRowToPhysicalStrutOrder(row, strutIds){
    if(!Array.isArray(row) || row.length!==6){
        throw new Error("Planner display row must contain exactly six strut lengths.");
    }
    const ids=Array.isArray(strutIds) && strutIds.length===6
        ? strutIds.map(id=>String(id).toUpperCase())
        : ["S1","S2","S3","S4","S5","S6"];
    if(new Set(ids).size!==6 || ids.some(id=>!/^S[1-6]$/.test(id))){
        throw new Error("Planner display strut_ids must be a permutation of S1-S6.");
    }
    const solverSlotByPhysicalId=new Map(ids.map((id,slot)=>[id,slot]));
    return ["S1","S2","S3","S4","S5","S6"].map(id=>row[solverSlotByPhysicalId.get(id)]);
}

// R1501: compute Adjustment-tab emphasis in physical S1-S6 order.
// Only rows with a real calendar date strictly after the user's local today
// participate. This is display-only and never mutates prescription data.
function computeAdjustmentPlanEmphasis(physicalRows, rowDates, strutLimits, todayDate){
    const result = { futureRowIndexes: [], outOfRange: {}, extremes: {} };
    if(!Array.isArray(physicalRows) || !Array.isArray(rowDates) || !/^\d{4}-\d{2}-\d{2}$/.test(String(todayDate || ""))) return result;
    const ids = ["S1","S2","S3","S4","S5","S6"];
    const roundedFutureValues = Object.fromEntries(ids.map(id => [id, []]));
    const problemSides = Object.fromEntries(ids.map(id => [id, { below:false, above:false }]));
    physicalRows.forEach((row, rowIndex) => {
        const date = rowDates[rowIndex];
        if(typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= todayDate) return;
        if(!Array.isArray(row) || row.length !== 6) return;
        result.futureRowIndexes.push(rowIndex);
        const rowFlags = {};
        ids.forEach((id, columnIndex) => {
            const value = Number(row[columnIndex]);
            const limits = strutLimits && strutLimits[id];
            if(!Number.isFinite(value)) return;
            roundedFutureValues[id].push({ rowIndex, rounded:Math.round(value) });
            if(!limits || !Number.isFinite(Number(limits.min)) || !Number.isFinite(Number(limits.max))) return;
            const min = Number(limits.min), max = Number(limits.max);
            if(value < min){ rowFlags[id] = "below-minimum"; problemSides[id].below = true; }
            else if(value > max){ rowFlags[id] = "above-maximum"; problemSides[id].above = true; }
        });
        result.outOfRange[rowIndex] = rowFlags;
    });
    ids.forEach(id => {
        const values = roundedFutureValues[id];
        const sides = problemSides[id];
        if(!values.length || (!sides.below && !sides.above)) return;
        const rounded = values.map(item => item.rounded);
        const min = Math.min(...rounded), max = Math.max(...rounded);
        result.extremes[id] = { min: sides.below ? min : null, max: sides.above ? max : null, problemSides:{...sides} };
    });
    return result;
}

function renderAdjustmentPlan(
    plannerResult
){

    const container =
        document.getElementById(
            "adjustmentPlanContainer"
        );

    if(!container){
        return;
    }


    if(
        !plannerResult ||
        !Array.isArray(
            plannerResult.strut_array
        )
    ){
    
        container.innerHTML = "";
    
        return;
    
    }


    // --------------------------------------------------------
    // IMPORTANT:
    //
    // Date belongs to the phase whose prescription we are
    // rendering.
    //
    // Never use #tp_start_date here.
    // --------------------------------------------------------

    const startDate =
        plannerResult.start_date;

    function dayLabel(day){

        return (
            day === 0
        )
        ?
        "Initial"
        :
        "Day " + day;

    }

    const caseData =
        window.currentCase;


    /*
     * --------------------------------------------------------
     * DAY LABEL
     *
     * Row 0 represents the initial state.
     * Subsequent rows represent treatment days.
     * --------------------------------------------------------
     */

    function dayLabel(day){

        return (
            day === 0
        )
        ?
        "Initial"
        :
        "Day " + day;

    }

    const stages =
        caseData &&
        caseData.treatment &&
        Array.isArray(
            caseData.treatment.stages
        )
        ?
        caseData.treatment.stages
        :
        [];

    const approvedPhaseIds = new Set(
        stages
            .filter(stage => stage && stage.status === "approved")
            .map(stage => stage.id)
            .filter(Boolean)
    );

    const phaseColors = [
        "#4A90E2",
        "#50B83C",
        "#9B59B6",
        "#F5A623",
        "#E45C5C",
        "#00A6A6",
        "#7B61A8",
        "#D97706"
    ];

    const phaseColorMap = {};

    stages.forEach(
        (stage,index) => {

            phaseColorMap[
                stage.id
            ] =
                phaseColors[
                    index %
                    phaseColors.length
                ];

        }
    );

    function formatDate(day){
    
        let d = null;
    
    
        /*
         * Continuous multi-phase plan:
         *
         * If row_dates exists, use the date belonging
         * to that specific treatment row.
         *
         * This preserves each phase's own selected
         * start date, including calendar gaps.
         */
    
        if(
            Array.isArray(
                plannerResult.row_dates
            ) &&
            plannerResult.row_dates[day]
        ){
    
            d =
                parseLocalDate(
                    plannerResult.row_dates[day]
                );
    
        }
        else{
    
            /*
             * Fallback for an ordinary planner result
             * that does not contain row_dates.
             *
             * Preserve the existing date behaviour.
             */
    
            d =
                parseLocalDate(
                    startDate
                );
    
            if(d && day > 0){
    
                d.setDate(
                    d.getDate() +
                    day -
                    1
                );
    
            }
    
        }
    
    
        if(!d){
            return "";
        }

        const weekday =
            d.toLocaleDateString(
                "en-GB",
                {
                    weekday:"short"
                }
            );


        const date =
            d.toLocaleDateString(
                "en-GB",
                {
                    day:"2-digit",
                    month:"short"
                }
            );


        return (
            weekday +
            " " +
            date
        );

    }

    const rowPhaseIds = new Set(
        Array.isArray(plannerResult.phase_ids)
            ? plannerResult.phase_ids.filter(Boolean)
            : []
    );
    const legendStages = stages.filter(stage => rowPhaseIds.has(stage.id));
    if(plannerResult.mode === "prescription_verification"){
        phaseColorMap["prescription-verification"] = phaseColors[0];
    }
    const verificationLegend = plannerResult.mode === "prescription_verification"
        ? [{id:"prescription-verification", name:"Prescription Verification", status:"", _phaseColor:phaseColors[0]}]
        : [];
    const visibleLegendStages = legendStages.length ? legendStages : verificationLegend;

    const phaseLegend =
        visibleLegendStages.length > 0
        ?
        `
        <div class="plannerPhaseLegend">

            ${visibleLegendStages.map(
                (stage,index) => {

                    const isApproved =
                        approvedPhaseIds.has(stage.id);

                    const color =
                        stage._phaseColor || phaseColorMap[stage.id] || phaseColors[index % phaseColors.length];

                    const phaseName =
                        stage.name &&
                        stage.name.trim()
                        ?
                        stage.name
                        :
                        "Phase " +
                        (index + 1);

                    return `
                        <div
                            class="
                                plannerPhaseLegendItem
                                ${isApproved
                                    ? "approved"
                                    : ""}
                            "
                        >

                            <span
                                class="plannerPhaseLegendStrip"
                                style="
                                    background:${color};
                                    width:${isApproved
                                        ? "9px"
                                        : "4px"};
                                "
                            ></span>

                            <span
                                class="plannerPhaseLegendName"
                            >
                                ${phaseName}
                            </span>

                        </div>
                    `;

                }
            ).join("")}

        </div>
        `
        :
        "";
        
    const columnGroup = `
        <colgroup>
            <col class="colDay">
            <col class="colDate">
            <col class="colStrut">
            <col class="colStrut">
            <col class="colStrut">
            <col class="colStrut">
            <col class="colStrut">
            <col class="colStrut">
        </colgroup>
    `;


    // The planner stores rows in solver/reference-slot order. The user-facing
    // table always presents physical S1-S6 order, with values permuted alongside
    // their identities. Proximal plans are an identity mapping; distal plans
    // use the stored strut_ids permutation (e.g. S2,S3,S6,S1,S4,S5).
    const solverSlotStrutIds = Array.isArray(plannerResult.strut_ids) && plannerResult.strut_ids.length===6
        ? plannerResult.strut_ids.map(id=>String(id).toUpperCase())
        : ['S1','S2','S3','S4','S5','S6'];
    // Validate the identity contract even when the plan has zero visible rows.
    mapPlannerRowToPhysicalStrutOrder([0,1,2,3,4,5],solverSlotStrutIds);
    const displayStrutIds = ['S1','S2','S3','S4','S5','S6'];
    const physicalRows = plannerResult.strut_array.map(row => mapPlannerRowToPhysicalStrutOrder(row, solverSlotStrutIds));
    // R1504: Prescription Verification is a fixed-prescription inspection mode.
    // Do not even resolve selected hardware limits or calculate warning/extrema
    // emphasis in this mode; it must display the supplied prescription plainly.
    const isPrescriptionVerification = plannerResult.mode === "prescription_verification";
    const strutLimits = {};
    if(!isPrescriptionVerification){
        const selectedStruts = caseData?.frame?.hardwareConfiguration?.struts || {};
        displayStrutIds.forEach(id => {
            const selected = selectedStruts[id];
            if(!selected) return;
            // Prefer the exact limits committed with the selected Frame component.
            // Catalog lookup is allowed only by its saved component/type identity; never infer from length.
            const catalogItem = getFrameStrutCatalogEntry(selected.componentId || selected.type);
            const min = Number.isFinite(Number(selected.minLengthMm)) ? Number(selected.minLengthMm) : Number(catalogItem?.minLengthMm);
            const max = Number.isFinite(Number(selected.maxLengthMm)) ? Number(selected.maxLengthMm) : Number(catalogItem?.maxLengthMm);
            if(Number.isFinite(min) && Number.isFinite(max) && min <= max) strutLimits[id] = {min, max};
        });
    }
    const todayLocal = isPrescriptionVerification ? null : formatDateInputValue(new Date());
    const emphasis = isPrescriptionVerification
        ? { futureRowIndexes: [], outOfRange: {}, extremes: {} }
        : computeAdjustmentPlanEmphasis(physicalRows, plannerResult.row_dates || [], strutLimits, todayLocal);
    const treatmentUiState = WorkspaceManager?.state?.treatment;
    const emphasisEnabled = !isPrescriptionVerification && treatmentUiState?.adjustmentEmphasisEnabled !== false;
    const headerNumbers = displayStrutIds.map(id=>
        `<th class="strutColumn" data-physical-strut="${id}">${id.replace('S','')}</th>`
    ).join("");


    let rows = "";


    plannerResult.strut_array.forEach(
        (row,index)=>{

            const phaseId =
                Array.isArray(
                    plannerResult.phase_ids
                )
                ?
                plannerResult.phase_ids[index]
                :
                null;

            const phaseColor =
                phaseColorMap[
                    phaseId
                ] ||
                "#999999";
            
            const isApprovedPhase =
                approvedPhaseIds.has(phaseId);

            const phaseStripWidth =
                isApprovedPhase
                ?
                "9px"
                :
                "4px";

            rows += "<tr>";


            rows +=
                `<td
                    class="dayColumn plannerPhaseDayCell"
                    style="
                        border-left:
                            ${phaseStripWidth}
                            solid
                            ${phaseColor};
                    "
                >
                    ${dayLabel(index)}
                </td>`;

                const rowDate =
                    plannerResult.row_dates &&
                    plannerResult.row_dates[index]
                    ?
                    plannerResult.row_dates[index]
                    :
                    null;
                
                const todayDate = todayLocal;
                
                const isToday =
                    rowDate ===
                    todayDate;
                
                rows +=
                    `<td class="dateColumn">
                        ${
                            isToday
                            ?
                            `<span class="adjustmentPlanTodayDate">
                                ${formatDate(index)}
                            </span>`
                            :
                            formatDate(index)
                        }
                    </td>`;


            const physicalOrderRow=physicalRows[index];
            physicalOrderRow.forEach((value,columnIndex)=>{
                const strutId = displayStrutIds[columnIndex];
                const flags = emphasis.outOfRange[index] || {};
                const rangeClass = flags[strutId] || "";
                const extrema = emphasis.extremes[strutId];
                const roundedValue = Math.round(Number(value));
                const isExtreme = !!extrema && ((extrema.min !== null && roundedValue === extrema.min) || (extrema.max !== null && roundedValue === extrema.max));
                const selectedLimit = strutLimits[strutId];
                const title = rangeClass === "below-minimum"
                    ? `${strutId}: ${value} mm is below selected strut minimum ${selectedLimit.min} mm`
                    : rangeClass === "above-maximum"
                        ? `${strutId}: ${value} mm is above selected strut maximum ${selectedLimit.max} mm`
                        : isExtreme ? `${strutId}: ${roundedValue} mm — ${extrema.min !== null && roundedValue === extrema.min ? "shortest" : ""}${extrema.min !== null && roundedValue === extrema.min && extrema.max !== null && roundedValue === extrema.max ? " and " : ""}${extrema.max !== null && roundedValue === extrema.max ? "longest" : ""} required length (rounded as displayed)` : "";
                rows += `<td class="strutValue${rangeClass ? " " + rangeClass : ""}${isExtreme ? " is-future-extreme" : ""}"${title ? ` title="${title}"` : ""}>${Math.round(value)}</td>`;
            });


            rows += "</tr>";

        }
    );


    container.innerHTML = `

<div class="adjustmentPlanCard">

    ${phaseLegend}

    <div class="adjustmentPlanToolbar">
        <div>

            <div class="plannerTitle">
                Daily Strut Lengths
            </div>

            <div class="plannerSubtitle">
                ${
                    plannerResult.mode ===
                    "prescription_verification"
                    ?
                    "Prescription Verification Mode"
                    :
                    "Normal Planning Mode"
                }
            </div>

            <div class="plannerSubtitle">
                All dimensions in millimetres
            </div>

        </div>

        <div class="adjustmentPlanToolbarActions">
            ${!isPrescriptionVerification ? `
                <label class="adjustmentEmphasisToggle" for="adjustmentEmphasisEnabled">
                    <input type="checkbox" id="adjustmentEmphasisEnabled" ${emphasisEnabled ? "checked" : ""}>
                    <span>Strut warnings</span>
                </label>
            ` : ""}
        </div>

    </div>


    <div class="plannerTable">

        <table class="plannerHeaderTable">

            ${columnGroup}

            <thead>

                <tr>

                    <th class="dayColumn">
                        Day
                    </th>

                    <th class="dateColumn">
                        Date
                    </th>

                    ${headerNumbers}

                </tr>

            </thead>

        </table>


        <div class="plannerBodyScroll">

            <table class="plannerBodyTable">

                ${columnGroup}

                <tbody>

                    ${rows}

                </tbody>

            </table>

        </div>

    </div>

</div>

`;


    const emphasisToggle = container.querySelector("#adjustmentEmphasisEnabled");
    if(emphasisToggle){
        const applyEmphasisState = enabled => {
            container.classList.toggle("adjustmentEmphasisDisabled", !enabled);
            if(WorkspaceManager?.state){
                if(!WorkspaceManager.state.treatment) WorkspaceManager.state.treatment = {};
                WorkspaceManager.state.treatment.adjustmentEmphasisEnabled = !!enabled;
            }
        };
        applyEmphasisState(emphasisEnabled);
        emphasisToggle.addEventListener("change", () => applyEmphasisState(emphasisToggle.checked));
    }

    const scrollPanel =
        container.querySelector(
            ".plannerBodyScroll"
        );


    const savedState =
        WorkspaceManager?.state?.treatment;


    if(
        scrollPanel &&
        savedState &&
        savedState.adjustmentScroll != null
    ){

        scrollPanel.scrollTop =
            savedState.adjustmentScroll;

    }

}

function computeCurrentBoneStates(planner, c){

    if(!planner || planner.length === 0){
        return;
    }

    planner.forEach((phase, index)=>{

        phase.currentBoneState = null;
        phase.residual = null;

        // Phase 1 starts from the case deformity.
        if(index === 0){

            phase.currentBoneState = {

                apTranslation:
                    structuredClone(c.deformity.ap_translation),

                apAngulation:
                    structuredClone(c.deformity.ap_angulation),

                latTranslation:
                    structuredClone(c.deformity.lat_translation),

                latAngulation:
                    structuredClone(c.deformity.lat_angulation),

                boneLength:
                    structuredClone(c.deformity.bone_length),

                boneRotation:
                    structuredClone(c.deformity.bone_rotation)

            };

        }

        // Later phases:      
        // Leave null for now.
        // Later this will become either:
        //    previous phase recovered pose
        // or
        //    stage.startBoneState override
        else{

            phase.currentBoneState = null;

        }

    });

}


// ============================================================
// TREATMENT DATE HELPERS
// ============================================================

function parseLocalDate(dateString){

    if(!dateString){
        return null;
    }

    const parts =
        dateString.split("-");

    if(parts.length !== 3){
        return null;
    }

    const year =
        Number(parts[0]);

    const month =
        Number(parts[1]);

    const day =
        Number(parts[2]);

    if(
        !Number.isInteger(year) ||
        !Number.isInteger(month) ||
        !Number.isInteger(day)
    ){
        return null;
    }

    const date =
        new Date(
            year,
            month - 1,
            day
        );

    if(
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
    ){
        return null;
    }

    return date;
}


function formatDateInputValue(date){

    if(!date){
        return "";
    }

    const year =
        date.getFullYear();

    const month =
        String(
            date.getMonth() + 1
        ).padStart(2,"0");

    const day =
        String(
            date.getDate()
        ).padStart(2,"0");

    return (
        year +
        "-" +
        month +
        "-" +
        day
    );
}


function getCurrentPhase(){

    const c =
        window.currentCase;

    if(
        !c ||
        !c.treatment ||
        !Array.isArray(
            c.treatment.stages
        )
    ){
        return null;
    }

    return currentStage();
}


function getCurrentPhaseIndex(){

    const c =
        window.currentCase;

    const stage =
        getCurrentPhase();

    if(
        !c ||
        !c.treatment ||
        !Array.isArray(
            c.treatment.stages
        ) ||
        !stage
    ){
        return -1;
    }

    return c.treatment.stages.findIndex(
        s => s.id === stage.id
    );
}


function getPreviousPhase(){

    const c =
        window.currentCase;

    const index =
        getCurrentPhaseIndex();

    if(
        !c ||
        !c.treatment ||
        !Array.isArray(
            c.treatment.stages
        ) ||
        index <= 0
    ){
        return null;
    }

    return c.treatment.stages[index - 1];
}



function getEarliestValidPhaseStartDate(){

    const c =
        window.currentCase;

    if(
        !c ||
        !c.treatment ||
        !Array.isArray(
            c.treatment.stages
        )
    ){

        return null;

    }

    const stages =
        c.treatment.stages;

    const currentIndex =
        stages.findIndex(
            s =>
                s.id ===
                c.treatment.selected_stage_id
        );

    if(
        currentIndex <= 0
    ){

        return null;

    }

    /*
     * A later phase can have an automatically derived
     * start date only when the IMMEDIATELY preceding
     * phase has a known end date.
     *
     * Do NOT search farther backward.
     *
     * Example:
     *
     * P1 ends Aug 20
     * P2 is unplanned
     * P3 is unplanned
     *
     * P2 → Aug 21
     * P3 → BLANK
     *
     * P3 must wait for P2's actual planner result
     * before its start date can be determined.
     */

    const previousPhase =
        stages[currentIndex - 1];

    if(
        !previousPhase ||
        !previousPhase.endDate
    ){

        return null;

    }

    const previousEnd =
        parseLocalDate(
            previousPhase.endDate
        );

    if(!previousEnd){

        return null;

    }

    previousEnd.setDate(
        previousEnd.getDate() + 1
    );

    return previousEnd;

}

function validatePlanStartDateNotBeforeToday(
    proposedStartDate,
    todayDate = null
){

    const selectedDate =
        parseLocalDate(
            proposedStartDate
        );

    if(!selectedDate){
        return {
            valid:false,
            message:"The selected plan start date is invalid."
        };
    }

    const today =
        parseLocalDate(
            todayDate || formatDateInputValue(new Date())
        );

    if(!today){
        return {
            valid:false,
            message:"Unable to determine today's local date. Please reload and try again."
        };
    }

    if(selectedDate < today){
        return {
            valid:false,
            message:"The plan start date cannot be before today."
        };
    }

    return {valid:true, message:""};
}


function validateCurrentPhaseStartDate(
    proposedStartDate = null
){

    const stage =
        getCurrentPhase();


    if(!stage){

        return {
            valid:false,
            overlap:false,
            message:"No current phase is selected."
        };

    }


    const dateToValidate =
        proposedStartDate !== null
            ? proposedStartDate
            : stage.startDate;


    if(!dateToValidate){

        return {
            valid:false,
            overlap:false,
            message:
                "Please select a start date for " +
                (stage.name || "the current phase") +
                "."
        };

    }


    const selectedDate =
        parseLocalDate(
            dateToValidate
        );


    if(!selectedDate){

        return {
            valid:false,
            overlap:false,
            message:
                "The selected phase start date is invalid."
        };

    }

    const todayGuard =
        validatePlanStartDateNotBeforeToday(
            dateToValidate
        );

    if(!todayGuard.valid){
        return {
            valid:false,
            overlap:false,
            message:todayGuard.message
        };
    }


    const previousPhase =
        getPreviousPhase();


    let calendarOverlap =
        false;


    if(
        previousPhase
    ){

        const previousStart =
            previousPhase.startDate
                ? parseLocalDate(
                    previousPhase.startDate
                )
                : null;


        const previousEnd =
            previousPhase.endDate
                ? parseLocalDate(
                    previousPhase.endDate
                )
                : null;


        if(
            previousEnd &&
            !previousStart
        ){

            return {
                valid:false,
                overlap:false,
                message:
                    "The previous phase has an end date " +
                    "but no start date. " +
                    "Its treatment timeline cannot be determined."
            };

        }


        if(
            previousStart &&
            selectedDate < previousStart
        ){

            const previousStartText =
                previousStart.toLocaleDateString(
                    "en-GB",
                    {
                        weekday:"short",
                        day:"2-digit",
                        month:"short",
                        year:"numeric"
                    }
                );


            return {
                valid:false,
                overlap:false,
                message:
                    "The start date for " +
                    (stage.name || "this phase") +
                    " cannot be before the previous phase's " +
                    "start date.\n\n" +
                    "Previous phase starts: " +
                    previousStartText
            };

        }


        if(
            previousEnd &&
            selectedDate <= previousEnd
        ){

            calendarOverlap =
                true;

        }

    }


    return {
        valid:true,
        overlap:calendarOverlap,
        message:""
    };

}

function getCurrentPhasePlannedEndDate(c){

    const stage =
        currentStage();

    if(
        !stage ||
        !stage.startDate
    ){
        return null;
    }

    const plan =
        stage.prescription;

    if(
        !plan ||
        !Array.isArray(
            plan.strut_array
        ) ||
        plan.strut_array.length < 2
    ){
        return null;
    }

    /*
     * Day 0 = starting pose.
     * Day 1 = first patient adjustment.
     *
     * Example:
     * 5 poses = Day 0,1,2,3,4
     * therefore 4 adjustment days.
     *
     * If Day 1 = Aug 5,
     * Day 4 = Aug 8.
     */

    const adjustmentDays =
        plan.strut_array.length - 1;

    const endDate =
        parseLocalDate(
            stage.startDate
        );

    if(!endDate){
        return null;
    }

    endDate.setDate(
        endDate.getDate() +
        adjustmentDays -
        1
    );

    return endDate;
}


function getCurrentPhasePlan(c){

    const stage =
        currentStage();

    return (
        stage?.prescription ||
        null
    );
}


function getCurrentPhaseStartBoneState(c,stage){

    if(!stage){
        return null;
    }

    // Preserve an already established starting state.
    if(stage.startBoneState){

        return structuredClone(
            stage.startBoneState
        );

    }

    // Phase 1 starts from the current deformity.
    //
    // For later phases, the sequential Python planner
    // already determines the actual Day 0 pose from the
    // previous phase's final pose. We will connect that
    // recovered pose to the stored phase state in the
    // next sequential-phase data-model step.
    if(
        c?.deformity
    ){

        return {

            apTranslation:
                structuredClone(
                    c.deformity.ap_translation
                ),

            apAngulation:
                structuredClone(
                    c.deformity.ap_angulation
                ),

            latTranslation:
                structuredClone(
                    c.deformity.lat_translation
                ),

            latAngulation:
                structuredClone(
                    c.deformity.lat_angulation
                ),

            boneLength:
                structuredClone(
                    c.deformity.bone_length
                ),

            boneRotation:
                structuredClone(
                    c.deformity.bone_rotation
                )

        };

    }

    return null;
}


async function approveCurrentPhase(){

    const c =
        await ensureCurrentCase();

    const stage =
        currentStage();

    if(!stage){

        alert(
            "No current phase is selected."
        );

        return;

    }


    const plan =
        getCurrentPhasePlan(c);


    if(
        !plan ||
        !Array.isArray(
            plan.strut_array
        ) ||
        plan.strut_array.length < 2
    ){

        alert(
            "Please generate the adjustment plan before approving it."
        );

        return;

    }


    if(stage.status === "approved"){

        alert(
            stage.name +
            " is already approved."
        );

        return;

    }


    // --------------------------------------------------------
    // The phase start date must already have been selected
    // and stored on the phase.
    // --------------------------------------------------------

    const startDate =
        stage.startDate ||
        "";


    if(!startDate){

        alert(
            "Please select a treatment start date before approving the plan."
        );

        return;

    }


    /*
     * Day 0 = starting pose.
     * Day 1 = first patient-adjustment day.
     */

    const adjustmentDays =
        plan.strut_array.length - 1;


    const endDate =
        parseLocalDate(
            startDate
        );


    if(!endDate){

        alert(
            "The phase start date is invalid."
        );

        return;

    }


    endDate.setDate(
        endDate.getDate() +
        adjustmentDays -
        1
    );


    // --------------------------------------------------------
    // Freeze the phase starting state.
    // --------------------------------------------------------

    stage.startBoneState =
        getCurrentPhaseStartBoneState(
            c,
            stage
        );


    // --------------------------------------------------------
    // Freeze the generated prescription.
    // --------------------------------------------------------

    stage.prescription =
        stampPhasePrescriptionReferenceRole(
            structuredClone(plan),
            c
        );


    // --------------------------------------------------------
    // These dates now belong permanently to this phase.
    // --------------------------------------------------------

    stage.startDate =
        startDate;

    stage.endDate =
        formatDateInputValue(
            endDate
        );


    stage.duration =
        adjustmentDays;


    const approvalTimestamp = new Date().toISOString();
    appendPhaseApprovalHistory(stage, {
        event: "approved",
        approvedAt: approvalTimestamp
    });
    stage.status = "approved";
    stage.approvedAt = approvalTimestamp;
    delete stage.approvalWithdrawal;


    await syncCurrentCase();


    setPlannerStatus(
        "Approved"
    );


    populatePhases();


    alert(
        stage.name +
        " has been approved."
    );
}

function comparePlannerHandoffStates(
    existingPose,
    existingStruts,
    plannerPose,
    plannerStruts
){

    let poseDifference = 0;

    let strutDifference = 0;


    if(
        !Array.isArray(existingPose) ||
        !Array.isArray(plannerPose) ||
        existingPose.length !==
            plannerPose.length
    ){

        poseDifference = Infinity;

    }
    else{

        for(
            let r = 0;
            r < existingPose.length;
            r++
        ){

            if(
                !Array.isArray(existingPose[r]) ||
                !Array.isArray(plannerPose[r]) ||
                existingPose[r].length !==
                    plannerPose[r].length
            ){

                poseDifference = Infinity;
                break;

            }


            for(
                let c = 0;
                c < existingPose[r].length;
                c++
            ){

                const difference =
                    Math.abs(
                        Number(existingPose[r][c]) -
                        Number(plannerPose[r][c])
                    );


                if(
                    Number.isFinite(difference) &&
                    difference > poseDifference
                ){

                    poseDifference =
                        difference;

                }

            }

        }

    }


    if(
        !Array.isArray(existingStruts) ||
        !Array.isArray(plannerStruts) ||
        existingStruts.length !==
            plannerStruts.length
    ){

        strutDifference = Infinity;

    }
    else{

        for(
            let i = 0;
            i < existingStruts.length;
            i++
        ){

            const difference =
                Math.abs(
                    Number(existingStruts[i]) -
                    Number(plannerStruts[i])
                );


            if(
                Number.isFinite(difference) &&
                difference > strutDifference
            ){

                strutDifference =
                    difference;

            }

        }

    }


    return {
        poseDifference,
        strutDifference
    };

}

function comparePreservedTrajectory(
    originalPoses,
    originalStruts,
    combinedPoses,
    combinedStruts,
    dayIndex,
    tolerance
){

    let poseDifference = 0;
    let strutDifference = 0;


    for(
        let i = 0;
        i < dayIndex;
        i++
    ){

        const oldPose =
            originalPoses[i];

        const newPose =
            combinedPoses[i];


        // ------------------------------------------------
        // Compare 4 x 4 pose matrices.
        // ------------------------------------------------

        if(
            !Array.isArray(oldPose) ||
            !Array.isArray(newPose) ||
            oldPose.length !== newPose.length
        ){

            poseDifference =
                Infinity;

        }
        else{

            for(
                let r = 0;
                r < oldPose.length;
                r++
            ){

                const oldRow =
                    oldPose[r];

                const newRow =
                    newPose[r];


                if(
                    !Array.isArray(oldRow) ||
                    !Array.isArray(newRow) ||
                    oldRow.length !== newRow.length
                ){

                    poseDifference =
                        Infinity;

                    break;

                }


                for(
                    let c = 0;
                    c < oldRow.length;
                    c++
                ){

                    const difference =
                        Math.abs(
                            Number(oldRow[c]) -
                            Number(newRow[c])
                        );


                    if(
                        Number.isFinite(difference) &&
                        difference > poseDifference
                    ){

                        poseDifference =
                            difference;

                    }

                }

            }

        }


        // ------------------------------------------------
        // Compare six strut lengths.
        // ------------------------------------------------

        const oldStruts =
            originalStruts[i];

        const newStruts =
            combinedStruts[i];


        if(
            !Array.isArray(oldStruts) ||
            !Array.isArray(newStruts) ||
            oldStruts.length !== newStruts.length
        ){

            strutDifference =
                Infinity;

        }
        else{

            for(
                let j = 0;
                j < oldStruts.length;
                j++
            ){

                const difference =
                    Math.abs(
                        Number(oldStruts[j]) -
                        Number(newStruts[j])
                    );


                if(
                    Number.isFinite(difference) &&
                    difference > strutDifference
                ){

                    strutDifference =
                        difference;

                }

            }

        }

    }


    return {

        poseDifference,

        strutDifference,

        pass:
            poseDifference <= tolerance &&
            strutDifference <= tolerance

    };

}


function compareRegeneratedTrajectory(
    plannerPoses,
    plannerStruts,
    combinedPoses,
    combinedStruts,
    dayIndex,
    tolerance
){

    let poseDifference = 0;
    let strutDifference = 0;

    for(
        let i = 0;
        i < plannerPoses.length;
        i++
    ){

        const combinedIndex =
            dayIndex + i;

        const plannerPose =
            plannerPoses[i];

        const combinedPose =
            combinedPoses[combinedIndex];


        if(
            !Array.isArray(plannerPose) ||
            !Array.isArray(combinedPose)
        ){

            poseDifference =
                Infinity;

            break;

        }


        for(
            let r = 0;
            r < plannerPose.length;
            r++
        ){

            for(
                let c = 0;
                c < plannerPose[r].length;
                c++
            ){

                const difference =
                    Math.abs(
                        Number(plannerPose[r][c]) -
                        Number(combinedPose[r][c])
                    );

                if(
                    Number.isFinite(difference) &&
                    difference > poseDifference
                ){

                    poseDifference =
                        difference;

                }

            }

        }


        const plannerStrutRow =
            plannerStruts[i];

        const combinedStrutRow =
            combinedStruts[combinedIndex];


        if(
            !Array.isArray(plannerStruts) ||
            !Array.isArray(combinedStrutRow)
        ){

            strutDifference =
                Infinity;

            break;

        }


        for(
            let j = 0;
            j < plannerStruts.length;
            j++
        ){

            const difference =
                Math.abs(
                    Number(plannerStrutRow[j]) -
                    Number(combinedStrutRow[j])
                );

            if(
                Number.isFinite(difference) &&
                difference > strutDifference
            ){

                strutDifference =
                    difference;

            }

        }

    }


    return {

        poseDifference,

        strutDifference,

        pass:
            poseDifference <= tolerance &&
            strutDifference <= tolerance

    };

}

// ============================================================
// GLOBAL VALIDATION SUMMARY
// ============================================================
//
// Collects the results of whichever validation categories
// were actually run for the current transaction.
//
// Active Phase: 3 tests
// Early Start : 3 tests
// Calendar Gap: 1 test
//
// Only actual FAIL results are counted.
// Not-run / not-applicable categories are ignored.
//
function updateValidationSummary(){

    const results =
        window.__validationResults ||
        {};


    let failCount = 0;


    function countFailures(
        report
    ){

        if(!report){

            return;

        }


        Object.keys(
            report
        ).forEach(
            key => {

                const test =
                    report[key];

                if(
                    test &&
                    typeof test.pass ===
                        "boolean" &&
                    !test.pass
                ){

                    failCount++;

                }

            }
        );

    }


    countFailures(
        results.active
    );


    countFailures(
        results.early
    );


    if(
        results.calendar &&
        typeof results.calendar.pass ===
            "boolean" &&
        !results.calendar.pass
    ){

        failCount++;

    }


    const summary =
        failCount === 0
            ? "VALIDATION: ALL PASS"
            : "VALIDATION: " +
              failCount +
              " FAIL";


    const summaryElement =
        document.getElementById(
            "plannerValidationSummary"
        );


    if(summaryElement){

        summaryElement.textContent =
            summary;

        return;

    }


    //
    // Fallback: create a small summary element
    // immediately before the detailed validation panel.
    //
    const panel =
        document.getElementById(
            "plannerValidationInspector"
        );


    if(!panel){

        return;

    }


    const newElement =
        document.createElement(
            "div"
        );


    newElement.id =
        "plannerValidationSummary";


    newElement.textContent =
        summary;


    newElement.style.fontWeight =
        "bold";


    newElement.style.marginBottom =
        "8px";


    panel.parentNode.insertBefore(
        newElement,
        panel
    );

}


async function runPlannerValidation(
    context
){

    if(
        !context ||
        !context.plannerResult
    ){

        return null;

    }


    const {
        mode,
        dayIndex,
        handoffPose,
        handoffStrutLengths,
        existingPrescription,
        plannerResult,
        handoffTolerance,
        originalPoses,
        originalStruts,
        combinedPoses,
        combinedStruts,
        preservedPrescription
    } = context;


    if(
        mode !== "active-replan"
    ){

        // ----------------------------------------------------
        // EARLY START
        //
        // Validate the recovered previous-phase Day-N state,
        // preservation of the elapsed previous-phase trajectory,
        // and the planner handoff.
        //
        // Unlike active replan, there is no splice into the
        // current phase. The new phase simply receives the
        // recovered Day-N state.
        // ----------------------------------------------------
    
        if(
            mode === "early-start" &&
            handoffPose &&
            handoffStrutLengths &&
            existingPrescription &&
            preservedPrescription &&
            Array.isArray(
                existingPrescription.strut_array
            ) &&
            Array.isArray(
                existingPrescription.daily_poses
            ) &&
            Array.isArray(
                preservedPrescription.strut_array
            ) &&
            Array.isArray(
                plannerResult.daily_poses
            ) &&
            Array.isArray(
                plannerResult.strut_array
            )
        ){
    
            //
            // TEST 1
            //
            // Independent FK-recovery check.
            //
            // Re-run the SAME recovery function using the
            // SAME floating-point strut lengths that were
            // used to create the early-start handoff.
            //
            // This deliberately does NOT use
            // existingPrescription.daily_poses as the
            // reference.
            //

            const validationRecoveredPose =
                await recoverPoseFromStruts(
                    handoffStrutLengths
                );


            const recovery =
                comparePlannerHandoffStates(

                    handoffPose,

                    handoffStrutLengths,

                    validationRecoveredPose,

                    handoffStrutLengths

                );


            const recoveryDiagnostic = {

                dayIndex,

                recoveryStruts:
                    structuredClone(
                        handoffStrutLengths
                    ),

                handoffPose:
                    structuredClone(
                        handoffPose
                    ),

                validationRecoveredPose:
                    structuredClone(
                        validationRecoveredPose
                    )

            };
    
            //
            // TEST 2
            //
            // The completed portion of the previous phase
            // must remain unchanged.
            //
            // Include Day N itself because that is the final
            // retained mechanical state of the previous phase.
            //
    
            const preserved =
                comparePreservedTrajectory(
    
                    existingPrescription
                        .daily_poses,
    
                    existingPrescription
                        .strut_array,
    
                    preservedPrescription
                        .daily_poses,
    
                    preservedPrescription
                        .strut_array,
    
                    dayIndex + 1,
    
                    handoffTolerance
    
                );
    
    
            //
            // TEST 3
            //
            // Confirm that the recovered Day-N state is actually
            // the starting state received by the new planner.
            //
    
            const plannerHandoff =
                comparePlannerHandoffStates(
    
                    handoffPose,
    
                    handoffStrutLengths,
    
                    plannerResult.daily_poses[0],
    
                    plannerResult.strut_array[0]
    
                );
    
    
            const report = {
    
                recovery: {
    
                    test:
                        "Early Start — Day-N FK Recovery",
    
                    dayIndex,
    
                    poseDifference:
                        recovery.poseDifference,
    
                    strutDifference:
                        recovery.strutDifference,
    
                    tolerance:
                        handoffTolerance,
    
                    pass:
                        recovery.poseDifference <=
                            handoffTolerance &&
                        recovery.strutDifference <=
                            handoffTolerance
    
                },
    
    
                preserved: {
    
                    test:
                        "Early Start — Previous Phase Preservation",
    
                    throughDay:
                        dayIndex,
    
                    poseDifference:
                        preserved.poseDifference,
    
                    strutDifference:
                        preserved.strutDifference,
    
                    tolerance:
                        handoffTolerance,
    
                    pass:
                        preserved.pass
    
                },
    
    
                handoff: {
    
                    test:
                        "Early Start — Planner Handoff Integrity",
    
                    dayIndex,
    
                    poseDifference:
                        plannerHandoff.poseDifference,
    
                    strutDifference:
                        plannerHandoff.strutDifference,
    
                    tolerance:
                        handoffTolerance,
    
                    pass:
                        plannerHandoff.poseDifference <=
                            handoffTolerance &&
                        plannerHandoff.strutDifference <=
                            handoffTolerance
    
                }
    
            };
    
    
            const panel =
                document.getElementById(
                    "plannerValidationInspector"
                );
    
    
            if(panel){
    
                panel.textContent =
    
                    "EARLY START VALIDATION\n\n" +

                    "RECOVERY STRUTS:\n" +
                    JSON.stringify(
                        recoveryDiagnostic.recoveryStruts
                    ) +
                    "\n\n" +
        
                    "EARLY-START RECOVERED POSE:\n" +
                    JSON.stringify(
                        recoveryDiagnostic.handoffPose
                    ) +
                    "\n\n" +
        
                    "VALIDATION RECOVERED POSE:\n" +
                    JSON.stringify(
                        recoveryDiagnostic.validationRecoveredPose
                    ) +
                    "\n\n" +

    
                    "Test 1: " +
                    report.recovery.test +
                    "\n\n" +
    
                    "Day N: " +
                    report.recovery.dayIndex +
                    "\n\n" +
    
                    "Pose difference: " +
                    report.recovery.poseDifference +
                    "\n\n" +
    
                    "Strut difference: " +
                    report.recovery.strutDifference +
                    "\n\n" +
    
                    "Numerical acceptance: " +
                    report.recovery.tolerance +
                    "\n\n" +
    
                    "Result: " +
                    (
                        report.recovery.pass
                            ? "PASS"
                            : "FAIL"
                    ) +
    
                    "\n\n" +
                    "────────────────────────────────\n\n" +
                    
                    "Test 2: " +
                    report.preserved.test +
                    "\n\n" +
    
                    "Through Day: " +
                    report.preserved.throughDay +
                    "\n\n" +
    
                    "Pose difference: " +
                    report.preserved.poseDifference +
                    "\n\n" +
    
                    "Strut difference: " +
                    report.preserved.strutDifference +
                    "\n\n" +
    
                    "Numerical acceptance: " +
                    report.preserved.tolerance +
                    "\n\n" +
    
                    "Result: " +
                    (
                        report.preserved.pass
                            ? "PASS"
                            : "FAIL"
                    ) +
    
                    "\n\n" +
                    "────────────────────────────────\n\n" +
                    
                    "Test 3: " +
                    report.handoff.test +
                    "\n\n" +
    
                    "Day N: " +
                    report.handoff.dayIndex +
                    "\n\n" +
    
                    "Pose difference: " +
                    report.handoff.poseDifference +
                    "\n\n" +
    
                    "Strut difference: " +
                    report.handoff.strutDifference +
                    "\n\n" +
    
                    "Numerical acceptance: " +
                    report.handoff.tolerance +
                    "\n\n" +
    
                    "Result: " +
                    (
                        report.handoff.pass
                            ? "PASS"
                            : "FAIL"
                    );
    
            }
    
    
            return report;
    
        }

        return null;

    }


    if(
        !existingPrescription ||
        !Array.isArray(
            existingPrescription.strut_array
        ) ||
        !Array.isArray(
            plannerResult.daily_poses
        ) ||
        !Array.isArray(
            plannerResult.strut_array
        ) ||
        !Array.isArray(
            originalPoses
        ) ||
        !Array.isArray(
            originalStruts
        ) ||
        !Array.isArray(
            combinedPoses
        ) ||
        !Array.isArray(
            combinedStruts
        )
    ){

        return null;

    }


    const validation =
        comparePlannerHandoffStates(

            handoffPose,

            existingPrescription
                .strut_array[dayIndex],

            plannerResult.daily_poses[0],

            plannerResult.strut_array[0]

        );


    const preserved =
        comparePreservedTrajectory(

            originalPoses,

            originalStruts,

            combinedPoses,

            combinedStruts,

            dayIndex,

            handoffTolerance

        );


    const regenerated =
        compareRegeneratedTrajectory(

            plannerResult.daily_poses,

            plannerResult.strut_array,

            combinedPoses,

            combinedStruts,

            dayIndex,

            handoffTolerance

        );


    const report = {

        handoff: {

            test:
                "Active Replan — Day-N Handoff Integrity",

            dayIndex,

            poseDifference:
                validation.poseDifference,

            strutDifference:
                validation.strutDifference,

            tolerance:
                handoffTolerance,

            pass:
                validation.poseDifference <=
                    handoffTolerance &&
                validation.strutDifference <=
                    handoffTolerance

        },


        elapsed: {

            test:
                "Active Replan — Elapsed Trajectory Preservation",

            throughDay:
                dayIndex - 1,

            poseDifference:
                preserved.poseDifference,

            strutDifference:
                preserved.strutDifference,

            tolerance:
                handoffTolerance,

            pass:
                preserved.pass

        },


        regenerated: {

            test:
                "Active Replan — Regenerated Trajectory Integrity",

            fromDay:
                dayIndex,

            poseDifference:
                regenerated.poseDifference,

            strutDifference:
                regenerated.strutDifference,

            tolerance:
                handoffTolerance,

            pass:
                regenerated.pass

        }

    };


    const panel =
        document.getElementById(
            "plannerValidationInspector"
        );


    if(panel){

        panel.textContent =

            "PLANNER VALIDATION\n\n" +

            "Test 1: " +
            report.handoff.test +
            "\n\n" +

            "Day N: " +
            report.handoff.dayIndex +
            "\n\n" +

            "Pose difference: " +
            report.handoff.poseDifference +
            "\n\n" +

            "Strut difference: " +
            report.handoff.strutDifference +
            "\n\n" +

            "Numerical acceptance: " +
            report.handoff.tolerance +
            "\n\n" +

            "Result: " +
            (
                report.handoff.pass
                    ? "PASS"
                    : "FAIL"
            ) +

            "\n\n" +
            "────────────────────────────────\n\n" +
            
            "Test 2: " +
            report.elapsed.test +
            "\n\n" +

            "Through Day: " +
            report.elapsed.throughDay +
            "\n\n" +

            "Pose difference: " +
            report.elapsed.poseDifference +
            "\n\n" +

            "Strut difference: " +
            report.elapsed.strutDifference +
            "\n\n" +

            "Numerical acceptance: " +
            report.elapsed.tolerance +
            "\n\n" +

            "Result: " +
            (
                report.elapsed.pass
                    ? "PASS"
                    : "FAIL"
            ) +

            "\n\n" +
            "────────────────────────────────\n\n" +
            
            "Test 3: " +
            report.regenerated.test +
            "\n\n" +

            "From Day: " +
            report.regenerated.fromDay +
            "\n\n" +

            "Pose difference: " +
            report.regenerated.poseDifference +
            "\n\n" +

            "Strut difference: " +
            report.regenerated.strutDifference +
            "\n\n" +

            "Numerical acceptance: " +
            report.regenerated.tolerance +
            "\n\n" +

            "Result: " +
            (
                report.regenerated.pass
                    ? "PASS"
                    : "FAIL"
            );

    }


    return report;

}

async function recoverPoseFromStruts(
    struts
){

    if(
        !Array.isArray(struts) ||
        struts.length !== 6 ||
        struts.some(value => !Number.isFinite(Number(value)))
    ){

        throw new Error(
            "Cannot recover pose: exactly six finite strut lengths are required."
        );

    }

    if(
        !window.HexapodCaseRecovery ||
        typeof window.HexapodCaseRecovery.recoverPoseFromStrutsBrowser !== "function"
    ){

        throw new Error(
            "Browser FK recovery is unavailable: HexapodCaseRecovery did not load."
        );

    }

    if(!window.currentCase){

        throw new Error(
            "Browser FK recovery requires the active CASE to be loaded."
        );

    }

    try{

        // R1171.1 — Browser JavaScript is now authoritative for Treatment FK.
        // This preserves the legacy helper's matrix-only T_bone return contract.
        return window.HexapodCaseRecovery.recoverPoseFromStrutsBrowser(
            struts,
            { caseData: window.currentCase }
        );

    }catch(error){

        throw new Error(
            "Browser FK recovery failed: " +
            (error && error.message ? error.message : String(error))
        );

    }

}


// R1495: Approval is a hard modification lock. Day-N recovery is available
// only after the surgeon explicitly withdraws approval and selects the
// preserve-progress route. Legacy R1494 phases that were active-replanned
// before this explicit withdrawal workflow remain Day-N eligible while draft.
function getPhaseApprovalReplanMode(stage){
    if(!stage || stage.status === "approved") return null;
    const explicitMode = stage.approvalWithdrawal && stage.approvalWithdrawal.replanMode;
    if(explicitMode === "day0" || explicitMode === "dayN") return explicitMode;
    // R1496: Day-N is an explicit one-replan intent. No implicit Day-N
    // fallback from approvedAt: the checkbox defaults to Day 0.
    return null;
}

function appendPhaseApprovalHistory(stage, entry){
    if(!stage || !entry) return;
    if(!Array.isArray(stage.approvalHistory)) stage.approvalHistory = [];
    stage.approvalHistory.push(structuredClone(entry));
}

// R1495: Approved plans are locked. The surgeon must explicitly withdraw
// approval and choose Day-0 restart or Day-N progress preservation. The
// approvalWithdrawal decision authorizes the corresponding draft replan route.
// Legacy R1494 active-replanned drafts retain approvedAt and remain Day-N
// eligible until they are approved again or explicitly withdrawn.
// Day 1 is inclusive: today >= phaseStartDate.
function isPhaseEligibleForActiveReplan(
    stage,
    today,
    phaseStartDate,
    phaseEndDate
){
    const replanMode = getPhaseApprovalReplanMode(stage);

    return !!(
        replanMode === "dayN" &&
        phaseStartDate &&
        today &&
        today >= phaseStartDate &&
        (
            !phaseEndDate ||
            today <= phaseEndDate
        )
    );
}

async function updateAdjustmentPlan(
    cascadeContext = null
){

    const isRootTransaction =
        !cascadeContext;

    // R1349: starting the established Update Adjustment Plan transaction
    // makes the active saved CASE authoritative for subsequent viewer loads.
    if(isRootTransaction){
        window.__PENDING_THREE_PROTOTYPE_HANDOFF__ = null;

        window.__validationResults =
            {};


        const validationPanel =
            document.getElementById(
                "plannerValidationInspector"
            );


        if(validationPanel){

            validationPanel.textContent =
                "";

        }

    }


    // Resolve the CASE and validate the proposed start date before showing
    // the blocking overlay. Preflight validation can return early; showing
    // the overlay here would leave it stuck because the planner try/finally
    // has not started yet.
    const button =
        document.getElementById(
            "updateAdjustmentPlanButton"
        );

    updateUndoButton();
    
    const c =
        await ensureCurrentCase();

    // R1358: the checked UI control is authoritative for a root transaction.
    // The radio change handler persists CASE metadata asynchronously; a fast
    // click on Update could otherwise dispatch using the previous mode.
    const checkedMode = !cascadeContext
        ? document.querySelector('input[name="planner_mode"]:checked')?.value
        : null;
    if(!cascadeContext && checkedMode){
        if(!c.metadata) c.metadata = {};
        c.metadata.planner = checkedMode;
        if(typeof window.noteCaseCommitted === "function"){
            window.noteCaseCommitted("R1358 planner mode pinned at transaction start");
        }
    }

    // Pin this planner transaction to the mode active when it starts.
    // Nested cascade work inherits the same mode even if UI state changes.
    const planningMode = normalizePlannerMode(
        cascadeContext && cascadeContext.plannerMode
            ? cascadeContext.plannerMode
            : (checkedMode || (c.metadata && c.metadata.planner))
    );

    // R1172.9.24 — Prescription Verification is a standalone FK check.
    // It must never enter the normal phase-planning transaction below:
    // that path commits plannerResult into stage.prescription and creates
    // phase snapshots/Undo transactions. Doing so allowed the 84-row
    // verification schedule to overwrite a Normal phase's 7-row plan.
    // Keep Verification output in its dedicated runtime result and let
    // buildContinuousAdjustmentPlanResult() publish it to the viewer.
    if(planningMode === "verification" && !cascadeContext){
        try{
            showPlannerOverlay(
                "Generating Adjustment Plan",
                "Preparing the planning transaction.",
                "Please wait."
            );
            await new Promise(resolve => requestAnimationFrame(() => resolve()));
            const verificationResult = await runPlanner();
            await populateTreatment();
            if(typeof window.refreshThreePrototypeAfterPlanCommit === "function"){
                window.refreshThreePrototypeAfterPlanCommit();
            }
            updateUndoButton();
            if(typeof window.updateCurrentCaseInspector === "function"){
                window.updateCurrentCaseInspector();
            }
            return verificationResult;
        }catch(error){
            console.error("[R1172.9.24] Prescription Verification failed", error);
            alert(error && error.message ? error.message : String(error));
            return null;
        }finally{
            hidePlannerOverlay();
            if(button) button.disabled = false;
        }
    }

    const stage =
        currentStage();


    if(!stage){

        alert(
            "No current phase is selected."
        );

        return;

    }

    // R1495: approval is a hard lock for every planner route, including
    // active Day-N replanning. The surgeon must withdraw approval first.
    if(stage.status === "approved"){
        alert(
            (stage.name || "This phase") +
            " is approved and locked. Remove Approval before replanning. " +
            "The revised plan must be approved again before release to the patient."
        );
        return null;
    }

    const startDateInput =
        document.getElementById(
            "tp_start_date"
        );

    // --------------------------------------------------------
    // DETERMINE THE START DATE FOR THIS PLANNING TRANSACTION
    //
    // Normal user-initiated planning:
    //     Read the visible Treatment Start Date field.
    //
    // Cascade planning:
    //     The downstream phase already has its proposed/committed
    //     start date in CASE, so use stage.startDate.
    //
    // IMPORTANT:
    //     An unplanned phase's HTML date is only a proposal.
    //     It becomes stage.startDate only after this planning
    //     transaction passes validation.
    //
    // This distinction must be preserved:
    //
    //     tp_start_date = UI proposal
    //     stage.startDate = committed planned date
    // --------------------------------------------------------
    const proposedStartDate =
        (
            cascadeContext &&
            cascadeContext.active
        )
        ?
        (
            stage.startDate ||
            ""
        )
        :
        (
            startDateInput
                ? startDateInput.value
                : (
                    stage.startDate ||
                    ""
                )
        );

    // ----------------------------------------------------
    // COMMITTED TRANSACTION SNAPSHOT
    //
    // Retrieve the last committed version of this phase BEFORE
    // runPlanner().  Do NOT clone stage here: stage.target may
    // already contain a newly edited user value.
    //
    // savedStageSnapshotsByMode[mode][stage.id] represents the last
    // accepted plan, not the current editable CASE.
    // ----------------------------------------------------

    const committedStageSnapshot =
        getCommittedStageSnapshot(
            stage,
            planningMode
        );

    // --------------------------------------------------------
    // ACTIVE-PHASE REPLAN
    //
    // The current phase is already in progress.
    // The selected Treatment Start Date becomes the
    // replan/diversion date.
    //
    // The original stage.startDate remains unchanged.
    // --------------------------------------------------------
    
    let activeReplan =
        false;
    
    let activeReplanDayIndex =
        null;
    
    let activeReplanOriginalPrescription =
        null;

    // R1499: retain the PRE-REPLAN final handoff separately from the
    // temporary Day-N starting handoff. Downstream impact must compare
    // old final state -> new final state, never Day-N start -> new final.
    let activeReplanOriginalRecoveredState =
        null;
    
    let earlyStartOriginalPrescription =
        null;

    let earlyStartPreservedPrescription =
        null;

    let earlyStartHandoff =
        null;

    let earlyStartDayIndex =
        null;

    let earlyStartPreviousPhaseId =
        null;
    // ----------------------------------------------------
    // CASCADE TRANSACTION CONTEXT
    //
    // A top-level planner run creates a new transaction.
    //
    // A nested downstream planner receives the SAME context,
    // allowing the entire P1 → P2 → P3 ... chain to be
    // treated as one coordinated operation.
    //
    // The context is browser-runtime state only.
    // It is NOT stored in CASE.
    // ----------------------------------------------------

    if(
        !cascadeContext
    ){

        cascadeContext = {

            active:
                false,

            transactionId:
                crypto.randomUUID(),

            plannerMode:
                planningMode,

            rootStageId:
                stage.id,

            stagesChanged:
                [],

            completedPhaseIds:
                [],

            originalSnapshots:
                {}

        };

    }

    if(!Array.isArray(cascadeContext.completedPhaseIds)){
        cascadeContext.completedPhaseIds = [];
    }
    if(!cascadeContext.plannerMode){
        cascadeContext.plannerMode = planningMode;
    }


    // ----------------------------------------------------
    // Record this phase's original committed state once.
    //
    // IMPORTANT:
    // This happens BEFORE the planner changes the phase.
    //
    // Therefore the snapshot represents the rollback state,
    // not the newly edited candidate.
    // ----------------------------------------------------

    if(
        !cascadeContext.originalSnapshots[
            stage.id
        ]
    ){
    
        cascadeContext.originalSnapshots[
            stage.id
        ] =
            structuredClone(
                committedStageSnapshot ||
                stage
            );
    
    }





    // ----------------------------------------------------
    // Record that this phase participates in this transaction.
    //
    // Do not add the same phase twice.
    // ----------------------------------------------------

    if(
        !cascadeContext.stagesChanged.includes(
            stage.id
        )
    ){

        cascadeContext.stagesChanged.push(
            stage.id
        );

    }

//-------temporary 
    // ----------------------------------------------------
    // TEMPORARY CASCADE ROLLBACK TEST
    //
    // Force Phase 3 to fail after it has been registered
    // in the cascade transaction, but BEFORE its planner
    // runs.
    //
    // This is TEST CODE ONLY.
    // Remove it immediately after the rollback test.
    // ----------------------------------------------------

//    if(
//        cascadeContext &&
//        cascadeContext.active &&
//        stage.name === "Phase 3"
//    ){

//        throw new Error(
//            "TEST: Forced Phase 3 cascade failure."
//        );

//    }


//------


    // --------------------------------------------------------
    // ACTIVE-PHASE REPLAN
    //
    // Approval is normally a lock.
    // An approved phase that is currently active may be
    // explicitly replanned.
    //
    // A previously approved phase may have status "planned" after an
    // active replan; its retained approvedAt keeps Day-N eligibility.
    // --------------------------------------------------------
    
    const phaseStartDate =
        stage.startDate
            ? parseLocalDate(
                stage.startDate
            )
            : null;
    
    const phaseEndDate =
        stage.endDate
            ? parseLocalDate(
                stage.endDate
            )
            : null;
    
    const today =
        parseLocalDate(
            formatDateInputValue(
                new Date()
            )
        );
    
    const proposedDate =
        proposedStartDate
            ? parseLocalDate(
                proposedStartDate
            )
            : null;

    // R1491: a past start date is invalid for every planning route,
    // including the active-replan branch and early-start/no-overlap path.
    // This guard must run before any phase dates or prescriptions are changed.
    const universalStartDateGuard =
        proposedStartDate
            ? validatePlanStartDateNotBeforeToday(
                proposedStartDate,
                formatDateInputValue(new Date())
            )
            : {valid:true, message:""};

    if(!universalStartDateGuard.valid){
        alert(universalStartDateGuard.message);
        return;
    }
    
    const phaseIsActive =
        isPhaseEligibleForActiveReplan(
            stage,
            today,
            phaseStartDate,
            phaseEndDate
        );
    
    if(
        phaseIsActive
    ){
    
        if(!proposedDate){
    
            alert(
                "Please select a replan start date."
            );
    
            return;
    
        }
    
        if(
            proposedDate < phaseStartDate
        ){
    
            alert(
                "The replan start date cannot be before the phase start date."
            );
    
            return;
    
        }
    
        if(
            phaseEndDate &&
            proposedDate > phaseEndDate
        ){
    
            alert(
                "The replan start date cannot be after the current phase end date."
            );
    
            return;
    
        }
    
        activeReplan =
            true;
    
        activeReplanDayIndex =
            1;

    
        const cursor =
            new Date(
                phaseStartDate.getTime()
            );
    
        while(
            cursor < proposedDate
        ){
    
            cursor.setDate(
                cursor.getDate() + 1
            );
    
            activeReplanDayIndex++;
    
        }
    
        //
        // Approved + active:
        // ask for explicit confirmation BEFORE attempting
        // the Day-N mechanical-state handoff.
        //
        if(
            stage.status === "approved"
        ){

            const confirmed =
                window.confirm(
                    stage.name +
                    " is currently active and approved.\n\n" +
                    "Do you want to replan the remaining treatment " +
                    "from the selected start date?"
                );

            if(!confirmed){

                delete stage._activeReplan;

                setPlannerStatus(
                    "Planning cancelled"
                );

                return;

            }

        }


        //
        // Now obtain the existing Day-N mechanical state.
        //
        const activeReplanPrescription =
            stage.prescription &&
            stage.prescription.strut_array;

        if(
            !Array.isArray(
                activeReplanPrescription
            ) ||
            activeReplanDayIndex < 0 ||
            activeReplanDayIndex >=
                activeReplanPrescription.length
        ){

            alert(
                "The selected replan date cannot be mapped " +
                "to the existing treatment prescription."
            );

            return;

        }

        const activeReplanStruts =
            activeReplanPrescription[
                activeReplanDayIndex
            ];

        let activeReplanPose;

        try{

            activeReplanPose =
                await recoverPoseFromStruts(
                    activeReplanStruts
                );

        }catch(error){

            alert(
                "Unable to recover the Day-N pose.\n\n" +
                error.message
            );

            return;

        }

        //
        // Save the existing complete prescription and pose
        // trajectory BEFORE replacing the planner handoff.
        //
        activeReplanOriginalPrescription =
            structuredClone(
                stage.prescription
            );

        // Preserve the last committed END-OF-PHASE handoff before
        // stage.recoveredFinalState is temporarily replaced by the
        // selected Day-N starting pose below. Prefer the committed
        // snapshot; the live value is the fallback for legacy sessions
        // where the runtime snapshot store has not yet been populated.
        activeReplanOriginalRecoveredState =
            structuredClone(
                committedStageSnapshot &&
                committedStageSnapshot.recoveredFinalState
                    ? committedStageSnapshot.recoveredFinalState
                    : (stage.recoveredFinalState || null)
            );

        // A legacy CASE may have a valid prescription but no stored
        // recoveredFinalState. Recover the OLD final pose from its final
        // physical S1-S6 row so the comparison remains apples-to-apples.
        const oldFinalStrutRows =
            activeReplanOriginalPrescription &&
            activeReplanOriginalPrescription.strut_array;

        const oldFinalStrutRow =
            Array.isArray(oldFinalStrutRows) && oldFinalStrutRows.length
                ? oldFinalStrutRows[oldFinalStrutRows.length - 1]
                : null;

        const originalHandoffIsComplete =
            activeReplanOriginalRecoveredState &&
            Array.isArray(activeReplanOriginalRecoveredState.pose) &&
            Array.isArray(activeReplanOriginalRecoveredState.strutLengths);

        if(
            !originalHandoffIsComplete &&
            Array.isArray(oldFinalStrutRow) &&
            oldFinalStrutRow.length === 6 &&
            oldFinalStrutRow.every(value => Number.isFinite(Number(value)))
        ){
            const oldFinalPose =
                await recoverPoseFromStruts(oldFinalStrutRow);

            activeReplanOriginalRecoveredState = {
                pose: structuredClone(oldFinalPose),
                strutLengths: structuredClone(oldFinalStrutRow)
            };
        }

        //
        // Existing early-start-style mechanical handoff.
        //
        stage.recoveredFinalState = {
        
            pose:
                structuredClone(
                    activeReplanPose
                ),
        
            strutLengths:
                structuredClone(
                    activeReplanStruts
                )
        
        };


        //
        // Tell Python that this recovered state is the
        // active-replan starting state.
        //
        stage._activeReplan =
            true;

    }
    else{
    
        //
        // Normal approval lock.
        //
        if(
            stage.status === "approved"
        ){
    
            alert(
                stage.name +
                " is already approved and cannot be replanned."
            );
    
            return;
    
        }
    
    }


    const dateValidation =
        activeReplan
            ? {
                valid:true,
                overlap:false,
                message:""
            }
            : validateCurrentPhaseStartDate(
                proposedStartDate
            );


    if(!dateValidation.valid){
    
        alert(
            dateValidation.message
        );
    
        return;
    
    }
    
    
    // --------------------------------------------------------
    // INTENTIONAL EARLY-START DECISION
    //
    // A normal user-initiated planning transaction may
    // intentionally start this phase before the previous
    // phase has finished.
    //
    // This is a CALENDAR decision only.
    //
    // It does not run the planner, change mechanical state,
    // or trigger downstream cascade logic.
    //
    // The surgeon must explicitly allow the overlap before
    // the proposed date becomes stage.startDate.
    //
    // Nested cascade planning does not ask this question.
    // --------------------------------------------------------
    
    if(
        dateValidation.overlap &&
        !(
            cascadeContext &&
            cascadeContext.active
        )
    ){
    
        const previousPhase =
            getPreviousPhase();

        if(previousPhase && previousPhase.status === "approved"){
            alert(
                "Cannot start " + (stage.name || "this phase") + " early because " +
                (previousPhase.name || "the preceding phase") + " is approved.\n\n" +
                "Remove Approval for the preceding phase before changing the phase handoff."
            );
            return null;
        }

        if(previousPhase){
            earlyStartPreviousPhaseId = previousPhase.id;
        }    
    
        const previousStartText =
            previousPhase &&
            previousPhase.startDate
                ? (
                    parseLocalDate(
                        previousPhase.startDate
                    )
                    ?.toLocaleDateString(
                        "en-GB",
                        {
                            weekday:"short",
                            day:"2-digit",
                            month:"short",
                            year:"numeric"
                        }
                    )
                    ||
                    previousPhase.startDate
                )
                : "unknown";
    
    
        const previousEndText =
            previousPhase &&
            previousPhase.endDate
                ? (
                    parseLocalDate(
                        previousPhase.endDate
                    )
                    ?.toLocaleDateString(
                        "en-GB",
                        {
                            weekday:"short",
                            day:"2-digit",
                            month:"short",
                            year:"numeric"
                        }
                    )
                    ||
                    previousPhase.endDate
                )
                : "unknown";
    
    
        const allowOverlap =
            window.confirm(
    
                "INTENTIONAL PHASE OVERLAP\n\n" +
    
                (stage.name || "This phase") +
                " is scheduled to start on " +
                proposedStartDate +
                ".\n\n" +
    
                (
                    previousPhase
                        ? (
                            previousPhase.name +
                            " runs from " +
                            previousStartText +
                            " through " +
                            previousEndText +
                            "."
                        )
                        : ""
                ) +
    
                "\n\n" +
    
                "The phases will overlap.\n\n" +
    
                "Do you want to allow this " +
                "intentional overlap?"
            );
    
    
        if(!allowOverlap){

            setPlannerStatus(
                "Planning cancelled"
            );

            return;

        }

        // Register the previous phase in the
        // existing cascade transaction so its
        // current committed state can be undone.

        if(
            previousPhase
        ){

            const previousSnapshot =
                getCommittedStageSnapshot(
                    previousPhase,
                    cascadeContext.plannerMode
                );

            if(
                previousSnapshot &&
                !cascadeContext.originalSnapshots[
                    previousPhase.id
                ]
            ){

                cascadeContext.originalSnapshots[
                    previousPhase.id
                ] =
                    structuredClone(
                        previousSnapshot
                    );

            }

            if(
                !cascadeContext.stagesChanged.includes(
                    previousPhase.id
                )
            ){

                cascadeContext.stagesChanged.push(
                    previousPhase.id
                );

            }

        }

        //
        // Preserve the complete previous-phase prescription
        // BEFORE truncating it for the intentional early start.
        //
        earlyStartOriginalPrescription =
            structuredClone(
                previousPhase.prescription
            );
            
        const previousStart =
            parseLocalDate(
                previousPhase.startDate
            );
        
        const proposedStart =
            parseLocalDate(
                proposedStartDate
            );
        
        let retainedIndex = 0;
        
        while(
            previousStart < proposedStart
        ){
        
            previousStart.setDate(
                previousStart.getDate() + 1
            );
        
            retainedIndex++;
        
        }

        earlyStartDayIndex =
            retainedIndex;
        
        previousPhase.prescription.strut_array =
            previousPhase.prescription.strut_array.slice(
                0,
                retainedIndex + 1
            );
        
        const previousEnd =
            parseLocalDate(
                proposedStartDate
            );
        
        previousEnd.setDate(
            previousEnd.getDate() - 1
        );
        
        previousPhase.endDate =
            formatDateInputValue(
                previousEnd
            );
        
        previousPhase.duration =
            retainedIndex;


        const previousStrutArray =
            previousPhase &&
            previousPhase.prescription &&
            previousPhase.prescription.strut_array;

        if(
            !Array.isArray(
                previousStrutArray
            ) ||
            retainedIndex < 0 ||
            retainedIndex >=
                previousStrutArray.length
        ){

            throw new Error(
                "Cannot recover the early-start state: " +
                "the previous phase prescription does not " +
                "contain the selected day."
            );

        }

        const earlyStartStruts =
            previousStrutArray[
                retainedIndex
            ];

        let earlyStartPose;

        try{

            earlyStartPose =
                await recoverPoseFromStruts(
                    earlyStartStruts
                );

        }catch(error){

            throw new Error(
                "Unable to recover the early-start pose.\n\n" +
                error.message
            );

        }

        previousPhase.recoveredFinalState = {

            pose:
                structuredClone(
                    earlyStartPose
                ),

            strutLengths:
                structuredClone(
                    earlyStartStruts
                )

        };
        
        earlyStartHandoff =
            structuredClone(
                previousPhase.recoveredFinalState
            );        
        
        previousPhase.duration =
            retainedIndex;

        //
        // Snapshot the retained previous-phase prescription
        // AFTER the early-start truncation.
        //
        earlyStartPreservedPrescription =
            structuredClone(
                previousPhase.prescription
            );

    }


    // --------------------------------------------------------
    // The date was only a UI proposal until this point.
    //
    // It has now passed validation, so it becomes the
    // committed start date for this planning transaction.
    // --------------------------------------------------------

    if(!activeReplan){
    
        stage.startDate =
            proposedStartDate;
    
    }


    setPlannerStatus(
        "Updating..."
    );

    let result = null;

    try {

    // All synchronous/date/overlap preflight checks have passed. Only now
    // show the blocking overlay; every subsequent exit is covered by this
    // transaction's finally block.
    showPlannerOverlay(
        "Generating Adjustment Plan",
        "Preparing the planning transaction.",
        "Please wait."
    );
    await new Promise(resolve => requestAnimationFrame(() => resolve()));

    // R1327: begin tracing inside the protected transaction.
    r1327StartPlannerTrace();
    r1327PlannerTrace("CASE READY", {
        phaseId: stage && stage.id,
        phaseName: stage && stage.name,
        referenceRole: c && c.mounting && c.mounting.reference_role,
        plannerMode: planningMode,
        cascade: !!cascadeContext
    });

    r1327PlannerTrace("PREPARE: buildPlannerRecords — starting");
    const planner =
        buildPlannerRecords(c);
    r1327PlannerTrace("PREPARE: buildPlannerRecords — complete", {
        plannerType: typeof planner,
        plannerKeys: planner && typeof planner === "object" ? Object.keys(planner) : [],
        plannerStageCount: planner && Array.isArray(planner.stages) ? planner.stages.length : null
    });

    r1327PlannerTrace("PREPARE: computeCurrentBoneStates — starting");
    computeCurrentBoneStates(
        planner,
        c
    );
    r1327PlannerTrace("PREPARE: computeCurrentBoneStates — complete");

    result = {
        treatment:c.treatment,
        planner:planner
    };

    r1327PlannerTrace("PREPARE: renderPlannerStatus — starting");
    renderPlannerStatus(
        result
    );
    r1327PlannerTrace("PREPARE: renderPlannerStatus — complete");


    if(button){

        button.disabled = true;

    }


    // Existing transaction body continues inside the R1327 diagnostic try.


        // ----------------------------------------------------
        // IMPORTANT:
        //
        // Capture the PREVIOUS mechanical handoff BEFORE
        // running the planner.
        //
        // runPlanner() will produce the NEW handoff.
        // ----------------------------------------------------

        const previousRecoveredState =
            activeReplan
                ? (
                    activeReplanOriginalRecoveredState
                        ? structuredClone(activeReplanOriginalRecoveredState)
                        : null
                )
                : (
                    stage.recoveredFinalState
                        ? structuredClone(stage.recoveredFinalState)
                        : null
                );
        
        
        // ----------------------------------------------------
        // ACTIVE REPLAN DIAGNOSTIC
        //
        // Capture the actual Day-N mechanical handoff that
        // is already being used by the planner.
        //
        // Diagnostic only.
        // This does not create or modify any planner state.
        // ----------------------------------------------------
        
        const activeReplanHandoff =
            activeReplan &&
            stage.recoveredFinalState
                ? structuredClone(
                    stage.recoveredFinalState
                )
                : null;
        
        
        r1327PlannerTrace("RUN PLANNER: entered runPlanner", {
            phaseId: stage.id,
            referenceRole: c && c.mounting && c.mounting.reference_role
        });
        const plannerResult =
            await runPlanner(stage.id);
        r1327PlannerTrace("RUN PLANNER: returned from runPlanner", {
            resultType: typeof plannerResult,
            resultKeys: plannerResult && typeof plannerResult === "object" ? Object.keys(plannerResult) : [],
            strutRows: Array.isArray(plannerResult?.strut_array) ? plannerResult.strut_array.length : null,
            prescriptionReferenceRole: plannerResult?.reference_role || plannerResult?.mounting?.reference_role || null
        });

        // ----------------------------------------------------
        // ACTIVE REPLAN DIAGNOSTIC
        //
        // Verify that the planner actually started from the
        // mechanical handoff we captured above.
        //
        // Diagnostic only.
        // ----------------------------------------------------
        
        if(
            activeReplanHandoff &&
            plannerResult
        ){
        
            const plannerInitialPose =
                Array.isArray(
                    plannerResult.daily_poses
                ) &&
                plannerResult.daily_poses.length > 0
                    ? plannerResult.daily_poses[0]
                    : null;
        
        
            const plannerInitialStruts =
                Array.isArray(
                    plannerResult.strut_array
                ) &&
                plannerResult.strut_array.length > 0
                    ? plannerResult.strut_array[0]
                    : null;
        
        
            let poseDifference =
                null;
        
            let strutDifference =
                null;
        
        
            if(
                Array.isArray(
                    activeReplanHandoff.pose
                ) &&
                Array.isArray(
                    plannerInitialPose
                )
            ){
        
                poseDifference =
                    0;
        
        
                for(
                    let r = 0;
                    r < activeReplanHandoff.pose.length;
                    r++
                ){
        
                    for(
                        let c = 0;
                        c <
                        activeReplanHandoff.pose[r].length;
                        c++
                    ){
        
                        const difference =
                            Math.abs(
                                Number(
                                    activeReplanHandoff
                                        .pose[r][c]
                                ) -
                                Number(
                                    plannerInitialPose[r][c]
                                )
                            );
        
        
                        if(
                            Number.isFinite(
                                difference
                            ) &&
                            difference >
                                poseDifference
                        ){
        
                            poseDifference =
                                difference;
        
                        }
        
                    }
        
                }
        
            }
        
        
            if(
                Array.isArray(
                    activeReplanHandoff.strutLengths
                ) &&
                Array.isArray(
                    plannerInitialStruts
                )
            ){
        
                strutDifference =
                    0;
        
        
                for(
                    let i = 0;
                    i <
                    activeReplanHandoff
                        .strutLengths.length;
                    i++
                ){
        
                    const difference =
                        Math.abs(
                            Number(
                                activeReplanHandoff
                                    .strutLengths[i]
                            ) -
                            Number(
                                plannerInitialStruts[i]
                            )
                        );
        
        
                    if(
                        Number.isFinite(
                            difference
                        ) &&
                        difference >
                            strutDifference
                    ){
        
                        strutDifference =
                            difference;
        
                    }
        
                }
        
            }
        
        
            if(
                typeof debugLog === "function"
            ){
        
                debugLog(
                    "ACTIVE REPLAN DIAGNOSTIC\n" +
                    "Pose difference = " +
                    poseDifference +
                    "\n" +
                    "Strut difference = " +
                    strutDifference
                );
        
            }
        
        }
        // ACTIVE REPLAN DIAGNOSTIC...^^^




        // ----------------------------------------------------
        // The generated plan belongs to the CURRENT PHASE.
        //
        // Keep plannerResult intact because it is also used
        // for rendering and may contain developer diagnostics.
        // ----------------------------------------------------

        // old..keep debug in prescription
        //stage.prescription =
        //    structuredClone(
        //        plannerResult
        //    );


        const phasePrescription =
            structuredClone(
                plannerResult
            );


        // ----------------------------------------------------
        // DEBUG IS NOT CLINICAL/PRESCRIPTION DATA.
        //
        // Keep it in the separate live debug channel
        // Legacy debug-log bridge retired in R1171.1.
        //
        // Do not store it underneath stage.prescription.
        // ----------------------------------------------------

        delete phasePrescription.debug;
        // Browser-only diagnostics and redundant transform aliases stay out of CASE prescription data.
        delete phasePrescription._r1170_1_diagnostics;
        delete phasePrescription.daily_bone_poses;
        delete phasePrescription.daily_ring_to_bone_poses;

        // --------------------------------------------------------
        // ACTIVE REPLAN SPLICE
        //
        // Preserve the existing trajectory BEFORE Day N.
        // The new planner starts at Day N.
        //
        // Old rows:
        //     0 ... N-1
        //
        // New planner rows:
        //     0 ... remaining
        //
        // New row 0 is the recovered Day-N state.
        // --------------------------------------------------------
        
        if(
            activeReplan
        ){
        
            const oldPrescription =
                activeReplanOriginalPrescription;
        
            const oldStruts =
                oldPrescription &&
                Array.isArray(
                    oldPrescription.strut_array
                )
                    ? oldPrescription.strut_array
                    : null;
        
            const newStruts =
                Array.isArray(
                    plannerResult.strut_array
                )
                    ? plannerResult.strut_array
                    : [];
        
            if(
                !oldStruts ||
                activeReplanDayIndex === null ||
                activeReplanDayIndex < 0 ||
                activeReplanDayIndex >=
                    oldStruts.length
            ){
        
                throw new Error(
                    "Cannot splice the active-phase replan: " +
                    "the existing prescription does not contain Day N."
                );
        
            }
        
            //
            // Preserve everything BEFORE Day N.
            //
            phasePrescription.strut_array =
                oldStruts
                    .slice(
                        0,
                        activeReplanDayIndex
                    )
                    .concat(
                        structuredClone(
                            newStruts
                        )
                    );
        
        
            //
            // Preserve the corresponding daily poses when
            // available.
            //
            if(
                Array.isArray(
                    oldPrescription.daily_poses
                ) &&
                Array.isArray(
                    plannerResult.daily_poses
                )
            ){
        
                phasePrescription.daily_poses =
                    oldPrescription.daily_poses
                        .slice(
                            0,
                            activeReplanDayIndex
                        )
                        .concat(
                            structuredClone(
                                plannerResult.daily_poses
                            )
                        );
        
            }
        
        
            //
            // Preserve the corresponding ring poses when
            // available.
            //
            if(
                Array.isArray(
                    oldPrescription.daily_ring_poses
                ) &&
                Array.isArray(
                    plannerResult.daily_ring_poses
                )
            ){
        
                phasePrescription.daily_ring_poses =
                    oldPrescription.daily_ring_poses
                        .slice(
                            0,
                            activeReplanDayIndex
                        )
                        .concat(
                            structuredClone(
                                plannerResult.daily_ring_poses
                            )
                        );
        
            }

            if(
                Array.isArray(
                    oldPrescription.clinical_metrics
                ) &&
                Array.isArray(
                    plannerResult.clinical_metrics
                )
            ){

                phasePrescription.clinical_metrics =
                    oldPrescription.clinical_metrics
                        .slice(
                            0,
                            activeReplanDayIndex
                        )
                        .concat(
                            structuredClone(
                                plannerResult.clinical_metrics
                            )
                        );

            }
        
        
            phasePrescription.days_needed =
                Math.max(
                    0,
                    phasePrescription.strut_array.length - 1
                );
        
            phasePrescription.number_of_days =
                phasePrescription.strut_array.length;
        
        }


        // ----------------------------------------------------
        // ACTIVE REPLAN VALIDATION
        //
        // Validate the new Day-N handoff and the resulting
        // preserved/regenerated trajectory.
        //
        // No browser pose cache is used.
        // ----------------------------------------------------

        if(
            activeReplan &&
            activeReplanHandoff &&
            activeReplanOriginalPrescription
        ){

            const activeValidationReport =
                await runPlannerValidation({
            
                    mode:
                        "active-replan",
            
                    dayIndex:
                        activeReplanDayIndex,
            
                    handoffPose:
                        activeReplanHandoff.pose,
            
                    existingPrescription:
                        activeReplanOriginalPrescription,
            
                    plannerResult,
            
                    handoffTolerance:
                        1e-6,
            
                    originalPoses:
                        activeReplanOriginalPrescription
                            .daily_poses,
            
                    originalStruts:
                        activeReplanOriginalPrescription
                            .strut_array,
            
                    combinedPoses:
                        phasePrescription
                            .daily_poses,
            
                    combinedStruts:
                        phasePrescription
                            .strut_array
            
                });
            
            
            window.__validationResults.active =
                activeValidationReport;
            
            updateValidationSummary();

        }


        if(
            !activeReplan &&
            earlyStartHandoff &&
            earlyStartOriginalPrescription &&
            earlyStartPreservedPrescription
        ){

            const earlyValidationReport =
                await runPlannerValidation({

                    mode:
                        "early-start",

                    dayIndex:
                        earlyStartDayIndex,

                    handoffPose:
                        earlyStartHandoff.pose,

                    handoffStrutLengths:
                        earlyStartHandoff.strutLengths,

                    existingPrescription:
                        earlyStartOriginalPrescription,

                    plannerResult,

                    handoffTolerance:
                        1e-6,

                    originalPoses:
                        earlyStartOriginalPrescription
                            .daily_poses,

                    originalStruts:
                        earlyStartOriginalPrescription
                            .strut_array,

                    combinedPoses:
                        plannerResult
                            .daily_poses,

                    combinedStruts:
                        plannerResult
                            .strut_array,

                    preservedPrescription:
                        earlyStartPreservedPrescription

                });


            window.__validationResults.early =
                earlyValidationReport;


            updateValidationSummary();
        }


        // R1495 commit-boundary guard: approval may have changed while the
        // asynchronous planner was running. Never overwrite an approved phase.
        if(stage.status === "approved"){
            throw new Error(
                (stage.name || "This phase") +
                " became approved while planning was in progress. The result was not committed. " +
                "Remove Approval and run the planner again."
            );
        }

        r1327PlannerTrace("COMMIT: about to assign stage.prescription", {
            referenceRole: phasePrescription?.reference_role || phasePrescription?.mounting?.reference_role || null,
            strutRows: Array.isArray(phasePrescription?.strut_array) ? phasePrescription.strut_array.length : null,
            hasR1285Diagnostics: !!phasePrescription?._r1285_diagnostics
        });
        stage.prescription =
            stampPhasePrescriptionReferenceRole(
                phasePrescription,
                c
            );
        r1327PlannerTrace("COMMIT: stage.prescription assigned", {
            storedReferenceRole: stage.prescription?.reference_role || stage.prescription?.mounting?.reference_role || null,
            strutRows: Array.isArray(stage.prescription?.strut_array) ? stage.prescription.strut_array.length : null
        });

        // ----------------------------------------------------
        // Build the NEW recovered final mechanical state.
        // ----------------------------------------------------

        let newRecoveredState =
            null;


        if(
            Array.isArray(
                plannerResult.recovered_final_pose
            ) &&
            Array.isArray(
                plannerResult.strut_array
            ) &&
            plannerResult.strut_array.length > 0
        ){

            newRecoveredState = {

                pose:
                    structuredClone(
                        plannerResult.recovered_final_pose
                    ),

                strutLengths:
                    structuredClone(
                        plannerResult.strut_array[
                            plannerResult.strut_array.length - 1
                        ]
                    )

            };

        }


        // ----------------------------------------------------
        // Compare OLD and NEW mechanical handoffs.
        //
        // A handoff is considered changed when either:
        //
        //   1. recovered final pose changes
        //   2. final strut lengths change
        //
        // This reproduces the meaning of the existing Python
        // comparison without moving planner mathematics into JS.
        // ----------------------------------------------------

        let handoffChanged =
            false;


        let poseDifference =
            null;


        let strutDifference =
            null;


        const HANDOFF_TOLERANCE =
            1e-6;


        const previousHandoffComplete =
            previousRecoveredState !== null &&
            Array.isArray(
                previousRecoveredState.pose
            ) &&
            Array.isArray(
                previousRecoveredState.strutLengths
            );


        const newHandoffComplete =
            newRecoveredState !== null &&
            Array.isArray(
                newRecoveredState.pose
            ) &&
            Array.isArray(
                newRecoveredState.strutLengths
            );


        if(
            previousHandoffComplete &&
            newHandoffComplete
        ){

            // ------------------------------------------------
            // Compare recovered pose.
            //
            // Pose is normally a 4 x 4 matrix.
            // ------------------------------------------------

            poseDifference =
                0;


            if(
                previousRecoveredState.pose.length !==
                newRecoveredState.pose.length
            ){

                poseDifference =
                    Infinity;

            }
            else{

                for(
                    let r = 0;
                    r <
                    previousRecoveredState.pose.length;
                    r++
                ){

                    const oldRow =
                        previousRecoveredState.pose[r];

                    const newRow =
                        newRecoveredState.pose[r];


                    if(
                        !Array.isArray(oldRow) ||
                        !Array.isArray(newRow) ||
                        oldRow.length !== newRow.length
                    ){

                        poseDifference =
                            Infinity;

                        break;

                    }


                    for(
                        let col = 0;
                        col < oldRow.length;
                        col++
                    ){

                        const difference =
                            Math.abs(
                                Number(oldRow[col]) -
                                Number(newRow[col])
                            );


                        if(
                            Number.isFinite(difference) &&
                            difference > poseDifference
                        ){

                            poseDifference =
                                difference;

                        }

                    }

                }

            }


            // ------------------------------------------------
            // Compare final six strut lengths.
            // ------------------------------------------------

            strutDifference =
                0;


            if(
                previousRecoveredState.strutLengths.length !==
                newRecoveredState.strutLengths.length
            ){

                strutDifference =
                    Infinity;

            }
            else{

                for(
                    let i = 0;
                    i <
                    previousRecoveredState.strutLengths.length;
                    i++
                ){

                    const difference =
                        Math.abs(
                            Number(
                                previousRecoveredState
                                    .strutLengths[i]
                            ) -
                            Number(
                                newRecoveredState
                                    .strutLengths[i]
                            )
                        );


                    if(
                        Number.isFinite(difference) &&
                        difference > strutDifference
                    ){

                        strutDifference =
                            difference;

                    }

                }

            }


            handoffChanged =
                poseDifference >
                    HANDOFF_TOLERANCE ||
                strutDifference >
                    HANDOFF_TOLERANCE;

        }


        // ----------------------------------------------------
        // Store the NEW recovered final mechanical state
        // separately from the browser-facing prescription.
        //
        // IMPORTANT:
        // This occurs AFTER the old/new comparison.
        // ----------------------------------------------------

        if(
            newRecoveredState
        ){

            stage.recoveredFinalState =
                newRecoveredState;

        }


        // ----------------------------------------------------
        // Successful replanning makes THIS phase's prescription
        // mechanically current again.
        //
        // This is especially important when the phase was
        // previously marked "stale" because its predecessor
        // changed.
        // ----------------------------------------------------
        
        stage.prescriptionState =
            "current";

        // R1485: retain the exact set of phases successfully regenerated
        // by this root transaction. Freshness may advance only these phase
        // snapshots; untouched downstream phases must remain stale.
        if(!cascadeContext.completedPhaseIds.includes(stage.id)){
            cascadeContext.completedPhaseIds.push(stage.id);
        }

        // ----------------------------------------------------
        // Calculate the end date from this phase's
        // prescription.
        // ----------------------------------------------------

        const plannedEnd =
            getCurrentPhasePlannedEndDate(
                c
            );


        if(plannedEnd){

            stage.endDate =
                formatDateInputValue(
                    plannedEnd
                );

        }
        else{

            stage.endDate =
                null;

        }


        // ----------------------------------------------------
        // FINALIZE THE NEW PLANNED PHASE STATE
        //
        // The planner has succeeded.
        //
        // Before this phase can become the new committed
        // rollback point, its planning metadata must be complete.
        //
        // IMPORTANT:
        // saveCommittedStageSnapshot(stage) must happen AFTER
        // these fields are finalized.
        // ----------------------------------------------------

        stage.duration =
            activeReplan
                ? (
                    phasePrescription.days_needed
                )
                : (
                    plannerResult.days_needed ??
                    (
                        Array.isArray(
                            plannerResult.strut_array
                        )
                            ?
                            plannerResult.strut_array.length - 1
                            :
                            null
                    )
                );

        if(
            activeReplan ||
            stage.status !== "approved"
        ){
        
            stage.status =
                "planned";
        
        }

        // R1496: Day-N checkbox is a one-shot route selection. Reset to Day 0
        // only after the replacement prescription has committed successfully.
        if(stage.approvalWithdrawal && stage.approvalWithdrawal.replanMode){
            stage.approvalWithdrawal.replanMode = null;
            stage.approvalWithdrawal.replanCompletedAt = new Date().toISOString();
        }

        if(
            activeReplan
        ){
        
            delete stage._activeReplan;
        
        }



        // ----------------------------------------------------
        // Successful single-phase transaction.
        //
        // Preserve its BEFORE state as the one-level Undo.
        // ----------------------------------------------------

        if(
            isRootTransaction
        ){

            saveUndoTransactionForCurrentMode(

                captureUndoTransaction(cascadeContext),

                cascadeContext.plannerMode

            );
        }

        // R1500: after a successful Day-N replacement, refresh the Treatment
        // workspace from the committed CASE before presenting downstream
        // impact decisions. Day-N is a one-shot instruction; the date picker
        // must return to the phase's original committed Day-0 startDate, and
        // the checkbox must visibly reflect the consumed route (unchecked).
        // Do not run this on failure/rollback or nested cascade phases.
        if(
            isRootTransaction &&
            activeReplan
        ){
            await syncCurrentCase();
            populatePhases();
            await populateTreatment();
            setPlannerStatus("Ready");
        }

        // ----------------------------------------------------
        // Check whether the newly planned end date conflicts
        // with the NEXT phase's existing start date.
        //
        // This is detection only.
        // Do NOT move or replan the next phase here.
        // ----------------------------------------------------

        let calendarConflict = false;
        let gapDays = 0;
        let nextPhase = null;

        const currentPhaseIndex =
            c.treatment.stages.findIndex(
                s => s.id === stage.id
            );


        if(
            currentPhaseIndex >= 0 &&
            currentPhaseIndex <
                c.treatment.stages.length - 1
        ){

            nextPhase =
                c.treatment.stages[
                    currentPhaseIndex + 1
                ];


            if(
                plannedEnd &&
                nextPhase &&
                nextPhase.startDate
            ){

                const nextStart =
                    parseLocalDate(
                        nextPhase.startDate
                    );


                if(nextStart){
                
                    const preserveCalendarGap = PRESERVE_CALENDAR_GAP;
                
                    const requiredStart =
                        new Date(plannedEnd);
                
                    requiredStart.setDate(
                        requiredStart.getDate() + 1
                    );
                
                
                    if(preserveCalendarGap){
                
                        const originalPhase =
                            cascadeContext &&
                            cascadeContext.originalSnapshots
                            ?
                            cascadeContext.originalSnapshots[
                                stage.id
                            ]
                            :
                            null;
                
                
                        if(
                            originalPhase &&
                            originalPhase.endDate
                        ){
                
                            const originalEnd =
                                parseLocalDate(
                                    originalPhase.endDate
                                );
                
                
                            if(originalEnd){
                
                                const originalStart =
                                    new Date(originalEnd);
                
                                originalStart.setDate(
                                    originalStart.getDate() + 1
                                );
                
                
                                const cursor =
                                    new Date(originalStart);
                
                
                                while(cursor < nextStart){
                
                                    cursor.setDate(
                                        cursor.getDate() + 1
                                    );
                
                                    gapDays++;
                
                                }
                
                            }
                
                        }
                
                    }
                
                
                    const expectedStart =
                        new Date(requiredStart);
                
                    expectedStart.setDate(
                        expectedStart.getDate() + gapDays
                    );
                
                
                    if(preserveCalendarGap){
                    
                        calendarConflict =
                            nextStart.getTime() !==
                            expectedStart.getTime();
                    
                    }
                    else{
                    
                        calendarConflict =
                            nextStart < requiredStart;
                    
                    }
                
                }

            }

        }


        if(calendarConflict){

            alert(
                "CALENDAR CONFLICT\n\n" +
        
                stage.name +
                " now ends on " +
                plannedEnd.toLocaleDateString(
                    "en-GB",
                    {
                        weekday:"short",
                        day:"2-digit",
                        month:"short",
                        year:"numeric"
                    }
                ) +
        
                ".\n\n" +
        
                nextPhase.name +
                " is currently scheduled to start on " +
                nextPhase.startDate +
        
                ".\n\n" +
        
                "The downstream phase must be replanned or " +
                "the change must be cancelled."
            );

        }


        // ----------------------------------------------------
        // Classify downstream impact.
        //
        // handoffChanged was already calculated above by
        // the NEW JS-side recovered-state comparison.
        //
        // Do NOT read plannerResult.handoff_changed here.
        // Handoff change is determined by the current JS-side
        // recovered-state comparison above.
        // This is detection only.
        // Do NOT modify the next phase here.
        // ----------------------------------------------------

        let downstreamImpact =
            "none";


        if(
            handoffChanged &&
            calendarConflict
        ){

            downstreamImpact =
                "mechanical_and_calendar";

        }
        else if(
            handoffChanged
        ){

            downstreamImpact =
                "mechanical";

        }
        else if(
            calendarConflict
        ){

            downstreamImpact =
                "calendar";

        }

        // ----------------------------------------------------
        // Identify the immediate downstream phase affected
        // by this result.
        //
        // A downstream phase is eligible for cascade handling
        // only if it already has a mechanical prescription.
        //
        // An unplanned future phase has no existing prescription
        // that can become stale, so it is NOT a cascade target.
        //
        // Detection only.
        // Do NOT modify the downstream phase here.
        // ----------------------------------------------------
        
        let affectedPhase =
            null;
        
        
        const downstreamHasPrescription =
            !!(
                nextPhase &&
                nextPhase.prescription &&
                Array.isArray(
                    nextPhase.prescription.strut_array
                ) &&
                nextPhase.prescription.strut_array.length > 0
            );
        
        
        if(
            (
                handoffChanged ||
                calendarConflict
            ) &&
            downstreamHasPrescription
        ){
        
            affectedPhase =
                nextPhase;
        
        }
        
        

        // ----------------------------------------------------
        // DOWNSTREAM REPLAN DECISION
        //
        // Detection has identified an affected downstream
        // phase.
        //
        // Ask the user BEFORE changing the downstream phase.
        //
        // NO:
        //     Leave the downstream phase completely untouched.
        //
        // YES:
        //     Replan the affected phase using the existing
        //     updateAdjustmentPlan() workflow.
        //
        // IMPORTANT:
        //     The downstream phase is temporarily selected
        //     so that updateAdjustmentPlan() operates on the
        //     correct phase.
        // ----------------------------------------------------


        let downstreamReplanRequested =
            Boolean(
                affectedPhase &&
                cascadeContext &&
                cascadeContext.active
            );


        if(
            affectedPhase &&
            (
                handoffChanged ||
                calendarConflict
            ) &&
            affectedPhase.status !== "approved" &&
            !cascadeContext.active
        ){

            downstreamReplanRequested =
                window.confirm(
                    "DOWNSTREAM PHASE REPLAN\n\n" +

                    affectedPhase.name +
                    " is affected by the new plan for " +
                    stage.name +
                    ".\n\n" +

                    "Do you want to replan " +
                    affectedPhase.name +
                    " now?"
                );

        }


        // ----------------------------------------------------
        // USER CHOSE NO
        //
        // NO means CANCEL the current planning transaction.
        //
        // Use the SAME transaction rollback mechanism used
        // for unexpected cascade failures.
        //
        // For a normal single-phase run:
        //
        //     stagesChanged = [current phase]
        //
        // so only that phase is restored.
        //
        // For a multi-phase transaction:
        //
        //     stagesChanged = [P1, P2, P3]
        //
        // the whole transaction is restored.
        //
        // The downstream phase has not been modified yet.
        // ----------------------------------------------------

        if(
            affectedPhase &&
            (
                handoffChanged ||
                calendarConflict
            ) &&
            !downstreamReplanRequested
        ){

            const rolledBack =
                rollbackCascadeTransaction(
                    cascadeContext
                );


            if(!rolledBack){

                alert(
                    "Change cannot be cancelled safely.\n\n" +
                    "The previous committed plan could not be restored."
                );

                return result;

            }


            // ------------------------------------------------
            // Restore the phase that originally started
            // this transaction.
            // ------------------------------------------------

            c.treatment.selected_stage_id =
                cascadeContext.rootStageId;


            await syncCurrentCase();


            populatePhases();


            // ------------------------------------------------
            // Refresh the Treatment Plan workspace so the
            // visible target summary immediately reflects
            // the restored CASE.
            // ------------------------------------------------

            await populateTreatment();


            setPlannerStatus(
                "Change cancelled"
            );


            alert(
                "Change cancelled.\n\n" +
                "The previous plan has been restored."
            );


            return result;

        }

        // ----------------------------------------------------
        // USER CHOSE YES
        //
        // The current phase's NEW plan is now accepted.
        // Save it as the new committed rollback point BEFORE
        // moving on to the downstream phase.
        // ----------------------------------------------------

        // ----------------------------------------------------
        // USER CHOSE YES
        //
        // The current phase's NEW plan is now accepted.
        //
        // Save it as the new committed rollback point BEFORE
        // moving on to the downstream phase.
        //
        // If the downstream phase has a calendar conflict,
        // move its start date to the earliest valid date:
        //
        //     previous phase end + 1 day
        //
        // Only AFTER that calendar correction do we invoke
        // the downstream planner.
        // ----------------------------------------------------

        if(
            downstreamReplanRequested
        ){

            saveCommittedStageSnapshot(
                stage,
                cascadeContext.plannerMode
            );


            // ------------------------------------------------
            // The surgeon has explicitly approved propagation
            // to the downstream phase.
            //
            // All nested replans belonging to this transaction
            // now operate in cascade mode.
            // ------------------------------------------------

            cascadeContext.active =
                true;


            const originalSelectedStageId =
                c.treatment.selected_stage_id;


            // ------------------------------------------------
            // Select the affected downstream phase.
            // ------------------------------------------------

            c.treatment.selected_stage_id =
                affectedPhase.id;


            // ------------------------------------------------
            // If the predecessor's new end date creates a
            // calendar conflict, move the downstream phase
            // to the earliest valid start date.
            //
            // IMPORTANT:
            // Do this only AFTER selecting the downstream
            // phase, because getEarliestValidPhaseStartDate()
            // determines the previous phase from the current
            // selection.
            // ------------------------------------------------

            if(
                calendarConflict
            ){
            
                const earliestValidStartDate =
                    getEarliestValidPhaseStartDate();
            
            
                if(
                    earliestValidStartDate
                ){
            
                    const newStartDate =
                        new Date(
                            earliestValidStartDate
                        );
            
            
                    newStartDate.setDate(
                        newStartDate.getDate() +
                        gapDays
                    );
            
            
                    affectedPhase.startDate =
                        formatDateInputValue(
                            newStartDate
                        );
            
                }
            
            }

            // ------------------------------------------------
            // Make the selected phase and any corrected date
            // available to the normal planner workflow.
            // ------------------------------------------------

            await syncCurrentCase();


// --------------------------------------------------------
// *CASCADE REPLAN*
//
// The downstream phase has now been selected and its
// calendar start date has been corrected if necessary.
//
// Pass cascadeContext so the nested planner:
//
//   1. uses the downstream phase's committed start date,
//   2. does NOT reread the root phase's HTML date field,
//   3. remains inside the same transaction,
//   4. can propagate a changed handoff to the next phase.
//
// The downstream phase's planner is therefore the normal
// updateAdjustmentPlan() workflow operating in cascade mode.
// --------------------------------------------------------
try{

    await updateAdjustmentPlan(
        cascadeContext
    );

}

finally{

    c.treatment.selected_stage_id =
        originalSelectedStageId;

    await syncCurrentCase();

}

//---debug


            // ------------------------------------------------
            // The entire downstream cascade has now completed.
            //
            // The nested planner may have changed:
            //
            //     - downstream prescriptions
            //     - downstream end dates
            //     - proposed dates of later unplanned phases
            //
            // Re-populate the Treatment workspace from the
            // final CASE so the visible UI immediately reflects
            // the completed transaction.
            //
            // Only the ROOT transaction should do this.
            // Nested cascade calls must not repeatedly rebuild
            // the Treatment page.
            // ------------------------------------------------

            if(
                isRootTransaction
            ){

                populatePhases();

                await populateTreatment();

                // R1484: publish the successful ROOT cascade as one
                // completed adjustment-plan transaction. Nested phase
                // planners intentionally do not emit this event because
                // their input basis is not final until the full cascade
                // has completed. WorkflowFreshness consumes this event
                // to capture the final Phase 1..N input snapshot.
                emitCommittedCaseChange("treatment", "adjustment-plan-committed", { completedPhaseIds: cascadeContext.completedPhaseIds.slice() });

                // R1172.1: the complete cascade is now committed.
                // Push the final CASE trajectory into an already-open
                // Three.js viewer without requiring a tab switch.
                refreshThreePrototypeAfterPlanCommit();

            }


            // ------------------------------------------------
            // The entire downstream cascade completed
            // successfully.
            //
            // Preserve its BEFORE state as the one-level
            // Undo transaction.
            // ------------------------------------------------

            if(
                isRootTransaction &&
                earlyStartPreviousPhaseId
            ){
            
                const earlyStartPhase =
                    c.treatment.stages.find(
                        s =>
                            s.id ===
                            earlyStartPreviousPhaseId
                    );
            
                if(
                    earlyStartPhase
                ){
            
                    saveCommittedStageSnapshot(
                        earlyStartPhase,
                        cascadeContext.plannerMode
                    );
            
                }
            
            }

            if(
                isRootTransaction
            ){

                saveUndoTransactionForCurrentMode(

                    captureUndoTransaction(cascadeContext),

                    cascadeContext.plannerMode

                );
            }

            if(
                isRootTransaction
            ){
    
                appendCalendarValidationToPlannerPanel();
    
            }


            // The downstream phase has now been handled by
            // updateAdjustmentPlan().
            //
            // Do not continue processing the original phase
            // as though the downstream replan had not occurred.
            return result;

        }
        // ----------------------------------------------------
        // NO DOWNSTREAM IMPACT
        //
        // The new current-phase plan can be committed directly.
        // ----------------------------------------------------

        if(
            !affectedPhase ||
            affectedPhase.status === "approved"
        ){

            saveCommittedStageSnapshot(
                stage,
                cascadeContext.plannerMode
            );

        }

        if(
            isRootTransaction &&
            earlyStartPreviousPhaseId
        ){
        
            const earlyStartPhase =
                c.treatment.stages.find(
                    s =>
                        s.id ===
                        earlyStartPreviousPhaseId
                );
        
            if(
                earlyStartPhase
            ){
        
                saveCommittedStageSnapshot(
                    earlyStartPhase,
                    cascadeContext.plannerMode
                );
        
            }
        
        }

        if(
            isRootTransaction
        ){

            appendCalendarValidationToPlannerPanel();

        }


        alert(
            "PRESCRIPTION STATE:\n\n" +

            "CURRENT PHASE\n" +
            stage.name +
            "\n" +
            "prescriptionState = " +
            (
                stage.prescriptionState ||
                "current"
            ) +

            "\n\n" +

            "DOWNSTREAM PHASE\n" +

            (
                nextPhase
                    ? (
                        nextPhase.name +
                        "\n" +
                        "prescriptionState = " +
                        (
                            nextPhase.prescriptionState ||
                            "current"
                        )
                    )
                    : "None"
            ) +

            "\n\n" +

            (
                downstreamImpact === "none"
                    ? "No downstream impact."
                    : (
                        affectedPhase
                            ? (
                                "Affected phase: " +
                                affectedPhase.name
                            )
                            : "No mechanical invalidation."
                    )
            )
        );


        await syncCurrentCase();
        if (isRootTransaction) {
            emitCommittedCaseChange("treatment", "adjustment-plan-committed", { completedPhaseIds: cascadeContext.completedPhaseIds.slice() });

            // R1172.1: publish and push the new plan immediately.
            // This also works while the Three.js tab remains visible.
            refreshThreePrototypeAfterPlanCommit();
        }


        // ----------------------------------------------------
        // Render using the ORIGINAL planner result.
        //
        // Do not use phasePrescription here because the
        // renderer does not need to know about the debug
        // separation.
        // ----------------------------------------------------


        const continuousPlan =
            buildContinuousAdjustmentPlanResult(
                c
            );


        r1327PlannerTrace("RENDER: continuous plan built", {
            planKeys: continuousPlan && typeof continuousPlan === "object" ? Object.keys(continuousPlan) : [],
            rows: Array.isArray(continuousPlan?.strut_array) ? continuousPlan.strut_array.length : null
        });
        renderAdjustmentPlan(
            continuousPlan
        );
        r1327PlannerTrace("TRANSACTION COMPLETE — adjustment plan rendered");
        setPlannerStatus(
            "Ready"
        );

    }

    
    catch(err){

        r1327PlannerTrace("ERROR CAUGHT", {
            name: err && err.name,
            message: err && err.message ? err.message : String(err),
            stack: err && err.stack ? String(err.stack).split("\n").slice(0, 8).join("\n") : null
        });

        // ----------------------------------------------------
        // CASCADE FAILURE
        //
        // If this planner run belongs to an already-approved
        // downstream cascade, restore every phase that was
        // changed during the transaction.
        //
        // A failed cascade must never leave:
        //
        //     P1 = new
        //     P2 = new
        //     P3 = old
        //
        // The entire transaction is rolled back.
        // ----------------------------------------------------

        if(
            cascadeContext &&
            cascadeContext.stagesChanged &&
            cascadeContext.stagesChanged.length > 0
        ){

            const rolledBack =
                rollbackCascadeTransaction(
                    cascadeContext
                );


            if(
                rolledBack
            ){

                await syncCurrentCase();


                // Restore the phase that originally started
                // the cascade.

                c.treatment.selected_stage_id =
                    cascadeContext.rootStageId;


                await syncCurrentCase();


                populatePhases();


                await populateTreatment();

            }

        }


        setPlannerStatus(
            "Planner failed"
        );


        alert(
            err.message ||
            String(err)
        );

    }
    
    
    finally{

        r1327StopPlannerTrace();
        hidePlannerOverlay();


        if(button){

            button.disabled = false;

        }

    }


    if(window.__R1327_PLANNER_TRACE__?.active){
        r1327PlannerTrace("FUNCTION RETURNED WHILE TRACE STILL ACTIVE");
        r1327StopPlannerTrace();
    }
    return result;
}

// ============================================================
// CALENDAR GAP VALIDATION
// ============================================================
//
// Permanent validation helper.
//
// This replaces the temporary CALENDAR CASCADE TEST tool.
// It does not modify CASE or trigger a cascade.
// It only inspects the completed transaction.
//
function runCalendarGapValidation(){

    const c =
        window.currentCase;

    if(
        !c ||
        !c.treatment ||
        !Array.isArray(
            c.treatment.stages
        )
    ){

        return null;

    }


    const undo =
        window.lastUndoTransaction;


    if(!undo){

        return null;

    }


    const rootStage =
        c.treatment.stages.find(
            s =>
                s.id ===
                undo.rootStageId
        ) ||
        null;


    if(!rootStage){

        return null;

    }


    const changedIds =
        Array.isArray(
            undo.stagesChanged
        )
        ?
        undo.stagesChanged
        :
        [];


    const rootIndex =
        c.treatment.stages.findIndex(
            s =>
                s.id ===
                undo.rootStageId
        );


    //
    // Calendar validation concerns the immediate next
    // treatment phase after the root phase.
    //
    // Do NOT derive this from stagesChanged.
    // A downstream phase may be completely unaffected
    // by the transaction and therefore not appear in
    // stagesChanged, while still being the phase whose
    // calendar relationship must be validated.
    //
    const downstreamStage =
        rootIndex >= 0
        ?
        (
            c.treatment.stages[
                rootIndex + 1
            ] ||
            null
        )
        :
        null;


    const downstreamId =
        downstreamStage
        ?
        downstreamStage.id
        :
        null;
        
    //
    // Calendar Test 4 applies only when the immediate
    // downstream phase already has a planned treatment
    // relationship.
    //
    // A future/unplanned phase is not a calendar relationship
    // and must not be treated as a validation failure.
    //
    const downstreamIsPlanned =
        !!(
            downstreamStage &&
            (
                downstreamStage.status === "planned" ||
                downstreamStage.status === "approved"
            )
        );


    if(!downstreamStage){

        return {

            applicable:false,

            pass:true,

            message:
                "TEST 4: NOT APPLICABLE — no downstream phase."

        };

    }


    if(!downstreamIsPlanned){

        return {

            applicable:false,

            pass:true,

            message:
                "TEST 4: NOT APPLICABLE — no planned downstream relationship."

        };

    }


    const originalRoot =
        undo.originalSnapshots[
            undo.rootStageId
        ] ||
        null;


    const originalDownstream =
        downstreamId
        ?
        (
            undo.originalSnapshots[
                downstreamId
            ] ||
            null
        )
        :
        null;



    function dateDiff(
        a,
        b
    ){

        if(!a || !b){

            return null;

        }


        const da =
            parseLocalDate(a);

        const db =
            parseLocalDate(b);


        if(!da || !db){

            return null;

        }


        let days = 0;

        const cursor =
            new Date(da);


        while(
            cursor < db
        ){

            cursor.setDate(
                cursor.getDate() + 1
            );

            days++;

        }


        while(
            cursor > db
        ){

            cursor.setDate(
                cursor.getDate() - 1
            );

            days--;

        }


        return days;

    }


    function expectedEnd(
        stage
    ){

        if(
            !stage ||
            !stage.startDate ||
            !stage.prescription ||
            !Array.isArray(
                stage.prescription.strut_array
            ) ||
            stage.prescription.strut_array.length < 2
        ){

            return null;

        }


        const d =
            parseLocalDate(
                stage.startDate
            );


        if(!d){

            return null;

        }


        d.setDate(
            d.getDate() +
            stage.prescription.strut_array.length -
            2
        );


        return formatDateInputValue(d);

    }


    function rowCount(
        stage
    ){

        return (
            stage &&
            stage.prescription &&
            Array.isArray(
                stage.prescription.strut_array
            )
        )
        ?
        stage.prescription.strut_array.length
        :
        0;

    }


    const originalEnd =
        originalRoot
        ?
        originalRoot.endDate
        :
        null;


    const originalP2Start =
        originalDownstream &&
        originalDownstream.startDate
        ?
        originalDownstream.startDate
        :
        downstreamStage.startDate;


    let originalGap =
        null;


    if(
        originalEnd &&
        originalP2Start
    ){

        const d =
            parseLocalDate(
                originalEnd
            );


        if(d){

            d.setDate(
                d.getDate() + 1
            );


            originalGap =
                dateDiff(
                    formatDateInputValue(d),
                    originalP2Start
                );

        }

    }


    const requiredDate =
        rootStage.endDate
        ?
        parseLocalDate(
            rootStage.endDate
        )
        :
        null;


    if(requiredDate){

        requiredDate.setDate(
            requiredDate.getDate() + 1
        );

    }


    const requiredStart =
        requiredDate
        ?
        formatDateInputValue(
            requiredDate
        )
        :
        null;


    const preserve =
        PRESERVE_CALENDAR_GAP;


    //
    // When preserving the gap, we need the original
    // downstream relationship. If there was no downstream
    // change in this transaction, there is no independent
    // original-gap snapshot to validate against.
    //
    if(
        preserve &&
        originalGap === null
    ){

        return {

            applicable:false,

            pass:true,

            message:
                "No downstream calendar change — preserved-gap test not applicable.",

            preserve,

            requiredStart,

            actualStart:
                downstreamStage.startDate

        };

    }


    let expectedStart =
        requiredStart;


    if(
        preserve &&
        originalGap !== null &&
        expectedStart
    ){

        const d =
            parseLocalDate(
                expectedStart
            );


        d.setDate(
            d.getDate() +
            originalGap
        );


        expectedStart =
            formatDateInputValue(d);

    }


    const actualStart =
        downstreamStage.startDate;


    const actualDate =
        parseLocalDate(
            actualStart
        );


    const expectedDate =
        parseLocalDate(
            expectedStart
        );


    const originalStartDate =
        parseLocalDate(
            originalP2Start
        );


    //
    // For preserveCalendarGap = false:
    //
    // If the original downstream start is still valid
    // after the new upstream plan, P2 must remain exactly
    // where it was.
    //
    // If the new upstream plan reaches into P2's original
    // start, P2 must be pushed to the next day after the
    // new upstream end.
    //
    const pushRequired =
        !preserve &&
        originalStartDate &&
        requiredDate &&
        originalStartDate <
            requiredDate;


    const falsePolicyExpectedStart =
        pushRequired
        ?
        requiredStart
        :
        originalP2Start;

    const policyExpectedStart =
        preserve
        ?
        expectedStart
        :
        falsePolicyExpectedStart;

    const actualDateForCheck =
        parseLocalDate(
            actualStart
        );


    const expectedDateForCheck =
        parseLocalDate(
            policyExpectedStart
        );


    const startIsValid =
        !!(
            actualDateForCheck &&
            expectedDateForCheck &&
            actualDateForCheck.getTime() ===
            expectedDateForCheck.getTime()
        );


    const actualGap =
        rootStage.endDate &&
        actualStart
        ?
        dateDiff(
            rootStage.endDate,
            actualStart
        ) - 1
        :
        null;


    const gapIsValid =
        preserve
        ?
        actualGap ===
            originalGap
        :
        true;
        
    const noOverlap =
        !!(
            actualDateForCheck &&
            requiredDate &&
            actualDateForCheck >=
            requiredDate
        );


    const rows =
        rowCount(
            downstreamStage
        );


    const prescriptionExists =
        rows > 1;


    const datesConsistent =
        downstreamStage.endDate ===
        expectedEnd(
            downstreamStage
        );


    const recoveredStateExists =
        !!downstreamStage.recoveredFinalState;


    let prescriptionRegenerated =
        true;


    if(
        originalDownstream &&
        originalDownstream.prescription &&
        downstreamStage.prescription
    ){

        const oldRows =
            Array.isArray(
                originalDownstream
                    .prescription
                    .strut_array
            )
            ?
            originalDownstream
                .prescription
                .strut_array
                .length
            :
            0;


        prescriptionRegenerated =
            rows > 0 &&
            rows !== oldRows;

    }


    //
    // A same-row prescription is not necessarily a failure:
    // a valid replan can theoretically produce the same number
    // of rows. Therefore, only require existence here.
    //
    const pass =
        startIsValid &&
        gapIsValid &&
        noOverlap &&
        prescriptionExists &&
        datesConsistent &&
        recoveredStateExists;


    return {

        applicable:true,

        pass,

        preserve,

        pushRequired,

        rootName:
            rootStage.name,

        downstreamName:
            downstreamStage.name,

        originalEnd,

        currentEnd:
            rootStage.endDate,

        originalP2Start,

        originalGap,

        requiredStart,

        expectedStart:
            policyExpectedStart,

        actualStart,

        actualGap,

        prescriptionRows:
            rows,

        startIsValid,

        gapIsValid,

        noOverlap,

        prescriptionExists,

        datesConsistent,

        recoveredStateExists,

        prescriptionRegenerated

    };

}

function appendCalendarValidationToPlannerPanel(){

    const validation =
        runCalendarGapValidation();


    if(!validation){

        return;

    }


    if(
        validation.applicable
    ){
    
        window.__validationResults.calendar =
            validation;
    
    }
    else{
    
        delete
            window.__validationResults.calendar;
    
    }

    updateValidationSummary();


    const panel =
        document.getElementById(
            "plannerValidationInspector"
        );


    if(!panel){

        return;

    }


    let text =
        panel.textContent ||
        "";


    text +=
        "\n\n" +
        "────────────────────────────────\n\n" +
        "Test 4: Calendar Gap Integrity\n\n";


    if(
        !validation.applicable
    ){
    
        //
        // Test 4 is not part of this transaction.
        // Remove any previous Test 4 display so that
        // an old result cannot remain visible.
        //
    
        const marker =
            "────────────────────────────────\n\n" +
            "Test 4: Calendar Gap Integrity\n\n";
    
    
        const markerIndex =
            text.indexOf(
                marker
            );
    
    
        if(
            markerIndex >= 0
        ){
    
            text =
                text.substring(
                    0,
                    markerIndex
                ).trimEnd();
    
        }
    
    
        panel.textContent =
            text;
    
        return;
    
    }
    
    let quickResult =
        "";
    
    
    if(
        validation.preserve
    ){
    
        quickResult =
            "PRESERVE GAP — final gap remains " +
            (
                validation.actualGap === null
                ?
                "—"
                :
                validation.actualGap +
                " day(s)"
            ) +
            ".";
    
    }
    else if(
        validation.pushRequired
    ){
    
        quickResult =
            "PUSH — downstream moved to the next day " +
            "after upstream. Final gap = " +
            (
                validation.actualGap === null
                ?
                "—"
                :
                validation.actualGap +
                " day(s)"
            ) +
            ".";
    
    }
    if(
        validation.preserve
    ){
    
        quickResult =
            "PRESERVE GAP — final gap remains " +
            (
                validation.actualGap === null
                ?
                "—"
                :
                validation.actualGap +
                " day(s)"
            ) +
            ".";
    
    }
    else if(
        validation.pushRequired
    ){
    
        if(
            validation.actualStart ===
            validation.requiredStart
        ){
    
            quickResult =
                "PUSH — downstream moved to the required date. " +
                "Final gap = " +
                (
                    validation.actualGap === null
                    ?
                    "—"
                    :
                    validation.actualGap +
                    " day(s)"
                ) +
                ".";
    
        }
        else if(
            validation.originalP2Start &&
            validation.actualStart &&
            parseLocalDate(
                validation.actualStart
            ) <
            parseLocalDate(
                validation.originalP2Start
            )
        ){
    
            quickResult =
                "PUSH EXPECTED — downstream moved earlier unexpectedly.";
    
        }
        else{
    
            quickResult =
                "PUSH EXPECTED — downstream did not move to required date.";
    
        }
    
    }
    else{
    
        if(
            validation.actualStart ===
            validation.originalP2Start
        ){
    
            quickResult =
                "NO PULL — downstream stayed at original date.";
    
        }
        else if(
            validation.originalP2Start &&
            validation.actualStart &&
            parseLocalDate(
                validation.actualStart
            ) <
            parseLocalDate(
                validation.originalP2Start
            )
        ){
    
            quickResult =
                "NO PULL EXPECTED — downstream moved earlier unexpectedly.";
    
        }
        else{
    
            quickResult =
                "NO PULL EXPECTED — downstream moved unexpectedly.";
    
        }
    
    }

    text +=
        "QUICK RESULT:\n" +
        quickResult +
        "\n\n" +
        "Detailed validation:\n\n";


    text +=
        "DEBUG — original P2 start used: " +
        (
            validation.originalP2Start ||
            "—"
        ) +
        "\n\n" +
    
        "DEBUG — required P2 start: " +
        (
            validation.requiredStart ||
            "—"
        ) +
        "\n\n" +
    
        "DEBUG — actual P2 start: " +
        (
            validation.actualStart ||
            "—"
        ) +
        "\n\n" +
    
        "DEBUG — pushRequired: " +
        String(
            validation.pushRequired
        ) +
        "\n\n";


    text +=
        "Policy: preserveCalendarGap = " +
        validation.preserve +
        "\n\n" +

        "Root phase: " +
        validation.rootName +
        "\n\n" +

        "Downstream phase: " +
        validation.downstreamName +
        "\n\n" +

        "Upstream final end: " +
        (
            validation.currentEnd ||
            "—"
        ) +
        "\n\n" +

        "Original downstream start: " +
        (
            validation.originalP2Start ||
            "—"
        ) +
        "\n\n" +

        "Original gap: " +
        (
            validation.preserve
            ?
            (
                validation.originalGap === null
                ?
                "—"
                :
                validation.originalGap +
                " day(s)"
            )
            :
            "not used"
        ) +
        "\n\n" +

        "Required earliest start: " +
        (
            validation.requiredStart ||
            "—"
        ) +
        "\n\n" +

        "Expected downstream start: " +
        (
            validation.expectedStart ||
            "—"
        ) +
        "\n\n" +

        "Actual downstream start: " +
        (
            validation.actualStart ||
            "—"
        ) +
        "\n\n" +

        "Final gap: " +
        (
            validation.actualGap === null
            ?
            "—"
            :
            validation.actualGap +
            " day(s)"
        ) +
        "\n\n" +

        "Start-date check: " +
        (
            validation.startIsValid
            ?
            "PASS"
            :
            "FAIL"
        ) +
        "\n\n" +

        "Gap check: " +
        (
            validation.gapIsValid
            ?
            "PASS"
            :
            "FAIL"
        ) +
        "\n\n" +

        "No-overlap check: " +
        (
            validation.noOverlap
            ?
            "PASS"
            :
            "FAIL"
        ) +
        "\n\n" +

        "Prescription exists: " +
        (
            validation.prescriptionExists
            ?
            "PASS"
            :
            "FAIL"
        ) +
        "\n\n" +

        "Start/end dates consistent: " +
        (
            validation.datesConsistent
            ?
            "PASS"
            :
            "FAIL"
        ) +
        "\n\n" +

        "Recovered final state exists: " +
        (
            validation.recoveredStateExists
            ?
            "PASS"
            :
            "FAIL"
        ) +
        "\n\n" +

        "Result: " +
        (
            validation.pass
            ?
            "PASS"
            :
            "FAIL"
        );


    panel.textContent =
        text;

}


// ============================================================
// DEVELOPER FRAMEWORK
// ============================================================


// R880 — refresh the cached Inspector in place and reset its actual scroll area when requested.
function updateCurrentCaseInspector(options = {}){
    const panel = document.getElementById("currentCaseInspector");
    if(!panel) return { found:false, scrollTargets:[] };

    const previousScrollTop = panel.scrollTop;
    panel.textContent = JSON.stringify(window.currentCase, null, 2);
    const reset = options.resetScroll === true;
    panel.scrollTop = reset ? 0 : previousScrollTop;

    // The <pre> may not be the element that owns scrolling. Reset scrollable
    // ancestors inside this Inspector's own card, but do not scroll the whole page.
    const scrollTargets = [];
    if(reset){
        let node = panel.parentElement;
        const card = panel.closest(".developerPanel");
        while(node){
            const style = window.getComputedStyle(node);
            const overflowY = style.overflowY;
            const isScrollable = (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") && node.scrollHeight > node.clientHeight;
            if(isScrollable){
                node.scrollTop = 0;
                scrollTargets.push({element:node.id || node.className || node.tagName, scrollTop:node.scrollTop});
            }
            if(node === card) break;
            node = node.parentElement;
        }
        // Re-apply after text/layout has been recalculated.
        requestAnimationFrame(() => {
            panel.scrollTop = 0;
            let parent = panel.parentElement;
            while(parent){
                const style = window.getComputedStyle(parent);
                const overflowY = style.overflowY;
                if((overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") && parent.scrollHeight > parent.clientHeight){
                    parent.scrollTop = 0;
                }
                if(parent === card) break;
                parent = parent.parentElement;
            }
        });
    }
    return { found:true, panelScrollTop:panel.scrollTop, reset, scrollTargets };
}


// H5.3.1 — Keep the persistent CASE Inspector synchronized with committed CASE state.
// This listener only renders a read-only JSON snapshot; it never mutates CASE data.
(function installLiveCaseInspectorRefresh(){
    if (window.__liveCaseInspectorRefreshInstalled) return;
    window.__liveCaseInspectorRefreshInstalled = true;
    const refresh = () => {
        if (typeof window.updateCurrentCaseInspector === "function" && window.currentCase) {
            window.updateCurrentCaseInspector();
        }
    };
    window.addEventListener("case-sync-completed", refresh);
    window.addEventListener("case-data-changed", refresh);
    window.addEventListener("hardware-identity-committed", refresh);
})();

function updateWorkspaceManagerInspector(){

    if(!window.WorkspaceManager){

        return;

    }

    const snapshot = {

        currentWorkspace:

            WorkspaceManager.currentWorkspace,

        registered:

            Object.keys(
                WorkspaceManager.registry
            ),

        "@statistics":{

            cachedWorkspaces:

                Object.keys(
                    WorkspaceManager.domCache
                ).length,

            totalElements:0,

            totalHtmlLength:0

        },

        domCache:{},

        state:

            WorkspaceManager.state

    };

    for(

        const [name,node]

        of Object.entries(
            WorkspaceManager.domCache
        )

    ){

        const elements =

            node.querySelectorAll("*").length;

        const htmlLength =

            node.innerHTML.length;

        snapshot.domCache[name]={

            "@elements":elements,

            "@htmlLength":htmlLength

        };

        snapshot["@statistics"].totalElements +=

            elements;

        snapshot["@statistics"].totalHtmlLength +=

            htmlLength;

    }

    const panel =

        document.getElementById(
            "workspaceManagerInspector"
        );

    if(panel){

        panel.textContent =

            JSON.stringify(
                snapshot,
                null,
                2
            );

    }

}

async function refreshDeveloperDashboard(){
    updateCurrentCaseInspector();
    updateWorkspaceManagerInspector();
}


window.DeveloperErrors = {

    history: [],

    report(info){

        info = info || {};

        //
        // Validate required fields
        //
        const required = [
            "workspace",
            "stage",
            "error"
        ];

        for(const field of required){

            if(!(field in info)){

                alert(
                    "DeveloperErrors misuse\n\n" +
                    "Missing required field:\n\n" +
                    field
                );

                return;

            }

        }

        //
        // Normalise fields
        //
        const workspace =
            info.workspace;

        const stage =
            info.stage;

        const error =
            info.error;

        const source =
            info.source;

        const severity =
            info.severity;

        const recovery =
            info.recovery;

        const suggestion =
            info.suggestion;

        const timestamp =
            info.timestamp ||
            Date.now();

        //
        // Build message
        //
        const message =

            error?.message ??

            String(error);

        //
        // Save history
        //
        this.history.push({

            timestamp,

            workspace,

            stage,

            source,

            severity,

            recovery,

            suggestion,

            message,

            error

        });

        //
        // Popup
        //
        let text =
            "Developer Error\n\n";

        text +=
            "Workspace\n" +
            workspace +
            "\n\n";

        text +=
            "Stage\n" +
            stage +
            "\n\n";

        if(source){

            text +=
                "Source\n" +
                source +
                "\n\n";

        }

        if(severity){

            text +=
                "Severity\n" +
                severity +
                "\n\n";

        }

        text +=
            "Message\n" +
            message +
            "\n\n";

        if(recovery){

            text +=
                "Recovery\n";

            if(recovery.action){

                text +=
                    recovery.action +
                    "\n";

            }

            if(recovery.previousWorkspace){

                text +=
                    "Previous workspace : " +
                    recovery.previousWorkspace +
                    "\n";

            }

            text +=
                "\n";

        }

        if(suggestion){

            text +=
                "Suggestion\n" +
                suggestion +
                "\n\n";

        }

        alert(text);

    }

};
// H5.3.5 shared CASE hardware accessors are exported beside their definitions.

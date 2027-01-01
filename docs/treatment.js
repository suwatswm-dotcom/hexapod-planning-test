let currentPlanningWorkspace = "strutAdjustmentWorkspace";


function updatePlannerModeNotice(){
    const box=document.getElementById("plannerModeNotice");
    const title=document.getElementById("plannerModeNoticeTitle");
    const text=document.getElementById("plannerModeNoticeText");
    if(!box||!title||!text)return;
    const mode=String(window.APP_CONFIG?.planner?.mode||"STRICT_JS").toUpperCase();
    if(mode==="PYTHON_COMPAT"){
        box.style.borderColor="#c58b32";
        box.style.borderLeftColor="#c58b32";
        box.style.background="#fff8e8";
        box.style.color="#5d4215";
        title.textContent="R1172.9.5 · TEMPORARY PREVIEW SCHEDULE MODE";
        text.textContent="Normal Planning generates legacy fixed-duration daily rows for animation and engineering review. It does not enforce the strict JavaScript daily movement limits or establish target completion. Do not use preview schedules as approved patient prescriptions.";
    }else{
        box.style.borderColor="#3b82a0";
        box.style.borderLeftColor="#3b82a0";
        box.style.background="#eef8fc";
        box.style.color="#17445a";
        title.textContent="R1172.9.5 · STRICT BROWSER PLANNER";
        text.textContent="Normal Planning uses the completion-driven browser JavaScript planner. Actual daily movement is checked against configured mechanical limits; target completion is evaluated separately. Planner output still requires appropriate clinical review and approval.";
    }
}

async function initializeTreatmentWorkspace(){

    updatePlannerModeNotice();

    const c =
        await initializeTreatmentIfNeeded();
        
    const stage =
        currentStage();

    const startDate =
        document.getElementById(
            "tp_start_date"
        );

    if(startDate && stage){

        let changed = false;

        // ----------------------------------------------------
        // Phase 1 migration / default
        // ----------------------------------------------------
        //
        // Older data may still have the treatment-level
        // start_date. Move that value into Phase 1.
        //
        if(
            !stage.startDate &&
            c.treatment.start_date &&
            getCurrentPhaseIndex() === 0
        ){

            stage.startDate =
                c.treatment.start_date;

            changed = true;

        }


        // ----------------------------------------------------
        // If this phase already has a start date, show it.
        // ----------------------------------------------------

        if(stage.startDate){

            startDate.value =
                stage.startDate;

        }


        // ----------------------------------------------------
        // Phase 1 with no date:
        // default to today.
        // ----------------------------------------------------

        else if(
            getCurrentPhaseIndex() === 0
        ){

            const today =
                new Date();

            startDate.value =
                formatDateInputValue(
                    today
                );

        }


        // ----------------------------------------------------
        // Later phase with no date:
        //
        // Default to the earliest valid date
        // (previous phase end + 1 day).
        //
        // Surgeon can change this to a later date.
        // ----------------------------------------------------

        else{

            const earliestDate =
                getEarliestValidPhaseStartDate();

            if(earliestDate){

                startDate.value =
                    formatDateInputValue(
                        earliestDate
                    );

            }
            else{

                startDate.value = "";

            }

        }

        if(changed){

            await syncCurrentCase();

        }

    }


    await populateTreatment();
    await window.PrescriptionVerificationImport?.renderStatus();

    const verificationFileInput = document.getElementById("verificationPrescriptionFile");
    const verificationImportStatus = document.getElementById("verificationPrescriptionImportStatus");
    if(verificationFileInput){
        verificationFileInput.addEventListener("change", async function(){
            const file = this.files && this.files[0];
            if(!file) return;
            this.disabled = true;
            if(verificationImportStatus) verificationImportStatus.textContent = "Reading and validating " + file.name + "…";
            try{
                await window.PrescriptionVerificationImport.importFile(file);
                await window.PrescriptionVerificationImport.renderStatus();
            }catch(error){
                if(verificationImportStatus){
                    verificationImportStatus.textContent = "Import rejected · see details";
                    verificationImportStatus.title = (error && error.message ? error.message : String(error)) + " The previously selected prescription, if any, remains unchanged.";
                }
            }finally{
                this.disabled = false;
                this.value = "";
            }
        });
    }
    const clearVerificationButton = document.getElementById("clearVerificationPrescriptionButton");
    if(clearVerificationButton){
        clearVerificationButton.addEventListener("click", async function(){
            try{
                await window.PrescriptionVerificationImport.clearImportedPrescription();
                await window.PrescriptionVerificationImport.renderStatus();
            }catch(error){
                if(verificationImportStatus){
                    verificationImportStatus.textContent = "Could not restore built-in prescription";
                    verificationImportStatus.title = error && error.message ? error.message : String(error);
                }
            }
        });
    }

    const plannerModeRadios =
        document.querySelectorAll(
            'input[name="planner_mode"]'
        );
    
    plannerModeRadios.forEach(
        radio => {
    
            radio.addEventListener(
                "change",
                async function(){
    
                    if(!this.checked){
                        return;
                    }
    
                    const c =
                        await ensureCurrentCase();
    
                    if(!c.metadata){
                        c.metadata = {};
                    }
    
                    c.metadata.planner =
                        this.value;
    
                    if (typeof window.noteCaseCommitted === "function") window.noteCaseCommitted("treatment planner-mode selection");
                    if (typeof window.CaseChangeCoordinator?.emit === "function") {
                        window.CaseChangeCoordinator.emit({
                            domain: "case", operation: "update", source: "treatment",
                            reason: "planner-mode-selection"
                        });
                    }
                    // R1172.9.18: activate this mode's isolated Undo state,
                    // then rebuild the treatment schedule and viewer together.
                    if(typeof window.activateUndoTransactionForMode === "function"){
                        window.activateUndoTransactionForMode(this.value);
                    }
                    await populateTreatment();
                    await window.PrescriptionVerificationImport?.renderStatus();
                    if(typeof window.refreshThreePrototypeAfterPlanCommit === "function"){
                        refreshThreePrototypeAfterPlanCommit();
                    }
                    updateCurrentCaseInspector();
    
                }
            );
    
        }
    );

    const edit =
        document.getElementById(
            "currentPhaseLink"
        );

    if(edit){

        edit.onclick =
            async function(){

                await WorkspaceManager.show(
                    "phases"
                );

            };

    }
document.getElementById(
        "strutAdjustmentTab"
    ).onclick =
        function(){

            showPlanningWorkspace(
                "strutAdjustmentWorkspace"
            );

        };


    document.getElementById(
        "strutSwapCalendarTab"
    ).onclick =
        function(){

            showPlanningWorkspace(
                "strutSwapCalendarWorkspace"
            );

        };


    document.getElementById(
        "threePrototypeTab"
    ).onclick =
        function(){

            showPlanningWorkspace(
                "threePrototypeWorkspace"
            );

        };


    document.getElementById(
        "updateAdjustmentPlanButton"
    ).onclick =
        async function(){

            await updateAdjustmentPlan();

        };


    document.getElementById(

        "approvePlanButton"

    ).onclick =

        async function(){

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
            if(stage.status === "approved"){
                alert((stage.name || "This phase") + " is already approved.");
                return;
            }

            // ----------------------------------------------------

            // The adjustment plan belongs to the CURRENT PHASE.

            // ----------------------------------------------------

            const plan =

                stage.prescription;

            if(

                !plan ||

                !Array.isArray(

                    plan.strut_array

                ) ||

                plan.strut_array.length < 2

            ){

                alert(

                    "Please generate an Adjustment Plan before approving."

                );

                return;

            }

            const dateValidation =

                validateCurrentPhaseStartDate();

            if(!dateValidation.valid){

                alert(

                    dateValidation.message

                );

                return;

            }

            const plannedEnd =

                getCurrentPhasePlannedEndDate(c);

            if(!plannedEnd){

                alert(

                    "The planned end date could not be determined."

                );

                return;

            }

            // ----------------------------------------------------

            // Freeze the actual starting bone state for this phase.

            //

            // Phase 1:

            //     current case deformity

            //

            // Later phases:

            //     existing phase startBoneState is preserved.

            //

            // Sequential pose inheritance will be connected

            // separately when we implement Phase 2.

            // ----------------------------------------------------

            if(!stage.startBoneState){

                if(

                    getCurrentPhaseIndex() === 0 &&

                    c.deformity

                ){

                    stage.startBoneState =

                        structuredClone(

                            c.deformity

                        );

                }

            }

            // ----------------------------------------------------

            // Freeze the generated prescription into this phase.

            // ----------------------------------------------------

            stage.prescription =

                structuredClone(

                    plan

                );

            stage.duration =

                plan.days_needed ??

                (

                    plan.strut_array.length - 1

                );

            // ----------------------------------------------------

            // These dates now belong to THIS PHASE.

            // ----------------------------------------------------

            stage.endDate =

                formatDateInputValue(

                    plannedEnd

                );

            const approvalTimestamp = new Date().toISOString();
            if(!Array.isArray(stage.approvalHistory)) stage.approvalHistory = [];
            stage.approvalHistory.push({
                event: "approved",
                approvedAt: approvalTimestamp
            });
            stage.status = "approved";
            stage.approvedAt = approvalTimestamp;
            delete stage.approvalWithdrawal;

            await syncCurrentCase();
            if(typeof window.saveCommittedStageSnapshot === "function") window.saveCommittedStageSnapshot(stage);
            if (typeof window.CaseChangeCoordinator?.emit === "function") {
                window.CaseChangeCoordinator.emit({
                    domain: "case", operation: "update", source: "treatment",
                    reason: "phase-plan-approval"
                });
            }

            alert(

                (stage.name || "Current phase") +

                " approved.\n\n" +

                "Start: " +

                stage.startDate +

                "\n" +

                "End: " +

                stage.endDate

            );

            populateTreatment();

        };

    const removeApprovalButton = document.getElementById("removeApprovalButton");
    if(removeApprovalButton){
        removeApprovalButton.onclick = async function(){
            await ensureCurrentCase();
            const stage = currentStage();
            if(!stage || stage.status !== "approved"){
                alert("The selected phase is not currently approved.");
                return;
            }

            const dayNControl = document.getElementById("activeDayNReplanCheckbox");
            const replanMode = dayNControl && dayNControl.checked ? "dayN" : "day0";
            const treatmentStarted = replanMode === "dayN";
            const start = stage.startDate ? parseLocalDate(stage.startDate) : null;
            const end = stage.endDate ? parseLocalDate(stage.endDate) : null;
            const today = parseLocalDate(formatDateInputValue(new Date()));
            if(treatmentStarted){
                const hasPrescription = Array.isArray(stage.prescription?.strut_array) && stage.prescription.strut_array.length > 1;
                const inWindow = !!(start && today && today >= start && (!end || today <= end));
                if(!hasPrescription || !inWindow){
                    alert(
                        "Day-N preservation is unavailable because the current date is outside the existing prescription window or the saved prescription is incomplete. " +
                        "Approval has not been withdrawn and no CASE data has changed. Leave the checkbox off for Day 0 or review the treatment record."
                    );
                    if(dayNControl) dayNControl.checked = false;
                    return;
                }
            }
            const confirmed = window.confirm(
                "Withdraw approval for " + (stage.name || "this phase") + "?"
            );
            if(!confirmed) return;

            const withdrawnAt = new Date().toISOString();
            const previousApprovedAt = stage.approvedAt || null;
            if(typeof window.appendPhaseApprovalHistory === "function"){
                window.appendPhaseApprovalHistory(stage, {
                    event: "approval-withdrawn",
                    approvedAt: previousApprovedAt,
                    withdrawnAt,
                    replanMode,
                    patientHadStarted: treatmentStarted
                });
            }else{
                if(!Array.isArray(stage.approvalHistory)) stage.approvalHistory = [];
                stage.approvalHistory.push({
                    event: "approval-withdrawn",
                    approvedAt: previousApprovedAt,
                    withdrawnAt,
                    replanMode,
                    patientHadStarted: treatmentStarted
                });
            }

            stage.status = "planned";
            stage.approvedAt = null;
            stage.approvalWithdrawal = {
                withdrawnAt,
                previousApprovedAt,
                replanMode,
                patientHadStarted: treatmentStarted
            };

            await syncCurrentCase();
            if(typeof window.saveCommittedStageSnapshot === "function") window.saveCommittedStageSnapshot(stage);
            if(typeof window.CaseChangeCoordinator?.emit === "function"){
                window.CaseChangeCoordinator.emit({
                    domain: "case", operation: "update", source: "treatment",
                    reason: "phase-approval-withdrawal"
                });
            }
            await populateTreatment();
            if(typeof window.refreshThreePrototypeAfterPlanCommit === "function"){
                window.refreshThreePrototypeAfterPlanCommit();
            }
            if(typeof window.updateCurrentCaseInspector === "function"){
                window.updateCurrentCaseInspector();
            }
            const plannerStatus = document.getElementById("tp_planner_status");
            if(plannerStatus){
                plannerStatus.textContent = "Approval withdrawn. " +
                    (treatmentStarted ? "Day-N progress preservation selected." : "Day-0 restart selected.") +
                    " The revised plan requires approval again.";
            }
        };
    }

    const dayNControl = document.getElementById("activeDayNReplanCheckbox");
    if(dayNControl && dayNControl.dataset.r1496Bound !== "1"){
        dayNControl.dataset.r1496Bound = "1";
        dayNControl.addEventListener("change", async function(){
            await ensureCurrentCase();
            const stage = currentStage();
            if(!stage){ this.checked = false; return; }
            const wantsDayN = this.checked;
            if(wantsDayN){
                const start = stage.startDate ? parseLocalDate(stage.startDate) : null;
                const end = stage.endDate ? parseLocalDate(stage.endDate) : null;
                const today = parseLocalDate(formatDateInputValue(new Date()));
                const hasPrescription = Array.isArray(stage.prescription?.strut_array) && stage.prescription.strut_array.length > 1;
                const inWindow = !!(start && today && today >= start && (!end || today <= end));
                const hasWithdrawalAuthority = stage.status === "approved" || !!stage.approvalWithdrawal || !!stage.approvedAt;
                if(!hasPrescription || !inWindow || !hasWithdrawalAuthority){
                    this.checked = false;
                    alert("Day-N progress preservation is unavailable. It requires a previously approved phase, a complete saved prescription, and a current treatment window. Leave this unchecked for Day-0 planning.");
                    return;
                }
            }
            if(stage.status !== "approved"){
                if(!stage.approvalWithdrawal) stage.approvalWithdrawal = {};
                stage.approvalWithdrawal.replanMode = wantsDayN ? "dayN" : "day0";
                await syncCurrentCase();
                if(typeof window.CaseChangeCoordinator?.emit === "function") window.CaseChangeCoordinator.emit({domain:"case",operation:"update",source:"treatment",reason:"phase-replan-mode-change"});
            }
        });
    }
}

function showPlanningWorkspace(id){

    // R1172.0: pause playback when leaving the Three.js tab, but keep the
    // iframe mounted so its day, camera and display settings remain intact.
    if(currentPlanningWorkspace === "threePrototypeWorkspace" && id !== "threePrototypeWorkspace"){
        const viewerFrame = document.getElementById("threePrototypeFrame");
        if(viewerFrame && viewerFrame.contentWindow && viewerFrame.dataset.viewerLoaded === "true"){
            viewerFrame.contentWindow.postMessage(
                { type: "threePrototypePause" },
                window.location.origin
            );
        }
    }

    if(id === "treatmentSimWorkspace") id = "strutAdjustmentWorkspace";
    currentPlanningWorkspace = id;

    const workspaces = [
        "strutAdjustmentWorkspace",
        "strutSwapCalendarWorkspace",
        "threePrototypeWorkspace"
    ];

    const tabs = {
        strutAdjustmentWorkspace:
            "strutAdjustmentTab",

        strutSwapCalendarWorkspace:
            "strutSwapCalendarTab",

        threePrototypeWorkspace:
            "threePrototypeTab"
    };

    for(const workspace of workspaces){

        const area =
            document.getElementById(workspace);

        if(area){

            area.style.display =
                workspace === id
                ? "block"
                : "none";

        }

        const button =
            document.getElementById(
                tabs[workspace]
            );

        if(button){

            button.classList.toggle(
                "selectedTab",
                workspace === id
            );
        }
    }

    if(id === "threePrototypeWorkspace"){
        if(typeof loadThreePrototypeFromTreatment === "function"){
            loadThreePrototypeFromTreatment();
        }else{
            const status = document.getElementById("threePrototypeStatus");
            if(status){
                status.textContent = "Three.js handoff unavailable: shared.js did not expose loadThreePrototypeFromTreatment().";
            }
        }
    }
}



// Register only when running under the SPA host.
if (window.WorkspaceManager) {

    WorkspaceManager.register(
        "treatment",
        {
            initialize:
                initializeTreatmentWorkspace,

            enter:
                async function(firstVisit,state){
            
                    // IMPORTANT — TREATMENT DOM / SCROLL-PERSISTENCE RULE:
                    // Do NOT call populateTreatment() from enter(), including when
                    // returning after a case/workspace change. populateTreatment()
                    // rebuilds the Adjustment Plan DOM; that destroys the persistent
                    // planner scroll container and loses its selected scroll position.
                    // initializeTreatmentWorkspace() owns the initial population.
                    // On later entries, refresh CASE-derived fields and summaries
                    // below without rebuilding the Adjustment Plan.
                    // Keep this rule if adding new CASE refresh behaviour here.
                    const c =
                        await initializeTreatmentIfNeeded();
                    
                    showPlanningWorkspace(
            
                        (state?.selectedWorkspace === "treatmentSimWorkspace" ? "strutAdjustmentWorkspace" : state?.selectedWorkspace) ||
            
                        "strutAdjustmentWorkspace"
            
                    );

                    // Do not populate/rebuild the Treatment DOM here.
                    // See the persistence warning above. The lightweight CASE-derived
                    // UI refresh below is intentional and preserves the planner DOM.
            
                    const stage =
                        currentStage();

                    if(stage){
                        const approved = stage.status === "approved";
                        const approveButton = document.getElementById("approvePlanButton");
                        const removeButton = document.getElementById("removeApprovalButton");
                        const startDateControl = document.getElementById("tp_start_date");
                        const updateButton = document.getElementById("updateAdjustmentPlanButton");
                        const splitControl = document.getElementById("splitAdjustmentCheckbox");
                        const dayNControl = document.getElementById("activeDayNReplanCheckbox");
                        if(dayNControl){ dayNControl.checked = stage.approvalWithdrawal?.replanMode === "dayN"; dayNControl.disabled = !(approved || stage.approvalWithdrawal || stage.approvedAt); }
                        if(approveButton){ approveButton.style.display = approved ? "none" : ""; approveButton.disabled = approved; }
                        if(removeButton){ removeButton.style.display = approved ? "" : "none"; removeButton.disabled = !approved; }
                        if(startDateControl) startDateControl.disabled = approved;
                        if(updateButton){ updateButton.disabled = approved; updateButton.title = approved ? "Remove Approval before replanning." : ""; }
                        if(splitControl) splitControl.disabled = approved;
                    }
            
                    if(!stage){
            
                        return;
            
                    }
            
            
                    renderCurrentPhase();
            
            
                    populateTargetSummary(
                        "phase_target_summary",
                        stage.target
                    );
setText(
                        "tp_phase_name",
                        stage.name
                    );
            
            
                    const startDateInput =
                        document.getElementById(
                            "tp_start_date"
                        );
                    
                    if(startDateInput){
                    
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
  
                    const plannerMode =
                        c?.metadata?.planner ||
                        "normal";

                    const plannerRadio =
                        document.querySelector(
                            `input[name="planner_mode"][value="${plannerMode}"]`
                        );

                    if(plannerRadio){

                        plannerRadio.checked =
                            true;

                    }  
  
            
                },
            
            leave:
                async function(){
            
                    return{
                    
                        selectedWorkspace:
                    
                            currentPlanningWorkspace,
                    
                    
                    };
            
                }
        }
    );

}
// Temporary compatibility while MPA still exists.
if (window.location.pathname !== "/app") {
    window.onload = initializeTreatmentWorkspace;
}


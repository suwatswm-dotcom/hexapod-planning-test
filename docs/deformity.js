function initializeDeformityWorkspace(){

    populateDeformity();
    initializeWorkflowButtons();
// detect .onchange, .onblur and commit change
    bindWorkspaceInputs(commitDeformity, "workspace_deformity");

    const deformityRoot = document.getElementById("workspace_deformity") ||
        document.getElementById("workspace") || document;
    const lateralityInputs = deformityRoot.querySelectorAll(
        'input[name="treated_tibia_laterality"]'
    );
    lateralityInputs.forEach(input => {
        input.onchange = commitTreatmentLaterality;
    });

    document.getElementById(
        "loc_enabled"
    ).onchange = async function(){
    
        document.getElementById(
            "locSection"
        ).style.display =
            this.checked
            ? "block"
            : "none";
    
        await commitDeformity();
    
    };    

}

async function commitTreatmentLaterality(){
    if(typeof window.requireNoApprovedPhasesForEdit === "function" &&
        !window.requireNoApprovedPhasesForEdit("change treated-tibia laterality")){
        populateDeformity();
        return false;
    }
    const deformityRoot = document.getElementById("workspace_deformity") ||
        document.getElementById("workspace") || document;
    const selected = deformityRoot.querySelector(
        'input[name="treated_tibia_laterality"]:checked'
    )?.value;
    if(selected !== "left" && selected !== "right") return;
    if(!window.currentCase || typeof window.currentCase !== "object") return;
    window.currentCase.laterality = selected;
    await syncCurrentCase();
    const commitResult = emitCommittedCaseChange("laterality", "treated-tibia-laterality-commit");

    // R1258: request a side-specific rebuild in the already-mounted viewer.
    // This message is separate from SimulationFrameV1 and does not rewrite
    // planner/FK results, daily strut lengths, or mechanical poses.
    const viewer = document.getElementById("threePrototypeFrame");
    const caseId = window.currentCase?.metadata?.case_id ??
        window.currentCase?.metadata?.case_uuid ?? null;
    const requestId = (Number(window.__R1258_ANATOMY_REQUEST_SEQUENCE__) || 0) + 1;
    window.__R1258_ANATOMY_REQUEST_SEQUENCE__ = requestId;
    const message = {
        type: "anatomyLateralityChanged",
        laterality: selected,
        caseId,
        requestId,
        commitAccepted: commitResult?.accepted === true,
        build: "R1172.9.1258"
    };

    let viewerNotified = false;
    try{
        if(viewer?.contentWindow && viewer.dataset.viewerLoaded === "true"){
            window.__R1258_PENDING_ANATOMY_UPDATE__ = { requestId, laterality: selected, caseId };
            viewer.contentWindow.postMessage(message, window.location.origin);
            viewerNotified = true;
        }
    }catch(error){
        if(window.__R1258_PENDING_ANATOMY_UPDATE__?.requestId === requestId){
            window.__R1258_PENDING_ANATOMY_UPDATE__ = null;
        }
        console.warn("R1258 anatomy side notification failed", error);
    }

    const status = document.getElementById("treatedAnatomyStatus");
    if(status){
        status.textContent = `Saved treated anatomy: ${selected === "left" ? "Left tibia" : "Right tibia"}. ` +
            (viewerNotified
                ? "Viewer update requested; waiting for anatomical rebuild confirmation."
                : "Viewer not currently mounted; it will use the saved CASE side when opened.");
    }
}

// R1258: only report a successful viewer update after the iframe confirms
// that its side-specific geometry and registration rebuild completed.
if(!window.__R1258_ANATOMY_ACK_LISTENER__){
    window.__R1258_ANATOMY_ACK_LISTENER__ = true;
    window.addEventListener("message", function(event){
        if(event.origin !== window.location.origin || !event.data ||
            event.data.type !== "anatomyLateralityChangedAck") return;
        const pending = window.__R1258_PENDING_ANATOMY_UPDATE__;
        if(!pending || Number(event.data.requestId) !== pending.requestId ||
            event.data.laterality !== pending.laterality ||
            event.data.registrationUpdated !== true) return;
        const status = document.getElementById("treatedAnatomyStatus");
        if(status){
            status.textContent = `Saved treated anatomy: ${pending.laterality === "left" ? "Left tibia" : "Right tibia"}. ` +
                `Viewer updated and registered ${pending.laterality === "left" ? "LEFT" : "RIGHT"} anatomy.`;
        }
        window.__R1258_PENDING_ANATOMY_UPDATE__ = null;
    });
}


// Register only when running under the SPA host.
if (window.WorkspaceManager) {

    WorkspaceManager.register(
        "deformity",
        {
            initialize:
                initializeDeformityWorkspace,

            enter:
                async function(){
                    populateDeformity();
                },
                
            leave:
                async function(){
                    return window.validateWorkspaceDirectionsBeforeLeave("deformity");
                }
        }
    );

}

// Temporary compatibility while MPA still exists.
if (window.location.pathname !== "/app") {
    window.onload = initializeDeformityWorkspace;
}





async function initializeFrameWorkspace(){
    await ensureCurrentCase();
    await populateFrame();
    initializeWorkflowButtons();

    for (const role of ["proximal", "distal"]) {
        const typeControl = document.getElementById(role + "_ring_type");
        if (typeControl && !typeControl.dataset.h531Bound) {
            typeControl.dataset.h531Bound = "1";
            typeControl.addEventListener("change", () => {
                updateFrameMountAvailability(role, typeControl.value);
                const note = document.getElementById(role + "_mount_note");
                if (note) note.textContent = typeControl.value === "FIVE_EIGHTHS"
                    ? "5/8 ring: Tab mounting only in the current provisional catalog definition."
                    : "Tab is the default. Ring mounting is available for the Full ring.";
            });
        }
    }

    for (let i = 1; i <= 6; i++) {
        const type = document.getElementById("strut_type_" + i);
        const length = document.getElementById("strut" + i);
        if (type && !type.dataset.h532Bound) {
            type.dataset.h532Bound = "1";
            type.addEventListener("change", () => updateFrameStrutIndicator(i));
        }
        if (length && !length.dataset.h532Bound) {
            length.dataset.h532Bound = "1";
            length.addEventListener("input", () => updateFrameStrutIndicator(i));
        }
    }

    for (let i = 1; i <= 6; i++) {
        const type = document.getElementById("strut_type_" + i);
        if (type && !type.dataset.h5536VisualBound) {
            type.dataset.h5536VisualBound = "1";
            type.addEventListener("change", () => { type.dataset.visualAssetPending = "1"; });
        }
    }

    const referenceSelector = document.getElementById("master_tab_ring_role");
    if (referenceSelector && !referenceSelector.dataset.r1461Bound) {
        referenceSelector.dataset.r1461Bound = "1";
        referenceSelector.addEventListener("change", async () => {
            try {
                await changeFrameReferenceRole(referenceSelector.value);
                refreshFrameMountAvailability();
            } catch (error) {
                alert(error.message);
                await populateFrame();
            }
        });
    }

    bindWorkspaceInputs(commitFrame, "workspace_frame");
    // The role selector has its own ordered save/switch/restore transaction.
    // Do not also invoke commitFrame through the generic onchange property.
    if (referenceSelector) referenceSelector.onchange = null;

    // R1265: only request a preview after a committed edit. Never solve on each keystroke.
    const previewFrame = document.getElementById("frameInspectionViewer");
    let refreshTimer = null;
    const refreshPreview = () => {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
            try { previewFrame?.contentWindow?.refreshFramePreview?.(); }
            catch (error) { console.warn("Frame preview refresh unavailable:", error); }
        }, 250);
    };
    const frontButton = document.getElementById("framePreviewFront");
    const refreshButton = document.getElementById("framePreviewRefresh");
    if (frontButton && !frontButton.dataset.r1265Bound) {
        frontButton.dataset.r1265Bound = "1";
        frontButton.addEventListener("click", () => previewFrame?.contentWindow?.resetFramePreview?.());
    }
    if (refreshButton && !refreshButton.dataset.r1265Bound) {
        refreshButton.dataset.r1265Bound = "1";
        refreshButton.addEventListener("click", refreshPreview);
    }
    // The child viewer performs its own single initial refresh after module initialization.
    // Do not also refresh from iframe load; that caused duplicate synchronous FK solves.
    document.querySelectorAll(".frameConfigPanel select, .frameStrutPanel select, .frameStrutPanel input").forEach(control => {
        if (control.dataset.r1265PreviewBound) return;
        control.dataset.r1265PreviewBound = "1";
        control.addEventListener("change", refreshPreview);
        control.addEventListener("blur", refreshPreview);
    });
    if (!window.__R1265FramePreviewEventsBound) {
        window.__R1265FramePreviewEventsBound = true;
        window.addEventListener("case:committed", refreshPreview);
        window.addEventListener("hardware-identity-committed", refreshPreview);
    }
}

if (window.WorkspaceManager) {
    WorkspaceManager.register("frame", {
        initialize: initializeFrameWorkspace,
        enter: async function(){ await populateFrame(); },
        leave: async function(){}
    });
}
if (!window.WorkspaceManager) window.onload = initializeFrameWorkspace;

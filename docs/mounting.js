function initializeMountingWorkspace(){

    populateMounting();
    initializeWorkflowButtons();

    // detect .onchange, .onblur and commit change
    for(const [inputId,radioName] of [
        ["mount_ap_offset","mount_ap_offset_dir"], ["mount_ap_tilt","mount_ap_tilt_dir"],
        ["mount_lat_offset","mount_lat_offset_dir"], ["mount_lat_tilt","mount_lat_tilt_dir"],
        ["mount_axial_offset","mount_axial_offset_dir"], ["mount_master_rotation","mount_master_rotation_dir"]
    ]) r1489BindZeroDirectionInput(inputId,radioName);
    bindWorkspaceInputs(commitMounting, "workspace_mounting");

}

// Register only when running under the SPA host.
if (window.WorkspaceManager) {

    WorkspaceManager.register(
        "mounting",
        {
            initialize:
                initializeMountingWorkspace,

            enter:
                async function(){
                    populateMounting();
                },

            leave:
                async function(){
                    return window.validateWorkspaceDirectionsBeforeLeave("mounting");
                }
        }
    );

}

// Temporary compatibility while MPA still exists.
if (!window.WorkspaceManager) {
    window.onload = initializeMountingWorkspace;
}

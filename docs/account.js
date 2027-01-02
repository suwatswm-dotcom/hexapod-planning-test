/* R1515.14 — persistent mode-switch controls and patient header field & Cases workspace and live header identity. */
(function installAccountWorkspace(global) {
  'use strict';
  if (global.__R1515_11_ACCOUNT_WORKSPACE_REGISTERED) return;
  global.__R1515_11_ACCOUNT_WORKSPACE_REGISTERED = true;
  const el = id => document.getElementById(id);
  const status = message => { const n=el('accountMountStatus'); if(n)n.textContent=message; };

  function hideDeploymentCredentials() {
    // Deployment credentials are sourced from APP_CONFIG. Keep legacy controls
    // in the DOM for backward-compatible controller bindings, but never expose
    // them as surgeon-editable account fields.
    for (const id of ['supabaseProjectUrl','supabasePublishableKey']) {
      const input=el(id); if (!input) continue;
      input.hidden=true; input.disabled=true; input.style.setProperty('display','none','important');
      const label=document.querySelector('label[for="'+id+'"]'); if(label) { label.hidden=true; label.style.setProperty('display','none','important'); }
    }
  }

  async function headerIdentity() {
    const button=el('accountHeaderButton'), label=el('accountHeaderStatus');
    if (!button || !label) return;
    const mode=global.__APP_OPERATING_MODE || 'resolving';
    button.classList.remove('account-connected','account-standalone','account-signed-out');
    if (mode==='connected') {
      button.classList.add('account-connected');
      let email='';
      try {
        const user=await global.SupabaseCaseStorage?.getUser?.();
        email=user?.email || global.__SUPABASE_SESSION_USER_EMAIL || '';
      } catch (_) { email=global.__SUPABASE_SESSION_USER_EMAIL || ''; }
      label.textContent=(email ? email+' · ' : '')+'Connected';
    } else if (mode==='standalone') {
      button.classList.add('account-standalone');
      label.textContent='Standalone · Local browser storage';
    } else if (mode==='signed-out') {
      label.textContent='Not signed in';
    } else label.textContent='Checking account…';
  }

  function removeModeSwitchControls() {
    // The old checkboxes were only presentation toggles. Actual mode state is
    // authoritative now, so remove their labels and inputs from the UI.
    for (const id of ['r1143ShowStandalone','r1143ShowConnected']) {
      const input=el(id); if (!input) continue;
      const label=input.closest('label');
      if (label) label.remove(); else input.remove();
    }
    el('accountModeSwitchBar')?.remove();
  }

  function ensureStandaloneExitButton() {
    const card=el('r1141OperatingModeCard');
    const enter=el('r1141StandaloneButton');
    if (!card || !enter || el('r1515ExitStandaloneButton')) return;
    const button=document.createElement('button');
    button.type='button'; button.id='r1515ExitStandaloneButton';
    button.textContent='Exit Standalone Mode';
    button.className=enter.className || '';
    button.style.marginLeft='8px';
    enter.insertAdjacentElement('afterend',button);
    button.addEventListener('click',async()=>{
      if (global.__APP_MODE_TRANSITION_PENDING) return;
      button.disabled=true;
      global.__APP_MODE_TRANSITION_PENDING=true;
      try {
        // Leaving Standalone stops local recovery through the central mode
        // controller; it does not claim Connected until a session is verified.
        await global.setApplicationOperatingMode('signed-out',{source:'explicit-exit-standalone'});
        global.dispatchEvent(new CustomEvent('application-operating-mode-changed',{detail:{mode:'signed-out',source:'explicit-exit-standalone'}}));
      } catch(error) {
        const status=el('r1141ModeStatus');
        if(status) status.textContent='Could not exit Standalone Mode · '+(error?.message||error);
      } finally {
        global.__APP_MODE_TRANSITION_PENDING=false;
        reconcileModeVisibility();
        button.disabled=false;
      }
    });
  }

  function refreshShellPatientName() {
    const target=el('shellPatientName'); if(!target) return;
    const form=el('patient_name');
    const patient=global.currentCase?.patient || {};
    target.value=String(form?.value || patient.patient_name || patient.patientName || '').trim();
  }

  function installPatientHeaderBinding() {
    global.refreshShellPatientName=refreshShellPatientName;
    refreshShellPatientName();
    const form=el('patient_name');
    if(form && !form.dataset.shellPatientBound){
      form.dataset.shellPatientBound='1';
      form.addEventListener('input',refreshShellPatientName);
      form.addEventListener('change',refreshShellPatientName);
    }
    if(!global.__R1515_13_POPULATE_PATIENT_WRAPPED && typeof global.populatePatient==='function'){
      const original=global.populatePatient;
      global.populatePatient=async function(...args){
        const result=await original.apply(this,args);
        refreshShellPatientName();
        return result;
      };
      global.__R1515_13_POPULATE_PATIENT_WRAPPED=true;
    }
    global.addEventListener('application-operating-mode-changed',refreshShellPatientName);
  }

  function reconcileModeVisibility() {
    const mode=global.__APP_OPERATING_MODE || 'resolving';
    const cloud=el('supabaseCaseStorageCard');
    const standalone=el('r1141OperatingModeCard');
    const caseFile=el('r886CaseFileCard');
    // Case File is available only after a storage mode is actually active.
    // Signed out/resolving are entry states, not storage modes.
    const caseFileVisible=(mode==='connected' || mode==='standalone');
    if (caseFile) {
      caseFile.hidden=!caseFileVisible;
      caseFile.style.setProperty('display',caseFileVisible?'':'none','important');
    }
    // One connected-account toggle: reflect the active mode, but never
    // overwrite the in-progress label while sign-in/sign-out is pending.
    const authToggle=el('supabaseSignInButton');
    if (authToggle && !authToggle.disabled && !global.__APP_MODE_TRANSITION_PENDING) {
      authToggle.textContent=(mode==='connected')?'Sign out':'Sign in';
    }
    // Signed out: show both entry paths. Connected: cloud only. Standalone:
    // local only. Never expose cloud data unless an authenticated session is
    // actually in Connected mode.
    const cloudVisible=(mode==='signed-out' || mode==='connected' || mode==='resolving');
    const standaloneVisible=(mode==='signed-out' || mode==='standalone' || mode==='resolving');
    if (cloud) { cloud.hidden=!cloudVisible; cloud.style.setProperty('display',cloudVisible?'':'none','important'); }
    if (standalone) { standalone.hidden=!standaloneVisible; standalone.style.setProperty('display',standaloneVisible?'':'none','important'); }
    const cloudDataVisible=(mode==='connected');
    for (const id of ['supabaseCaseListHeader','supabaseCaseListPanel','supabaseCaseListHelp','supabaseCaseSelect','supabaseCreateCaseButton','supabaseSaveRevisionButton','supabaseOpenCaseButton','supabaseRevisionHistoryHeader','supabaseRevisionHistoryControls','supabaseRevisionSelect','supabaseRefreshRevisionHistoryButton','supabaseOpenRevisionButton','supabaseDeleteCasePanel']) {
      const node=el(id);
      if (node) {
        node.hidden=!cloudDataVisible;
        // Several cloud headings/control rows have inline display:flex.
        // The hidden attribute alone can be overridden by that author style.
        if (cloudDataVisible) node.style.removeProperty('display');
        else node.style.setProperty('display','none','important');
      }
    }
    const enter=el('r1141StandaloneButton');
    const exit=el('r1515ExitStandaloneButton');
    if(enter) enter.hidden=(mode==='standalone' || mode==='connected');
    if(exit) exit.hidden=(mode!=='standalone');
    headerIdentity();
  }

  async function initialize() {
    const mount=el('accountCloudControlsMount');
    if(!mount) throw new Error('Account controls mount is missing.');
    let card=el('supabaseCaseStorageCard');
    if(!card && global.WorkspaceManager?.ensureInitialized) {
      await global.WorkspaceManager.ensureInitialized('patient');
      card=el('supabaseCaseStorageCard');
    }
    if(!card) throw new Error('Existing Patient cloud-control card was not found.');
    if(card.parentElement!==mount) mount.appendChild(card);
    for (const id of ['r1141OperatingModeCard','r886CaseFileCard']) {
      const node=el(id);
      if(!node) throw new Error('Required account control node is missing: #'+id);
      if(node.parentElement!==mount) mount.appendChild(node);
    }
    removeModeSwitchControls();
    ensureStandaloneExitButton();
    installPatientHeaderBinding();
    hideDeploymentCredentials();
    // Place the verbose startup/WIP recovery message immediately below the
    // sign-in/sign-out/refresh row, not after cloud case and revision controls.
    const cloud=el('supabaseCaseStorageCard');
    const signIn=el('supabaseSignInButton');
    const restoreStatus=el('supabaseCaseStorageStatus');
    if (cloud && signIn && restoreStatus) {
      const buttonRow=signIn.parentElement;
      if (buttonRow && buttonRow.parentElement===cloud) buttonRow.insertAdjacentElement('afterend',restoreStatus);
    }
    reconcileModeVisibility();
    refreshShellPatientName();
    global.addEventListener('application-operating-mode-changed',reconcileModeVisibility);
    // Auth state can settle after the workspace itself is initialized.
    Promise.resolve(global.__SUPABASE_SESSION_READY).finally(reconcileModeVisibility);
    status('Account controls ready · Only controls for the active storage mode are shown.');
    global.__R1515_11_ACCOUNT_CONTROLS_MOVED=['supabaseCaseStorageCard','r1141OperatingModeCard','r886CaseFileCard'];
  }
  global.initializeAccountWorkspace=initialize;
  if(global.WorkspaceManager) global.WorkspaceManager.register('account',{initialize});
  global.addEventListener('application-operating-mode-changed',reconcileModeVisibility);
  global.addEventListener('load',reconcileModeVisibility,{once:true});
})(window);

/* H5.2.2 read-only hardware diagnostic. Never mutates CASE or calls the production provider. */
(function(root){
  'use strict';
  const STRUT_IDS=['S1','S2','S3','S4','S5','S6'];
  const TOL=1e-7;
  function compare(){
    const checks=[];
    const required=['HardwareCatalogR2','HardwareConfiguration','HardwareGeometryResolver'];
    for(const name of required) if(!root[name]) throw new Error('Missing shadow dependency: '+name);
    if(typeof root.buildSimulationAttachmentPointsLegacy!=='function') throw new Error('Preserved legacy attachment builder is unavailable.');
    const cfg=root.HardwareConfiguration.fromDefault('project.hexapod.measured-standard','2.0.3');
    const resolved=root.HardwareGeometryResolver.resolve(cfg,{throwOnInvalid:true});
    // Compare pure resolver output with the preserved legacy formula. Do NOT
    // call buildSimulationAttachmentPoints() or provider.getDiagnostics(): both
    // enter the production provider, which persists identity into currentCase.
    const production=resolved.solverInterface;
    const legacy=root.buildSimulationAttachmentPointsLegacy(113.5,root.DEFAULT_SIMULATION_HARDWARE);
    let maxAbs=0, mismatchCount=0;
    for(let i=0;i<6;i++) for(let axis=0;axis<3;axis++){
      const pErr=Math.abs(production.ptsPAbs[i][axis]-legacy.ptsPAbs[i][axis]);
      const dErr=Math.abs(production.ptsDLocal[i][axis]-legacy.ptsDLocal[i][axis]);
      maxAbs=Math.max(maxAbs,pErr,dErr);
      if(pErr>TOL||dErr>TOL) mismatchCount++;
    }
    checks.push({name:'catalog resolver output vs preserved legacy S1-S6 endpoints',pass:mismatchCount===0,maxAbsErrorMm:maxAbs,toleranceMm:TOL,mismatchCount});
    checks.push({name:'resolver validity',pass:resolved.validation.valid,errors:resolved.validation.errors});
    const result={
      build:'H5.2.2-READ-ONLY-DIAGNOSTIC',mode:'read-only-resolver-vs-legacy',timestamp:new Date().toISOString(),
      productionGeometryAuthority:'buildSimulationAttachmentPoints() → HardwareGeometryProvider → HardwareGeometryResolver for supported profile',
      legacyRegressionAuthority:'buildSimulationAttachmentPointsLegacy() — retained for comparison/fallback',
      hardwareRef:resolved.hardwareRef,masterTabRingRole:resolved.masterTabRingRole,
      strutIds:STRUT_IDS,provider:{mode:'catalog-resolver-direct-read-only',hardwareRef:resolved.hardwareRef,resolverVersion:resolved.resolverVersion,reason:null,error:null,warnings:resolved.validation.warnings||[]},checks,pass:checks.every(x=>x.pass),
      maxAbsEndpointErrorMm:maxAbs,
      stabilityPolicy:{source:'MAXFRAME manual section 9.1 supplied by project owner',
        rule:'For 90 mm and 120 mm rings/footplates, no more than 2 non-default mounting points per ring/footplate.',
        applicability:'Not applied to this 180 mm inner-opening project ring; selector diameter basis remains provisional.',
        projectClassification:'Owner-confirmed pattern: tab default, tab non-default, ring non-default, ring default.',limitation:'90/120 mm cap is not applied to the 180 mm project ring.'}
    };
    return result;
  }
  function mountPanel(result){
    // H5.3.1: diagnostics remain callable from Developer Diagnostics, but no floating
    // overlay is mounted on the Frame page.
    if(!root.document) return;
    let panel=document.getElementById('hardware-shadow-panel');
    if(!panel){ panel=document.createElement('section'); panel.id='hardware-shadow-panel'; }
    panel.hidden=true; panel.style.display='none';
    panel.replaceChildren();
    const heading=document.createElement('div'); heading.textContent='H5.2.2 READ-ONLY HARDWARE DIAGNOSTIC · '+(result.pass?'PASS':'FAIL'); heading.style.cssText='font-weight:700;margin-bottom:8px;color:'+(result.pass?'#86efac':'#fca5a5');
    const pre=document.createElement('pre'); pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;margin:0'; pre.textContent=JSON.stringify(result,null,2);
    const button=document.createElement('button'); button.textContent='Copy shadow diagnostics'; button.style.cssText='margin-top:8px;padding:6px 10px';
    button.addEventListener('click',()=>{const s=JSON.stringify(result,null,2); if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(s); else {const t=document.createElement('textarea');t.value=s;panel.appendChild(t);t.select();document.execCommand('copy');t.remove();}});
    panel.append(heading,pre,button); panel.remove();
  }
  let activeRun=null;
  async function run(){
    if(activeRun) return activeRun;
    activeRun=(async function(){
      try{
        // This diagnostic is deliberately independent of CASE bootstrap and
        // CASE sync events. It performs no writes and is safe during import.
        const result=compare();
        result.build='H5.2.2-READ-ONLY-DIAGNOSTIC';
        root.HardwareShadowDiagnostics=result; mountPanel(result); return result;
      }catch(error){
        const result={build:'H5.2.2-READ-ONLY-DIAGNOSTIC',mode:'read-only-diagnostic-error',pass:false,error:String(error&&error.stack||error)};
        root.HardwareShadowDiagnostics=result; mountPanel(result); return result;
      }finally{ activeRun=null; }
    })();
    return activeRun;
  }
  root.HardwareShadow={compare,run};
  if(typeof document!=='undefined'){
    const schedule=()=>{ run(); };
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',schedule,{once:true}); else Promise.resolve().then(schedule);
    // No CASE lifecycle listeners: the read-only comparison does not depend on
    // active CASE state and must never run inside an import/commit transaction.
  }
  if(typeof module!=='undefined'&&module.exports) module.exports={compare};
})(typeof window!=='undefined'?window:globalThis);

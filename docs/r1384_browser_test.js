/* R1384 — isolated browser Normal Planner + SimulationFrameV1 handoff test.
 * Engineering validation only. The active saved CASE is never modified.
 */
(function(root){
  'use strict';
  const IDS=['S1','S2','S3','S4','S5','S6'];
  const DAY0=[186,154,187,137,187,184];
  const EXPECTED_PROX=[
    'PROXIMAL_RING_HOLE_32','PROXIMAL_RING_HOLE_18','PROXIMAL_RING_HOLE_16',
    'PROXIMAL_RING_HOLE_02','PROXIMAL_RING_HOLE_48','PROXIMAL_RING_HOLE_34'
  ];
  const EXPECTED_DIST=[
    'DISTAL_TAB_MASTER_ANTERIOR_HOLE_5','DISTAL_TAB_MASTER_ANTERIOR_HOLE_3',
    'DISTAL_TAB_STANDARD_RIGHT_HOLE_3','DISTAL_TAB_STANDARD_RIGHT_HOLE_1',
    'DISTAL_TAB_STANDARD_LEFT_HOLE_3','DISTAL_TAB_STANDARD_LEFT_HOLE_1'
  ];
  const clone=v=>structuredClone(v);
  const panel=()=>root.document&&root.document.getElementById('r1384-browser-status');
  function render(s){const el=panel();if(el)el.textContent=s;}
  function assert(ok,message){if(!ok)throw new Error(message);}
  function finiteRows(rows){return Array.isArray(rows)&&rows.length>0&&rows.every(r=>Array.isArray(r)&&r.length===6&&r.every(v=>Number.isFinite(Number(v))));}
  function summarizeRange(rows,struts){
    const byStrut=[];
    let total=0;
    IDS.forEach((id,i)=>{
      const spec=struts[id];
      const vals=rows.map(r=>Number(r[i]));
      const min=Math.min(...vals),max=Math.max(...vals);
      const hits=[];
      rows.forEach((r,day)=>{
        const value=Number(r[i]);
        if(value<Number(spec.minLengthMm)-1e-7||value>Number(spec.maxLengthMm)+1e-7){
          hits.push({day,lengthMm:value,belowMin:value<Number(spec.minLengthMm),aboveMax:value>Number(spec.maxLengthMm)});
        }
      });
      total+=hits.length;
      byStrut.push({strut:id,minScheduleMm:min,maxScheduleMm:max,componentMinMm:Number(spec.minLengthMm),componentMaxMm:Number(spec.maxLengthMm),warningCount:hits.length,firstWarningDay:hits.length?hits[0].day:null,firstWarningLengthMm:hits.length?hits[0].lengthMm:null,warningDays:hits.map(x=>x.day)});
    });
    return {totalWarnings:total,byStrut};
  }
  async function run(){
    const savedCase=root.currentCase||null;
    const savedSnapshot=savedCase?JSON.stringify(savedCase):null;
    assert(root.__R1384_CASE_FIXTURE__,'R1384 fixture script did not load.');
    assert(root.HardwareConfiguration&&root.HardwareGeometryProvider,'Hardware configuration/resolver APIs are unavailable.');
    assert(root.HexapodReferenceGeometryAdapter&&root.HexapodCasePhaseExecutor&&root.HexapodCaseRecovery,'Reference adapter/planner/recovery APIs are unavailable.');
    assert(root.buildContinuousSimulationGeometry&&root.buildSimulationFrameContractV1,'Existing SimulationFrameV1 geometry functions are unavailable.');
    const defaultHardware=DEFAULT_SIMULATION_HARDWARE;
    assert(defaultHardware,'DEFAULT_SIMULATION_HARDWARE is unavailable.');

    const c=clone(root.__R1384_CASE_FIXTURE__);
    c.laterality='right';
    c.metadata={...(c.metadata||{}),case_id:'R1384-RING-TAB-DISTAL-ISOLATED',case_name:'R1384 RING/TAB DISTAL test',planner:'normal',testMode:'R1384_RING_TAB_DISTAL'};
    c.mounting={...(c.mounting||{}),reference_role:'DISTAL'};
    const hc=c.frame.hardwareConfiguration;
    // R1384 fix: geometry_provider.caseConfig() requires frame.hardwareRef
    // alongside frame.hardwareConfiguration. Without it, the provider falls
    // back to DEFAULT_SIMULATION_HARDWARE and silently resolves PROXIMAL/TAB/TAB.
    assert(hc.hardwareRef&&hc.hardwareRef.hardwareId&&hc.hardwareRef.revision,
      'Fixture hardwareConfiguration is missing its hardwareRef.');
    c.frame.hardwareRef=clone(hc.hardwareRef);
    hc.masterTabRingRole='DISTAL';
    hc.rings.proximal.mountLocation='RING';
    delete hc.rings.proximal.tabLayoutId;
    hc.rings.distal.mountLocation='TAB';
    hc.rings.distal.tabLayoutId='MASTER_PLUS_TWO_STANDARD';
    delete hc.strutAttachments; // resolve catalog defaults for this mixed mount combination
    IDS.forEach((id,i)=>{hc.struts[id].initialLengthMm=DAY0[i];hc.struts[id].type='MEDIUM';hc.struts[id].minLengthMm=126;hc.struts[id].maxLengthMm=193;});
    c.frame.initial_strut_lengths=DAY0.slice();

    const normalized=root.HardwareConfiguration.normalize(hc);
    assert(normalized&&normalized.validation&&normalized.validation.valid,
      'RING/TAB configuration normalization failed: '+JSON.stringify(normalized&&normalized.validation));
    const resolvedResult=root.HardwareGeometryProvider.getResolvedHardware({caseData:c,anchorRadius:113.5,hardware:defaultHardware});
    assert(resolvedResult&&resolvedResult.supported&&resolvedResult.resolvedHardware,
      'HardwareGeometryProvider rejected RING/TAB configuration: '+String(resolvedResult&&resolvedResult.reason||'no ResolvedHardware'));
    const resolved=resolvedResult.resolvedHardware;
    assert(resolved.configuration&&resolved.configuration.masterTabRingRole==='DISTAL',
      'Resolver did not receive DISTAL masterTabRingRole; got '+String(resolved.configuration&&resolved.configuration.masterTabRingRole));
    assert(resolved.configuration.rings.proximal.mountLocation==='RING' && resolved.configuration.rings.distal.mountLocation==='TAB',
      'Resolver did not receive proximal RING / distal TAB; got '+JSON.stringify(resolved.configuration.rings));
    assert(root.HexapodReferenceGeometryAdapter.adapterImplementationId==='R1384_RING_TAB_DISTAL_MASTER_TEST',
      'R1384 candidate adapter implementation marker is missing; active adapter is not the R1384 test adapter.');
    const adapter=root.HexapodReferenceGeometryAdapter.build(resolved,'DISTAL');
    assert(adapter.validation&&adapter.validation.valid,'DISTAL reference adapter validation failed: '+JSON.stringify(adapter.validation));
    assert(adapter.frameRotationDeg===60,'Candidate reference conversion was not +60 degrees.');
    assert(adapter.newToOld.join(',')==='0,1,2,3,4,5','Candidate must preserve physical S1-S6 identity order.');
    for(let i=0;i<6;i++){
      const item=resolved.struts[IDS[i]];
      assert(item&&item.proximal&&item.distal,'Resolved strut endpoints missing for '+IDS[i]);
      assert(item.proximal.featureId===EXPECTED_PROX[i],'Unexpected proximal feature for '+IDS[i]+': '+item.proximal.featureId);
      assert(item.distal.featureId===EXPECTED_DIST[i],'Unexpected distal feature for '+IDS[i]+': '+item.distal.featureId);
    }

    const stages=c.treatment&&Array.isArray(c.treatment.stages)?c.treatment.stages:[];
    assert(stages.length>0,'Fixture has no treatment stage.');
    const stage=stages.find(s=>s.id===c.treatment.selected_stage_id)||stages[0];
    assert(stage&&stage.target,'Fixture treatment stage has no target.');
    let capturedRecovery=null;
    const recoveryApi=root.HexapodCaseRecovery;
    const originalDerive=recoveryApi.deriveRecoveryContextFromCase;
    recoveryApi.deriveRecoveryContextFromCase=function(caseData,options){
      const context=originalDerive.call(this,caseData,options);
      if(caseData===c)capturedRecovery=context;
      return context;
    };
    let result;
    try{
      result=await root.HexapodCasePhaseExecutor.runTreatment(c,{
        phaseId:stage.id,resolvedHardware:resolved,
        fkMaxIterations:240,fkTolerance:1e-12,fkLengthTolerance:1e-10
      });
    }finally{recoveryApi.deriveRecoveryContextFromCase=originalDerive;}
    assert(capturedRecovery,'Planner did not expose the isolated recovery context.');
    assert(capturedRecovery.resolvedHardware===resolved,'Planner did not retain the exact resolver output.');
    const phase=(result.phase_results||[]).find(p=>p.phase_id===stage.id);
    assert(phase,'Normal Planner returned no result for the selected stage.');
    assert(String(phase.reference_role).toUpperCase()==='DISTAL','Planner result lost DISTAL reference role.');
    const rows=phase.strut_array;
    assert(finiteRows(rows),'Planner did not return finite six-strut daily rows.');

    let fkFailures=[];let maxFkResidual=0;
    rows.forEach((row,day)=>{
      const fk=recoveryApi.recoverWithContext(capturedRecovery,row,{initialPose:capturedRecovery.initialPose,maxIterations:240,tolerance:1e-12,lengthTolerance:1e-10});
      if(fk.status!=='ok')fkFailures.push({day,status:fk.status,reason:fk.fk&&fk.fk.reason||null});
      else{
        const residual=Number((fk.fk&&fk.fk.residualRms)??fk.residualRms);
        if(Number.isFinite(residual))maxFkResidual=Math.max(maxFkResidual,residual);
      }
    });
    assert(fkFailures.length===0,'Independent daily FK failed: '+JSON.stringify(fkFailures.slice(0,3)));

    // Component range excursions are deliberately warnings only. They never filter or truncate rows.
    const range=summarizeRange(rows,hc.struts);
    const params=root.HexapodCasePhaseExecutor.buildParametersFromCase(c);
    const repeat=v=>Array.from({length:rows.length},()=>v);
    const plan={
      mode:'r1384_isolated_ring_tab_distal_browser_test',reference_role:'DISTAL',
      strut_array:rows,daily_poses:phase.daily_poses,daily_ring_poses:phase.daily_ring_poses,
      clinical_metrics:Array.isArray(phase.clinical_metrics)?phase.clinical_metrics:repeat(null),
      clinical_directions:Array.isArray(phase.clinical_directions)?phase.clinical_directions:repeat(null),
      clinical_targets:Array.isArray(phase.clinical_targets)?phase.clinical_targets:repeat(null),
      phase_ids:repeat(stage.id),phase_indices:repeat(0),phase_names:repeat(stage.name||stage.id),
      row_dates:Array.isArray(phase.row_dates)?phase.row_dates:repeat(null),start_date:stage.startDate||null,
      days_needed:phase.days_needed,strut_ids:IDS.slice(),
      hardwareConfigurationFingerprint:resolved.configurationFingerprint,
      hardwareResolverVersion:resolved.resolverVersion,
      hardwareConfigurationFingerprints:[resolved.configurationFingerprint],
      hardwareResolverVersions:[resolved.resolverVersion],hardwarePlanTrackingStatus:'VERIFIED',viewer_phases:[stage]
    };
    const frames=root.buildContinuousSimulationGeometry(plan,params,defaultHardware,[stage],resolved,'DISTAL');
    assert(Array.isArray(frames)&&frames.length===rows.length,'Viewer geometry did not produce one frame per planner day: '+(frames&&frames.length)+'/'+rows.length);
    frames.forEach((frame,i)=>{
      assert(String(frame.referenceRole).toUpperCase()==='DISTAL','Viewer frame '+i+' lost DISTAL reference role.');
      assert(Array.isArray(frame.struts)&&frame.struts.length===6,'Viewer frame '+i+' does not contain six strut endpoint pairs.');
      assert(Array.isArray(frame.strutPermutationNewToOld)&&frame.strutPermutationNewToOld.join('|')===IDS.join('|'),'Viewer frame '+i+' changed physical S1-S6 identity.');
    });
    const provenance={hardwareConfigurationFingerprints:[resolved.configurationFingerprint],hardwareResolverVersions:[resolved.resolverVersion],hardwarePlanTrackingStatus:'VERIFIED'};
    const frameContract=root.buildSimulationFrameContractV1(frames,params,defaultHardware,[stage],resolved,c.laterality,provenance,'DISTAL');
    assert(frameContract&&frameContract.contract==='SimulationFrameV1'&&Array.isArray(frameContract.days)&&frameContract.days.length===rows.length,
      'SimulationFrameV1 contract is incomplete.');
    assert(frameContract.static.referenceRole==='DISTAL','SimulationFrameV1 lost DISTAL reference role.');
    assert(frameContract.static.strutPermutationNewToOld.join('|')===IDS.join('|'),'SimulationFrameV1 changed S1-S6 order.');

    const prepared={c,plan,frames,frameContract,resolvedHardware:resolved,stage,planner:{rowCount:rows.length,daysNeeded:phase.days_needed,phaseResult:phase,configurationFingerprint:resolved.configurationFingerprint}};
    root.localStorage.setItem('simulationFrameV1',JSON.stringify(frameContract));
    root.__CURRENT_SIMULATION_FRAME_V1__=frameContract;
    const handoff=root.publishThreePrototypeHandoff(prepared);
    root.__PENDING_THREE_PROTOTYPE_HANDOFF__=prepared;
    const savedUnchanged=root.currentCase===savedCase&&(!savedCase||JSON.stringify(savedCase)===savedSnapshot);
    assert(savedUnchanged,'Active saved CASE changed during isolated browser test.');

    const summary={
      build:'R1384',status:'PASS_BROWSER_NORMAL_PLANNER_AND_VIEWER_HANDOFF',
      configuration:{referenceRole:'DISTAL',masterTabRingRole:'DISTAL',proximalMount:'RING',distalMount:'TAB',resolverClocking:resolved.assembly,referenceRotationDeg:adapter.frameRotationDeg,physicalStrutOrder:IDS.slice()},
      resolvedFeatures:{proximal:EXPECTED_PROX,distal:EXPECTED_DIST},
      planner:{complete:phase.complete===true,status:phase.status,clinicalTargetReached:phase.clinical_target_reached===true,terminationReason:phase.termination_reason,rowCount:rows.length,daysNeeded:phase.days_needed,plannerFkCalls:phase._r1168_diagnostics&&phase._r1168_diagnostics.fkCalls||null,plannerFailedFkCalls:phase._r1168_diagnostics&&phase._r1168_diagnostics.failedFkCalls||null},
      independentDailyFk:{rowsChecked:rows.length,failures:fkFailures.length,maxResidualRmsMm:maxFkResidual},
      strutRangeWarnings:range,
      viewer:{frameCount:frames.length,contract:frameContract.contract,dayCount:frameContract.days.length,referenceRole:frameContract.static.referenceRole,physicalStrutOrder:frameContract.static.strutPermutationNewToOld,handoffPublished:!!handoff,pendingUntilTreatmentViewerOpens:true},
      savedCaseUnchanged:savedUnchanged,resolverWarnings:resolved.validation&&resolved.validation.warnings||[]
    };
    root.__R1384_RESULT__=summary;
    render('R1384 BROWSER TEST — PASS\n'+
      'Configuration: proximal RING / distal TAB / DISTAL master reference\n'+
      'Reference conversion: +'+adapter.frameRotationDeg+' degrees | physical order: '+IDS.join(', ')+'\n'+
      'Normal Planner: '+summary.planner.complete+' | target reached: '+summary.planner.clinicalTargetReached+'\n'+
      'Daily schedule: '+rows.length+' rows (Day 0–'+(rows.length-1)+')\n'+
      'Independent FK: '+rows.length+'/'+rows.length+' passed | max RMS '+maxFkResidual.toExponential(3)+' mm\n'+
      'Strut-range excursions: '+range.totalWarnings+' warnings (not blockers)\n'+
      range.byStrut.filter(x=>x.warningCount).map(x=>x.strut+': '+x.warningCount+' warning days; first Day '+x.firstWarningDay+'; max '+x.maxScheduleMm+' mm').join('\n')+'\n'+
      'Viewer: '+frames.length+'/'+rows.length+' frames | SimulationFrameV1: '+frameContract.days.length+' days\n'+
      'Saved CASE unchanged: '+savedUnchanged+'\n'+
      'HANDOFF READY — open Treatment → 3D Viewer to inspect animation.\n'+
      'Full result: window.__R1384_RESULT__');
    return summary;
  }
  root.HexapodR1384BrowserTest={run};
  if(root.document){
    root.addEventListener('DOMContentLoaded',()=>{
      const b=root.document.getElementById('r1384-run-browser-test');
      if(!b)return;
      b.addEventListener('click',async()=>{
        b.disabled=true;render('R1384 running resolver → Normal Planner → daily FK → viewer handoff…');
        try{await run();}catch(e){
          root.__R1384_RESULT__={build:'R1384',status:'FAIL',error:String(e&&e.stack||e)};
          render('R1384 BROWSER TEST FAILED\n'+String(e&&e.stack||e));
        }finally{b.disabled=false;}
      });
    });
  }
})(typeof window!=='undefined'?window:globalThis);

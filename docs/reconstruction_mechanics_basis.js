/* R1172.9.104 — compact, versioned reconstruction-derived mechanics basis. */
(function(root){
  'use strict';
  const SCHEMA='ReconstructionMechanicsBasis';
  const SCHEMA_VERSION='1.1.0';
  const LEGACY_SCHEMA_VERSIONS=['1.0.0'];
  const IDS=['S1','S2','S3','S4','S5','S6'];
  function fail(message){ throw new Error('R1172.9.104 mechanics basis: '+message); }
  function finiteVector(value,n,label){
    if(!Array.isArray(value)||value.length!==n||value.some(v=>!Number.isFinite(Number(v)))) fail(label+' must contain '+n+' finite values');
    return value.map(Number);
  }
  function stable(value){
    if(Array.isArray(value)) return value.map(stable);
    if(value&&typeof value==='object'){
      const out={};
      for(const key of Object.keys(value).sort()) if(value[key]!==undefined) out[key]=stable(value[key]);
      return out;
    }
    return value;
  }
  function stableJson(value){ return JSON.stringify(stable(value)); }
  function fingerprint(value){
    const s=stableJson(value); let h=0x811c9dc5;
    for(let i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,0x01000193); }
    return 'fnv1a32:'+('00000000'+(h>>>0).toString(16)).slice(-8);
  }
  function clonePose(pose,label){
    if(!pose||typeof pose!=='object') fail(label+' pose is missing');
    const R=pose.R;
    if(!Array.isArray(R)||R.length!==3||R.some(row=>!Array.isArray(row)||row.length!==3||row.some(v=>!Number.isFinite(Number(v))))) fail(label+'.R must be a finite 3x3 matrix');
    return {R:R.map(row=>row.map(Number)),t:finiteVector(pose.t,3,label+'.t'),poseSource:String(pose.poseSource||'')};
  }
  function point(entry,label){ return {point:{point:finiteVector(entry?.point?.point,3,label+'.point.point')}}; }
  function axis(entry,label){
    if(entry?.axis?.resolved!==true) fail(label+' orientation is unresolved');
    return {direction:finiteVector(entry.axis.direction,3,label+'.axis.direction'),resolved:true,status:String(entry.axis.status||'resolved')};
  }
  function manualAxialRotation(caseData,laterality){
    const field=caseData?.deformity?.bone_rotation;
    if(!field||!Number.isFinite(Number(field.value))||Number(field.value)<0) fail('manual CASE.deformity.bone_rotation value is required to resolve distal bone orientation');
    if(typeof root.getCaseClinicalPositiveDirection!=='function') fail('the current CASE laterality direction resolver is unavailable');
    const positiveDirection=root.getCaseClinicalPositiveDirection('bone_rotation',laterality);
    if(typeof positiveDirection!=='string'||!positiveDirection) fail('the current CASE bone-rotation positive direction is unresolved');
    const magnitude=Math.abs(Number(field.value));
    const direction=typeof field.direction==='string'?String(field.direction).toLowerCase():null;
    if(magnitude>0&&!['internal','external'].includes(direction)) fail('nonzero manual bone rotation direction must be internal or external');
    const signedDeg=magnitude===0?0:(direction===positiveDirection?magnitude:-magnitude);
    return {valueDeg:magnitude,direction,signedDeg,positiveDirection,laterality,source:'CASE.deformity.bone_rotation',manual:true,notInferred:true};
  }
  function orientationReference(){
    return {proximalAnteriorWorld:[0,1,0],source:'project-coordinate-system:+Y-anterior',construction:'project +Y projected perpendicular to PFCL axis'};
  }
  function getLaterality(caseData,result){
    const a=String(result?.diagnostics?.clinicalConversion?.laterality||'').toLowerCase();
    const b=String(caseData?.laterality??caseData?.patient?.laterality??caseData?.metadata?.laterality??'').toLowerCase();
    if(!['right','left'].includes(a)) fail('reconstruction laterality must be right or left');
    if(b&&b!==a) fail('reconstruction laterality does not match current CASE');
    return a;
  }
  function create({reconstructionResult,caseData,initialStrutLengths,resolvedHardware,createdAt}={}){
    const r=reconstructionResult;
    if(!r||r.valid!==true||r.diagnostics?.clinicalStatus!=='reconstructed') fail('a valid, clinically complete sparse reconstruction is required');
    if(r.schema!=='XraySparseObservationInput') fail('only the production sparse observation result is supported');
    const laterality=getLaterality(caseData,r);
    const axialRotation=manualAxialRotation(caseData,laterality);
    const anteriorReference=orientationReference();
    const lengths=finiteVector(initialStrutLengths,6,'Day-0 S1-S6 measurements');
    if(lengths.some(v=>v<=0)) fail('Day-0 measurements must be positive');
    const diag=r.diagnostics?.physicalStrutLengthConstraints;
    if(!Array.isArray(diag)||diag.length!==6) fail('the reconstruction must report exactly six fitted physical length constraints');
    const diagById=new Map(diag.map(x=>[x.strutId,x]));
    const measurements=IDS.map((id,i)=>{
      const d=diagById.get(id);
      if(!d||!Number.isFinite(Number(d.measuredLengthMm))) fail('reconstruction diagnostics are missing '+id);
      if(Math.abs(Number(d.measuredLengthMm)-lengths[i])>1e-8) fail(id+' reconstruction measurement does not match the current CASE');
      const uncertainty=Number(d.uncertaintyMm);
      if(!Number.isFinite(uncertainty)||uncertainty<=0) fail(id+' measurement uncertainty is invalid');
      return {strutId:id,measuredLengthMm:lengths[i],uncertaintyMm:uncertainty};
    });
    const frame=r.frame, anatomy=r.anatomy;
    if(!frame?.proximal?.pose||!frame?.distal?.pose||!anatomy) fail('reconstructed ring poses and anatomy are required');
    const hardwareConfiguration=caseData?.frame?.hardwareConfiguration;
    if(!hardwareConfiguration||typeof hardwareConfiguration!=='object') fail('CASE.frame.hardwareConfiguration is required');
    const hardwareFingerprint=fingerprint(hardwareConfiguration);
    const resolvedHardwareFingerprint=String(resolvedHardware?.configurationFingerprint||'');
    if(!resolvedHardwareFingerprint) fail('the production ResolvedHardware configuration fingerprint is required');
    if(resolvedHardware?.validation?.valid!==true) fail('the production ResolvedHardware snapshot must be valid');
    const measurementFingerprint=fingerprint(measurements);
    const basis={
      schema:SCHEMA,schemaVersion:SCHEMA_VERSION,status:'complete',
      createdAt:createdAt||new Date().toISOString(),
      coordinateSystem:{handedness:'left-handed',positiveAxes:{x:'patient-left',y:'anterior',z:'proximal'},lengthUnit:'mm'},
      laterality,
      ringPoses:{
        proximal:clonePose(frame.proximal.pose,'proximal ring'),
        distal:clonePose(frame.distal.pose,'distal ring')
      },
      anatomy:{
        PFCL:{axis:axis(anatomy.PFCL,'PFCL')},
        PRP:point(anatomy.PRP,'PRP'),
        DFCL:{axis:axis(anatomy.DFCL,'DFCL')},
        DRP:point(anatomy.DRP,'DRP')
      },
      orientation:{
        proximalAnterior:anteriorReference,
        distalAxialRotation:axialRotation,
        distalBoneOrientationConstruction:'minimal-axis-alignment(PFCL to DFCL) followed by signed manual axial rotation about distal +Z'
      },
      day0Measurements:{source:'CASE.frame.hardwareConfiguration.struts',unit:'mm',measurements},
      provenance:{
        reconstructionSchema:r.schema,
        reconstructionSchemaVersion:r.schemaVersion||null,
        reconstructionEngineVersion:r.version||null,
        reconstructionBuild:r.diagnostics?.reconstructionBuild||null,
        hardwareConfigurationSchemaVersion:hardwareConfiguration.schemaVersion||null,
        hardwareConfigurationFingerprint:hardwareFingerprint,
        resolvedHardwareConfigurationFingerprint:resolvedHardwareFingerprint,
        day0MeasurementFingerprint:measurementFingerprint,
        physicalLengthConstraintCount:diag.length,
        physicalLengthUncertaintyMm:measurements[0].uncertaintyMm,
        quality:{
          cameraRmsPx:Number.isFinite(r.diagnostics.cameraRmsPx)?r.diagnostics.cameraRmsPx:null,
          physicalStrutLengthResidualRmsMm:Number.isFinite(r.diagnostics.physicalStrutLengthResidualRmsMm)?r.diagnostics.physicalStrutLengthResidualRmsMm:null,
          physicalStrutLengthResidualMaxAbsMm:Number.isFinite(r.diagnostics.physicalStrutLengthResidualMaxAbsMm)?r.diagnostics.physicalStrutLengthResidualMaxAbsMm:null,
          heldOutPhysicalStrutLengthRmsMm:Number.isFinite(r.diagnostics.crossValidationHeldOutPhysicalStrutLengthRmsMm)?r.diagnostics.crossValidationHeldOutPhysicalStrutLengthRmsMm:null
        },
        manualAxialRotation:{source:'CASE.deformity.bone_rotation',required:true,notInferred:true,signedValueDeg:axialRotation.signedDeg,clinicalValueDeg:axialRotation.valueDeg,clinicalDirection:axialRotation.direction,positiveDirection:axialRotation.positiveDirection,laterality}
      }
    };
    basis.provenance.basisFingerprint=fingerprint({
      schema:basis.schema,schemaVersion:basis.schemaVersion,laterality:basis.laterality,
      ringPoses:basis.ringPoses,anatomy:basis.anatomy,orientation:basis.orientation,
      hardwareConfigurationFingerprint:hardwareFingerprint,
      resolvedHardwareConfigurationFingerprint:resolvedHardwareFingerprint,
      day0MeasurementFingerprint:measurementFingerprint,manualAxialRotation:axialRotation
    });
    return basis;
  }
  function validateAgainstCase(basis,caseData,initialStrutLengths){
    const issues=[];
    if(!basis||basis.schema!==SCHEMA||![SCHEMA_VERSION,...LEGACY_SCHEMA_VERSIONS].includes(basis.schemaVersion)||basis.status!=='complete') return {valid:false,issues:['mechanicsBasis schema/status is unsupported or incomplete']};
    const hardware=caseData?.frame?.hardwareConfiguration;
    if(!hardware||fingerprint(hardware)!==basis.provenance?.hardwareConfigurationFingerprint) issues.push('hardware-configuration-changed');
    let lengths;
    try{ lengths=finiteVector(initialStrutLengths,6,'Day-0 S1-S6 measurements'); }
    catch(e){ issues.push('day0-measurements-unavailable'); }
    if(lengths){
      const current=IDS.map((id,i)=>({strutId:id,measuredLengthMm:lengths[i],uncertaintyMm:basis.day0Measurements?.measurements?.[i]?.uncertaintyMm}));
      if(fingerprint(current)!==basis.provenance?.day0MeasurementFingerprint) issues.push('day0-measurements-changed');
    }
    const lat=String(caseData?.laterality??caseData?.patient?.laterality??caseData?.metadata?.laterality??basis.laterality).toLowerCase();
    if(lat!==basis.laterality) issues.push('laterality-changed');
    if(basis.schemaVersion===SCHEMA_VERSION){
      try{
        const current=manualAxialRotation(caseData,lat);
        if(fingerprint(current)!==fingerprint(basis.orientation?.distalAxialRotation)) issues.push('manual-axial-rotation-changed');
      }catch(e){ issues.push('manual-axial-rotation-unavailable'); }
    }
    return {valid:issues.length===0,issues};
  }
  root.ReconstructionMechanicsBasis={SCHEMA,SCHEMA_VERSION,create,validateAgainstCase,fingerprint};
  if(typeof module!=='undefined'&&module.exports) module.exports=root.ReconstructionMechanicsBasis;
})(typeof window!=='undefined'?window:globalThis);

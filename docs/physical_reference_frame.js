/* PhysicalReferenceFrameV1 — separate physical rendering transforms from solver anchors. */
(function(root){
  'use strict';
  const SCHEMA='PhysicalReferenceFrameV1';
  const SCHEMA_VERSION='1.0.0';
  function fail(message){throw new Error('PhysicalReferenceFrameV1: '+message);}
  function vec(v,n,label){if(!Array.isArray(v)||v.length!==n||v.some(x=>!Number.isFinite(Number(x))))fail(label+' must be a finite '+n+'-vector');return v.map(Number);}
  function dot(a,b){return a.reduce((s,v,i)=>s+v*b[i],0);}
  function norm(a){return Math.hypot(...a);}
  function scale(a,s){return a.map(v=>v*s);}
  function add(a,b){return a.map((v,i)=>v+b[i]);}
  function sub(a,b){return a.map((v,i)=>v-b[i]);}
  function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
  function unit(a,label){const n=norm(a);if(!Number.isFinite(n)||n<1e-10)fail(label+' is degenerate');return scale(a,1/n);}
  function tr(A){return A[0].map((_,j)=>A.map(r=>r[j]));}
  function mmul(A,B){return A.map(r=>B[0].map((_,j)=>r.reduce((s,v,k)=>s+v*B[k][j],0)));}
  function mvec(A,v){return A.map(r=>dot(r,v));}
  function mat4(R,t){return [[R[0][0],R[0][1],R[0][2],t[0]],[R[1][0],R[1][1],R[1][2],t[1]],[R[2][0],R[2][1],R[2][2],t[2]],[0,0,0,1]];}
  function pose4(p,label){if(!p||!Array.isArray(p.R)||p.R.length!==3)fail(label+' pose is missing');const R=p.R.map(r=>vec(r,3,label+'.R'));const t=vec(p.t,3,label+'.t');return mat4(R,t);}
  function rotZ(deg){const a=Number(deg)*Math.PI/180,c=Math.cos(a),s=Math.sin(a);return [[c,-s,0,0],[s,c,0,0],[0,0,1,0],[0,0,0,1]];}
  function invRigid(T){const R=T.slice(0,3).map(r=>r.slice(0,3)),Rt=tr(R),t=T.slice(0,3).map(r=>r[3]),it=scale(mvec(Rt,t),-1);return mat4(Rt,it);}
  function det3(R){return R[0][0]*(R[1][1]*R[2][2]-R[1][2]*R[2][1])-R[0][1]*(R[1][0]*R[2][2]-R[1][2]*R[2][0])+R[0][2]*(R[1][0]*R[2][1]-R[1][1]*R[2][0]);}
  function determinant(T){return det3(T.slice(0,3).map(r=>r.slice(0,3)));}
  function assertProper(T,label){const d=determinant(T);if(!Number.isFinite(d)||Math.abs(d-1)>1e-7)fail(label+' must be a proper right-handed transform (determinant +1); got '+d);return d;}
  function assertOrthogonalFrameTransfer(T,label){const R=T.slice(0,3).map(r=>r.slice(0,3)),RtR=mmul(tr(R),R),d=det3(R);let e=0;for(let i=0;i<3;i++)for(let j=0;j<3;j++)e=Math.max(e,Math.abs(RtR[i][j]-(i===j?1:0)));if(!Number.isFinite(d)||Math.abs(Math.abs(d)-1)>1e-7||e>1e-7)fail(label+' must be an orthogonal frame transfer (determinant +/-1); det='+d+', orthogonalityError='+e);return {determinant:d,orthogonalityError:e};}
  // The production HardwareGeometryProvider stores this identity inside
  // resolvedHardware.configuration (and may omit a top-level alias). Accept
  // either representation, but reject conflicting duplicate values.
  function resolvedMasterTabRingRole(resolvedHardware){
    const top=String(resolvedHardware?.masterTabRingRole||'').trim().toUpperCase();
    const nested=String(resolvedHardware?.configuration?.masterTabRingRole||resolvedHardware?.resolution?.masterTabRingRole||'').trim().toUpperCase();
    if(top&&nested&&top!==nested)fail('ResolvedHardware has conflicting top-level and configuration masterTabRingRole values');
    const role=top||nested;
    if(!['PROXIMAL','DISTAL'].includes(role))fail('ResolvedHardware masterTabRingRole is missing or invalid');
    return role;
  }
  function minimalAxisAlignment(target){
    const z=[0,0,1],d=unit(target,'distal axis in proximal frame'),c=Math.max(-1,Math.min(1,dot(z,d)));
    if(c>1-1e-12)return [[1,0,0],[0,1,0],[0,0,1]];
    if(c< -1+1e-10)fail('proximal and distal axes are antiparallel; distal anterior orientation is ambiguous');
    const axis=unit(cross(z,d),'axis-alignment rotation axis'),a=Math.acos(c),s=Math.sin(a),co=Math.cos(a),v=1-co,[x,y,zz]=axis;
    return [[co+x*x*v,x*y*v-zz*s,x*zz*v+y*s],[y*x*v+zz*s,co+y*y*v,y*zz*v-x*s],[zz*x*v-y*s,zz*y*v+x*s,co+zz*zz*v]];
  }
  function deriveBoneFrames(basis){
    const pf=unit(vec(basis?.anatomy?.PFCL?.axis?.direction,3,'PFCL axis'),'PFCL axis');
    const df=unit(vec(basis?.anatomy?.DFCL?.axis?.direction,3,'DFCL axis'),'DFCL axis');
    const prp=vec(basis?.anatomy?.PRP?.point?.point,3,'PRP');
    const drp=vec(basis?.anatomy?.DRP?.point?.point,3,'DRP');
    const anterior=unit(vec(basis?.orientation?.proximalAnterior?.proximalAnteriorWorld,3,'proximal anterior reference'),'proximal anterior reference');
    const proxY=unit(sub(anterior,scale(pf,dot(anterior,pf))),'projected proximal anterior');
    const proxX=unit(cross(proxY,pf),'proximal X axis');
    const proxYOrtho=unit(cross(pf,proxX),'orthogonal proximal Y axis');
    const Rprox=[[proxX[0],proxYOrtho[0],pf[0]],[proxX[1],proxYOrtho[1],pf[1]],[proxX[2],proxYOrtho[2],pf[2]]];
    if(Math.abs(det3(Rprox)-1)>1e-7)fail('proximal bone frame is not proper');
    const distalLocal=unit(mvec(tr(Rprox),df),'distal axis in proximal frame');
    const align=minimalAxisAlignment(distalLocal);
    const axial=Number(basis?.orientation?.distalAxialRotation?.signedDeg);
    if(!Number.isFinite(axial))fail('signed manual distal axial rotation is unavailable');
    const roll=rotZ(axial).slice(0,3).map(r=>r.slice(0,3));
    const Rdist=mmul(mmul(Rprox,align),roll);
    if(Math.abs(det3(Rdist)-1)>1e-7)fail('distal bone frame is not proper');
    return {proximal:{R:Rprox,t:prp,source:'PFCL + project +Y anterior + PRP'},distal:{R:Rdist,t:drp,source:'DFCL + proximal frame + signed manual axial rotation + DRP'},distalAnteriorWorld:[Rdist[0][1],Rdist[1][1],Rdist[2][1]],signedManualAxialRotationDeg:axial};
  }
  function validateTopology(resolved,role){
    const rings=resolved?.configuration?.rings;
    const p=String(rings?.proximal?.mountLocation||'').toUpperCase();
    const d=String(rings?.distal?.mountLocation||'').toUpperCase();
    if(!['TAB','RING'].includes(p)||!['TAB','RING'].includes(d))fail('resolved proximal/distal mount locations are missing');
    if(role==='PROXIMAL'&&p!=='TAB')fail('PROXIMAL reference requires the proximal ring to be TAB-mounted');
    if(role==='DISTAL'&&d!=='TAB')fail('DISTAL reference requires the distal ring to be TAB-mounted');
    if(p==='RING'&&d==='RING')fail('RING/RING is not an approved topology in this contract');
    if(role==='PROXIMAL'&&!(p==='TAB'&&(d==='TAB'||d==='RING')))fail('unsupported PROXIMAL reference mount pair');
    if(role==='DISTAL'&&!((p==='TAB'||p==='RING')&&d==='TAB'))fail('unsupported DISTAL reference mount pair');
  }
  function derive({mechanicsBasis,referenceRole,resolvedHardware,adapter,caseData,initialStrutLengths}={}){
    const role=String(referenceRole||'').toUpperCase();
    if(!['PROXIMAL','DISTAL'].includes(role))fail('referenceRole must be PROXIMAL or DISTAL');
    if(!mechanicsBasis||mechanicsBasis.schema!=='ReconstructionMechanicsBasis'||mechanicsBasis.schemaVersion!=='1.1.0'||mechanicsBasis.status!=='complete')fail('a complete ReconstructionMechanicsBasis v1.1.0 is required');
    if(!mechanicsBasis.orientation?.distalAxialRotation||!Number.isFinite(Number(mechanicsBasis.orientation.distalAxialRotation.signedDeg)))fail('basis lacks signed manual axial-rotation provenance');
    if(!resolvedHardware||resolvedHardware.validation?.valid!==true||!resolvedHardware.configurationFingerprint)fail('a valid fingerprinted ResolvedHardware snapshot is required');
    if(String(mechanicsBasis.provenance?.resolvedHardwareConfigurationFingerprint)!==String(resolvedHardware.configurationFingerprint))fail('ResolvedHardware fingerprint does not match the mechanics basis');
    // Mechanical reference selection is independent of the physical master-tab location.
    // The selected reference ring's TAB/topology requirements are enforced below;
    // masterTabRingRole remains an input to hardware-specific adapter normalization only.
    if(caseData&&initialStrutLengths&&root.ReconstructionMechanicsBasis?.validateAgainstCase){const v=root.ReconstructionMechanicsBasis.validateAgainstCase(mechanicsBasis,caseData,initialStrutLengths);if(!v.valid)fail('mechanics basis is stale: '+v.issues.join(', '));}
    validateTopology(resolvedHardware,role);
    const Adapter=adapter||root.HexapodReferenceGeometryAdapter;
    if(!Adapter||typeof Adapter.build!=='function')fail('topology-aware reference geometry adapter is unavailable');
    const adapterResult=Adapter.build(resolvedHardware,role);
    if(!adapterResult?.validation?.valid)fail('reference geometry adapter rejected the resolved topology');
    const G=rotZ(adapterResult.frameRotationDeg||0);
    const J=[[1,0,0,0],[0,1,0,0],[0,0,-1,0],[0,0,0,1]];
    const F=role==='DISTAL'?mmul(G,J):G;
    const FInv=invRigid(F);
    const bones=deriveBoneFrames(mechanicsBasis);
    const T_W_Bref=role==='PROXIMAL'?mat4(bones.proximal.R,bones.proximal.t):mat4(bones.distal.R,bones.distal.t);
    const T_W_Bmoving=role==='PROXIMAL'?mat4(bones.distal.R,bones.distal.t):mat4(bones.proximal.R,bones.proximal.t);
    const T_W_Rp=pose4(mechanicsBasis.ringPoses.proximal,'proximal ring');
    const T_W_Rd=pose4(mechanicsBasis.ringPoses.distal,'distal ring');
    const T_W_Rref=role==='PROXIMAL'?T_W_Rp:T_W_Rd;
    const T_W_Rmoving=role==='PROXIMAL'?T_W_Rd:T_W_Rp;
    const T_Bref_RrefPhysical=mmul(invRigid(T_W_Bref),T_W_Rref);
    const T_Rref_RmovingPhysical=mmul(invRigid(T_W_Rref),T_W_Rmoving);
    const T_Bref_RmovingPhysical=mmul(T_Bref_RrefPhysical,T_Rref_RmovingPhysical);
    const T_Bref_RrefForViewer=mmul(T_Bref_RrefPhysical,FInv);
    const T_Rref_RmovingSolver=mmul(mmul(F,T_Rref_RmovingPhysical),FInv);
    const pAngle=Number(resolvedHardware.assembly?.proximalComponentToAttachmentFrameAngleDeg);
    const dAngle=Number(resolvedHardware.assembly?.distalComponentToAttachmentFrameAngleDeg);
    if(!Number.isFinite(pAngle)||!Number.isFinite(dAngle))fail('resolved component clocking is incomplete');
    const referenceAngle=role==='PROXIMAL'?pAngle:dAngle;
    const movingAngle=role==='PROXIMAL'?dAngle:pAngle;
    const T_Bref_RrefComponent=mmul(T_Bref_RrefPhysical,rotZ(referenceAngle));
    const T_Bref_RmovingComponent=mmul(T_Bref_RmovingPhysical,rotZ(movingAngle));
    const T_Bref_Bmoving=mmul(invRigid(T_W_Bref),T_W_Bmoving);
    const T_movingBone_RmovingPhysical=mmul(invRigid(T_Bref_Bmoving),T_Bref_RmovingPhysical);
    const determinants={physicalReferenceRingToBone:assertProper(T_Bref_RrefPhysical,'physical reference ring-to-bone'),viewerReferenceRingToBone:assertOrthogonalFrameTransfer(T_Bref_RrefForViewer,'normalized viewer reference ring-to-bone').determinant,solverRelativeRingPose:assertProper(T_Rref_RmovingSolver,'normalized solver relative ring pose'),physicalMovingRingPose:assertProper(T_Bref_RmovingPhysical,'physical moving ring pose'),movingRingToMovingBone:assertProper(T_movingBone_RmovingPhysical,'physical moving ring-to-moving bone'),referenceRingComponentPose:assertProper(T_Bref_RrefComponent,'reference ring component pose'),movingRingComponentPose:assertProper(T_Bref_RmovingComponent,'moving ring component pose'),proximalBonePose:assertProper(mat4(bones.proximal.R,bones.proximal.t),'proximal bone pose'),distalBonePose:assertProper(mat4(bones.distal.R,bones.distal.t),'distal bone pose')};
    return {schema:SCHEMA,schemaVersion:SCHEMA_VERSION,status:'complete',referenceRole:role,frameRotationDeg:Number(adapterResult.frameRotationDeg||0),frameTransfer:F,frameTransferInverse:FInv,boneFrames:bones,worldPoses:{referenceBone:T_W_Bref,movingBone:T_W_Bmoving,referenceRing:T_W_Rref,movingRing:T_W_Rmoving},physicalReferenceRingToReferenceBone:T_Bref_RrefPhysical,normalizedViewerReferenceRingToBone:T_Bref_RrefForViewer,solverReferenceRingToReferenceBone:T_Bref_RrefForViewer,physicalRelativeRingPose:T_Rref_RmovingPhysical,solverRelativeRingPose:T_Rref_RmovingSolver,physicalMovingRingToReferenceBone:T_Bref_RmovingPhysical,physicalMovingRingToMovingBone:T_movingBone_RmovingPhysical,solverRingToBoneAnchor:T_Bref_RrefForViewer,solverBoneToRingAnchor:mmul(F,invRigid(T_movingBone_RmovingPhysical)),referenceRingComponentPose:T_Bref_RrefComponent,movingRingComponentPose:T_Bref_RmovingComponent,determinants,provenance:{basisFingerprint:mechanicsBasis.provenance?.basisFingerprint||null,resolvedHardwareConfigurationFingerprint:resolvedHardware.configurationFingerprint,laterality:mechanicsBasis.laterality,manualAxialRotation:mechanicsBasis.orientation.distalAxialRotation,referenceRole:role,adapterFrameRotationDeg:Number(adapterResult.frameRotationDeg||0),frameTransferDeterminant:determinant(F),mountLocations:{proximal:resolvedHardware.configuration.rings.proximal.mountLocation,distal:resolvedHardware.configuration.rings.distal.mountLocation}}};
  }

  // R1413: one independent manual physical-reference constructor.
  // The selected CASE.mounting record describes the selected DISTAL reference
  // ring. Its pose is reconstructed from the distal bone axis/anterior and
  // the six mounting values; it is never calibrated from planner Day 0.
  function rotationZXYDegrees(values){
    const [zDeg,xDeg,yDeg]=vec(values,3,'ZXY angles');
    const z=zDeg*Math.PI/180,x=xDeg*Math.PI/180,y=yDeg*Math.PI/180;
    const cz=Math.cos(z),sz=Math.sin(z),cx=Math.cos(x),sx=Math.sin(x),cy=Math.cos(y),sy=Math.sin(y);
    const Rz=[[cz,-sz,0],[sz,cz,0],[0,0,1]];
    const Rx=[[1,0,0],[0,cx,-sx],[0,sx,cx]];
    const Ry=[[cy,0,sy],[0,1,0],[-sy,0,cy]];
    return mmul(mmul(Rz,Rx),Ry);
  }
  function fingerprint(value){
    const s=JSON.stringify(value);let h=0x811c9dc5;
    for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,0x01000193);}
    return 'fnv1a32:'+('00000000'+(h>>>0).toString(16)).slice(-8);
  }
  function maxMatrixDelta(A,B){
    let m=0;for(let i=0;i<4;i++)for(let j=0;j<4;j++)m=Math.max(m,Math.abs(Number(A[i][j])-Number(B[i][j])));return m;
  }
  function rotationResidualDeg(A,B){
    const RA=A.slice(0,3).map(r=>r.slice(0,3)),RB=B.slice(0,3).map(r=>r.slice(0,3));
    const rel=mmul(tr(RA),RB),trace=rel[0][0]+rel[1][1]+rel[2][2];
    return Math.acos(Math.max(-1,Math.min(1,(trace-1)/2)))*180/Math.PI;
  }
  function signedCaseField(section,key,positiveDirection,label){
    const field=section?.[key];
    if(!field||!Number.isFinite(Number(field.value))||Number(field.value)<0)fail(label+' must contain a nonnegative finite magnitude');
    const magnitude=Number(field.value);
    if(Math.abs(magnitude)<1e-12)return 0;
    const direction=String(field.direction||'').toLowerCase();
    if(!direction)fail(label+' direction is required for a nonzero value');
    return direction===String(positiveDirection).toLowerCase()?magnitude:-magnitude;
  }
  function clinicalMountingToResolverInputs(mounting,laterality){
    const right=String(laterality).toLowerCase()==='right';
    const apOffset=signedCaseField(mounting,'ap_offset',right?'medial':'lateral','mounting.ap_offset');
    const latOffset=signedCaseField(mounting,'lat_offset','posterior','mounting.lat_offset');
    const axialOffset=signedCaseField(mounting,'axial_offset','proximal','mounting.axial_offset');
    const apTilt=signedCaseField(mounting,'ap_tilt',right?'distal':'proximal','mounting.ap_tilt');
    const latTilt=signedCaseField(mounting,'lat_tilt','distal','mounting.lat_tilt');
    const master=signedCaseField(mounting,'master_rotation',right?'internal':'external','mounting.master_rotation');
    const qx=Math.sin(apTilt*Math.PI/180),qy=-Math.sin(latTilt*Math.PI/180);
    const qz=Math.sqrt(Math.max(0,1-qx*qx-qy*qy));
    const axisInRingLocal=[qx,qy,qz];
    if(Math.abs(norm(axisInRingLocal)-1)>1e-8)fail('manual mounting tilts produce an invalid ring-local reference axis');
    // R1447: the DISTAL reference basis has opposite rotational handedness relative to the proximal-positive tibial clinical convention. Convert CASE-positive internal rotation to the role-correct physical ring rotation here; do not alter the CASE sign or PROXIMAL ZXY path.
    return {axisInRingLocal,masterTabRotationRad:-master*Math.PI/180,ringToPRPLocalMm:[apOffset,-latOffset,axialOffset],signed:{apOffset,latOffset,axialOffset,apTilt,latTilt,master,masterTabRotationDeg:-master}};
  }
  function buildReferenceRingPose({prpWorldMm,referenceAxisWorld,referenceAnteriorWorld,axisInRingLocal,masterTabRotationRad,ringToPRPLocalMm}){
    const a=unit(referenceAxisWorld,'manual distal reference axis');
    const f=unit(referenceAnteriorWorld,'manual distal anterior direction');
    const q=vec(axisInRingLocal,3,'manual ring-local reference axis');
    if(Math.abs(norm(q)-1)>1e-8)fail('manual ring-local reference axis must be unit length');
    if(!Number.isFinite(masterTabRotationRad))fail('manual master-tab rotation is unavailable');
    const prp=vec(prpWorldMm,3,'manual PRP');
    const ringToPRP=vec(ringToPRPLocalMm,3,'manual ring-to-PRP vector');
    const fragmentSagittal=unit(cross(f,a),'manual distal fragment sagittal normal');
    const theta=masterTabRotationRad;
    const rotatedSagittal=add(scale(fragmentSagittal,Math.cos(theta)),scale(cross(a,fragmentSagittal),Math.sin(theta)));
    const qx=q[0],rho=Math.sqrt(Math.max(0,1-qx*qx));
    if(rho<1e-10)fail('manual AP tilt leaves no stable ring sagittal-plane direction');
    const ex=unit(add(scale(a,qx),scale(rotatedSagittal,rho)),'manual ring local +X');
    const aPerp=sub(a,scale(ex,qx)),rhoYZ=norm(aPerp);
    if(rhoYZ<1e-10)fail('manual tilt combination leaves no stable ring Y/Z basis');
    const v=scale(aPerp,1/rhoYZ),w=unit(cross(ex,v),'manual ring Y/Z completion axis');
    const ey=unit(add(scale(v,q[1]/rhoYZ),scale(w,-q[2]/rhoYZ)),'manual ring local +Y');
    const ez=unit(cross(ex,ey),'manual ring local +Z');
    const R=[[ex[0],ey[0],ez[0]],[ex[1],ey[1],ez[1]],[ex[2],ey[2],ez[2]]];
    const t=prp.map((v,i)=>v+R[i].reduce((sum,a,j)=>sum+a*ringToPRP[j],0));
    if(Math.abs(det3(R)-1)>1e-7)fail('manual distal reference ring rotation is not proper');
    return {R,t};
  }
  function validateManualInputs({caseData,params,resolvedHardware,adapter}={}){
    if(!caseData||typeof caseData!=='object')fail('manual CASE is required');
    if(!caseData.mounting||!caseData.deformity)fail('manual CASE mounting and deformity sections are required');
    if(!params||typeof params!=='object')fail('fresh CASE-derived mechanical parameters are required');
    const laterality=String(caseData.laterality??caseData.patient?.laterality??caseData.metadata?.laterality??'').toLowerCase();
    if(!['right','left'].includes(laterality))fail('manual CASE laterality must be right or left');
    if(!resolvedHardware||resolvedHardware.validation?.valid!==true||!resolvedHardware.configurationFingerprint)fail('a valid fingerprinted ResolvedHardware snapshot is required');
    const role=resolvedMasterTabRingRole(resolvedHardware);
    if(role!=='DISTAL')fail('manual DISTAL physical-frame derivation requires DISTAL master reference; resolved role is '+role);
    validateTopology(resolvedHardware,role);
    const Adapter=adapter||root.HexapodReferenceGeometryAdapter;
    if(!Adapter||typeof Adapter.build!=='function')fail('topology-aware reference geometry adapter is unavailable');
    const adapterResult=Adapter.build(resolvedHardware,role);
    if(!adapterResult?.validation?.valid)fail('reference geometry adapter rejected the resolved topology');
    const clinicalPose=mat4(rotationZXYDegrees(vec(params.CLINICAL_ANGLES,3,'CASE-derived CLINICAL_ANGLES')),vec(params.CLINICAL_OFFSET,3,'CASE-derived CLINICAL_OFFSET'));
    assertProper(clinicalPose,'manual canonical proximal-bone-from-distal-bone pose');
    const distalAxis=unit(mvec(clinicalPose.slice(0,3).map(r=>r.slice(0,3)),[0,0,1]),'manual distal bone axis in proximal frame');
    const distalAnterior=unit(mvec(clinicalPose.slice(0,3).map(r=>r.slice(0,3)),[0,1,0]),'manual distal anterior in proximal frame');
    const mapped=clinicalMountingToResolverInputs(caseData.mounting,laterality);
    const ringPose=buildReferenceRingPose({prpWorldMm:[0,0,0],referenceAxisWorld:distalAxis,referenceAnteriorWorld:distalAnterior,...mapped});
    const T_W_Rdist=mat4(ringPose.R,ringPose.t);
    // C_case maps distal-bone coordinates into the proximal-bone/PRP frame.
    // Therefore H_D = T_BD_from_RD is independent of planner Day-0 FK.
    const H_D=mmul(invRigid(clinicalPose),T_W_Rdist);
    assertProper(H_D,'independently constructed physical distal reference-ring-to-bone transform');
    const G=rotZ(adapterResult.frameRotationDeg||0),J=[[1,0,0,0],[0,1,0,0],[0,0,-1,0],[0,0,0,1]];
    const F=mmul(G,J),FInv=invRigid(F),normalized=mmul(H_D,FInv);
    assertOrthogonalFrameTransfer(normalized,'manual normalized solver reference-ring-to-bone transform');
    return {role,laterality,adapterResult,clinicalPose,distalAxis,distalAnterior,ringPose,T_W_Rdist,H_D,G,F,FInv,normalized,mapped};
  }
  function deriveManualReferenceTransform(args={}){
    return validateManualInputs(args);
  }
  // R1477: the supplied physical Day-0 values must agree with the canonical
  // CASE hardware configuration before the planner row is accepted. This
  // protects the viewer handoff from stale or unsynchronized CASE snapshots.
  function validateCanonicalCaseDay0Lengths(caseData, suppliedLengths){
    const ids=['S1','S2','S3','S4','S5','S6'];
    const canonical=caseData?.frame?.hardwareConfiguration?.struts;
    if(!canonical || typeof canonical!=='object'){
      fail('CASE canonical Day-0 S1-S6 measurements are missing from hardwareConfiguration.struts');
    }
    const caseLengths=ids.map(id=>Number(canonical[id]?.initialLengthMm));
    if(caseLengths.some(value=>!Number.isFinite(value)||value<=0)){
      fail('CASE canonical Day-0 S1-S6 measurements must contain six positive finite initialLengthMm values');
    }
    const supplied=vec(suppliedLengths,6,'canonical Day-0 S1-S6 measurements');
    if(supplied.some(value=>value<=0)) fail('Day-0 strut measurements must be positive');
    const caseError=Math.max(...caseLengths.map((value,index)=>Math.abs(value-supplied[index])));
    if(caseError>1e-6){
      fail('authoritative Day-0 S1-S6 measurements do not match the current CASE initial lengths (max '+caseError+' mm)');
    }
    return supplied;
  }

  function deriveFromManualCase({caseData,params,resolvedHardware,adapter,day0BonePose,day0SolverRingPose,initialStrutLengths,day0StrutRow,day0StrutIds,planMode}={}){
    const base=validateManualInputs({caseData,params,resolvedHardware,adapter});
    if(planMode&&!['normal_planning','prescription_verification'].includes(String(planMode).toLowerCase()))fail('manual physical-frame planMode must be normal_planning or prescription_verification');
    const adapterResult=base.adapterResult,expectedIds=Array.isArray(adapterResult.newToOldStrutIds)?adapterResult.newToOldStrutIds.slice():null;
    if(!expectedIds||expectedIds.length!==6||new Set(expectedIds).size!==6)fail('resolved reference S1-S6 identity order is invalid');
    const lengths=validateCanonicalCaseDay0Lengths(caseData,initialStrutLengths);
    if(!Array.isArray(day0StrutIds)||day0StrutIds.length!==6||day0StrutIds.some((id,i)=>String(id).toUpperCase()!==expectedIds[i]))fail('Day-0 planner strut identity order does not match ResolvedHardware');
    if(!Array.isArray(day0StrutRow)||day0StrutRow.length!==6)fail('Day-0 planner strut row is required');
    const byId=new Map(['S1','S2','S3','S4','S5','S6'].map((id,i)=>[id,lengths[i]]));
    const expectedRow=expectedIds.map(id=>byId.get(id));
    const row=vec(day0StrutRow,6,'Day-0 planner strut row');
    const rowError=Math.max(...row.map((v,i)=>Math.abs(v-expectedRow[i])));
    if(rowError>1e-6)fail('Day-0 planner strut row does not match the current CASE initial lengths (max '+rowError+' mm)');
    const C=vec4(day0BonePose,'Day-0 planner proximal-bone-from-distal-bone pose');
    const Q=vec4(day0SolverRingPose,'Day-0 planner DISTAL solver ring pose');
    assertProper(C,'Day-0 planner canonical bone pose');assertProper(Q,'Day-0 planner solver ring pose');
    const {H_D,F,FInv,normalized,G,ringPose}=base;
    const physicalRelative=mmul(mmul(FInv,Q),F);
    const physicalMovingRing=mmul(H_D,physicalRelative);
    const R_P=mmul(C,physicalMovingRing);
    const R_s=normalized;
    const A_s=mmul(F,invRigid(R_P));
    const recoveredCanonical=invRigid(mmul(mmul(R_s,Q),A_s));
    const loopResidual=maxMatrixDelta(recoveredCanonical,C);
    if(loopResidual>1e-7)fail('Day-0 reciprocal physical loop does not recover the planner canonical pose; max matrix residual '+loopResidual);
    const pAngle=Number(resolvedHardware.assembly?.proximalComponentToAttachmentFrameAngleDeg);
    const dAngle=Number(resolvedHardware.assembly?.distalComponentToAttachmentFrameAngleDeg);
    if(!Number.isFinite(pAngle)||!Number.isFinite(dAngle))fail('resolved component clocking is incomplete');
    const refComponent=mmul(H_D,rotZ(dAngle));
    const movingComponent=mmul(physicalMovingRing,rotZ(pAngle));
    const referenceBone=I4(),movingBone=invRigid(C);
    const determinants={physicalReferenceRingToBone:assertProper(H_D,'manual physical distal ring-to-bone'),normalizedViewerReferenceRingToBone:assertOrthogonalFrameTransfer(normalized,'manual normalized viewer reference transform').determinant,solverRelativeRingPose:assertProper(Q,'manual normalized solver relative ring pose'),physicalMovingRingPose:assertProper(physicalMovingRing,'manual physical moving ring pose'),physicalMovingRingToMovingBone:assertProper(R_P,'manual proximal ring-to-bone attachment'),referenceRingComponentPose:assertProper(refComponent,'manual distal reference component pose'),movingRingComponentPose:assertProper(movingComponent,'manual proximal moving component pose'),proximalBonePose:assertProper(movingBone,'manual proximal bone pose'),distalBonePose:assertProper(referenceBone,'manual distal bone pose')};
    const parity={source:'independent manual distal mounting + Day-0 FK solver pose; physical loop round-trip',maxAbsMatrixElement:loopResidual,translationResidualMm:Math.hypot(recoveredCanonical[0][3]-C[0][3],recoveredCanonical[1][3]-C[1][3],recoveredCanonical[2][3]-C[2][3]),rotationResidualDeg:rotationResidualDeg(recoveredCanonical,C),toleranceStatus:'RECIPROCAL_PHYSICAL_LOOP — Day-0 proximal ring/bone relation is initialized from Day-0 FK'};
    const manualInputs={laterality:base.laterality,mounting:caseData.mounting,deformity:caseData.deformity,initialStrutLengths:lengths,hardwareConfigurationFingerprint:resolvedHardware.configurationFingerprint,planMode:planMode||null};
    const manualAxialRotation={source:'CASE.deformity.bone_rotation',clinicalValueDeg:Number(caseData.deformity.bone_rotation?.value),clinicalDirection:caseData.deformity.bone_rotation?.direction||null,signedMechanicalValueDeg:Number(params.CLINICAL_ANGLES?.[0]),convention:'existing CASE-to-mechanical ZXY conversion; used to orient distal anterior',notInferred:true};
    return {schema:SCHEMA,schemaVersion:SCHEMA_VERSION,status:'complete',referenceRole:'DISTAL',frameRotationDeg:Number(adapterResult.frameRotationDeg||0),frameTransfer:F,frameTransferInverse:FInv,boneFrames:{proximal:{R:movingBone.slice(0,3).map(r=>r.slice(0,3)),t:movingBone.slice(0,3).map(r=>r[3]),source:'inverse Day-0 canonical bone pose'},distal:{R:referenceBone.slice(0,3).map(r=>r.slice(0,3)),t:referenceBone.slice(0,3).map(r=>r[3]),source:'fixed distal reference frame'}},worldPoses:null,referenceFramePoses:{referenceBone,movingBone,referenceRing:H_D,movingRing:physicalMovingRing},physicalReferenceRingToReferenceBone:H_D,normalizedViewerReferenceRingToBone:normalized,solverReferenceRingToReferenceBone:normalized,physicalRelativeRingPose:physicalRelative,solverRelativeRingPose:Q,physicalMovingRingToReferenceBone:physicalMovingRing,physicalMovingRingToMovingBone:R_P,solverRingToBoneAnchor:R_s,solverBoneToRingAnchor:A_s,referenceRingComponentPose:refComponent,movingRingComponentPose:movingComponent,determinants,day0PlannerParity:parity,provenance:{sourceType:'CASE_MANUAL_MECHANICS',source:'CASE.mounting + CASE.deformity construct physical distal reference frame independently; Day-0 FK only initializes the proximal ring-to-bone attachment',manualInputsFingerprint:fingerprint(manualInputs),resolvedHardwareConfigurationFingerprint:resolvedHardware.configurationFingerprint,day0StrutFingerprint:fingerprint(lengths),day0PlannerStrutRowFingerprint:fingerprint({ids:day0StrutIds,row}),day0PoseFingerprint:fingerprint({canonicalBonePose:C,solverRingPose:Q}),laterality:base.laterality,manualAxialRotation,referenceRole:'DISTAL',adapterFrameRotationDeg:Number(adapterResult.frameRotationDeg||0),frameTransferDeterminant:determinant(F),mountLocations:{proximal:resolvedHardware.configuration.rings.proximal.mountLocation,distal:resolvedHardware.configuration.rings.distal.mountLocation},planMode:planMode||null}}
  }
  function vec4(value,label){
    if(!Array.isArray(value)||value.length!==4||value.some(r=>!Array.isArray(r)||r.length!==4||r.some(v=>!Number.isFinite(Number(v)))))fail(label+' must be a finite 4x4 matrix');
    return value.map(r=>r.map(Number));
  }

  function I4(){return [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]];}
  root.PhysicalReferenceFrameV1={SCHEMA,SCHEMA_VERSION,derive,deriveFromManualCase,deriveManualReferenceTransform,deriveBoneFrames,determinant,resolvedMasterTabRingRole};
  if(typeof module!=='undefined'&&module.exports)module.exports=root.PhysicalReferenceFrameV1;
})(typeof window!=='undefined'?window:globalThis);

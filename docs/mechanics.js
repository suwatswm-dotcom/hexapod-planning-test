/*
 * Orthopedic Hexapod Mechanics — browser-first mechanical FK
 *
 * Pose convention (new, explicit):
 *   pose = [tx, ty, tz, wx, wy, wz]
 *   translation in mm; [wx,wy,wz] is a rotation vector in radians.
 *   R = exp([w]x), acting on column vectors; T * [p,1].
 *
 * This deliberately does NOT preserve the historical SciPy Euler sequence
 * parameterization. It preserves the physical transform and strut geometry.
 * Clinical geometric angles are outside this module.
 *
 * Browser dependencies: shared.js must be loaded first. This module reuses
 * buildSimulationAttachmentPoints() and simTransformPoint().
 */
(function(root){
  'use strict';

  const DEFAULT_BOUNDS = [
    [-120,120],[-120,120],[-300,300],[-0.8,0.8],[-0.8,0.8],[-Math.PI,Math.PI]
  ];
  const DEFAULT_INITIAL_POSE = [0,0,-145,0,0,0];
  const DEFAULT_SCALES = [50,50,50,0.25,0.25,0.25];

  function assertVector(v,n,label){
    if(!Array.isArray(v) || v.length!==n || v.some(x=>!Number.isFinite(x)))
      throw new TypeError(label+' must be an array of '+n+' finite numbers');
  }

  function rotationMatrixFromVector(w){
    assertVector(w,3,'rotation vector');
    const theta=Math.hypot(w[0],w[1],w[2]);
    if(theta<1e-12) return [[1,0,0],[0,1,0],[0,0,1]];
    const x=w[0]/theta, y=w[1]/theta, z=w[2]/theta;
    const c=Math.cos(theta), s=Math.sin(theta), q=1-c;
    return [
      [c+x*x*q, x*y*q-z*s, x*z*q+y*s],
      [y*x*q+z*s, c+y*y*q, y*z*q-x*s],
      [z*x*q-y*s, z*y*q+x*s, c+z*z*q]
    ];
  }

  function poseToTransform(pose){
    assertVector(pose,6,'pose');
    const R=rotationMatrixFromVector(pose.slice(3));
    return [
      [R[0][0],R[0][1],R[0][2],pose[0]],
      [R[1][0],R[1][1],R[1][2],pose[1]],
      [R[2][0],R[2][1],R[2][2],pose[2]],
      [0,0,0,1]
    ];
  }

  function calculateStrutLengthsFromPose(pose, geometry){
    const T=poseToTransform(pose);
    return geometry.ptsDLocal.map((p,i)=>{
      const q=root.simTransformPoint(T,p), a=geometry.ptsPAbs[i];
      return Math.hypot(q[0]-a[0],q[1]-a[1],q[2]-a[2]);
    });
  }

  // R1341 — check whether the six physical struts independently constrain
  // all six platform DOFs. A zero residual alone cannot establish this: a
  // rank-deficient layout can reproduce lengths while leaving one pose mode
  // unobservable. Probe several generic poses to avoid rejecting a geometry
  // solely because one particular pose is singular.
  function assessKinematicObservability(geometry, options={}){
    if(!geometry||!Array.isArray(geometry.ptsPAbs)||geometry.ptsPAbs.length!==6||
       !Array.isArray(geometry.ptsDLocal)||geometry.ptsDLocal.length!==6){
      throw new TypeError('Kinematic observability requires six proximal and six distal attachment points');
    }
    const role=String(options.referenceRole||'PROXIMAL').toUpperCase();
    const distal=role==='DISTAL';
    const samplePoses=Array.isArray(options.samplePoses)&&options.samplePoses.length
      ? options.samplePoses.map((p,i)=>{assertVector(p,6,'observability sample pose '+i);return p.slice();})
      : (distal
        ? [[8,-6,155,0.05,-0.04,0.25],[-13,9,175,-0.12,0.08,-0.35],[20,11,130,0.18,-0.10,0.55]]
        : [[8,-6,-155,0.05,-0.04,0.25],[-13,9,-175,-0.12,0.08,-0.35],[20,11,-130,0.18,-0.10,0.55]]);
    const scales=Array.isArray(options.scales)&&options.scales.length===6?options.scales.slice():DEFAULT_SCALES.slice();
    const relativeTolerance=Number.isFinite(options.relativeTolerance)?Math.max(1e-12,options.relativeTolerance):1e-8;
    const translationStep=Number.isFinite(options.translationStepMm)?options.translationStepMm:1e-3;
    const rotationStep=Number.isFinite(options.rotationStepRad)?options.rotationStepRad:1e-6;
    const samples=samplePoses.map((pose,sampleIndex)=>{
      const J=Array.from({length:6},()=>Array(6).fill(0));
      for(let j=0;j<6;j++){
        const h=j<3?translationStep:rotationStep;
        const plus=pose.slice(),minus=pose.slice();plus[j]+=h;minus[j]-=h;
        const lp=calculateStrutLengthsFromPose(plus,geometry);
        const lm=calculateStrutLengthsFromPose(minus,geometry);
        for(let i=0;i<6;i++)J[i][j]=((lp[i]-lm[i])/(2*h))*scales[j];
      }
      const A=J.map(row=>row.slice());
      const maxAbs=Math.max(0,...A.flat().map(Math.abs));
      const pivotTolerance=maxAbs*relativeTolerance;
      let rank=0,minAcceptedPivot=Infinity,maxAcceptedPivot=0;
      for(let col=0;col<6&&rank<6;col++){
        let pivot=rank;
        for(let row=rank+1;row<6;row++)if(Math.abs(A[row][col])>Math.abs(A[pivot][col]))pivot=row;
        const magnitude=Math.abs(A[pivot][col]);
        if(magnitude<=pivotTolerance)continue;
        [A[rank],A[pivot]]=[A[pivot],A[rank]];
        const divisor=A[rank][col];
        minAcceptedPivot=Math.min(minAcceptedPivot,Math.abs(divisor));
        maxAcceptedPivot=Math.max(maxAcceptedPivot,Math.abs(divisor));
        for(let j=col;j<6;j++)A[rank][j]/=divisor;
        for(let row=rank+1;row<6;row++){
          const factor=A[row][col];
          for(let j=col;j<6;j++)A[row][j]-=factor*A[rank][j];
        }
        rank++;
      }
      return {sampleIndex,pose,rank,nullity:6-rank,maxAbsJacobianEntry:maxAbs,
        pivotTolerance,minAcceptedPivot:Number.isFinite(minAcceptedPivot)?minAcceptedPivot:null,
        maxAcceptedPivot:maxAcceptedPivot||null};
    });
    const fullRankSampleCount=samples.filter(sample=>sample.rank===6).length;
    const minimumRank=Math.min(...samples.map(sample=>sample.rank));
    return {
      referenceRole:role,parameterization:'translation-plus-rotation-vector',
      rankToleranceRelative:relativeTolerance,sampleCount:samples.length,
      fullRankSampleCount,minimumRank,
      structurallySingular:fullRankSampleCount===0,
      samples
    };
  }

  function squaredNorm(v){ return v.reduce((s,x)=>s+x*x,0); }

  function solveLinear(A,b){
    const n=b.length, M=A.map((r,i)=>r.slice().concat(b[i]));
    for(let k=0;k<n;k++){
      let pivot=k;
      for(let i=k+1;i<n;i++) if(Math.abs(M[i][k])>Math.abs(M[pivot][k])) pivot=i;
      if(Math.abs(M[pivot][k])<1e-14) return null;
      [M[k],M[pivot]]=[M[pivot],M[k]];
      const d=M[k][k];
      for(let j=k;j<=n;j++) M[k][j]/=d;
      for(let i=0;i<n;i++) if(i!==k){
        const f=M[i][k];
        for(let j=k;j<=n;j++) M[i][j]-=f*M[k][j];
      }
    }
    return M.map(r=>r[n]);
  }

  // Surgeon-view conventions:
  // S1/S2 are assessed in the standard Front View (camera +Y -> -Y, +Z up).
  // S3/S4 and S5/S6 are assessed after turning the surgeon's view toward
  // each pair's proximal attachment region. Each local view uses the radial
  // direction from the proximal ring centre toward that pair's attachment
  // midpoint. screen-right = viewDirection x worldUp.
  function surgeonViewOrientation(pose, geometry){
    const T=poseToTransform(pose);
    const deltas=geometry.ptsDLocal.map((p,i)=>{
      const q=root.simTransformPoint(T,p), a=geometry.ptsPAbs[i];
      return [q[0]-a[0],q[1]-a[1],q[2]-a[2]];
    });
    const standardRight=[1,0,0];
    const ringCenter=geometry.ptsPAbs.reduce((c,p)=>c.map((v,j)=>v+p[j]/6),[0,0,0]);
    function localScreenRight(indices){
      const mid=indices.reduce((c,i)=>c.map((v,j)=>v+geometry.ptsPAbs[i][j]/indices.length),[0,0,0]);
      let rx=mid[0]-ringCenter[0], ry=mid[1]-ringCenter[1];
      const n=Math.hypot(rx,ry);
      if(n<1e-9) return standardRight.slice();
      rx/=n; ry/=n;
      // Simulation coordinates are left-handed. Match the main viewer
      // after its [x,y,z] -> Three [x,z,y] conversion: screen-right
      // is up x viewDirection, not viewDirection x up.
      return [ry,-rx,0];
    }
    const pair34Right=localScreenRight([2,3]);
    const pair56Right=localScreenRight([4,5]);
    const screenDelta=(d,r)=>d[0]*r[0]+d[1]*r[1]+d[2]*r[2];
    const s1=screenDelta(deltas[0],standardRight);
    const s2=screenDelta(deltas[1],standardRight);
    const s3=screenDelta(deltas[2],pair34Right);
    const s4=screenDelta(deltas[3],pair34Right);
    const s5=screenDelta(deltas[4],pair56Right);
    const s6=screenDelta(deltas[5],pair56Right);
    return {
      S1_screenDx:s1,S2_screenDx:s2,
      S3_localScreenDx:s3,S4_localScreenDx:s4,
      S5_localScreenDx:s5,S6_localScreenDx:s6,
      S1_distalLeft:s1<0,S2_distalRight:s2>0,
      S3_distalLeft_whenFacingPair:s3<0,S4_distalRight_whenFacingPair:s4>0,
      S5_distalLeft_whenFacingPair:s5<0,S6_distalRight_whenFacingPair:s6>0,
      pair34ScreenRight:pair34Right,pair56ScreenRight:pair56Right,
      constraints:{S1:'standard-front-left',S2:'standard-front-right',
        S3:'face-S3/S4-region-left',S4:'face-S3/S4-region-right',
        S5:'face-S5/S6-region-left',S6:'face-S5/S6-region-right'}
    };
  }

  function orientationPasses(orientation, margin){
    return orientation.S1_screenDx < -margin &&
      orientation.S2_screenDx > margin &&
      orientation.S3_localScreenDx < -margin &&
      orientation.S4_localScreenDx > margin &&
      orientation.S5_localScreenDx < -margin &&
      orientation.S6_localScreenDx > margin;
  }

  // Distal-master reference mode has a different invariant: the fixed
  // reference-ring anchors (ptsPAbs) must preserve the physical S1/S2,
  // S3/S4 and S5/S6 left/right order. This is a topology check, not a
  // yaw/pose test; complete strut-vector signs are not invariant under the
  // physical proximal/distal role exchange.
  function referenceAnchorOrientation(geometry){
    const anchors=geometry && geometry.ptsPAbs;
    if(!Array.isArray(anchors) || anchors.length!==6 || anchors.some(p=>!Array.isArray(p)||p.length<2||p.slice(0,2).some(v=>!Number.isFinite(v))))
      throw new TypeError('Reference anchor orientation requires six finite ptsPAbs coordinates.');
    const center=anchors.reduce((c,p)=>c.map((v,j)=>v+Number(p[j]||0)/6),[0,0,0]);
    function localRight(indices){
      const mid=indices.reduce((c,i)=>c.map((v,j)=>v+Number(anchors[i][j]||0)/indices.length),[0,0,0]);
      let rx=mid[0]-center[0], ry=mid[1]-center[1];
      const n=Math.hypot(rx,ry);
      if(n<1e-9) return [1,0,0];
      rx/=n; ry/=n;
      return [ry,-rx,0];
    }
    const right34=localRight([2,3]), right56=localRight([4,5]);
    const dx=(p,r)=>p[0]*r[0]+p[1]*r[1];
    return {
      S1_anchorDx:dx(anchors[0],[1,0,0]), S2_anchorDx:dx(anchors[1],[1,0,0]),
      S3_anchorDx:dx(anchors[2],right34), S4_anchorDx:dx(anchors[3],right34),
      S5_anchorDx:dx(anchors[4],right56), S6_anchorDx:dx(anchors[5],right56),
      pair34ScreenRight:right34, pair56ScreenRight:right56,
      constraints:{S1:'master-reference-front-left',S2:'master-reference-front-right',
        S3:'master-reference-local-left',S4:'master-reference-local-right',
        S5:'master-reference-local-left',S6:'master-reference-local-right'}
    };
  }

  function referenceAnchorOrientationPasses(orientation, margin){
    return orientation.S1_anchorDx < -margin && orientation.S2_anchorDx > margin &&
      orientation.S3_anchorDx < -margin && orientation.S4_anchorDx > margin &&
      orientation.S5_anchorDx < -margin && orientation.S6_anchorDx > margin;
  }

  // For a fixed axial twist, estimate the best translation directly from
  // the six measured lengths. Subtracting squared sphere equations removes
  // |t|^2 and yields an overdetermined 5x3 linear least-squares system.
  // This avoids starting every ring-mount case at the arbitrary [0,0,-145]
  // translation while keeping the physical six-length FK equations unchanged.
  function estimateTranslationForYaw(geometry, yawRad, lengths, fallbackTranslation){
    if(!Array.isArray(lengths)||lengths.length!==6||lengths.some(v=>!Number.isFinite(Number(v))||Number(v)<=0))
      return fallbackTranslation.slice();
    const c=Math.cos(yawRad),s=Math.sin(yawRad);
    const A=geometry.ptsDLocal.map((d,i)=>[
      c*d[0]-s*d[1]-geometry.ptsPAbs[i][0],
      s*d[0]+c*d[1]-geometry.ptsPAbs[i][1],
      d[2]-geometry.ptsPAbs[i][2]
    ]);
    const rows=[], rhs=[];
    for(let i=1;i<6;i++){
      const da=A[i].map((v,j)=>v-A[0][j]);
      rows.push(da.map(v=>2*v));
      const norm=x=>x.reduce((q,v)=>q+v*v,0);
      rhs.push(Number(lengths[i])**2-Number(lengths[0])**2-(norm(A[i])-norm(A[0])));
    }
    // Ring attachment points are coplanar, so the differenced equations
    // cannot identify translation along the ring normal (world Z). Solve
    // the in-plane X/Y translation by least squares, then recover Z from
    // the original S1 sphere equation and choose the branch nearest the
    // configured fallback separation.
    const M=[[0,0],[0,0]], b=[0,0];
    for(let r=0;r<rows.length;r++) for(let j=0;j<2;j++){
      b[j]+=rows[r][j]*rhs[r];
      for(let k=0;k<2;k++) M[j][k]+=rows[r][j]*rows[r][k];
    }
    const xy=solveLinear(M,b);
    if(!xy||!xy.every(Number.isFinite)) return fallbackTranslation.slice();
    const rem=Number(lengths[0])**2-(xy[0]+A[0][0])**2-(xy[1]+A[0][1])**2;
    if(rem<0) return fallbackTranslation.slice();
    const rootZ=Math.sqrt(rem);
    const zCandidates=[-A[0][2]+rootZ,-A[0][2]-rootZ];
    const z=zCandidates.sort((a,b)=>Math.abs(a-fallbackTranslation[2])-Math.abs(b-fallbackTranslation[2]))[0];
    return [xy[0],xy[1],z];
  }


  // Soft ring-opening intrusion heuristic for seed ranking.
  // Ring centres are fitted from the six physical attachment coordinates.
  // Only the ring slab is tested; a small inward deviation is tolerated.
  function fitRingCenterXY(points){
    if(!Array.isArray(points)||points.length<3) return [0,0,0];
    const x0=points[0][0], y0=points[0][1];
    let a=0,b=0,c=0,d=0,e=0;
    for(let i=1;i<points.length;i++){
      const x=points[i][0]-x0, y=points[i][1]-y0;
      const rhs=points[i][0]**2+points[i][1]**2-x0*x0-y0*y0;
      a+=4*x*x; b+=4*x*y; c+=4*y*y;
      d+=2*x*rhs; e+=2*y*rhs;
    }
    const det=a*c-b*b;
    if(Math.abs(det)<1e-10) return points.reduce((q,v)=>q.map((x,j)=>x+v[j]/points.length),[0,0,0]);
    const cx=(d*c-b*e)/det, cy=(a*e-b*d)/det;
    return [cx,cy,points.reduce((q,v)=>q+v[2]/points.length,0)];
  }

  function ringOpeningIntrusion(pose, geometry, options){
    options=options||{};
    const opening=Number.isFinite(options.ringInnerOpeningRadiusMm)?options.ringInnerOpeningRadiusMm:90;
    const halfThickness=(Number.isFinite(options.ringThicknessMm)?options.ringThicknessMm:8)/2;
    const bodyRadius=Math.max(0,Number(options.strutBodyRadiusMm)||0);
    const softStart=Math.max(0,Number.isFinite(options.inwardSoftStartMm)?options.inwardSoftStartMm:3);
    const rejectDepth=Math.max(softStart+0.1,Number.isFinite(options.inwardRejectDepthMm)?options.inwardRejectDepthMm:12);
    const T=poseToTransform(pose), R=rotationMatrixFromVector(pose.slice(3));
    const proxCenter=fitRingCenterXY(geometry.ptsPAbs); proxCenter[2]=0;
    const distLocalCenter=fitRingCenterXY(geometry.ptsDLocal); distLocalCenter[2]=0;
    const distCenter=root.simTransformPoint(T,distLocalCenter);
    const distNormal=[R[0][2],R[1][2],R[2][2]];
    const ids=geometry.strutIds||['S1','S2','S3','S4','S5','S6'];
    const perStrut=[];
    for(let i=0;i<6;i++){
      const P=geometry.ptsPAbs[i], Q=root.simTransformPoint(T,geometry.ptsDLocal[i]);
      let minProx=Infinity,minDist=Infinity;
      for(let k=0;k<=100;k++){
        const t=k/100, X=P.map((v,j)=>v+(Q[j]-v)*t);
        const dzp=X[2]-proxCenter[2];
        if(Math.abs(dzp)<=halfThickness+bodyRadius){
          const dx=X[0]-proxCenter[0],dy=X[1]-proxCenter[1];
          minProx=Math.min(minProx,Math.hypot(dx,dy));
        }
        const dd=X.map((v,j)=>v-distCenter[j]);
        const signed=dd[0]*distNormal[0]+dd[1]*distNormal[1]+dd[2]*distNormal[2];
        if(Math.abs(signed)<=halfThickness+bodyRadius){
          const px=X[0]-signed*distNormal[0]-distCenter[0];
          const py=X[1]-signed*distNormal[1]-distCenter[1];
          const pz=X[2]-signed*distNormal[2]-distCenter[2];
          minDist=Math.min(minDist,Math.hypot(px,py,pz));
        }
      }
      const proxDepth=Number.isFinite(minProx)?Math.max(0,opening-minProx):0;
      const distDepth=Number.isFinite(minDist)?Math.max(0,opening-minDist):0;
      const depth=Math.max(proxDepth,distDepth);
      perStrut.push({strutId:ids[i]||('S'+(i+1)),proximalMinimumRadiusMm:Number.isFinite(minProx)?minProx:null,
        distalMinimumRadiusMm:Number.isFinite(minDist)?minDist:null,inwardDepthMm:depth,
        severe:depth>=rejectDepth});
    }
    const maxDepth=Math.max(0,...perStrut.map(x=>x.inwardDepthMm));
    const worst=perStrut.reduce((a,b)=>b.inwardDepthMm>a.inwardDepthMm?b:a,perStrut[0]);
    const penalty=Math.max(0,maxDepth-softStart)*0.15;
    return {innerOpeningRadiusMm:opening,ringThicknessMm:halfThickness*2,
      softStartDepthMm:softStart,severeRejectDepthMm:rejectDepth,maxInwardDepthMm:maxDepth,
      penaltyMm:penalty,worstStrutId:worst.strutId,severe:maxDepth>=rejectDepth,
      severeStruts:perStrut.filter(x=>x.severe).map(x=>x.strutId),perStrut};
  }

  function buildSurgeonViewInitialPoses(geometry, options){
    options=options||{};
    const base=(options.initialPose||DEFAULT_INITIAL_POSE).slice();
    const step=Number(options.yawStepDeg)||7.5;
    const margin=Number.isFinite(options.orientationMarginMm)?Math.max(0,options.orientationMarginMm):0.5;
    const referenceRole=String(options.referenceRole||'PROXIMAL').toUpperCase();
    const distalReference=referenceRole==='DISTAL';
    const anchorOrientation=distalReference?referenceAnchorOrientation(geometry):null;
    if(distalReference && !referenceAnchorOrientationPasses(anchorOrientation,margin)) return [];
    if(!(step>0 && step<=180)) throw new RangeError('yawStepDeg must be in (0,180]');
    const candidates=[];
    const count=Math.ceil(360/step);
    // Positive world-Z rotation is counter-clockwise when viewed from +Z.
    // Search CCW first, then continue through the remaining full revolution.
    for(let k=0;k<count;k++){
      const deg=k*step;
      if(deg>=360-1e-9) continue;
      const pose=base.slice();
      pose[3]=0;pose[4]=0;
      // Rotation-vector yaw is canonicalized to [-pi, pi]. Angles beyond 180 degrees
      // represent the equivalent negative rotation, avoiding an artificial 0.8-rad clamp.
      const signedDeg = deg > 180 ? deg - 360 : deg;
      pose[5]=signedDeg*Math.PI/180;
      const measured=options.lengths||null;
      pose.splice(0,3,...estimateTranslationForYaw(geometry,pose[5],measured,base.slice(0,3)));
      const bounds=options.bounds||DEFAULT_BOUNDS;
      let withinBounds=true;
      for(let j=0;j<3;j++) if(pose[j]<bounds[j][0]||pose[j]>bounds[j][1]) withinBounds=false;
      if(!withinBounds) continue;
      const orientation=surgeonViewOrientation(pose,geometry);
      // Proximal-reference recovery retains the original six strut-vector
      // surgeon-view gate. Distal-reference recovery validates fixed master
      // anchors once above, then evaluates all yaw branches by length fit and
      // clearance; the vector-sign gate is not role-invariant.
      if(distalReference || orientationPasses(orientation,margin)){
        const predicted=calculateStrutLengthsFromPose(pose,geometry);
        const target=measured||predicted;
        const rms=Math.sqrt(predicted.reduce((sum,v,i)=>sum+(v-Number(target[i]))**2,0)/6);
        const clearance=ringOpeningIntrusion(pose,geometry,options);
        candidates.push({pose,yawDeg:deg,twistDirection:'COUNTER_CLOCKWISE_POSITIVE_WORLD_Z',orientation,
          referenceAnchorOrientation:anchorOrientation,
          translationEstimateSource:measured?'six-length-linearized-fit':'fallback-initial-translation',
          initialResidualRms:rms,clearance,clearanceScore:rms+clearance.penaltyMm});
      }
    }
    // Severe intrusion is rejected only when at least one non-severe seed
    // exists. If every seed intrudes, retain them all and use the soft penalty
    // so the search cannot dead-end solely because of this heuristic.
    const hasNonSevere=candidates.some(c=>!c.clearance.severe);
    const ranked=hasNonSevere?candidates.filter(c=>!c.clearance.severe):candidates;
    ranked.sort((a,b)=>a.clearanceScore-b.clearanceScore || a.initialResidualRms-b.initialResidualRms || a.yawDeg-b.yawDeg);
    return ranked;
  }

  function solvePlatformPoseFromStrutLengthsWithSurgeonViewInitialization(lengths, options){
    options=options||{};
    assertVector(lengths,6,'strut lengths');
    const radius=options.anchorRadius===undefined?113.5:options.anchorRadius;
    const hardware=options.hardware||root.DEFAULT_SIMULATION_HARDWARE;
    let resolvedHardware=options.resolvedHardware||null;
    if(!options.geometry && !resolvedHardware && root.HardwareGeometryProvider &&
       typeof root.HardwareGeometryProvider.getResolvedHardware==='function'){
      const resolved=root.HardwareGeometryProvider.getResolvedHardware({anchorRadius:radius,hardware});
      if(resolved && resolved.supported) resolvedHardware=resolved.resolvedHardware;
    }
    let geometry=options.geometry || (resolvedHardware && resolvedHardware.solverInterface) || null;
    if(!geometry){
      if(typeof root.buildSimulationAttachmentPoints!=='function') throw new Error('No ResolvedHardware supplied and legacy geometry adapter is unavailable');
      geometry=root.buildSimulationAttachmentPoints(radius,hardware);
    }
    const referenceRole=String(options.referenceRole||'PROXIMAL').toUpperCase();
    const distalReference=referenceRole==='DISTAL';
    const anchorOrientation=distalReference?referenceAnchorOrientation(geometry):null;
    const candidates=buildSurgeonViewInitialPoses(geometry,{...options,lengths,referenceRole});
    if(!candidates.length){
      const anchorValid=distalReference && referenceAnchorOrientationPasses(anchorOrientation,Number.isFinite(options.orientationMarginMm)?Math.max(0,options.orientationMarginMm):0.5);
      return {success:false,converged:false,reason:distalReference&&!anchorValid?'distal-reference-anchor-order-invalid':'no-seed-satisfies-six-surgeon-view-constraints-S1-to-S6',
        seedCount:0,referenceRole,referenceAnchorOrientation:anchorOrientation,
        orientationConvention:distalReference?'fixed distal-master reference-anchor order; yaw selected by six-length FK and clearance':'S1/S2 standard Front View; S3/S4 and S5/S6 local views facing their proximal attachment regions'};
    }
    const maxSeeds=Math.max(1,Math.min(candidates.length,Number(options.maxSeeds)||24));
    let best=null,attempted=0,orientationRejected=0;
    for(const candidate of candidates.slice(0,maxSeeds)){
      attempted++;
      const result=solvePlatformPoseFromStrutLengths(lengths,{...options,
        geometry,resolvedHardware,initialPose:candidate.pose});
      const finalOrientation=surgeonViewOrientation(result.pose,geometry);
      result.initialYawDeg=candidate.yawDeg;
      result.initialClearance=candidate.clearance;
      result.initialClearanceScore=candidate.clearanceScore;
      result.initialOrientation=candidate.orientation;
      result.finalOrientation=finalOrientation;
      result.referenceRole=referenceRole;
      result.referenceAnchorOrientation=anchorOrientation;
      result.orientationConvention=distalReference
        ? 'fixed distal-master reference-anchor order; yaw selected by six-length FK, bounds and clearance'
        : 'S1/S2 standard Front View; S3/S4 and S5/S6 local views facing their proximal attachment regions';
      result.seedCount=candidates.length;
      result.seedAttempts=attempted;
      const orientationValid=distalReference
        ? referenceAnchorOrientationPasses(anchorOrientation,0)
        : orientationPasses(finalOrientation,0);
      if(result.success && !orientationValid){orientationRejected++;result.success=false;result.converged=false;result.reason=distalReference?'converged-pose-reference-anchor-order-invalid':'converged-pose-violates-surgeon-view-S1-to-S6-orientation';}
      if(!best || result.residualRms<best.residualRms || (result.success&&!best.success)) best=result;
      if(result.success) break;
    }
    best.seedAttempts=attempted;
    best.orientationRejectedSolutions=orientationRejected;
    best.clearanceRanking='soft inward penalty; severe seeds excluded only when a non-severe seed exists';
    best.clearanceFallbackUsed=candidates.every(c=>c.clearance && c.clearance.severe);
    return best;
  }

  function solvePlatformPoseFromStrutLengths(lengths, options){
    options=options||{};
    assertVector(lengths,6,'strut lengths');
    if(typeof root.simTransformPoint!=='function')
      throw new Error('Load shared.js before mechanics.js; simTransformPoint() is missing');

    const radius=options.anchorRadius===undefined?113.5:options.anchorRadius;
    const hardware=options.hardware||root.DEFAULT_SIMULATION_HARDWARE;
    // H5.3.7: consume the immutable shared runtime contract directly.
    // Explicit geometry remains supported for isolated numerical tests.
    let resolvedHardware=options.resolvedHardware||null;
    if(!options.geometry && !resolvedHardware && root.HardwareGeometryProvider &&
       typeof root.HardwareGeometryProvider.getResolvedHardware==='function'){
      const resolved=root.HardwareGeometryProvider.getResolvedHardware({anchorRadius:radius,hardware});
      if(resolved && resolved.supported) resolvedHardware=resolved.resolvedHardware;
    }
    let geometry=options.geometry || (resolvedHardware && resolvedHardware.solverInterface) || null;
    if(!geometry){
      if(typeof root.buildSimulationAttachmentPoints!=='function')
        throw new Error('No ResolvedHardware supplied and legacy geometry adapter is unavailable');
      geometry=root.buildSimulationAttachmentPoints(radius,hardware);
    }
    const bounds=options.bounds||DEFAULT_BOUNDS;
    const scales=options.scales||DEFAULT_SCALES;
    const initial=(options.initialPose||DEFAULT_INITIAL_POSE).slice();
    const maxIterations=options.maxIterations||160;
    const tolerance=options.tolerance===undefined?1e-9:options.tolerance;
    const lengthTolerance=options.lengthTolerance===undefined?1e-5:options.lengthTolerance;
    if(!Array.isArray(geometry.ptsPAbs)||geometry.ptsPAbs.length!==6||!Array.isArray(geometry.ptsDLocal)||geometry.ptsDLocal.length!==6)
      throw new Error('Mechanical geometry must contain six paired attachment points');
    if(!Array.isArray(bounds)||bounds.length!==6||!Array.isArray(scales)||scales.length!==6)
      throw new Error('Bounds and scales must each contain six entries');

    let p=initial.map((v,i)=>Math.max(bounds[i][0],Math.min(bounds[i][1],v)));
    const clamp=(v,i)=>Math.max(bounds[i][0],Math.min(bounds[i][1],v));
    const residual=pose=>calculateStrutLengthsFromPose(pose,geometry).map((v,i)=>v-lengths[i]);
    let r=residual(p), cost=squaredNorm(r), lambda=options.initialDamping||1e-3;
    let accepted=0, rejected=0, converged=false, reason='maximum-iterations';
    let iteration=0;

    for(;iteration<maxIterations;iteration++){
      const J=Array.from({length:6},()=>Array(6).fill(0));
      for(let j=0;j<6;j++){
        const h=(j<3?1e-3:1e-6)*scales[j];
        const plus=p.slice(), minus=p.slice();
        plus[j]=clamp(p[j]+h,j); minus[j]=clamp(p[j]-h,j);
        const denom=plus[j]-minus[j];
        if(Math.abs(denom)<1e-15) continue;
        const rp=residual(plus), rm=residual(minus);
        for(let i=0;i<6;i++) J[i][j]=(rp[i]-rm[i])/denom*scales[j];
      }
      const A=Array.from({length:6},()=>Array(6).fill(0));
      const g=Array(6).fill(0);
      for(let j=0;j<6;j++){
        for(let i=0;i<6;i++) g[j]+=J[i][j]*r[i];
        for(let k=0;k<6;k++) for(let i=0;i<6;i++) A[j][k]+=J[i][j]*J[i][k];
      }
      const gradMax=Math.max(...g.map(Math.abs));
      if(gradMax<tolerance){converged=true;reason='gradient-tolerance';break;}

      let acceptedThisRound=false;
      for(let trial=0;trial<14;trial++){
        const M=A.map((row,i)=>row.map((v,j)=>v+(i===j?lambda*Math.max(A[i][i],1e-8):0)));
        const delta=solveLinear(M,g.map(v=>-v));
        if(!delta){lambda*=10;rejected++;continue;}
        const candidate=p.map((v,i)=>clamp(v+delta[i]*scales[i],i));
        const stepNorm=Math.hypot(...candidate.map((v,i)=>(v-p[i])/scales[i]));
        if(stepNorm<1e-11){converged=true;reason='step-tolerance';acceptedThisRound=true;break;}
        const rc=residual(candidate), cc=squaredNorm(rc);
        if(Number.isFinite(cc)&&cc<cost){
          const improvement=cost-cc;
          p=candidate;r=rc;cost=cc;lambda=Math.max(lambda/3,1e-12);accepted++;acceptedThisRound=true;
          if(Math.sqrt(cost/6)<=lengthTolerance){converged=true;reason='length-residual-tolerance';}
          else if(improvement<=tolerance*Math.max(1,cost)){converged=true;reason='cost-improvement-tolerance';}
          break;
        }
        lambda*=10;rejected++;
      }
      if(converged) break;
      if(!acceptedThisRound){reason='no-improving-step';break;}
    }

    const predicted=calculateStrutLengthsFromPose(p,geometry);
    const errors=predicted.map((v,i)=>v-lengths[i]);
    const rms=Math.sqrt(squaredNorm(errors)/6);
    const maxAbs=Math.max(...errors.map(Math.abs));
    const success=converged || rms<=lengthTolerance;
    return {
      pose:p,
      transform:poseToTransform(p),
      predictedStrutLengths:predicted,
      residuals:errors,
      objective:squaredNorm(errors),
      residualRms:rms,
      residualMaxAbs:maxAbs,
      iterations:iteration,
      acceptedSteps:accepted,
      rejectedSteps:rejected,
      damping:lambda,
      success,
      converged:success,
      reason:success?(converged?reason:'length-residual-tolerance'):reason,
      parameterization:'translation-plus-rotation-vector',
      rotationConvention:'R=exp([w]x), column vectors, radians',
      hardwareConfigurationFingerprint:resolvedHardware && resolvedHardware.configurationFingerprint || null,
      hardwareContractVersion:resolvedHardware && resolvedHardware.contractVersion || null
    };
  }

  const api={
    rotationMatrixFromVector,
    poseToTransform,
    calculateStrutLengthsFromPose,
    assessKinematicObservability,
    solvePlatformPoseFromStrutLengths,
    surgeonViewOrientation,
    referenceAnchorOrientation,
    referenceAnchorOrientationPasses,
    estimateTranslationForYaw,
    ringOpeningIntrusion,
    buildSurgeonViewInitialPoses,
    solvePlatformPoseFromStrutLengthsWithSurgeonViewInitialization
  };
  // Keep the extended FK/initialization surface separately so a later planner
  // adapter cannot accidentally erase the surgeon-view initialization methods.
  root.__HexapodMechanicsExtendedAPI=Object.assign({},root.__HexapodMechanicsExtendedAPI||{},api);
  root.HexapodMechanics=Object.assign({},root.HexapodMechanics||{},api);
  if(typeof module!=='undefined'&&module.exports) module.exports=root.HexapodMechanics;
})(typeof window!=='undefined'?window:globalThis);

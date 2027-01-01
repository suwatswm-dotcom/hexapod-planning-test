(function(root){
  'use strict';

  const IDENTITY = [0,1,2,3,4,5];
  const STRUT_IDS = ['S1','S2','S3','S4','S5','S6'];

  function rotatePointZ(point, angleDeg){
    const a = Number(angleDeg) * Math.PI / 180;
    const c = Math.cos(a), s = Math.sin(a);
    return [
      c * Number(point[0]) - s * Number(point[1]),
      s * Number(point[0]) + c * Number(point[1]),
      Number(point[2] || 0)
    ];
  }

  function transformPointToDistalSolverFrame(point, angleDeg){
    const rotated=rotatePointZ(point,angleDeg);
    // DISTAL exchanges the fixed/moving fragment roles. Its solver-local
    // axial direction is therefore reflected relative to the physical ring.
    return [rotated[0],rotated[1],-rotated[2]];
  }

  function frameTransferMatrix(angleDeg, reflectAxial){
    const a=Number(angleDeg)*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    return [[c,-s,0,0],[s,c,0,0],[0,0,reflectAxial?-1:1,0],[0,0,0,1]];
  }

  function circularAngleDeg(x, y){
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function maxAbs(values){
    return Math.max(0, ...values.map(v => Math.abs(Number(v) || 0)));
  }

  function distalReferenceRule(resolvedHardware){
    const ref = resolvedHardware && resolvedHardware.hardwareRef || {};
    const cfg = resolvedHardware && resolvedHardware.configuration || {};
    const proximalCfg = cfg.rings && cfg.rings.proximal || cfg.proximal || {};
    const distalCfg = cfg.rings && cfg.rings.distal || cfg.distal || {};
    const proximalMount = String(proximalCfg.mountLocation || '').toUpperCase();
    const distalMount = String(distalCfg.mountLocation || '').toUpperCase();
    const physicalMasterRole = String(resolvedHardware && resolvedHardware.masterTabRingRole || cfg.masterTabRingRole || '').toUpperCase();

    if(ref.hardwareId !== 'project.hexapod.measured-standard' || ref.revision !== '2.0.3'){
      throw new Error('Distal reference geometry adapter currently supports project.hexapod.measured-standard revision 2.0.3 only.');
    }

    if(physicalMasterRole === 'DISTAL'){
      if(proximalCfg.ringType !== 'FULL' || distalCfg.ringType !== 'FULL' ||
         !['TAB','RING'].includes(proximalMount) || distalMount !== 'TAB' ||
         distalCfg.tabLayoutId !== 'MASTER_PLUS_TWO_STANDARD'){
        throw new Error('DISTAL master reference requires a FULL distal MASTER_PLUS_TWO_STANDARD TAB; proximal mount must be TAB or RING.');
      }

      // Identify the physical master anterior pair from resolver feature identity,
      // not from a fixed S1/S2 assumption or a mount-pair lookup table.
      const struts = resolvedHardware.struts || {};
      const solverIds = resolvedHardware.solverInterface && resolvedHardware.solverInterface.strutIds || STRUT_IDS;
      if(solverIds.length !== 6 || solverIds.some((sid,i)=>sid !== STRUT_IDS[i])){
        throw new Error('DISTAL reference adapter requires canonical physical S1-S6 solverInterface order.');
      }
      const masterPair = solverIds.filter(sid => {
        const featureId = String(struts[sid] && struts[sid].distal && struts[sid].distal.featureId || '');
        return /TAB_MASTER_ANTERIOR/.test(featureId);
      });
      if(masterPair.length !== 2){
        throw new Error('DISTAL master reference requires exactly two resolved TAB_MASTER_ANTERIOR attachment features; found ' + masterPair.length + '.');
      }
      const featureRecords = masterPair.map(strutId => {
        const endpoint = struts[strutId] && struts[strutId].distal;
        const p = endpoint && endpoint.hingeCenterPositionMm;
        if(!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)){
          throw new Error('Missing finite resolved distal hinge centre for master feature strut ' + strutId + '.');
        }
        return { strutId, featureId: endpoint.featureId, point: p.slice() };
      });
      // Keep a deterministic left-to-right order in the reference frame.
      featureRecords.sort((a,b) => a.point[0] - b.point[0]);
      const midpoint = [
        (featureRecords[0].point[0] + featureRecords[1].point[0]) / 2,
        (featureRecords[0].point[1] + featureRecords[1].point[1]) / 2
      ];
      const midpointAngle = circularAngleDeg(midpoint[0], midpoint[1]);
      const frameRotationDeg = ((90 - midpointAngle + 540) % 360) - 180;
      const pairIndices = featureRecords.map(x => solverIds.indexOf(x.strutId));
      const remainingIndices = solverIds.map((_,i)=>i).filter(i=>!pairIndices.includes(i));
      const newToOld = pairIndices.concat(remainingIndices);
      if(new Set(newToOld).size !== 6 || newToOld.length !== 6){
        throw new Error('Resolved master-pair selection did not produce a unique six-strut permutation.');
      }
      return {
        frameRotationDeg,
        newToOld,
        selectedOldPair: featureRecords.map(x=>x.strutId),
        selectedFeatureIds: featureRecords.map(x=>x.featureId),
        reason: 'DISTAL master anterior pair selected from resolved feature IDs and normalized to local anterior (+Y) from its resolved physical midpoint.',
        componentClockingDeg: {
          proximal: Number(resolvedHardware.assembly && resolvedHardware.assembly.proximalComponentToAttachmentFrameAngleDeg),
          distal: Number(resolvedHardware.assembly && resolvedHardware.assembly.distalComponentToAttachmentFrameAngleDeg)
        }
      };
    }
    if(physicalMasterRole !== 'PROXIMAL'){
      throw new Error('Physical masterTabRingRole must be PROXIMAL or DISTAL.');
    }

    // Preserve the existing proximal-master normalization rules unchanged.
    if(distalMount === 'TAB'){
      return {
        frameRotationDeg: 60,
        newToOld: [1,2,5,0,3,4],
        selectedOldPair: ['S2','S3'],
        reason: proximalMount === 'RING'
          ? 'Distal standard-tab pair normalized from its assembled -60-degree component clocking.'
          : 'Distal standard-tab pair normalized from its assembled -60-degree component clocking.'
      };
    }
    if(distalMount === 'RING' && proximalMount === 'TAB'){
      return {
        frameRotationDeg: 180,
        newToOld: [3,4,1,2,5,0],
        selectedOldPair: ['S4','S5'],
        reason: 'Distal ring-hole reference pair normalized from the TAB/RING catalog layout.'
      };
    }
    if(distalMount === 'RING' && proximalMount === 'RING'){
      return {
        frameRotationDeg: 240,
        newToOld: [3,4,1,2,5,0],
        selectedOldPair: ['S4','S5'],
        reason: 'Distal ring-hole reference pair normalized from the RING/RING catalog layout; physical approval remains separate.'
      };
    }
    throw new Error('Unsupported proximal/distal mount combination for distal reference conversion: ' + proximalMount + '/' + distalMount);
  }

  function freezeDeep(value){
    if(!value || typeof value!=='object' || Object.isFrozen(value)) return value;
    Object.keys(value).forEach(key=>freezeDeep(value[key]));
    return Object.freeze(value);
  }

  function buildReferenceGeometryContract(resolvedHardware, geometry, rule){
    const newToOld=rule.newToOld.slice();
    if(newToOld.length!==6 || new Set(newToOld).size!==6 || newToOld.some(i=>!Number.isInteger(i)||i<0||i>5)){
      throw new Error('Reference geometry contract requires a valid six-strut physical permutation.');
    }
    return Object.freeze({
      contractType:'HexapodReferenceGeometryContract',
      schemaVersion:'1.1.0',
      referenceRole:'DISTAL',
      sourceResolvedHardware:resolvedHardware,
      sourceSolverInterface:resolvedHardware.solverInterface,
      solverInterface:geometry,
      sourceConfigurationFingerprint:resolvedHardware.configurationFingerprint||null,
      resolverVersion:resolvedHardware.resolverVersion||null,
      hardwareContractVersion:resolvedHardware.contractVersion||null,
      hardwareRef:Object.freeze({
        hardwareId:resolvedHardware.hardwareRef?.hardwareId||null,
        revision:resolvedHardware.hardwareRef?.revision||null
      }),
      topology:Object.freeze({
        masterTabRingRole:resolvedHardware.masterTabRingRole||resolvedHardware.configuration?.masterTabRingRole||null,
        proximalMountLocation:resolvedHardware.configuration?.rings?.proximal?.mountLocation||resolvedHardware.configuration?.proximal?.mountLocation||null,
        distalMountLocation:resolvedHardware.configuration?.rings?.distal?.mountLocation||resolvedHardware.configuration?.distal?.mountLocation||null
      }),
      frameRotationDeg:Number(rule.frameRotationDeg),
      frameTransfer:freezeDeep(frameTransferMatrix(rule.frameRotationDeg,true)),
      selectedOldPair:Object.freeze((rule.selectedOldPair||[]).slice()),
      selectedFeatureIds:Object.freeze((rule.selectedFeatureIds||[]).slice()),
      componentClockingDeg:rule.componentClockingDeg ? Object.freeze({...rule.componentClockingDeg}) : null,
      referenceRuleReason:rule.reason||null,
      newToOldStrutIndices:Object.freeze(newToOld),
      newToOldStrutIds:Object.freeze(newToOld.map(i=>STRUT_IDS[i]))
    });
  }

  function build(resolvedHardware, referenceRole){
    const role = String(referenceRole || 'PROXIMAL').toUpperCase();
    if(!resolvedHardware || !resolvedHardware.solverInterface){
      throw new Error('Reference geometry adapter requires a resolved hardware object.');
    }
    const source = resolvedHardware.solverInterface;
    if(!Array.isArray(source.ptsPAbs) || source.ptsPAbs.length !== 6 || !Array.isArray(source.ptsDLocal) || source.ptsDLocal.length !== 6){
      throw new Error('Resolved hardware solver interface must contain six proximal and six distal points.');
    }

    if(role === 'PROXIMAL'){
      return {
        referenceRole: role,
        geometry: source,
        frameRotationDeg: 0,
        frameTransfer: frameTransferMatrix(0,false),
        newToOld: IDENTITY.slice(),
        oldToNew: IDENTITY.slice(),
        newToOldStrutIds: STRUT_IDS.slice(),
        selectedOldPair: null,
        sourceResolvedHardware: resolvedHardware,
        validation: { valid: true, selectedPairCenterDeg: null, warnings: [] }
      };
    }
    if(role !== 'DISTAL') throw new Error('referenceRole must be PROXIMAL or DISTAL.');

    const rule = distalReferenceRule(resolvedHardware);
    const G = rule.frameRotationDeg;
    const perm = rule.newToOld.slice();
    const geometry = freezeDeep({
      // F = G*J, J=diag(1,1,-1): both swapped endpoint sets are expressed
      // in the same distal-reference solver frame before FK.
      ptsPAbs: perm.map(i => transformPointToDistalSolverFrame(source.ptsDLocal[i], G)),
      ptsDLocal: perm.map(i => transformPointToDistalSolverFrame(source.ptsPAbs[i], G))
    });
    const oldToNew = Array(6);
    perm.forEach((oldIndex, newIndex) => { oldToNew[oldIndex] = newIndex; });

    const p1 = geometry.ptsPAbs[0], p2 = geometry.ptsPAbs[1];
    const centerAngle = circularAngleDeg((p1[0]+p2[0])/2, (p1[1]+p2[1])/2);
    const angleError = Math.abs(((centerAngle - 90 + 540) % 360) - 180);
    const warnings = [];
    if(angleError > 1e-6) warnings.push('Selected distal reference pair is not normalized to anterior in the reference-local frame.');
    if(String(resolvedHardware.configuration?.rings?.proximal?.mountLocation || resolvedHardware.configuration?.proximal?.mountLocation).toUpperCase() === 'RING' &&
       String(resolvedHardware.configuration?.rings?.distal?.mountLocation || resolvedHardware.configuration?.distal?.mountLocation).toUpperCase() === 'RING'){
      warnings.push('RING/RING geometry is numerically supported by this adapter but requires separate manufacturer/physical hardware approval.');
    }

    const referenceGeometryContract=buildReferenceGeometryContract(resolvedHardware,geometry,rule);
    return {
      referenceRole: role,
      geometry,
      referenceGeometryContract,
      frameRotationDeg: G,
      frameTransfer: frameTransferMatrix(G,true),
      newToOld: perm,
      oldToNew,
      newToOldStrutIds: perm.map(i => STRUT_IDS[i]),
      selectedOldPair: rule.selectedOldPair,
      selectedFeatureIds: rule.selectedFeatureIds || null,
      sourceResolvedHardware: resolvedHardware,
      validation: { valid: angleError <= 1e-6, selectedPairCenterDeg: centerAngle, selectedPairAngleErrorDeg: angleError, warnings }
    };
  }

  function toReferenceStrutOrder(oldLengths, adapter){
    if(!Array.isArray(oldLengths) || oldLengths.length !== 6) throw new Error('Expected six physical strut lengths.');
    return adapter.newToOld.map(i => Number(oldLengths[i]));
  }

  function toPhysicalStrutOrder(referenceLengths, adapter){
    if(!Array.isArray(referenceLengths) || referenceLengths.length !== 6) throw new Error('Expected six reference-order strut lengths.');
    const out = Array(6);
    adapter.newToOld.forEach((oldIndex, newIndex) => { out[oldIndex] = Number(referenceLengths[newIndex]); });
    return out;
  }

  const api = { build, toReferenceStrutOrder, toPhysicalStrutOrder, distalReferenceRule, buildReferenceGeometryContract };
  root.HexapodReferenceGeometryAdapter = Object.assign({}, root.HexapodReferenceGeometryAdapter || {}, api);
  if(typeof module !== 'undefined' && module.exports) module.exports = root.HexapodReferenceGeometryAdapter;
})(typeof window !== 'undefined' ? window : globalThis);

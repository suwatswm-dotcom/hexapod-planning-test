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

  function circularAngleDeg(x, y){
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function maxAbs(values){
    return Math.max(0, ...values.map(v => Math.abs(Number(v) || 0)));
  }

  function distalReferenceRule(resolvedHardware){
    const ref = resolvedHardware && resolvedHardware.hardwareRef || {};
    const cfg = resolvedHardware && resolvedHardware.configuration || {};
    const proximalMount = String((cfg.rings && cfg.rings.proximal && cfg.rings.proximal.mountLocation) || (cfg.proximal && cfg.proximal.mountLocation) || '').toUpperCase();
    const distalMount = String((cfg.rings && cfg.rings.distal && cfg.rings.distal.mountLocation) || (cfg.distal && cfg.distal.mountLocation) || '').toUpperCase();
    const physicalMasterRole = String(resolvedHardware && resolvedHardware.masterTabRingRole || cfg.masterTabRingRole || '').toUpperCase();

    if(ref.hardwareId !== 'project.hexapod.measured-standard' || ref.revision !== '2.0.3'){
      throw new Error('Distal reference geometry adapter currently supports project.hexapod.measured-standard revision 2.0.3 only.');
    }
    if(physicalMasterRole === 'DISTAL' && proximalMount === 'RING' && distalMount === 'TAB'){
      const proximalCfg = cfg.rings && cfg.rings.proximal || cfg.proximal || {};
      const distalCfg = cfg.rings && cfg.rings.distal || cfg.distal || {};
      const assembly = resolvedHardware.assembly || {};
      const proximalAngle = Number(assembly.proximalComponentToAttachmentFrameAngleDeg);
      const distalAngle = Number(assembly.distalComponentToAttachmentFrameAngleDeg);
      if(proximalCfg.ringType !== 'FULL' || distalCfg.ringType !== 'FULL' ||
         Math.abs(proximalAngle) > 1e-8 || Math.abs(distalAngle + 60) > 1e-8){
        throw new Error('R1384 candidate requires FULL RING/TAB and resolver clocking proximal 0 degrees, distal -60 degrees.');
      }
      return {
        frameRotationDeg: 60,
        newToOld: [0,1,2,3,4,5],
        selectedOldPair: ['S1','S2'],
        reason: 'R1384 isolated RING-proximal / TAB-distal physical distal-master candidate; distal S1/S2 master-tab pair normalized to anterior.'
      };
    }
    if(physicalMasterRole === 'DISTAL'){
      const proximalCfg = cfg.rings && cfg.rings.proximal || cfg.proximal || {};
      const distalCfg = cfg.rings && cfg.rings.distal || cfg.distal || {};
      const assembly = resolvedHardware.assembly || {};
      const proximalAngle = Number(assembly.proximalComponentToAttachmentFrameAngleDeg);
      const distalAngle = Number(assembly.distalComponentToAttachmentFrameAngleDeg);
      if(proximalCfg.mountLocation !== 'TAB' || distalCfg.mountLocation !== 'TAB' ||
         proximalCfg.ringType !== 'FULL' || distalCfg.ringType !== 'FULL' ||
         proximalCfg.tabLayoutId !== 'THREE_STANDARD' ||
         distalCfg.tabLayoutId !== 'MASTER_PLUS_TWO_STANDARD'){
        throw new Error('R1339 distal-master reference geometry currently supports FULL TAB/TAB only, with THREE_STANDARD proximal and MASTER_PLUS_TWO_STANDARD distal layouts.');
      }
      if(Math.abs(proximalAngle + 60) > 1e-8 || Math.abs(distalAngle) > 1e-8){
        throw new Error('R1339 distal-master assembly clocking must be proximal -60 degrees and distal 0 degrees.');
      }
      return {
        frameRotationDeg: 0,
        newToOld: [0,1,2,3,4,5],
        selectedOldPair: ['S1','S2'],
        reason: 'Physical distal master tab transferred from the original proximal master layout; S1/S2 master-tab hinge pair is already anterior in the distal reference frame.'
      };
    }
    if(physicalMasterRole !== 'PROXIMAL'){
      throw new Error('Physical masterTabRingRole must be PROXIMAL or DISTAL.');
    }

    // R1325 reference-frame normalization derived from the R1304 resolver's
    // physical feature coordinates. It rotates the selected distal reference
    // pair to the local anterior (+Y) position; CASE.mounting.master_rotation
    // then retains its existing patient-anterior mounting meaning.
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
      schemaVersion:'1.0.0',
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
      frameRotationDeg:Number(rule.frameRotationDeg),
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
      ptsPAbs: perm.map(i => rotatePointZ(source.ptsDLocal[i], G)),
      ptsDLocal: perm.map(i => rotatePointZ(source.ptsPAbs[i], G))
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
      newToOld: perm,
      oldToNew,
      newToOldStrutIds: perm.map(i => STRUT_IDS[i]),
      selectedOldPair: rule.selectedOldPair,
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

  const api = { adapterImplementationId:'R1384_RING_TAB_DISTAL_MASTER_TEST', build, toReferenceStrutOrder, toPhysicalStrutOrder, distalReferenceRule, buildReferenceGeometryContract };
  root.HexapodReferenceGeometryAdapter = Object.assign({}, root.HexapodReferenceGeometryAdapter || {}, api);
  if(typeof module !== 'undefined' && module.exports) module.exports = root.HexapodReferenceGeometryAdapter;
})(typeof window !== 'undefined' ? window : globalThis);

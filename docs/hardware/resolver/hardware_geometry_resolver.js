/*
 * H3.2 isolated geometry resolver for the R2 hardware configuration model.
 * No production consumers, FK/IK, planner, CASE persistence or renderer are changed.
 *
 * Coordinate convention follows the existing production attachment builder:
 * ring-local XY uses x=r*cos(angle), y=r*sin(angle), with the anterior direction
 * at +Y (90 degrees from +X). The MAXFRAME 0-degree-anterior convention is also
 * returned explicitly as a separate semantic angle; do not confuse the two.
 */
(function (root) {
  'use strict';
  const catalogApi = typeof module !== 'undefined' && module.exports
    ? require('../catalog/hardware_catalog_r2.js') : root.HardwareCatalogR2;
  const configApi = typeof module !== 'undefined' && module.exports
    ? require('./hardware_configuration.js') : root.HardwareConfiguration;
  const STRUT_IDS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
  const DEG = Math.PI / 180;
  const clone = x => JSON.parse(JSON.stringify(x));
  const roundZero = n => Math.abs(n) < 1e-12 ? 0 : n;

  function pointAt(radiusMm, angleFromPositiveXDeg, zMm) {
    const a = angleFromPositiveXDeg * DEG;
    return [roundZero(radiusMm * Math.cos(a)), roundZero(radiusMm * Math.sin(a)), zMm];
  }
  function rotateXY(point, angleDeg) {
    const a = angleDeg * DEG, c = Math.cos(a), s = Math.sin(a);
    return [roundZero(point[0] * c - point[1] * s), roundZero(point[0] * s + point[1] * c), point[2]];
  }
  function offsetForHole(tab, holeNumber1Based) {
    if (!Number.isInteger(holeNumber1Based) || holeNumber1Based < 1 || holeNumber1Based > tab.holeCount) return null;
    // Preserve the established tab numbering: hole 1 is the leftmost
    // physical hole in the tab layout, and numbering proceeds to the right.
    // This symmetric layout is the TEST143/144 geometry; do not apply the
    // separate ring-hole numbering convention to tab features.
    return (holeNumber1Based - (tab.holeCount + 1) / 2) * tab.holeSpacingDeg;
  }
  function expandRingFeatures(component, role, tabLayoutId) {
    const g = component.geometry;
    const rolePrefix = role.toUpperCase();
    const pattern = g.ringMountFeatures.pattern;
    const numbering = g.ringMountFeatures.numbering;
    const numberingValid = Boolean(numbering && Number.isFinite(numbering.referenceAngleDeg) &&
      ['COUNTER_CLOCKWISE', 'CLOCKWISE'].includes(numbering.direction));
    const declaredDefaults = g.ringMountFeatures.defaultPhysicalHoleNumbersByTabLayout || {};
    const declaredAlternatives = g.ringMountFeatures.alternativePhysicalHoleNumbersByTabLayout || {};
    const defaultNumbers = new Set(Object.values(declaredDefaults[tabLayoutId] || {}).map(Number));
    const alternativeNumbers = new Set((declaredAlternatives[tabLayoutId] || []).map(Number));
    const ringMountFeatures = Array.from({ length: pattern.count }, (_, i) => {
      const angle = pattern.startAngleDeg + i * pattern.stepAngleDeg;
      if (!numberingValid) {
        return {
          featureId: rolePrefix + '_RING_POSITION_' + String(i + 1).padStart(2, '0'),
          featureType: 'ring-hole-position-un-numbered',
          physicalHoleNumber1Based: null,
          angleFromPositiveXDeg: angle,
          angleFromAnteriorDeg: 90 - angle,
          coordinateFrame: rolePrefix.toLowerCase() + '-ring-component-local',
          positionMm: pointAt(pattern.centerRadiusMm, angle, 0),
          diameterMm: pattern.holeDiameterMm,
          approvalStatus: g.ringMountFeatures.approvalStatus,
          physicalNumberingStatus: 'UNNUMBERED_DIAGNOSTIC_POSITION_ONLY'
        };
      }
      const delta = numbering.direction === 'COUNTER_CLOCKWISE'
        ? ((angle - numbering.referenceAngleDeg) % 360 + 360) % 360
        : ((numbering.referenceAngleDeg - angle) % 360 + 360) % 360;
      const physicalNumber = Math.round(delta / pattern.stepAngleDeg) % pattern.count + 1;
      const reconstructedDelta = ((physicalNumber - 1) * pattern.stepAngleDeg);
      if (Math.abs(reconstructedDelta - delta) > 1e-7) {
        throw new Error('Ring-hole angle does not align with the declared physical numbering pattern.');
      }
      return {
        featureId: rolePrefix + '_RING_HOLE_' + String(physicalNumber).padStart(2, '0'),
        featureType: 'ring-mount-hole',
        physicalHoleNumber1Based: physicalNumber,
        angleFromPositiveXDeg: angle,
        angleFromAnteriorDeg: 90 - angle,
        coordinateFrame: rolePrefix.toLowerCase() + '-ring-component-local',
        positionMm: pointAt(pattern.centerRadiusMm, angle, 0),
        diameterMm: pattern.holeDiameterMm,
        approvalStatus: g.ringMountFeatures.approvalStatus,
        selectionClass: defaultNumbers.has(physicalNumber) ? 'DEFAULT' : (alternativeNumbers.has(physicalNumber) ? 'ALTERNATIVE' : 'UNCLASSIFIED'),
        physicalNumberingStatus: 'USER_CONFIRMED_RING_CENTRELINE_COUNTER_CLOCKWISE'
      };
    });
    const layout = g.tabLayouts[tabLayoutId];
    const tabFeatures = [];
    for (const tab of layout.tabs) {
      for (let hole = 1; hole <= tab.holeCount; hole++) {
        const offset = offsetForHole(tab, hole);
        const angle = tab.centerAngleDeg + offset;
        const isSelected = tab.role === 'MASTER'
          ? (tab.strutHoleNumbers1Based || []).includes(hole)
          : (tab.standardSelectedHoleNumbers1Based || []).includes(hole);
        tabFeatures.push({
          featureId: rolePrefix + '_TAB_' + tab.tabId + '_HOLE_' + hole,
          featureType: 'tab-hole', tabId: tab.tabId, tabRole: tab.role,
          physicalHoleNumber1Based: hole, angularOffsetFromTabCenterDeg: offset,
          angleFromPositiveXDeg: angle, angleFromAnteriorDeg: 90 - angle,
          coordinateFrame: rolePrefix.toLowerCase() + '-ring-component-local',
          positionMm: pointAt(g.tabGeometry.holeCenterRadiusMm, angle, 0),
          diameterMm: g.tabGeometry.holeDiameterMm,
          standardStrutCandidate: Boolean(isSelected),
          physicalNumberingStatus: 'user-confirmed: existing left-to-right tab-hole numbering; geometry preserved'
        });
      }
    }
    return { ringMountFeatures, tabFeatures, tabLayoutId, tabHoleCount: tabFeatures.length, ringNumberingValid: numberingValid };
  }

  function usesR1291Topology(hardwareRevision) {
    const revision=String(hardwareRevision||'2.0.2');
    const parts=revision.split('.').map(v=>Number(v));
    return (parts[0]>2)||(parts[0]===2&&(parts[1]>0||(parts[1]===0&&parts[2]>=2)));
  }

  function usesR1292Topology(hardwareRevision) {
    const parts=String(hardwareRevision||'2.0.2').split('.').map(v=>Number(v));
    return (parts[0]>2)||(parts[0]===2&&(parts[1]>0||(parts[1]===0&&parts[2]>=3)));
  }

  function buildDefaultTabProfile(masterRole, hardwareRevision) {
    masterRole = masterRole || 'PROXIMAL';
    const useR1292=usesR1292Topology(hardwareRevision);
    const useR1291=usesR1291Topology(hardwareRevision);
    const masterPairs = useR1291 ? {
      S1: ['MASTER_ANTERIOR', 5], S2: ['MASTER_ANTERIOR', 3],
      S3: ['STANDARD_RIGHT', 3], S4: ['STANDARD_RIGHT', 1],
      S5: ['STANDARD_LEFT', 3], S6: ['STANDARD_LEFT', 1]
    } : {
      S1: ['MASTER_ANTERIOR', 3], S2: ['MASTER_ANTERIOR', 5],
      S3: ['STANDARD_LEFT', 1], S4: ['STANDARD_LEFT', 3],
      S5: ['STANDARD_RIGHT', 1], S6: ['STANDARD_RIGHT', 3]
    };
    if(useR1292){
      // The distal component is presented at -60° in the assembled frame.
      // Use role-specific component-local assignments so S1 is front-left and
      // S2 front-right after assembly, while preserving distal tab pairs
      // S6/S1, S2/S3 and S4/S5.
      const proximalStandardPairs = {
        S1:['STANDARD_ANTERIOR',3], S2:['STANDARD_ANTERIOR',1],
        S3:['STANDARD_RIGHT',3], S4:['STANDARD_RIGHT',1],
        S5:['STANDARD_LEFT',3], S6:['STANDARD_LEFT',1]
      };
      const distalStandardPairs = {
        S1:['STANDARD_LEFT',1], S2:['STANDARD_ANTERIOR',3],
        S3:['STANDARD_ANTERIOR',1], S4:['STANDARD_RIGHT',3],
        S5:['STANDARD_RIGHT',1], S6:['STANDARD_LEFT',3]
      };
      // R1357: for a DISTAL-master frame, use the reciprocal standard-tab
      // traversal on the proximal ring. This is the same P2/D2 topology
      // exercised by the R1345 production-path regression test.
      // The physical attachment convention remains subject to hardware review.
      const proxPairs=masterRole==='PROXIMAL'?masterPairs:distalStandardPairs;
      const distPairs=masterRole==='DISTAL'?masterPairs:distalStandardPairs;
      const out={};
      for(const sid of STRUT_IDS){
        out[sid]={
          proximalFeatureId:'PROXIMAL_TAB_'+proxPairs[sid][0]+'_HOLE_'+proxPairs[sid][1],
          distalFeatureId:'DISTAL_TAB_'+distPairs[sid][0]+'_HOLE_'+distPairs[sid][1]
        };
      }
      return out;
    }
    const standardPairs = useR1291 ? {
      S1: ['STANDARD_ANTERIOR', 1], S2: ['STANDARD_RIGHT', 3],
      S3: ['STANDARD_RIGHT', 1], S4: ['STANDARD_LEFT', 3],
      S5: ['STANDARD_LEFT', 1], S6: ['STANDARD_ANTERIOR', 3]
    } : {
      S1: ['STANDARD_ANTERIOR', 3], S2: ['STANDARD_LEFT', 1],
      S3: ['STANDARD_LEFT', 3], S4: ['STANDARD_RIGHT', 1],
      S5: ['STANDARD_RIGHT', 3], S6: ['STANDARD_ANTERIOR', 1]
    };
    const out = {};
    for (const sid of STRUT_IDS) {
      const p = masterRole === 'PROXIMAL' ? masterPairs[sid] : standardPairs[sid];
      const d = masterRole === 'DISTAL' ? masterPairs[sid] : standardPairs[sid];
      out[sid] = {
        proximalFeatureId: 'PROXIMAL_TAB_' + p[0] + '_HOLE_' + p[1],
        distalFeatureId: 'DISTAL_TAB_' + d[0] + '_HOLE_' + d[1]
      };
    }
    return out;
  }

  // Catalog-owned ring-mount defaults. The catalog declares the physical
  // hole number for each strut and tab layout; this resolver only converts
  // those declarations into role-specific stable feature IDs.
  function buildDefaultAttachmentProfile(configuration) {
    const masterRole = configuration.masterTabRingRole || 'PROXIMAL';
    const tabProfile = buildDefaultTabProfile(masterRole, configuration.hardwareRef && configuration.hardwareRef.revision);
    const result = {};
    for (const sid of STRUT_IDS) {
      result[sid] = {
        proximalFeatureId: tabProfile[sid].proximalFeatureId,
        distalFeatureId: tabProfile[sid].distalFeatureId
      };
    }
    for (const role of ['PROXIMAL', 'DISTAL']) {
      const key = role.toLowerCase();
      const ringCfg = configuration.rings && configuration.rings[key];
      if (!ringCfg || ringCfg.mountLocation !== 'RING') continue;
      const component = catalogApi.getComponent(ringCfg.componentId, ringCfg.componentRevision);
      if (!component) throw new Error(role + ' ring component unavailable for ring-mount default selection.');
      const layoutId = ringCfg.tabLayoutId || (masterRole === role ? 'MASTER_PLUS_TWO_STANDARD' : 'THREE_STANDARD');
      const expanded = expandRingFeatures(component, role, layoutId);
      const ringMountSpec=component.geometry.ringMountFeatures;
      const declared = ringMountSpec.defaultPhysicalHoleNumbersByTabLayout || {};
      const roleDeclared=ringMountSpec.defaultPhysicalHoleNumbersByTabLayoutAndRingRole;
      const assignment = usesR1292Topology(configuration.hardwareRef && configuration.hardwareRef.revision) && roleDeclared && roleDeclared[role]
        ? roleDeclared[role][layoutId]
        : declared[layoutId];
      if (!assignment) {
        throw new Error(role + ' ring has no Frame Hardware default ring-hole assignment for tab layout ' + layoutId + '.');
      }
      const selected = STRUT_IDS.map(sid => {
        const holeNumber = Number(assignment[sid]);
        return expanded.ringMountFeatures.find(f => f.physicalHoleNumber1Based === holeNumber) || null;
      });
      if (selected.some(f => !f) || new Set(selected.map(f => f.featureId)).size !== 6) {
        throw new Error(role + ' Frame Hardware default ring-hole assignment must contain six distinct available physical holes.');
      }
      STRUT_IDS.forEach((sid, i) => {
        const featureId = selected[i].featureId;
        if (role === 'PROXIMAL') result[sid].proximalFeatureId = featureId;
        else result[sid].distalFeatureId = featureId;
      });
    }
    return result;
  }


  // Used only to identify historical automatically-generated R1266 profiles
  // during migration. Current defaults are read exclusively from the catalog.
  function nearestRingFeatureAtAngle(features, targetAngle) {
    return features.slice().sort((a, b) => {
      const da = Math.abs(((a.angleFromPositiveXDeg - targetAngle + 540) % 360) - 180);
      const db = Math.abs(((b.angleFromPositiveXDeg - targetAngle + 540) % 360) - 180);
      return da - db;
    })[0] || null;
  }

  // Reconstruct the R1266 default ring profile solely to recognize and migrate
  // those old automatically-generated tab-adjacent IDs. Other valid saved IDs
  // are treated as user selections and preserved.
  function buildLegacyR1266RingProfile(configuration) {
    const masterRole = configuration.masterTabRingRole || 'PROXIMAL';
    const legacyMasterPairs = {
      S1: ['MASTER_ANTERIOR', 5], S2: ['MASTER_ANTERIOR', 3],
      S3: ['STANDARD_RIGHT', 3], S4: ['STANDARD_RIGHT', 1],
      S5: ['STANDARD_LEFT', 3], S6: ['STANDARD_LEFT', 1]
    };
    const legacyStandardPairs = {
      S1: ['STANDARD_LEFT', 1], S2: ['STANDARD_ANTERIOR', 3],
      S3: ['STANDARD_ANTERIOR', 1], S4: ['STANDARD_RIGHT', 3],
      S5: ['STANDARD_RIGHT', 1], S6: ['STANDARD_LEFT', 3]
    };
    const legacyTab = {};
    for (const sid of STRUT_IDS) {
      const pp = masterRole === 'PROXIMAL' ? legacyMasterPairs[sid] : legacyStandardPairs[sid];
      const dp = masterRole === 'DISTAL' ? legacyMasterPairs[sid] : legacyStandardPairs[sid];
      legacyTab[sid] = {
        proximalFeatureId: 'PROXIMAL_TAB_' + pp[0] + '_HOLE_' + pp[1],
        distalFeatureId: 'DISTAL_TAB_' + dp[0] + '_HOLE_' + dp[1]
      };
    }
    const legacy = JSON.parse(JSON.stringify(legacyTab));
    for (const role of ['PROXIMAL', 'DISTAL']) {
      const key = role.toLowerCase(), cfg = configuration.rings && configuration.rings[key];
      if (!cfg || cfg.mountLocation !== 'RING') continue;
      const component = catalogApi.getComponent(cfg.componentId, cfg.componentRevision);
      if (!component) continue;
      const layoutId = cfg.tabLayoutId || (masterRole === role ? 'MASTER_PLUS_TWO_STANDARD' : 'THREE_STANDARD');
      const expanded = expandRingFeatures(component, role, layoutId);
      for (const sid of STRUT_IDS) {
        const field = role === 'PROXIMAL' ? 'proximalFeatureId' : 'distalFeatureId';
        const tabFeature = expanded.tabFeatures.find(f => f.featureId === legacy[sid][field]);
        if (!tabFeature) continue;
        const oldCandidate = nearestRingFeatureAtAngle(expanded.ringMountFeatures, tabFeature.angleFromPositiveXDeg);
        if (oldCandidate) legacy[sid][field] = oldCandidate.featureId;
      }
    }
    return legacy;
  }

  function buildLegacyR1267TabProfile(configuration) {
    const masterRole = configuration.masterTabRingRole || 'PROXIMAL';
    const masterPairs = {
      S1:['MASTER_ANTERIOR',3], S2:['MASTER_ANTERIOR',5],
      S3:['STANDARD_LEFT',1], S4:['STANDARD_LEFT',3],
      S5:['STANDARD_RIGHT',1], S6:['STANDARD_RIGHT',3]
    };
    const standardPairs = {
      S1:['STANDARD_ANTERIOR',3], S2:['STANDARD_LEFT',1],
      S3:['STANDARD_LEFT',3], S4:['STANDARD_RIGHT',1],
      S5:['STANDARD_RIGHT',3], S6:['STANDARD_ANTERIOR',1]
    };
    const out={};
    for(const sid of STRUT_IDS){
      const pp=masterRole==='PROXIMAL'?masterPairs[sid]:standardPairs[sid];
      const dp=masterRole==='DISTAL'?masterPairs[sid]:standardPairs[sid];
      out[sid]={
        proximalFeatureId:'PROXIMAL_TAB_'+pp[0]+'_HOLE_'+pp[1],
        distalFeatureId:'DISTAL_TAB_'+dp[0]+'_HOLE_'+dp[1]
      };
    }
    return out;
  }

  function buildLegacyR1267RingProfile(configuration) {
    const out=buildLegacyR1267TabProfile(configuration);
    const oldNumbers={S1:29,S2:37,S3:45,S4:5,S5:13,S6:21};
    for(const role of ['PROXIMAL','DISTAL']){
      const cfg=configuration.rings&&configuration.rings[role.toLowerCase()];
      if(!cfg||cfg.mountLocation!=='RING')continue;
      const field=role==='PROXIMAL'?'proximalFeatureId':'distalFeatureId';
      for(const sid of STRUT_IDS) out[sid][field]=role+'_RING_HOLE_'+String(oldNumbers[sid]).padStart(2,'0');
    }
    return out;
  }

  function buildLegacyR1269CatalogRingProfile(configuration) {
    const out=buildLegacyR1267TabProfile(configuration);
    const oldByLayout={
      THREE_STANDARD:{S1:18,S2:32,S3:34,S4:48,S5:2,S6:16},
      MASTER_PLUS_TWO_STANDARD:{S1:32,S2:34,S3:48,S4:2,S5:16,S6:18}
    };
    for(const role of ['PROXIMAL','DISTAL']){
      const cfg=configuration.rings&&configuration.rings[role.toLowerCase()];
      if(!cfg||cfg.mountLocation!=='RING')continue;
      const layout=cfg.tabLayoutId||(configuration.masterTabRingRole===role?'MASTER_PLUS_TWO_STANDARD':'THREE_STANDARD');
      const assignment=oldByLayout[layout];
      if(!assignment)continue;
      const field=role==='PROXIMAL'?'proximalFeatureId':'distalFeatureId';
      for(const sid of STRUT_IDS) out[sid][field]=role+'_RING_HOLE_'+String(assignment[sid]).padStart(2,'0');
    }
    return out;
  }


  // Exact R1292 role-keyed ring-hole defaults are a known migration source.
  // R1292 assigned holes at the tab-hole angles. Migrate only a strong, unique
  // per-role signature so custom physical hole choices remain untouched.
  function buildLegacyR1292CatalogProfile(configuration) {
    const out=buildDefaultTabProfile(configuration.masterTabRingRole||'PROXIMAL', '2.0.2');
    const oldByRoleAndLayout={
      PROXIMAL:{
        THREE_STANDARD:{S1:26,S2:24,S3:10,S4:8,S5:42,S6:40},
        MASTER_PLUS_TWO_STANDARD:{S1:26,S2:24,S3:10,S4:8,S5:42,S6:40}
      },
      DISTAL:{
        THREE_STANDARD:{S1:40,S2:26,S3:24,S4:10,S5:8,S6:42},
        MASTER_PLUS_TWO_STANDARD:{S1:26,S2:24,S3:10,S4:8,S5:42,S6:40}
      }
    };
    for(const role of ['PROXIMAL','DISTAL']){
      const cfg=configuration.rings&&configuration.rings[role.toLowerCase()];
      if(!cfg||cfg.mountLocation!=='RING')continue;
      const layout=cfg.tabLayoutId||(configuration.masterTabRingRole===role?'MASTER_PLUS_TWO_STANDARD':'THREE_STANDARD');
      const assignment=oldByRoleAndLayout[role][layout];
      if(!assignment)continue;
      const field=role==='PROXIMAL'?'proximalFeatureId':'distalFeatureId';
      for(const sid of STRUT_IDS) out[sid][field]=role+'_RING_HOLE_'+String(assignment[sid]).padStart(2,'0');
    }
    return out;
  }

  // Exact R1291 default profiles are a known migration source for R1292.
  // Only a strong, unique historical signature is migrated; custom choices stay.
  function buildLegacyR1291CatalogProfile(configuration) {
    const out=buildDefaultTabProfile(configuration.masterTabRingRole||'PROXIMAL','2.0.2');
    const oldByLayout={
      THREE_STANDARD:{S1:32,S2:18,S3:16,S4:2,S5:48,S6:34},
      MASTER_PLUS_TWO_STANDARD:{S1:18,S2:16,S3:2,S4:48,S5:34,S6:32}
    };
    for(const role of ['PROXIMAL','DISTAL']){
      const cfg=configuration.rings&&configuration.rings[role.toLowerCase()];
      if(!cfg||cfg.mountLocation!=='RING')continue;
      const layout=cfg.tabLayoutId||(configuration.masterTabRingRole===role?'MASTER_PLUS_TWO_STANDARD':'THREE_STANDARD');
      const assignment=oldByLayout[layout];
      if(!assignment)continue;
      const field=role==='PROXIMAL'?'proximalFeatureId':'distalFeatureId';
      for(const sid of STRUT_IDS) out[sid][field]=role+'_RING_HOLE_'+String(assignment[sid]).padStart(2,'0');
    }
    return out;
  }

  function adaptAttachmentSelection(configuration, existing) {
    let fallback;
    try {
      fallback=buildDefaultAttachmentProfile(configuration);
    } catch (error) {
      // A ring revision without physical hole numbering has no safe ring default.
      // Keep tab IDs only as a non-selected fallback; resolve() reports the
      // explicit ringNumberingValid error before attempting to use those IDs.
      fallback=buildDefaultTabProfile(configuration.masterTabRingRole||'PROXIMAL',configuration.hardwareRef&&configuration.hardwareRef.revision);
    }
    if(!existing)return fallback;
    // Distal-master TAB/TAB configurations carry an explicit cross-ring transfer
    // of the original physical tab/hole selections. The 5/8 component inherits
    // the Full-ring tab coordinates, so the same feature-identity check applies.
    // The generic R1291/R1292 migration signatures are role-default heuristics
    // and can silently rewrite those transferred identities. Preserve the
    // explicit transfer when all twelve selected feature IDs exist in their
    // declared physical ring layouts; resolve() performs the remaining
    // uniqueness and mount-mode validation.
    const r1339DistalMasterTransfer =
      usesR1292Topology(configuration.hardwareRef && configuration.hardwareRef.revision) &&
      configuration.masterTabRingRole === 'DISTAL' &&
      configuration.rings &&
      configuration.rings.proximal && configuration.rings.distal &&
      configuration.rings.proximal.mountLocation === 'TAB' &&
      configuration.rings.distal.mountLocation === 'TAB' &&
      ['FULL','FIVE_EIGHTHS'].includes(configuration.rings.proximal.ringType) &&
      ['FULL','FIVE_EIGHTHS'].includes(configuration.rings.distal.ringType) &&
      configuration.rings.proximal.tabLayoutId === 'THREE_STANDARD' &&
      configuration.rings.distal.tabLayoutId === 'MASTER_PLUS_TWO_STANDARD';
    if(r1339DistalMasterTransfer){
      const preserved={};
      let complete=true;
      for(const sid of STRUT_IDS){
        const pair=existing[sid];
        if(!pair || typeof pair.proximalFeatureId!=='string' || typeof pair.distalFeatureId!=='string'){
          complete=false; break;
        }
        preserved[sid]={proximalFeatureId:pair.proximalFeatureId,distalFeatureId:pair.distalFeatureId};
      }
      if(complete){
        for(const role of ['PROXIMAL','DISTAL']){
          const key=role.toLowerCase(), cfg=configuration.rings[key];
          const component=catalogApi.getComponent(cfg.componentId,cfg.componentRevision);
          if(!component){complete=false;break;}
          const expanded=expandRingFeatures(component,role,cfg.tabLayoutId);
          const validIds=new Set(expanded.tabFeatures.map(feature=>feature.featureId));
          const field=role==='PROXIMAL'?'proximalFeatureId':'distalFeatureId';
          if(STRUT_IDS.some(sid=>!validIds.has(preserved[sid][field]))){complete=false;break;}
        }
      }
      if(complete)return preserved;
    }
    const legacyProfiles=[
      buildLegacyR1266RingProfile(configuration),
      buildLegacyR1267TabProfile(configuration),
      buildLegacyR1267RingProfile(configuration),
      buildLegacyR1269CatalogRingProfile(configuration),
      ...(usesR1292Topology(configuration.hardwareRef&&configuration.hardwareRef.revision)
        ? [buildLegacyR1291CatalogProfile(configuration), buildLegacyR1292CatalogProfile(configuration)]
        : [])
    ];
    const bestLegacyProfileByRole={proximal:null,distal:null};
    if(usesR1291Topology(configuration.hardwareRef&&configuration.hardwareRef.revision)){
      for(const role of ['PROXIMAL','DISTAL']){
        const field=role==='PROXIMAL'?'proximalFeatureId':'distalFeatureId';
        let best=null,bestCount=0,tied=false;
        for(const profile of legacyProfiles){
          const count=STRUT_IDS.filter(sid=>existing[sid]&&existing[sid][field]===profile[sid][field]).length;
          if(count>bestCount){best=profile;bestCount=count;tied=false;}
          else if(count===bestCount&&count>0&&best&&STRUT_IDS.some(sid=>profile[sid][field]!==best[sid][field])) tied=true;
        }
        // Require a strong, unique legacy-profile signature. This migrates
        // mostly-default profiles with a small number of custom overrides,
        // but never repairs an arbitrary duplicate/invalid selection.
        if(bestCount>=5&&!tied) bestLegacyProfileByRole[role.toLowerCase()]=best;
      }
    }
    const adapted={};
    for(const sid of STRUT_IDS){
      const pair=existing[sid];
      if(!pair)continue;
      adapted[sid]={};
      for(const role of ['PROXIMAL','DISTAL']){
        const key=role.toLowerCase();
        const field=role==='PROXIMAL'?'proximalFeatureId':'distalFeatureId';
        const cfg=configuration.rings[key];
        const component=catalogApi.getComponent(cfg.componentId,cfg.componentRevision);
        const layoutId=cfg.tabLayoutId||(configuration.masterTabRingRole===role?'MASTER_PLUS_TWO_STANDARD':'THREE_STANDARD');
        const expanded=expandRingFeatures(component,role,layoutId);
        const requested=pair[field];
        let catalogRingDefaultId=null;
        if(cfg.mountLocation==='TAB'){
          try{
            const ringModeConfiguration=clone(configuration);
            ringModeConfiguration.rings[key].mountLocation='RING';
            catalogRingDefaultId=buildDefaultAttachmentProfile(ringModeConfiguration)[sid][field];
          }catch(_){ /* Keep incompatible custom IDs visible to resolver validation. */ }
        }
        const switchingFromDefaultRing=cfg.mountLocation==='TAB'&&requested===catalogRingDefaultId;
        // Migrate each exact legacy default feature independently. This allows
        // a CASE to retain custom choices on some struts while updating only
        // those struts that still carry a known generated default identity.
        const selectedLegacyProfile=bestLegacyProfileByRole[key];
        const isLegacyDefaultFeature=Boolean(selectedLegacyProfile&&
          selectedLegacyProfile[sid]&&selectedLegacyProfile[sid][field]===requested);
        if((cfg.mountLocation==='RING'&&expanded.tabFeatures.some(f=>f.featureId===requested))||
           isLegacyDefaultFeature||switchingFromDefaultRing){
          adapted[sid][field]=fallback[sid][field];
        }else{
          adapted[sid][field]=requested;
        }
      }
    }
    return adapted;
  }

  function resolve(input, options) {
    options = options || {};
    if (!input || typeof input !== 'object') throw new TypeError('Resolver input object is required.');
    const configuration = (input.schemaVersion === '2.0.0' || input.schemaVersion === '2.1.0') && input.rings
      ? input : configApi.normalize(input);
    const errors = [...configuration.validation.errors];
    const warnings = [...configuration.validation.warnings];
    // Defensive enforcement for callers that pass a schema-normalized object
    // directly and bypass HardwareConfiguration.normalize().
    const topologyRings = configuration.rings || {};
    const topologyProximal = topologyRings.proximal || {};
    const topologyDistal = topologyRings.distal || {};
    if (configuration.hardwareRef?.revision === '2.0.3' && typeof configApi.isSupportedRingConfiguration === 'function' &&
        !configApi.isSupportedRingConfiguration(configuration.masterTabRingRole, topologyProximal, topologyDistal)) {
      errors.push('Resolver rejected unsupported physical mount topology/ring configuration: master ring must be FULL/FIVE_EIGHTHS TAB; opposite ring must be FULL TAB/RING or FIVE_EIGHTHS TAB.');
    }
    const hardware = catalogApi.getHardware(configuration.hardwareRef.hardwareId, configuration.hardwareRef.revision);
    if (!hardware) throw new Error('Hardware definition/revision not found.');
    const componentByRole = {};
    const featureByRole = {};
    for (const role of ['PROXIMAL', 'DISTAL']) {
      const cfg = configuration.rings[role.toLowerCase()];
      if (!cfg) { errors.push(role + ' ring configuration is missing.'); continue; }
      const component = catalogApi.getComponent(cfg.componentId, cfg.componentRevision);
      if (!component) { errors.push(role + ' component revision is missing.'); continue; }
      componentByRole[role] = component;
      const expanded = expandRingFeatures(component, role, cfg.tabLayoutId || 'THREE_STANDARD');
      featureByRole[role] = expanded;
    }
    if (errors.length || !componentByRole.PROXIMAL || !componentByRole.DISTAL || !featureByRole.PROXIMAL || !featureByRole.DISTAL) {
      const invalid = { resolverVersion: '3.4.0', hardwareRef: clone(configuration.hardwareRef), masterTabRingRole: configuration.masterTabRingRole, components: {}, struts: {}, solverInterface: { strutIds: STRUT_IDS.slice(), ptsPAbs: [], ptsDLocal: [] }, validation: { valid: false, errors, warnings } };
      if (options.freeze !== false) deepFreeze(invalid);
      if (options.throwOnInvalid) { const e = new Error('Hardware geometry resolution failed: ' + errors.join(' | ')); e.validation = invalid.validation; throw e; }
      return invalid;
    }
    const masterRole = configuration.masterTabRingRole;
    const existingSelection = configuration.strutAttachments || input.strutAttachments || null;
    const selection = adaptAttachmentSelection(configuration, existingSelection);
    const used = new Set();
    const struts = {};
    const endpointOffsets = { proximal: -17.0, distal: 17.0 };
    // R1304: the R1291 between-tab ring-hole profile changes the component-local
    // attachment positions. For the default master-tab-on-proximal topology,
    // apply the owner-observed mounting-dependent component clocking:
    //   TAB/TAB   -> proximal 0°,  distal -60° (legacy assembled reference)
    //   TAB/RING  -> proximal 0°,  distal   0° (distal ring +60° from legacy)
    //   RING/TAB  -> proximal +60°, distal -60°
    //   RING/RING -> proximal +60°, distal -60°
    // R1339 adds the verified FULL TAB/TAB distal-master transfer below.
    // Other distal-master mount combinations retain legacy defaults.
    const useR1304MountClocking = usesR1292Topology(configuration.hardwareRef && configuration.hardwareRef.revision);
    const distalMasterTabTab = useR1304MountClocking &&
      configuration.masterTabRingRole === 'DISTAL' &&
      configuration.rings.proximal.mountLocation === 'TAB' &&
      configuration.rings.distal.mountLocation === 'TAB' &&
      ['FULL','FIVE_EIGHTHS'].includes(configuration.rings.proximal.ringType) &&
      ['FULL','FIVE_EIGHTHS'].includes(configuration.rings.distal.ringType);
    // Distal-master TAB/TAB assembly retains the established R1339 transfer: P2
    // inherits D1 and is clocked -60 degrees; D2 inherits P1 and is clocked
    // 0 degrees. This also applies to provisional 5/8 rings because their tab
    // coordinates are explicitly inherited from the Full-ring component.
    // R1450 resolves the previously deferred DISTAL-master RING/TAB path:
    // the physical distal master-tab component uses 0 degrees. The legacy
    // -60 degree value rotated the tab's component-to-attachment frame away
    // from the anterior/medial clinical direction for this role-swapped
    // topology. Keep all PROXIMAL-master topology rules and explicit overrides.
    const distalMasterTabRingTab = useR1304MountClocking &&
      configuration.masterTabRingRole === 'DISTAL' &&
      configuration.rings.proximal.mountLocation === 'RING' &&
      configuration.rings.distal.mountLocation === 'TAB' &&
      ['FULL','FIVE_EIGHTHS'].includes(configuration.rings.proximal.ringType) &&
      ['FULL','FIVE_EIGHTHS'].includes(configuration.rings.distal.ringType);
    const defaultProximalAssemblyAngle = distalMasterTabTab ? -60.0 :
      (useR1304MountClocking && configuration.masterTabRingRole === 'PROXIMAL' &&
       configuration.rings.proximal.mountLocation === 'RING' ? 60.0 : 0.0);
    const defaultDistalAssemblyAngle = (distalMasterTabTab || distalMasterTabRingTab) ? 0.0 :
      (useR1304MountClocking && configuration.masterTabRingRole === 'PROXIMAL' &&
       configuration.rings.proximal.mountLocation === 'TAB' &&
       configuration.rings.distal.mountLocation === 'RING' ? 0.0 : -60.0);
    const assemblyAngles = {
      proximal: Number.isFinite(input.proximalComponentToAttachmentFrameAngleDeg)
        ? input.proximalComponentToAttachmentFrameAngleDeg
        : defaultProximalAssemblyAngle,
      distal: Number.isFinite(input.distalComponentToAttachmentFrameAngleDeg)
        ? input.distalComponentToAttachmentFrameAngleDeg
        : defaultDistalAssemblyAngle
    };
    for (const sid of STRUT_IDS) {
      const pair = selection[sid];
      if (!pair) { errors.push(sid + ' attachment selection is missing.'); continue; }
      const endpoints = {};
      for (const role of ['PROXIMAL', 'DISTAL']) {
        const roleKey = role.toLowerCase();
        const cfg = configuration.rings[roleKey];
        const featureId = role === 'PROXIMAL' ? pair.proximalFeatureId : pair.distalFeatureId;
        if (!featureId) { errors.push(sid + ' ' + roleKey + ' feature selection is missing.'); continue; }
        if (cfg.mountLocation === 'RING' && !featureByRole[role].ringNumberingValid) {
          errors.push(role + ' ring-mount requires valid physical ring-hole numbering metadata.');
          continue;
        }
        const pool = cfg.mountLocation === 'RING' ? featureByRole[role].ringMountFeatures : featureByRole[role].tabFeatures;
        const feature = pool.find(f => f.featureId === featureId);
        if (!feature) { errors.push(sid + ' ' + roleKey + ' feature not found for selected mount mode: ' + featureId); continue; }
        if (used.has(roleKey + ':' + featureId)) errors.push(roleKey + ' physical feature selected more than once: ' + featureId);
        used.add(roleKey + ':' + featureId);
        const angle = assemblyAngles[roleKey];
        const physical = clone(feature.positionMm);
        const rotatedHole = rotateXY(physical, angle);
        const hinge = [rotatedHole[0], rotatedHole[1], endpointOffsets[roleKey]];
        endpoints[roleKey] = {
          featureId,
          featureType: feature.featureType,
          physicalFeaturePositionMm: physical,
          physicalFeatureCoordinateFrame: feature.coordinateFrame,
          attachmentFrameAngleOffsetDeg: angle,
          hingeCenterPositionMm: hinge,
          hingeCenterCoordinateFrame: roleKey + '-attachment-local',
          ringCenterPlaneZMm: 0,
          ringFacePlanesZMm: [-componentByRole[role].geometry.ringBody.thicknessMm / 2, componentByRole[role].geometry.ringBody.thicknessMm / 2],
          hingeCenterOffsetFromRingCenterPlaneMm: Math.abs(endpointOffsets[roleKey]),
          hingeCenterDistanceBeyondOuterFaceMm: Math.abs(endpointOffsets[roleKey]) - componentByRole[role].geometry.ringBody.thicknessMm / 2
        };
      }
      if (endpoints.proximal && endpoints.distal) struts[sid] = { strutId: sid, proximal: endpoints.proximal, distal: endpoints.distal };
    }
    if (configuration.rings.proximal.mountLocation === 'RING' || configuration.rings.distal.mountLocation === 'RING') {
      warnings.push('Ring-mount feature positions are geometric candidates only; physical approval and default-hole designation remain unverified.');
    }
    for (const role of ['PROXIMAL', 'DISTAL']) {
      const component = componentByRole[role];
      if (component && component.ringType === 'FIVE_EIGHTHS') {
        warnings.push(role + ' uses provisional 5/8 ring geometry: dimensions and tab coordinates are inherited from Full ring; open-section boundaries are not yet represented as measured geometry.');
      }
    }
    if (masterRole === 'DISTAL' && !distalMasterTabTab && !distalMasterTabRingTab && input.distalComponentToAttachmentFrameAngleDeg == null) {
      warnings.push('Distal master-tab configuration outside the validated TAB/TAB and RING/TAB mount paths uses legacy component clocking; verify ring orientation before use.');
    }
    const result = {
      resolverVersion: '3.4.0',
      hardwareRef: clone(configuration.hardwareRef),
      masterTabRingRole: masterRole,
      coordinateConvention: clone(componentByRole.PROXIMAL.coordinateConvention),
      engineeringNotes: [
        'The 17 mm hinge-centre offset is user-confirmed from the ring centre plane; the 13 mm distance beyond the 8 mm-thick ring face is derived. Internal attachment-hardware geometry is not modeled.',
        'Patient LEFT is +X and patient RIGHT is -X. In an anterior front view, the viewer sees the patient from the front, so apparent viewer left/right is opposite the patient anatomical left/right.'
      ],
      configuration: clone(configuration),
      assembly: {
        proximalComponentToAttachmentFrameAngleDeg: assemblyAngles.proximal,
        distalComponentToAttachmentFrameAngleDeg: assemblyAngles.distal,
        proximalHingeCenterOffsetFromRingCenterPlaneMm: endpointOffsets.proximal,
        distalHingeCenterOffsetFromRingCenterPlaneMm: endpointOffsets.distal
      },
      components: {
        proximal: { componentId: componentByRole.PROXIMAL.componentId, revision: componentByRole.PROXIMAL.revision, tabLayoutId: configuration.rings.proximal.tabLayoutId, ringMountFeatures: featureByRole.PROXIMAL.ringMountFeatures, tabFeatures: featureByRole.PROXIMAL.tabFeatures },
        distal: { componentId: componentByRole.DISTAL.componentId, revision: componentByRole.DISTAL.revision, tabLayoutId: configuration.rings.distal.tabLayoutId, ringMountFeatures: featureByRole.DISTAL.ringMountFeatures, tabFeatures: featureByRole.DISTAL.tabFeatures }
      },
      struts,
      solverInterface: {
        strutIds: STRUT_IDS.slice(),
        ptsPAbs: STRUT_IDS.map(id => struts[id] && struts[id].proximal.hingeCenterPositionMm),
        ptsDLocal: STRUT_IDS.map(id => struts[id] && struts[id].distal.hingeCenterPositionMm)
      },
      validation: { valid: errors.length === 0, errors, warnings }
    };
    if (options.freeze !== false) deepFreeze(result);
    if (options.throwOnInvalid && errors.length) {
      const e = new Error('Hardware geometry resolution failed: ' + errors.join(' | '));
      e.validation = result.validation;
      throw e;
    }
    return result;
  }
  function deepFreeze(v) { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.keys(v).forEach(k => deepFreeze(v[k])); } return v; }
  const api = { resolve, expandRingFeatures, buildDefaultTabProfile, buildDefaultAttachmentProfile, adaptAttachmentSelection, STRUT_IDS };
  root.HardwareGeometryResolver = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

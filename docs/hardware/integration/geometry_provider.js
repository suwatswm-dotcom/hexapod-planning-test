/*
 * H5.1 production geometry provider.
 *
 * Routes the existing attachment-builder interface to the catalog resolver
 * for the measured standard hardware only. Unsupported/custom legacy inputs
 * fall back to the preserved legacy builder. No FK/IK equations are changed.
 */
(function(root){
  'use strict';
  const HARDWARE_ID = 'project.hexapod.measured-standard';
  const HARDWARE_REVISION = '2.0.3';
  const EXPECTED_ANCHOR_RADIUS_MM = 113.5;
  const cache = new Map();

  // Visual identity is derived from the selected mechanical strut type.
  // Keep this mapping aligned with shared.js collectFrame(). Unknown types
  // remain unresolved rather than silently receiving the SHORT baseline.
  function visualAssetForStrutType(type, existing){
    const known = {
      SHORT: {assetId:'asset.strut.standard.procedural-baseline', revision:'1.0.0'},
      MEDIUM: {assetId:'asset.strut.standard.visual-prototype-v3', revision:'2.0.2'}
    };
    const mapped = known[String(type || '').toUpperCase()];
    if (mapped) return {assetId:mapped.assetId, revision:mapped.revision};
    return existing && existing.assetId
      ? {assetId:String(existing.assetId), revision:String(existing.revision || '1.0.0')}
      : null;
  }

  function caseConfig(caseData){
    if (!caseData || typeof caseData !== 'object') {
      throw new Error('A current CASE object is required to persist hardware identity.');
    }
    if (!caseData.frame || typeof caseData.frame !== 'object') caseData.frame = {};
    const frame = caseData.frame;
    const cfg = frame.hardwareConfiguration || caseData.hardwareConfiguration;
    // A normalized CASE may store hardwareRef inside hardwareConfiguration
    // without the duplicate frame.hardwareRef field. Preserve that identity;
    // never silently replace a valid DISTAL configuration with catalog defaults.
    const identityCandidates = [frame.hardwareRef, caseData.hardwareRef, cfg && cfg.hardwareRef].filter(Boolean);
    const identityKey = value => String(value.hardwareId || '') + '@' + String(value.revision || '');
    const distinctIdentities = [...new Set(identityCandidates.map(identityKey))];
    if (distinctIdentities.length > 1) {
      throw new Error('CASE hardware identity conflict: frame/root hardwareRef and hardwareConfiguration.hardwareRef do not agree (' + distinctIdentities.join(' vs ') + ').');
    }
    const ref = identityCandidates[0] || null;
    let normalized;
    if (ref && cfg) {
      // Re-normalize every time: schemaVersion alone does not prove that the
      // hardware definition and each referenced component revision exist.
      normalized = root.HardwareConfiguration.normalize(Object.assign({}, cfg, {hardwareRef:ref, struts:buildCanonicalStruts(frame, cfg)}));
    } else {
      normalized = root.HardwareConfiguration.normalize(Object.assign({}, root.HardwareConfiguration.fromDefault(HARDWARE_ID, HARDWARE_REVISION), {struts:buildCanonicalStruts(frame, null)}));
    }
    // R1261: persist a complete default or user-selected physical feature map.
    // IDs are stable catalog feature identities, never screen coordinates.
    const attachmentSelection = root.HardwareGeometryResolver &&
      typeof root.HardwareGeometryResolver.buildDefaultAttachmentProfile === 'function'
      ? root.HardwareGeometryResolver.adaptAttachmentSelection(normalized, normalized.strutAttachments || null)
      : (normalized.strutAttachments || null);
    if (attachmentSelection) {
      normalized = root.HardwareConfiguration.normalize(Object.assign({}, normalized, {
        strutAttachments: attachmentSelection
      }));
    }
    // Persist an immutable catalog identity and normalized configuration in CASE.
    // These fields travel with ordinary CASE serialization/export/save operations.
    frame.hardwareRef = {
      hardwareId: normalized.hardwareRef.hardwareId,
      revision: normalized.hardwareRef.revision
    };
    frame.hardwareConfiguration = JSON.parse(JSON.stringify(normalized));
    const ordered = ['S1','S2','S3','S4','S5','S6'];
    if (ordered.every(id => normalized.struts && normalized.struts[id])) {
      frame.initial_strut_lengths = ordered.map(id => normalized.struts[id].initialLengthMm);
      delete frame.strutConfigurations;
    }
    delete frame.masterTabRingRole;
    delete frame.master_tab_position;
    delete frame.strut_size;

    // H5.2.1: keep the visible CASE Inspector synchronized with the same
    // in-memory CASE that now owns the persisted hardware identity.
    if (typeof root.updateCurrentCaseInspector === 'function') {
      root.updateCurrentCaseInspector();
    }
    if (root.dispatchEvent && typeof root.CustomEvent === 'function') {
      root.dispatchEvent(new root.CustomEvent('hardware-identity-committed', {
        detail: { hardwareRef: frame.hardwareRef, masterTabRingRole: normalized.masterTabRingRole }
      }));
    }
    return normalized;
  }


  function buildCanonicalStruts(frame, existingCfg){
    const catalog = root.HardwareStrutCatalog;
    const source = existingCfg && existingCfg.struts && typeof existingCfg.struts === 'object' ? existingCfg.struts : {};
    const legacy = Array.isArray(frame.strutConfigurations) ? frame.strutConfigurations : [];
    const lengths = Array.isArray(frame.initial_strut_lengths) ? frame.initial_strut_lengths : [];
    const result = {};
    for (let i=1;i<=6;i++) {
      const id = 'S' + i;
      const old = source[id] || legacy.find(x => String(x.strutId || '').toUpperCase() === id) || legacy[i-1] || {};
      const length = Number(old.initialLengthMm !== undefined ? old.initialLengthMm : lengths[i-1]);
      if (!Number.isFinite(length)) continue;
      const item = catalog && (catalog.getByComponentId(old.componentId) || catalog.getByType(old.type) || catalog.inferTypeForLength(length));
      if (item) {
        result[id] = {strutId:id, componentId:item.componentId, componentRevision:item.revision,
          family:item.family, type:item.type, productCode:item.productCode, initialLengthMm:length,
          minLengthMm:item.minLengthMm, maxLengthMm:item.maxLengthMm,
          visualAssetRef:visualAssetForStrutType(item.type, old.visualAssetRef)};
      } else {
        // Preserve a value that cannot yet be mapped; never invent a strut type.
        result[id] = {strutId:id, componentId:old.componentId || null,
          componentRevision:old.componentRevision || null, family:old.family || 'STANDARD',
          type:old.type || 'UNRESOLVED', productCode:old.productCode || null,
          initialLengthMm:length, minLengthMm:old.minLengthMm ?? null,
          maxLengthMm:old.maxLengthMm ?? null, catalogStatus:'UNRESOLVED',
          ...(old.visualAssetRef && old.visualAssetRef.assetId ? {
            visualAssetRef:{assetId:String(old.visualAssetRef.assetId),revision:String(old.visualAssetRef.revision || '1.0.0')}
          } : {})};
      }
    }
    return result;
  }

  // H5.2.3: explicit, post-validation CASE migration. This function does not
  // resolve geometry, refresh UI, dispatch events, or commit the CASE. The
  // validated installer calls it only after imported source fields have been
  // compared successfully, then performs the normal browser CASE commit.
  function migrateCaseIdentity(caseData){
    if (!caseData || typeof caseData !== 'object' || !caseData.frame || typeof caseData.frame !== 'object') {
      return {migrated:false, reason:'case-or-frame-unavailable'};
    }
    const frame = caseData.frame;
    const existingRef = frame.hardwareRef || caseData.hardwareRef ||
      (frame.hardwareConfiguration && frame.hardwareConfiguration.hardwareRef) || null;
    const existingCfg = frame.hardwareConfiguration || caseData.hardwareConfiguration || null;

    // The supported upgrade is deliberately narrow: measured-standard FULL
    // rings from known historical component revisions move to 1.0.4 and the
    // new hardware definition 2.0.3 (R1292 anterior S1/S2 front-pair topology).
    // Older catalog revisions remain immutable and resolvable until this
    // explicit CASE-import migration step is invoked.
    if (existingRef && existingRef.hardwareId !== HARDWARE_ID) {
      return {migrated:false, reason:'unsupported-hardware-id', hardwareRef:existingRef};
    }
    if (existingRef && !['2.0.0','2.0.1','2.0.2','2.0.3'].includes(String(existingRef.revision))) {
      return {migrated:false, reason:'unsupported-hardware-revision', hardwareRef:existingRef};
    }

    const diameters = [frame.proximal_ring_diameter, frame.distal_ring_diameter]
      .filter(v => v !== undefined && v !== null && v !== '')
      .map(Number);
    if (diameters.some(v => !Number.isFinite(v) || Math.abs(v - 180) > 1e-9)) {
      return {migrated:false, reason:'legacy-ring-diameter-not-supported-by-current-catalog-profile', diameters};
    }

    const sourceRef = existingRef || (existingCfg && existingCfg.hardwareRef) || null;
    const fromRingComponents = existingCfg && existingCfg.rings ? {
      proximal: {componentId:existingCfg.rings.proximal && existingCfg.rings.proximal.componentId, componentRevision:existingCfg.rings.proximal && existingCfg.rings.proximal.componentRevision},
      distal: {componentId:existingCfg.rings.distal && existingCfg.rings.distal.componentId, componentRevision:existingCfg.rings.distal && existingCfg.rings.distal.componentRevision}
    } : null;

    let base;
    try {
      if (existingCfg && sourceRef) {
        const rings = JSON.parse(JSON.stringify(existingCfg.rings || {}));
        for (const role of ['proximal','distal']) {
          const ring = rings[role];
          if (!ring) continue;
          if (ring.ringType === 'FULL' && ring.componentId === 'project.ring.full-measured') {
            const revision = String(ring.componentRevision || ring.revision || '');
            if (!['1.0.0','1.0.1','1.0.2','1.0.3','1.0.4'].includes(revision)) {
              return {migrated:false, reason:'unsupported-full-ring-component-revision', role, componentId:ring.componentId, componentRevision:revision};
            }
            ring.componentRevision = '1.0.4';
            delete ring.revision;
          }
        }
        base = {
          hardwareRef: {hardwareId:HARDWARE_ID, revision:HARDWARE_REVISION},
          masterTabRingRole: existingCfg.masterTabRingRole || frame.masterTabRingRole || 'PROXIMAL',
          proximal: rings.proximal,
          distal: rings.distal,
          struts: buildCanonicalStruts(frame, existingCfg),
          strutAttachments: existingCfg.strutAttachments ? JSON.parse(JSON.stringify(existingCfg.strutAttachments)) : null
        };
      } else {
        base = Object.assign({}, root.HardwareConfiguration.fromDefault(HARDWARE_ID, HARDWARE_REVISION), {
          struts: buildCanonicalStruts(frame, null)
        });
      }
      let normalized = root.HardwareConfiguration.normalize(base);
      const priorAttachments = existingCfg && existingCfg.strutAttachments
        ? JSON.parse(JSON.stringify(existingCfg.strutAttachments)) : null;
      const adaptedAttachments = root.HardwareGeometryResolver &&
        typeof root.HardwareGeometryResolver.adaptAttachmentSelection === 'function'
        ? root.HardwareGeometryResolver.adaptAttachmentSelection(normalized, priorAttachments)
        : (normalized.strutAttachments || null);
      if (adaptedAttachments) {
        normalized = root.HardwareConfiguration.normalize(Object.assign({}, normalized, {
          strutAttachments: adaptedAttachments
        }));
      }
      const attachmentTopologyChanged = Boolean(priorAttachments && adaptedAttachments &&
        JSON.stringify(priorAttachments) !== JSON.stringify(adaptedAttachments));
      const errors = normalized.validation && normalized.validation.errors || [];
      if (errors.length) return {migrated:false, reason:'canonical-hardware-validation-failed', errors};
      const ordered = ['S1','S2','S3','S4','S5','S6'];
      if (!ordered.every(id => normalized.struts && normalized.struts[id])) {
        return {migrated:false, reason:'six-physical-strut-measurements-required-for-migration'};
      }
      if (!ordered.every(id => normalized.struts[id].catalogStatus === 'RESOLVED')) {
        return {migrated:false, reason:'one-or-more-strut-components-unresolved'};
      }

      const originalLegacyMasterTabPosition = Object.prototype.hasOwnProperty.call(frame, 'master_tab_position')
        ? frame.master_tab_position : null;
      const roleSource = existingCfg && existingCfg.masterTabRingRole
        ? 'existing-canonical-CASE-value'
        : (frame.masterTabRingRole ? 'existing-CASE-value' : 'catalog-default-policy');
      const migrationRecord = {
        migrationId: 'measured-standard-hardware-revision-upgrade',
        migrationVersion: '2.0.1',
        fromHardwareRef: sourceRef ? {hardwareId:sourceRef.hardwareId, revision:sourceRef.revision} : null,
        toHardwareRef: {hardwareId:normalized.hardwareRef.hardwareId, revision:normalized.hardwareRef.revision},
        fromRingComponents,
        toRingComponents: {
          proximal: {componentId:normalized.rings.proximal.componentId, componentRevision:normalized.rings.proximal.componentRevision},
          distal: {componentId:normalized.rings.distal.componentId, componentRevision:normalized.rings.distal.componentRevision}
        },
        masterTabRingRole: {value:normalized.masterTabRingRole, source:roleSource},
        legacyMasterTabPosition: originalLegacyMasterTabPosition,
        fromStrutAttachments: priorAttachments,
        toStrutAttachments: adaptedAttachments,
        attachmentTopology: {
          from: sourceRef && sourceRef.revision === '2.0.2' ? 'R1291-or-custom' : 'R1267/R1269-or-custom',
          to: 'R1292-anterior-S1-S2-front-pair',
          defaultProfileChanged: attachmentTopologyChanged
        },
        preservedInitialStrutLengthsMm: ordered.map(id => normalized.struts[id].initialLengthMm)
      };
      const history = Array.isArray(frame.hardwareMigrationHistory) ? frame.hardwareMigrationHistory.slice() : [];
      const alreadyRecorded = history.some(x => x && x.migrationId === migrationRecord.migrationId &&
        x.toHardwareRef && x.toHardwareRef.revision === migrationRecord.toHardwareRef.revision);
      if (!alreadyRecorded && (sourceRef === null || sourceRef.revision !== HARDWARE_REVISION ||
          (fromRingComponents && ['proximal','distal'].some(role => fromRingComponents[role] &&
            fromRingComponents[role].componentId === 'project.ring.full-measured' &&
            fromRingComponents[role].componentRevision !== '1.0.4')) || originalLegacyMasterTabPosition !== null || attachmentTopologyChanged)) {
        history.push(migrationRecord);
      }

      frame.hardwareRef = {hardwareId:normalized.hardwareRef.hardwareId, revision:normalized.hardwareRef.revision};
      frame.hardwareConfiguration = JSON.parse(JSON.stringify(normalized));
      frame.hardwareMigrationHistory = history;
      frame.initial_strut_lengths = ordered.map(id => normalized.struts[id].initialLengthMm);
      delete frame.strutConfigurations;
      delete frame.masterTabRingRole;
      delete frame.master_tab_position;
      delete frame.strut_size;

      const isAlreadyCurrent = sourceRef && sourceRef.revision === HARDWARE_REVISION &&
        fromRingComponents && ['proximal','distal'].every(role => {
          const r = fromRingComponents[role];
          return r && (r.componentId !== 'project.ring.full-measured' || r.componentRevision === '1.0.4');
        }) && !migrationRecord.legacyMasterTabPosition && !attachmentTopologyChanged;
      return {
        migrated: !isAlreadyCurrent,
        alreadyCurrent: Boolean(isAlreadyCurrent),
        hardwareRef: frame.hardwareRef,
        masterTabRingRole: normalized.masterTabRingRole,
        migrationRecord: isAlreadyCurrent ? null : migrationRecord
      };
    } catch (error) {
      return {migrated:false, reason:'canonical-hardware-migration-failed', error:String(error && error.message || error)};
    }
  }

  function stableFingerprint(value){
    // Configuration is normalized before fingerprinting. FNV-1a provides a
    // compact diagnostic/cache identity; it is not a security hash.
    const text = JSON.stringify(value);
    let hash = 0x811c9dc5;
    for (let i=0;i<text.length;i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return 'hwcfg-fnv1a-' + hash.toString(16).padStart(8,'0');
  }

  function freezeDeep(value){
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    Object.freeze(value);
    Object.keys(value).forEach(key => freezeDeep(value[key]));
    return value;
  }

  function getResolvedHardware(options){
    options = options || {};
    const radius = Number(options.anchorRadius);
    if (!Number.isFinite(radius) || Math.abs(radius - EXPECTED_ANCHOR_RADIUS_MM) > 1e-9) {
      return {supported:false, reason:'anchor-radius-not-supported-by-H5.1-catalog-profile'};
    }
    if (options.hardware && root.DEFAULT_SIMULATION_HARDWARE &&
        JSON.stringify(options.hardware) !== JSON.stringify(root.DEFAULT_SIMULATION_HARDWARE)) {
      return {supported:false, reason:'custom-hardware-override-retains-legacy-builder'};
    }
    // R1342: callers may resolve an explicit CASE (for example, a planner
    // transaction operating on a staged CASE) without replacing the UI's
    // currently displayed CASE. The explicit object must take precedence.
    const caseData = options.caseData || root.currentCase || null;
    try {
      const config = caseConfig(caseData);
      const fingerprint = stableFingerprint(config);
      let entry = cache.get(fingerprint);
      let cacheHit = true;
      if (!entry) {
        cacheHit = false;
        const resolution = root.HardwareGeometryResolver.resolve(config, {throwOnInvalid:true});
        if (!resolution.validation.valid) {
          return {supported:false, reason:'catalog-resolver-validation-failed', errors:resolution.validation.errors};
        }
        const resolvedHardware = freezeDeep({
          contractVersion:'1.0.0',
          hardwareRef:resolution.hardwareRef,
          resolverVersion:resolution.resolverVersion,
          configurationFingerprint:fingerprint,
          resolvedAt:new Date().toISOString(),
          configuration:resolution.configuration,
          coordinateConvention:resolution.coordinateConvention,
          assembly:resolution.assembly,
          components:resolution.components,
          struts:resolution.struts,
          solverInterface:resolution.solverInterface,
          validation:resolution.validation,
          resolution
        });
        entry = {resolvedHardware, createdAt:Date.now(), hitCount:0};
        cache.set(fingerprint, entry);
      }
      entry.hitCount++;
      // Publish the exact immutable object returned to this consumer. The event
      // is observational: listeners must not resolve hardware or mutate CASE.
      root.latestResolvedHardware = entry.resolvedHardware;
      const result = {
        supported:true,
        resolvedHardware:entry.resolvedHardware,
        configurationFingerprint:fingerprint,
        cacheHit,
        cacheHitCount:entry.hitCount,
        cacheSize:cache.size
      };
      if (typeof root.dispatchEvent === 'function' && typeof root.CustomEvent === 'function') {
        root.dispatchEvent(new root.CustomEvent('hardware:resolved', {
          detail: {
            resolvedHardware: entry.resolvedHardware,
            configurationFingerprint: fingerprint,
            cacheHit,
            cacheHitCount: entry.hitCount,
            cacheSize: cache.size,
            requestedAt: new Date().toISOString()
          }
        }));
      }
      return result;
    } catch (error) {
      return {supported:false, reason:'catalog-resolution-error', error:String(error && error.message || error)};
    }
  }

  // Compatibility adapter: existing FK/recovery consumers still receive the
  // historical geometry shape, but it is projected from the shared object.
  function resolveForCurrentCase(options){
    const result = getResolvedHardware(options);
    if (!result.supported) return result;
    const h = result.resolvedHardware;
    return {
      supported:true,
      hardwareRef:h.hardwareRef,
      resolverVersion:h.resolverVersion,
      geometry:h.solverInterface,
      resolvedHardware:h,
      configurationFingerprint:h.configurationFingerprint,
      cacheHit:result.cacheHit,
      warnings:h.validation.warnings
    };
  }

  root.HardwareGeometryProvider = Object.freeze({
    getResolvedHardware,
    resolveForCurrentCase,
    migrateCaseIdentity,
    getDiagnostics:function(){
      const result = getResolvedHardware({anchorRadius:EXPECTED_ANCHOR_RADIUS_MM, hardware:root.DEFAULT_SIMULATION_HARDWARE});
      const h = result.resolvedHardware;
      return {
        mode:result.supported?'shared-resolved-hardware':'legacy-fallback',
        hardwareRef:h ? h.hardwareRef : null,
        resolverVersion:h ? h.resolverVersion : null,
        configurationFingerprint:result.configurationFingerprint || null,
        cacheHit:!!result.cacheHit,
        cacheSize:cache.size,
        reason:result.reason || null,
        error:result.error || null,
        warnings:h ? h.validation.warnings : (result.errors || [])
      };
    },
    getCacheStats:function(){
      let hits=0; cache.forEach(entry=>{hits+=entry.hitCount;});
      return {entries:cache.size, totalAccesses:hits};
    },
    getLatestResolvedHardware:function(){return root.latestResolvedHardware || null;},
    // R1352: retrieve the exact immutable resolver snapshot named by a
    // SimulationFrameV1 fingerprint. Never substitute the mutable latest pointer.
    getResolvedHardwareByFingerprint:function(fingerprint){
      if(typeof fingerprint !== 'string' || !fingerprint) return null;
      const entry = cache.get(fingerprint);
      return entry && entry.resolvedHardware &&
        entry.resolvedHardware.configurationFingerprint === fingerprint
        ? entry.resolvedHardware : null;
    },
    clearCache:function(){cache.clear();}
  });
})(typeof window!=='undefined'?window:globalThis);

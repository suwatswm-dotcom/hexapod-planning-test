/*
 * H3.1 configuration validator/normalizer. This is not the geometry resolver.
 * It validates ring type, diameter semantics, mount capabilities and which
 * anatomical ring carries the master tab. H2 coordinate resolver is not changed.
 */
(function (root) {
  'use strict';
  const catalogApi = typeof module !== 'undefined' && module.exports
    ? require('../catalog/hardware_catalog_r2.js') : root.HardwareCatalogR2;
  const clone = value => JSON.parse(JSON.stringify(value));
  const VALID_ROLES = ['PROXIMAL', 'DISTAL'];
  const VALID_MOUNTS = ['RING', 'TAB'];
  // Owner-confirmed physical topology: reference role determines which ring
  // may use the direct ring mount. The opposite ring remains TAB-only.
  function isSupportedMountPair(referenceRole, proximalMount, distalMount) {
    const role = String(referenceRole || '').toUpperCase();
    const proximal = String(proximalMount || '').toUpperCase();
    const distal = String(distalMount || '').toUpperCase();
    if (role === 'PROXIMAL') return proximal === 'TAB' && (distal === 'TAB' || distal === 'RING');
    if (role === 'DISTAL') return (proximal === 'TAB' || proximal === 'RING') && distal === 'TAB';
    return false;
  }

  // Owner-confirmed symmetric ring capability rule for either reference role.
  // The master-tab ring is always TAB-mounted and may be FULL or provisional
  // FIVE_EIGHTHS. The opposite ring may be FULL with TAB/RING mounting, or
  // FIVE_EIGHTHS with TAB mounting only. Component catalog capabilities are
  // still checked separately below.
  function isSupportedRingConfiguration(referenceRole, proximal, distal) {
    const role = String(referenceRole || '').toUpperCase();
    if (!['PROXIMAL','DISTAL'].includes(role) || !proximal || !distal) return false;
    const master = role === 'PROXIMAL' ? proximal : distal;
    const opposite = role === 'PROXIMAL' ? distal : proximal;
    if (String(master.mountLocation || '').toUpperCase() !== 'TAB') return false;
    if (!['FULL','FIVE_EIGHTHS'].includes(String(master.ringType || '').toUpperCase())) return false;
    const oppositeType = String(opposite.ringType || '').toUpperCase();
    const oppositeMount = String(opposite.mountLocation || '').toUpperCase();
    if (oppositeType === 'FULL') return oppositeMount === 'TAB' || oppositeMount === 'RING';
    if (oppositeType === 'FIVE_EIGHTHS') return oppositeMount === 'TAB';
    return false;
  }
  const STRUT_IDS = ['S1','S2','S3','S4','S5','S6'];
  const strutCatalog = typeof module !== 'undefined' && module.exports
    ? require('../catalog/standard_struts_v1.js') : root.HardwareStrutCatalog;

  function normalize(input) {
    if (!input || typeof input !== 'object') throw new TypeError('CASE hardware configuration is required.');
    const errors = [], warnings = [];
    const hwRef = input.hardwareRef || {};
    const hardware = catalogApi.getHardware(hwRef.hardwareId, hwRef.revision);
    if (!hardware) throw new Error('Hardware ID/revision not found in R2 catalog.');
    const masterRole = String(input.masterTabRingRole || '').toUpperCase();
    if (!VALID_ROLES.includes(masterRole)) errors.push('masterTabRingRole must be PROXIMAL or DISTAL.');

    const normalizedRings = {};
    for (const role of VALID_ROLES) {
      const raw = (input.rings && input.rings[role.toLowerCase()]) || input[role.toLowerCase()] || {};
      const ringType = String(raw.ringType || '').toUpperCase();
      const mountLocation = String(raw.mountLocation || '').toUpperCase();
      if (!hardware.supportedRingTypes.includes(ringType)) {
        const deferred = catalogApi.catalog.deferredRingTypeDefinitions[ringType];
        errors.push(deferred
          ? ringType + ' is documented but unavailable: geometry and mount capabilities are not defined.'
          : role + ' ringType is unsupported: ' + ringType);
        continue;
      }
      const component = catalogApi.getComponent(raw.componentId, raw.componentRevision || raw.revision);
      if (!component || component.ringType !== ringType) {
        errors.push(role + ' component ID/revision does not match selected ring type ' + ringType + '.');
        continue;
      }
      if (!VALID_MOUNTS.includes(mountLocation) || !component.capabilities.mountLocations.includes(mountLocation)) {
        errors.push(role + ' mountLocation must be one of: ' + component.capabilities.mountLocations.join(', '));
      }
      if (raw.nominalDiameterMm !== component.geometry.nominalDiameterSelector.valueMm) {
        errors.push(role + ' nominalDiameterMm does not match this component revision.');
      }
      if (raw.diameterBasis !== component.geometry.nominalDiameterSelector.basis) {
        errors.push(role + ' diameterBasis must explicitly match the catalog selector basis.');
      }
      const layoutId = masterRole === role ? 'MASTER_PLUS_TWO_STANDARD' : 'THREE_STANDARD';
      if (mountLocation === 'TAB' && !component.geometry.tabLayouts[layoutId]) errors.push(role + ' tab layout is unavailable: ' + layoutId);
      if (mountLocation === 'RING') {
        warnings.push(role + ' ring-mount features are geometric candidates; approval/default positions have not been physically confirmed.');
      }
      if (ringType === 'FIVE_EIGHTHS') {
        warnings.push(role + ' 5/8 ring dimensions and tab coordinates are provisional Full-ring inherited values; the open section is defined by removal of 11 of 48 ring-hole positions.');
      }
      normalizedRings[role.toLowerCase()] = {
        componentId: component.componentId,
        componentRevision: component.revision,
        ringType,
        nominalDiameterMm: raw.nominalDiameterMm,
        diameterBasis: raw.diameterBasis,
        diameterBasisStatus: component.geometry.nominalDiameterSelector.status,
        mountLocation,
        tabLayoutId: mountLocation === 'TAB' ? layoutId : null
      };
    }
    if (normalizedRings.proximal && normalizedRings.distal) {
      // Apply the owner-confirmed active production topology to hardware 2.0.3.
      // Earlier catalog revisions remain reproducible as immutable historical
      // fixtures and are not silently reinterpreted by this newer rule.
      if (hardware.revision === '2.0.3' && !isSupportedRingConfiguration(masterRole, normalizedRings.proximal, normalizedRings.distal)) {
        errors.push('Unsupported physical mount topology/ring configuration for ' + masterRole + ' reference: the master ring must be FULL or FIVE_EIGHTHS with TAB mounting; the opposite ring may be FULL with TAB/RING mounting or FIVE_EIGHTHS with TAB mounting only.');
      }
      if (normalizedRings.proximal.mountLocation === 'RING' && normalizedRings.distal.mountLocation === 'RING') {
        warnings.push('Manual-derived stability review: non-default ring-mount hole positions require a separate frame-stability check. No stability score is calculated here.');
      }
    }

    // H5.3.3: struts are first-class members of the same hardware configuration
    // as rings. The six keyed entries are normalized against the strut catalog.
    const normalizedStruts = {};
    const rawStruts = input.struts && typeof input.struts === 'object' ? input.struts : {};
    for (const strutId of STRUT_IDS) {
      const raw = rawStruts[strutId];
      if (!raw) continue; // permits ring-only legacy configs during staged migration
      const item = strutCatalog && (strutCatalog.getByComponentId(raw.componentId) || strutCatalog.getByType(raw.type));
      const length = Number(raw.initialLengthMm);
      if (!Number.isFinite(length)) {
        errors.push(strutId + ' initialLengthMm must be a finite number.');
        continue;
      }
      if (!item) {
        warnings.push(strutId + ' has no matching standard-strut catalog entry; its length is preserved but its type remains unresolved.');
        normalizedStruts[strutId] = {
          strutId, componentId: raw.componentId || null,
          componentRevision: raw.componentRevision || null,
          family: raw.family || 'STANDARD', type: raw.type || 'UNRESOLVED',
          productCode: raw.productCode || null, initialLengthMm: length,
          minLengthMm: Number.isFinite(Number(raw.minLengthMm)) ? Number(raw.minLengthMm) : null,
          maxLengthMm: Number.isFinite(Number(raw.maxLengthMm)) ? Number(raw.maxLengthMm) : null,
          catalogStatus: 'UNRESOLVED'
        };
        continue;
      }
      const componentId = item.componentId;
      const requestedRevision = raw.componentRevision || raw.revision || item.revision;
      if (requestedRevision !== item.revision) errors.push(strutId + ' component revision does not match the catalog.');
      if (raw.componentId && raw.componentId !== componentId) errors.push(strutId + ' component ID does not match its selected type.');
      if (length < item.minLengthMm || length > item.maxLengthMm) {
        warnings.push(strutId + ' initial length ' + length + ' mm is outside selected ' + item.displayName + ' range (' + item.minLengthMm + '–' + item.maxLengthMm + ' mm).');
      }
      normalizedStruts[strutId] = {
        strutId, componentId, componentRevision: item.revision,
        family: item.family, type: item.type, productCode: item.productCode,
        initialLengthMm: length, minLengthMm: item.minLengthMm,
        maxLengthMm: item.maxLengthMm, catalogStatus: 'RESOLVED',
        visualAssetRef: (function(){
          // Known mappings follow the Frame mechanical selection. Never assign
          // the SHORT procedural model to MEDIUM (or an unsupported type).
          const mapped = {
            SHORT: {assetId:'asset.strut.standard.procedural-baseline', revision:'1.0.0'},
            MEDIUM: {assetId:'asset.strut.standard.visual-prototype-v3', revision:'2.0.2'}
          }[item.type];
          const ref = mapped || raw.visualAssetRef;
          return ref && ref.assetId ? {
            assetId:String(ref.assetId), revision:String(ref.revision || '1.0.0')
          } : null;
        })()
      };
    }
    // Stable physical attachment-feature IDs are part of CASE hardware selection.
    // Resolver validation checks that each ID exists for the selected ring/mount mode.
    let normalizedAttachments = null;
    if (input.strutAttachments !== undefined && input.strutAttachments !== null) {
      if (!input.strutAttachments || typeof input.strutAttachments !== 'object' || Array.isArray(input.strutAttachments)) {
        errors.push('strutAttachments must be an object keyed by S1-S6.');
      } else {
        normalizedAttachments = {};
        for (const sid of STRUT_IDS) {
          const pair = input.strutAttachments[sid];
          if (!pair) continue;
          if (typeof pair !== 'object' || Array.isArray(pair) ||
              typeof pair.proximalFeatureId !== 'string' || !pair.proximalFeatureId.trim() ||
              typeof pair.distalFeatureId !== 'string' || !pair.distalFeatureId.trim()) {
            errors.push(sid + ' attachment selection must contain proximalFeatureId and distalFeatureId strings.');
            continue;
          }
          normalizedAttachments[sid] = {
            proximalFeatureId: pair.proximalFeatureId.trim(),
            distalFeatureId: pair.distalFeatureId.trim()
          };
        }
        for (const key of Object.keys(input.strutAttachments)) {
          if (!STRUT_IDS.includes(key)) errors.push('Unknown strut attachment key: ' + key);
        }
      }
    }

    const result = {
      schemaVersion: '2.1.0',
      hardwareRef: { hardwareId: hardware.hardwareId, revision: hardware.revision },
      masterTabRingRole: masterRole || null,
      rings: normalizedRings,
      struts: normalizedStruts,
      ...(normalizedAttachments ? { strutAttachments: normalizedAttachments } : {}),
      validation: { valid: errors.length === 0, errors, warnings }
    };
    return deepFreeze(result);
  }
  function fromDefault(hardwareId, revision) {
    const hardware = catalogApi.getHardware(hardwareId, revision);
    if (!hardware) throw new Error('Hardware ID/revision not found in R2 catalog.');
    const d = hardware.defaultConfiguration;
    return normalize({ hardwareRef: { hardwareId, revision }, masterTabRingRole: d.masterTabRingRole, proximal: d.proximal, distal: d.distal });
  }
  function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value); Object.keys(value).forEach(k => deepFreeze(value[k]));
    }
    return value;
  }
  const api = { normalize, fromDefault, isSupportedMountPair, isSupportedRingConfiguration };
  root.HardwareConfiguration = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

/* R2 catalog: immutable hardware/component revision history. */
(function (root) {
  'use strict';
  const fullRing100 = typeof module !== 'undefined' && module.exports
    ? require('./ring_full_measured_1_0_0.js') : root.HardwareCatalogFullRingMeasuredV1_0_0;
  const fullRing101 = typeof module !== 'undefined' && module.exports
    ? require('./ring_full_measured_v1.js') : root.HardwareCatalogFullRingMeasuredV1;
  const fullRing102 = typeof module !== 'undefined' && module.exports
    ? require('./ring_full_measured_1_0_2.js') : root.HardwareCatalogFullRingMeasuredV1_0_2;
  const fullRing103 = typeof module !== 'undefined' && module.exports
    ? require('./ring_full_measured_1_0_3.js') : root.HardwareCatalogFullRingMeasuredV1_0_3;
  const fullRing104 = typeof module !== 'undefined' && module.exports
    ? require('./ring_full_measured_1_0_4.js') : root.HardwareCatalogFullRingMeasuredV1_0_4;
  const fiveEighthsRing = typeof module !== 'undefined' && module.exports
    ? require('./ring_five_eighths_provisional_v1.js') : root.HardwareCatalogFiveEighthsRingProvisionalV1;
  const catalog = {
    schemaVersion: '2.0.0',
    hardwareDefinitions: [
      {
        hardwareId: 'project.hexapod.measured-standard', revision: '2.0.0',
        displayName: 'Project measured standard hexapod hardware (historical revision)', manufacturer: null, model: null,
        kinematicsAdapterId: 'six-strut-ring-hexapod-v1',
        supportedRingTypes: ['FULL', 'FIVE_EIGHTHS'], deferredRingTypes: ['FOOT_PLATE'],
        defaultConfiguration: {
          masterTabRingRole: 'PROXIMAL',
          proximal: { componentId: fullRing100.componentId, revision: fullRing100.revision, ringType: 'FULL', nominalDiameterMm: 180.0, diameterBasis: 'INNER_OPENING_DIAMETER', mountLocation: 'TAB', tabLayoutId: 'MASTER_PLUS_TWO_STANDARD' },
          distal: { componentId: fullRing100.componentId, revision: fullRing100.revision, ringType: 'FULL', nominalDiameterMm: 180.0, diameterBasis: 'INNER_OPENING_DIAMETER', mountLocation: 'TAB', tabLayoutId: 'THREE_STANDARD' }
        }
      },
      {
        hardwareId: 'project.hexapod.measured-standard', revision: '2.0.1',
        displayName: 'Project measured standard hexapod hardware', manufacturer: null, model: null,
        kinematicsAdapterId: 'six-strut-ring-hexapod-v1',
        supportedRingTypes: ['FULL', 'FIVE_EIGHTHS'], deferredRingTypes: ['FOOT_PLATE'],
        defaultConfiguration: {
          masterTabRingRole: 'PROXIMAL',
          proximal: { componentId: fullRing102.componentId, revision: fullRing102.revision, ringType: 'FULL', nominalDiameterMm: 180.0, diameterBasis: 'INNER_OPENING_DIAMETER', mountLocation: 'TAB', tabLayoutId: 'MASTER_PLUS_TWO_STANDARD' },
          distal: { componentId: fullRing102.componentId, revision: fullRing102.revision, ringType: 'FULL', nominalDiameterMm: 180.0, diameterBasis: 'INNER_OPENING_DIAMETER', mountLocation: 'TAB', tabLayoutId: 'THREE_STANDARD' }
        }
      },
      {
        hardwareId: 'project.hexapod.measured-standard', revision: '2.0.2',
        displayName: 'Project measured standard hexapod hardware — R1291 anterior-view S1-S6 order', manufacturer: null, model: null,
        kinematicsAdapterId: 'six-strut-ring-hexapod-v1',
        supportedRingTypes: ['FULL', 'FIVE_EIGHTHS'], deferredRingTypes: ['FOOT_PLATE'],
        defaultConfiguration: {
          masterTabRingRole: 'PROXIMAL',
          proximal: { componentId: fullRing103.componentId, revision: fullRing103.revision, ringType: 'FULL', nominalDiameterMm: 180.0, diameterBasis: 'INNER_OPENING_DIAMETER', mountLocation: 'TAB', tabLayoutId: 'MASTER_PLUS_TWO_STANDARD' },
          distal: { componentId: fullRing103.componentId, revision: fullRing103.revision, ringType: 'FULL', nominalDiameterMm: 180.0, diameterBasis: 'INNER_OPENING_DIAMETER', mountLocation: 'TAB', tabLayoutId: 'THREE_STANDARD' }
        }
      },
      {
        hardwareId: 'project.hexapod.measured-standard', revision: '2.0.3',
        displayName: 'Project measured standard hexapod hardware — R1292 anterior S1-S2 front pair', manufacturer: null, model: null,
        kinematicsAdapterId: 'six-strut-ring-hexapod-v1',
        supportedRingTypes: ['FULL', 'FIVE_EIGHTHS'], deferredRingTypes: ['FOOT_PLATE'],
        defaultConfiguration: {
          masterTabRingRole: 'PROXIMAL',
          proximal: { componentId: fullRing104.componentId, revision: fullRing104.revision, ringType: 'FULL', nominalDiameterMm: 180.0, diameterBasis: 'INNER_OPENING_DIAMETER', mountLocation: 'TAB', tabLayoutId: 'MASTER_PLUS_TWO_STANDARD' },
          distal: { componentId: fullRing104.componentId, revision: fullRing104.revision, ringType: 'FULL', nominalDiameterMm: 180.0, diameterBasis: 'INNER_OPENING_DIAMETER', mountLocation: 'TAB', tabLayoutId: 'THREE_STANDARD' }
        }
      }
    ],
    components: [fullRing100, fullRing101, fullRing102, fullRing103, fullRing104, fiveEighthsRing],
    deferredRingTypeDefinitions: {
      FOOT_PLATE: { ringType: 'FOOT_PLATE', displayName: 'Foot Plate', geometryStatus: 'not-defined', selectableInPrototype: false, reason: 'No verified dimensions, feature inventory or mount capabilities supplied.' }
    }
  };
  function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value); Object.keys(value).forEach(k => deepFreeze(value[k]));
    }
    return value;
  }
  deepFreeze(catalog);
  const api = {
    catalog,
    getHardware(id, revision) { return catalog.hardwareDefinitions.find(x => x.hardwareId === id && x.revision === revision) || null; },
    getComponent(id, revision) { return catalog.components.find(x => x.componentId === id && x.revision === revision) || null; }
  };
  root.HardwareCatalogR2 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

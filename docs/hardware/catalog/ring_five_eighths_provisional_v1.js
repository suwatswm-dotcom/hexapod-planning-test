/*
 * Project-defined provisional FIVE_EIGHTHS ring component, revision 1.0.0.
 * User instruction: use the measured Full-ring dimensions provisionally; the
 * open section lies between the two standard tabs behind the master tab.
 * Exact cutout angular extent and detailed dimensions remain unmeasured.
 * Tab attachment coordinates are inherited provisionally for configuration
 * testing; ring-hole mounting is not enabled for this component.
 */
(function (root) {
  'use strict';
  const full = typeof module !== 'undefined' && module.exports
    ? require('./ring_full_measured_v1.js') : root.HardwareCatalogFullRingMeasuredV1;
  const clone = value => JSON.parse(JSON.stringify(value));
  const component = clone(full);
  component.componentId = 'project.ring.five-eighths-provisional';
  component.revision = '1.0.0';
  component.ringType = 'FIVE_EIGHTHS';
  component.displayName = 'Project provisional 5/8 ring';
  component.geometry.openSection = {
    present: true,
    location: 'opposite-the-master-tab',
    removedRingHolePositions: 11,
    retainedRingHolePositions: 37,
    totalFullRingHolePositions: 48,
    boundaryRule: 'cut-between-adjacent-retained-and-removed-hole-centres',
    dimensionsBasis: 'hole-count-derived-from-48-hole-full-ring',
    angularExtentDeg: null,
    angularExtentStatus: 'not-used-as-primary-cut-specification',
    description: 'One continuous section opposite the master tab is removed, corresponding to 11 consecutive positions in the 48-hole ring pattern. The cut boundaries fall halfway between the removed and adjacent retained hole centres.'
  };
  component.geometry.geometryStatus = 'provisional-user-defined-5-8-open-section';
  component.capabilities = {
    mountLocations: ['TAB'],
    masterTabAssignableToEitherAnatomicalRing: true,
    ringMountFeatureSource: null,
    tabMountFeatureSource: 'tabLayouts'
  };
  component.provenance = {
    ...component.provenance,
    physicalDimensions: {
      sourceType: 'provisional-inherited-dimensions',
      sourceDescription: 'All numerical dimensions provisionally copied from project measured Full ring at user direction; 5/8 ring-specific dimensions not yet measured.',
      uncertaintyMm: null
    },
    openSection: {
      sourceType: 'user-description',
      status: '11-of-48-hole-count-derived-provisional-open-section'
    },
    tabLayouts: {
      sourceType: 'provisional-inherited-from-full-ring',
      status: 'for-configuration-testing-only'
    }
  };
  root.HardwareCatalogFiveEighthsRingProvisionalV1 = component;
  if (typeof module !== 'undefined' && module.exports) module.exports = component;
})(typeof globalThis !== 'undefined' ? globalThis : this);

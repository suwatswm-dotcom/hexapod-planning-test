/*
 * Project-defined measured FULL ring component, revision 1.0.4.
 * Physical dimensions and ring-hole coordinates are unchanged from 1.0.2.
 * This revision retains the R1291 between-tab S1-S6 physical attachment mapping.
 * R1292's replacement map placed ring holes at tab-hole angles and is treated as a
 * known migration source, not as the correct physical default.
 * The manual's selectable diameter is provisionally interpreted as inner-opening
 * diameter (user inference; not confirmed by the manual/manufacturer).
 * 5/8 and Foot Plate geometry are deliberately not defined here.
 */
(function (root) {
  'use strict';
  const component = {
    componentId: 'project.ring.full-measured',
    revision: '1.0.4',
    componentType: 'ring',
    ringType: 'FULL',
    displayName: 'Project measured full ring',
    manufacturer: null,
    model: null,
    coordinateConvention: {
      handedness: 'left',
      axes: { positiveX: 'patient-left', positiveY: 'anterior', positiveZ: 'proximal' },
      frontView: {
        observerPosition: 'anterior (+Y)',
        viewingDirection: 'posterior (-Y)',
        viewerLeft: 'patient-right (-X)',
        viewerRight: 'patient-left (+X)',
        note: 'Viewer-facing left/right appearance is opposite the patient anatomical left/right labels.'
      },
      units: { length: 'mm', angle: 'deg' },
      ringPlane: 'XY',
      note: 'Proximal/distal are CASE anatomical roles, not fixed world directions.'
    },
    geometry: {
      ringBody: {
        innerOpeningDiameterMm: 180.0,
        innerEdgeRadiusMm: 90.0,
        outerBodyDiameterMm: 220.0,
        outerBodyRadiusMm: 110.0,
        thicknessMm: 8.0
      },
      nominalDiameterSelector: {
        valueMm: 180.0,
        basis: 'INNER_OPENING_DIAMETER',
        status: 'provisional-user-inference-not-confirmed',
        rationale: 'Project owner considers inner opening diameter the more useful interpretation; manual selector basis is not known.'
      },
      ringMountFeatures: {
        sourcePattern: 'INNER_HOLE_PATTERN',
        pattern: { type: 'circularPattern', count: 48, holeDiameterMm: 9.0, centerRadiusMm: 99.0, startAngleDeg: 0.0, stepAngleDeg: 7.5 },
        numbering: { referenceAngleDeg: 270.0, direction: 'COUNTER_CLOCKWISE', referenceDescription: 'Hole 1 lies on the ring centreline through the bottom physical tab; subsequent holes proceed counter-clockwise.' },
        approvalStatus: 'candidate-features-not-yet-confirmed-as-approved-strut-mounts',
        // Frame Hardware owns the default attachment profile. Ring holes are
        // selected in the open sectors BETWEEN the three tab groups. The two
        // endpoints in each physical strut pair remain 15 degrees apart, with
        // one unused ring hole between them. Hole numbering follows the measured
        // CCW convention above. These are the R1291 owner-reviewed assignments.
        defaultPhysicalHoleNumbersByTabLayout: {
          THREE_STANDARD: { S1: 32, S2: 18, S3: 16, S4: 2, S5: 48, S6: 34 },
          MASTER_PLUS_TWO_STANDARD: { S1: 18, S2: 16, S3: 2, S4: 48, S5: 34, S6: 32 }
        },
        // The ring component's local hole numbering is the same for proximal
        // and distal anatomical roles. The distal assembly rotation is applied
        // later by the resolver; do not bake that rotation into hole numbers.
        // Keep the role-keyed schema for R2.0.3 compatibility, but declare the
        // same verified layout map for both roles.
        defaultPhysicalHoleNumbersByTabLayoutAndRingRole: {
          PROXIMAL: {
            THREE_STANDARD: { S1: 32, S2: 18, S3: 16, S4: 2, S5: 48, S6: 34 },
            MASTER_PLUS_TWO_STANDARD: { S1: 18, S2: 16, S3: 2, S4: 48, S5: 34, S6: 32 }
          },
          DISTAL: {
            THREE_STANDARD: { S1: 32, S2: 18, S3: 16, S4: 2, S5: 48, S6: 34 },
            MASTER_PLUS_TWO_STANDARD: { S1: 18, S2: 16, S3: 2, S4: 48, S5: 34, S6: 32 }
          }
        },
        alternativePhysicalHoleNumbersByTabLayout: {
          THREE_STANDARD: [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 33, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47],
          MASTER_PLUS_TWO_STANDARD: [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 33, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47]
        },
        defaultFeatureIds: null
      },
      tabGeometry: {
        holeCenterOffsetFromInnerEdgeMm: 23.5,
        holeCenterRadiusMm: 113.5,
        holeCenterRadiusDerivation: '90.0 + 23.5',
        holeDiameterMm: 9.0,
        holeDiameterEvidence: 'user-measured physical ring-hole diameter; 9.0 mm',
        outerEdgeRadiusMm: 125.0,
        holeSpacingDeg: 7.5,
        ringBodyOuterRadiusMm: 110.0
      },
      tabLayouts: {
        MASTER_PLUS_TWO_STANDARD: {
          description: 'One seven-hole master tab and two three-hole standard tabs.',
          tabs: [
            { tabId: 'MASTER_ANTERIOR', role: 'MASTER', centerAngleDeg: 90.0, holeCount: 7, holeSpacingDeg: 7.5, strutHoleNumbers1Based: [3, 5] },
            { tabId: 'STANDARD_LEFT', role: 'STANDARD', centerAngleDeg: 210.0, holeCount: 3, holeSpacingDeg: 7.5, standardSelectedHoleNumbers1Based: [1, 3] },
            { tabId: 'STANDARD_RIGHT', role: 'STANDARD', centerAngleDeg: 330.0, holeCount: 3, holeSpacingDeg: 7.5, standardSelectedHoleNumbers1Based: [1, 3] }
          ],
          evidence: 'Master-tab role and holes 3/5 are user-confirmed; tab centres/layout correspond to current TEST143/144 renderer; physical tab assignment and numbering orientation remain unverified.'
        },
        THREE_STANDARD: {
          description: 'Three three-hole standard tabs; no master tab.',
          tabs: [
            { tabId: 'STANDARD_ANTERIOR', role: 'STANDARD', centerAngleDeg: 90.0, holeCount: 3, holeSpacingDeg: 7.5, standardSelectedHoleNumbers1Based: [1, 3] },
            { tabId: 'STANDARD_LEFT', role: 'STANDARD', centerAngleDeg: 210.0, holeCount: 3, holeSpacingDeg: 7.5, standardSelectedHoleNumbers1Based: [1, 3] },
            { tabId: 'STANDARD_RIGHT', role: 'STANDARD', centerAngleDeg: 330.0, holeCount: 3, holeSpacingDeg: 7.5, standardSelectedHoleNumbers1Based: [1, 3] }
          ],
          evidence: 'Three-standard-tab layout is derived from TEST143/144 renderer. Its assignment to the non-master ring is current project configuration, not a universal product rule.'
        }
      }
    },
    capabilities: {
      mountLocations: ['RING', 'TAB'],
      masterTabAssignableToEitherAnatomicalRing: true,
      ringMountFeatureSource: 'ringMountFeatures',
      tabMountFeatureSource: 'tabLayouts'
    },
    provenance: {
      physicalDimensions: { sourceType: 'user-measured-physical-hardware', sourceDescription: 'Measured by project owner; no manufacturer drawing/CAD or uncertainty record supplied.', uncertaintyMm: null },
      nominalDiameterSelector: { sourceType: 'user-inference', status: 'unconfirmed' },
      tabHoleDiameter: { sourceType: 'user-measured physical ring-hole diameter applied consistently to ring and tab apertures in the accepted visual model', status: 'project-measured-value' },
      tabLayouts: { sourceType: 'mixed-user-convention-and-renderer-implementation', status: 'partially-confirmed' }
    }
  };
  root.HardwareCatalogFullRingMeasuredV1_0_4 = component;
  if (typeof module !== 'undefined' && module.exports) module.exports = component;
})(typeof globalThis !== 'undefined' ? globalThis : this);

/* R1172.9.1246 — Include treated tibia laterality in reconstruction and plan freshness.
 * Consumes committed CaseChangeCoordinator events; no document-wide observer.
 */
(function () {
  "use strict";
  if (window.WorkflowFreshness) return;

  const VERSION = "R1492";
  const ids = {
    reconstruction: "workflowReconstructionFreshness",
    treatmentPlan: "workflowPlanFreshness"
  };

  function activeCase() {
    const c = window.currentCase;
    return c && typeof c === "object" && !Array.isArray(c) ? c : null;
  }
  function caseId(c) {
    return c?.metadata?.case_id ?? c?.metadata?.case_uuid ??
      c?.metadata?.id ?? c?.case_id ?? null;
  }
  function canonicalLaterality(c) {
    const normalize = value => {
      const side = String(value ?? "").trim().toLowerCase();
      return side === "l" ? "left" : side === "r" ? "right" : side;
    };
    if (c?.laterality !== null && c?.laterality !== undefined && String(c.laterality).trim() !== "") {
      const canonical = normalize(c.laterality);
      return canonical === "left" || canonical === "right" ? canonical : null;
    }
    const values = [c?.patient?.laterality, c?.metadata?.laterality]
      .filter(value => value !== null && value !== undefined && String(value).trim() !== "")
      .map(normalize);
    const unique = [...new Set(values)];
    return unique.length === 1 && ["left", "right"].includes(unique[0]) ? unique[0] : null;
  }
  function hasReconstruction(c) {
    const r = c?.reconstruction;
    const p = r?.reconstructedParameters;
    return !!(r && p && typeof p === "object" &&
      p.mounting && p.deformity && r.status !== "invalid");
  }
  // Annotation freshness starts only after an explicit production Apply.
  // R113 cases are recognized through their saved Apply-time baseline/version.
  function hasAppliedReconstruction(c) {
    const r = c?.reconstruction;
    const p = r?.reconstructedParameters;
    const hasPairs = !!(p && p.mounting && p.deformity &&
      typeof p.mounting === "object" && typeof p.deformity === "object" &&
      Object.keys(p.mounting).length > 0 && Object.keys(p.deformity).length > 0);
    const hasAppliedBaseline = r?.parameterBaselineVersion === "1.0.0" &&
      r?.xrayObservationBasisVersion === "1.0.0" &&
      !!r?.xrayObservationBasis?.AP && !!r?.xrayObservationBasis?.LAT;
    const hasExplicitApply = r?.productionApply?.status === "applied" ||
      r?.parameterBaselineVersion === "1.0.0";
    // Require both saved AP/LAT observations as well as the reconstructed
    // parameter baseline; a partial marker alone must never arm invalidation.
    return !!(hasReconstruction(c) && hasPairs && hasAppliedBaseline && hasExplicitApply);
  }
  function hasPlan(c) {
    const treatmentStages = Array.isArray(c?.treatment?.stages) ? c.treatment.stages : [];
    return treatmentStages.some(stage => {
      const prescription = stage?.prescription || stage?.treatment?.prescription;
      return Array.isArray(prescription?.strut_array) && prescription.strut_array.length > 1;
    });
  }
  function ensureState(c) {
    if (!c.workflowFreshness || typeof c.workflowFreshness !== "object" ||
        Array.isArray(c.workflowFreshness)) c.workflowFreshness = {};
    const f = c.workflowFreshness;
    f.schemaVersion = 2;
    if (hasReconstruction(c) && !f.reconstruction) f.reconstruction = { status: "current", reasons: [] };
    if (!hasReconstruction(c)) delete f.reconstruction;
    if (hasPlan(c) && !f.treatmentPlan) f.treatmentPlan = { status: "current", reasons: [] };
    if (!hasPlan(c)) delete f.treatmentPlan;
    return f;
  }
  function getInitialStruts(c) {
    try {
      if (typeof window.getCaseInitialStrutLengths === "function") {
        const values = window.getCaseInitialStrutLengths(c);
        if (Array.isArray(values) && values.length === 6) return values.map(Number);
      }
    } catch (_) {}
    const canonical = c?.frame?.hardwareConfiguration?.struts;
    if (canonical && typeof canonical === "object") {
      const values = ["S1","S2","S3","S4","S5","S6"].map(id => Number(canonical[id]?.initialLengthMm));
      if (values.every(Number.isFinite)) return values;
    }
    const legacy = c?.frame?.initial_strut_lengths;
    return Array.isArray(legacy) && legacy.length === 6 ? legacy.map(Number) : null;
  }
  function getRingBasis(c) {
    const frame = c?.frame || {};
    const cfg = frame.hardwareConfiguration || {};
    const rings = cfg.rings || {};
    const pick = role => {
      const ring = rings[role] || {};
      return {
        componentId: ring.componentId ?? null,
        ringType: ring.ringType ?? null,
        nominalDiameterMm: Number.isFinite(Number(ring.nominalDiameterMm)) ? Number(ring.nominalDiameterMm) : null,
        mountLocation: ring.mountLocation ?? null
      };
    };
    let anchorRadiusMm = null;
    try {
      if (window.HardwareSpec?.resolveAnchorRadiusMm) {
        anchorRadiusMm = Number(window.HardwareSpec.resolveAnchorRadiusMm(frame));
      }
    } catch (_) {}
    return {
      hardwareId: cfg.hardwareRef?.hardwareId ?? frame.hardwareRef?.hardwareId ?? null,
      hardwareRevision: cfg.hardwareRef?.revision ?? frame.hardwareRef?.revision ?? null,
      anchorRadiusMm: Number.isFinite(anchorRadiusMm) ? anchorRadiusMm : null,
      proximal: pick("proximal"),
      distal: pick("distal"),
      legacyProximalDiameterMm: Number.isFinite(Number(frame.proximal_ring_diameter)) ? Number(frame.proximal_ring_diameter) : null,
      legacyDistalDiameterMm: Number.isFinite(Number(frame.distal_ring_diameter)) ? Number(frame.distal_ring_diameter) : null
    };
  }
  function hardwareConfigurationSnapshot(c) {
    const cfg = c?.frame?.hardwareConfiguration || {};
    const rings = cfg.rings || {};
    const struts = cfg.struts || {};
    const pickRing = role => {
      const ring = rings[role] || {};
      return {
        componentId: ring.componentId ?? null,
        componentRevision: ring.componentRevision ?? null,
        ringType: ring.ringType ?? null,
        nominalDiameterMm: Number.isFinite(Number(ring.nominalDiameterMm)) ? Number(ring.nominalDiameterMm) : null,
        diameterBasis: ring.diameterBasis ?? null,
        mountLocation: ring.mountLocation ?? null,
        tabLayoutId: ring.tabLayoutId ?? null
      };
    };
    const pickStrut = id => {
      const strut = struts[id] || {};
      return {
        componentId: strut.componentId ?? null,
        componentRevision: strut.componentRevision ?? null,
        family: strut.family ?? null,
        type: strut.type ?? null,
        productCode: strut.productCode ?? null
      };
    };
    return {
      hardwareRef: {
        hardwareId: cfg.hardwareRef?.hardwareId ?? c?.frame?.hardwareRef?.hardwareId ?? null,
        revision: cfg.hardwareRef?.revision ?? c?.frame?.hardwareRef?.revision ?? null
      },
      masterTabRingRole: cfg.masterTabRingRole ?? null,
      rings: { proximal: pickRing("proximal"), distal: pickRing("distal") },
      struts: { S1: pickStrut("S1"), S2: pickStrut("S2"), S3: pickStrut("S3"), S4: pickStrut("S4"), S5: pickStrut("S5"), S6: pickStrut("S6") }
    };
  }
  function hardwareConfigurationFingerprint(c) {
    const cfg = c?.frame?.hardwareConfiguration;
    const fingerprint = window.ReconstructionMechanicsBasis?.fingerprint;
    if (!cfg || typeof fingerprint !== "function") return null;
    try { return fingerprint(hardwareConfigurationSnapshot(c)); } catch (_) { return null; }
  }
  function captureHardwareBasis(c) {
    return {
      laterality: canonicalLaterality(c),
      rings: getRingBasis(c),
      initialStrutLengthsMm: getInitialStruts(c),
      configuration: hardwareConfigurationSnapshot(c),
      configurationFingerprint: hardwareConfigurationFingerprint(c)
    };
  }
  function cloneJson(value) {
    if (value === undefined) return null;
    return JSON.parse(JSON.stringify(value));
  }
  // Compact semantic snapshot: no image bytes, VTK objects, transient selection,
  // widget IDs, provenance timestamps, or derived measurement fields.
  function normalizeXrayObservation(observation, expectedView) {
    if (!observation || observation.version !== "xray-observation-v2") return null;
    const image = observation.images?.[0];
    if (!image || image.view !== expectedView) return null;
    const imageBasis = {
      id: image.id ?? null,
      view: image.view,
      contentChecksum: image.contentChecksum ?? null,
      checksumAlgorithm: image.checksumAlgorithm ?? null,
      identityStatus: image.identityStatus ?? null,
      source: image.source ?? null,
      width: Number(image.width),
      height: Number(image.height),
      pixelSpacing: cloneJson(image.pixelSpacing),
      pixelSpacingUnit: image.pixelSpacingUnit ?? null,
      imageCoordinateSystem: cloneJson(image.imageCoordinateSystem),
      physicalCoordinateSystem: cloneJson(image.physicalCoordinateSystem)
    };
    const annotations = (Array.isArray(observation.annotations) ? observation.annotations : []).map(a => ({
      geometry: a?.geometry ?? null,
      label: a?.label ?? null,
      code: a?.code ?? null,
      role: a?.role ?? null,
      strutIndex: a?.strutIndex ?? null,
      status: a?.status ?? null,
      point: cloneJson(a?.point),
      pointA: cloneJson(a?.pointA),
      pointB: cloneJson(a?.pointB),
      coordinateSystems: cloneJson(a?.coordinateSystems)
    })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const observedSideRaw = observation.laterality ?? image.laterality ?? null;
    const observedSideText = String(observedSideRaw ?? "").trim().toLowerCase();
    const observedSide = observedSideText === "l" ? "left" : observedSideText === "r" ? "right" : observedSideText;
    const laterality = observedSide === "left" || observedSide === "right" ? observedSide : canonicalLaterality(activeCase());
    return { laterality, image: imageBasis, annotations };
  }
  function currentXrayObservationBasis(view) {
    try {
      if (typeof window.getProductionPanelObservation !== "function") return null;
      return normalizeXrayObservation(window.getProductionPanelObservation(view), view);
    } catch (_) { return null; }
  }
  function equalXrayView(c, view) {
    const saved = c?.reconstruction?.xrayObservationBasis?.[view];
    const current = currentXrayObservationBasis(view);
    return !!(saved && current && equalJson(saved, current));
  }
  function removeReasonCodes(status, codes, now) {
    if (!status || typeof status !== "object") return status;
    const priorReasons = Array.isArray(status.reasons) ? status.reasons : [];
    const retained = priorReasons.filter(item => !codes.has(item?.code));
    const nextStatus = retained.length ? "outdated" : "current";

    // Reconciliation is called again by case-sync-completed after a browser
    // CASE commit. Do not manufacture a new change timestamp when no reason
    // was removed and the status is already correct; doing so makes every
    // sync trigger another freshness commit for legacy plans without a v1.1
    // phase baseline.
    if (retained.length === priorReasons.length && status.status === nextStatus) {
      return status;
    }

    return { ...status, status: nextStatus, reasons: retained,
      changedAt: retained.length ? now : undefined };
  }
  function reconcileXrayViewFreshness(c, view, now) {
    const f = ensureState(c);
    if (!hasAppliedReconstruction(c)) return;
    const code = `xray-${view}-annotations`;
    const saved = c?.reconstruction?.xrayObservationBasis?.[view];
    const current = currentXrayObservationBasis(view);
    if (!saved || !current) {
      // Legacy CASE or unavailable live panel: retain conservative invalidation.
      f.reconstruction = addReason(f.reconstruction, code,
        `${view} X-ray changed; this reconstruction has no comparable live annotation baseline.`, now);
    } else if (equalJson(saved, current)) {
      f.reconstruction = removeReasonCodes(f.reconstruction, new Set([code]), now);
    } else {
      f.reconstruction = addReason(f.reconstruction, code, `${view} X-ray annotations or image changed.`, now);
    }
  }
  // Project CASE parameter objects onto the explicit clinical input schema.
  // Do not compare arbitrary object properties: provenance, source, reference,
  // angleReference, signedDeg and future diagnostic metadata are not independent
  // treatment inputs. Fixed key order also makes this projection deterministic.
  function isClinicalPair(value) {
    return !!(value && typeof value === "object" && !Array.isArray(value) &&
      (Object.prototype.hasOwnProperty.call(value, "value") ||
       Object.prototype.hasOwnProperty.call(value, "direction")));
  }
  function canonicalClinicalPair(pair) {
    if (!pair || typeof pair !== "object" || Array.isArray(pair)) return null;
    const rawValue = pair.value;
    let value = null;
    if (rawValue !== null && rawValue !== undefined && rawValue !== "" && Number.isFinite(Number(rawValue))) {
      value = Math.round(Number(rawValue));
    } else if (rawValue !== undefined) {
      value = rawValue;
    }
    const rawDirection = pair.direction;
    const exactZero = rawValue !== null && rawValue !== undefined && rawValue !== "" &&
      Number.isFinite(Number(rawValue)) && Number(rawValue) === 0;
    const direction = exactZero ? null :
      (typeof rawDirection === "string" ? rawDirection.trim().toLowerCase() : (rawDirection ?? null));
    return { value, direction };
  }
  function canonicalClinicalParameterSet(value, domain) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (key === "loc" && domain === "deformity") continue;
      if (isClinicalPair(value[key])) out[key] = canonicalClinicalPair(value[key]);
    }
    if (domain === "deformity") {
      const loc = value.loc;
      out.loc = loc && typeof loc === "object" && !Array.isArray(loc) ? {
        enabled: typeof loc.enabled === "boolean" ? loc.enabled : (loc.enabled ?? null),
        ap: canonicalClinicalPair(loc.ap),
        lat: canonicalClinicalPair(loc.lat),
        axial: canonicalClinicalPair(loc.axial)
      } : null;
    }
    return out;
  }
  function equalClinicalParameters(a, b, domain) {
    return equalJson(canonicalClinicalParameterSet(a, domain), canonicalClinicalParameterSet(b, domain));
  }
  function canonicalPhaseTargetSnapshot(target) {
    const out = {};
    for (const key of phaseTargetKeys) out[key] = canonicalClinicalPair(target?.[key]);
    return out;
  }
  function equalPhaseSnapshot(a, b) {
    if (a == null || b == null) return a === b;
    // Older baselines did not store phase IDs. Compare their planner inputs
    // without treating the newly-added identity metadata as a clinical edit.
    // Re-canonicalize saved snapshots too, so legacy zero+direction records
    // compare equal to the canonical zero+null representation after upgrade.
    if (a.phaseId != null && b.phaseId != null && String(a.phaseId) !== String(b.phaseId)) return false;
    // A phase's endDate is a derived calendar boundary: when the next phase
    // starts early, the preceding phase is shortened without changing its
    // prescription inputs. The boundary is compared on the receiving phase.
    return equalJson({
      startDate: a.startDate ?? null,
      predecessorEndDate: a.predecessorEndDate ?? null,
      target: canonicalPhaseTargetSnapshot(a.target)
    }, {
      startDate: b.startDate ?? null,
      predecessorEndDate: b.predecessorEndDate ?? null,
      target: canonicalPhaseTargetSnapshot(b.target)
    });
  }
  const phaseTargetKeys = [
    "ap_translation", "ap_angulation", "lat_translation",
    "lat_angulation", "bone_length", "bone_rotation"
  ];
  function canonicalPhaseTargets(c) {
    const stages = Array.isArray(c?.treatment?.stages) ? c.treatment.stages : [];
    // Phase order is meaningful to the planner. Stage names, IDs, notes,
    // selected-stage UI state and generated prescriptions are not inputs.
    return stages.map((stage, index) => {
      const target = stage?.target;
      const predecessor = index > 0 ? stages[index - 1] : null;
      const canonicalTarget = {};
      for (const key of phaseTargetKeys) canonicalTarget[key] = canonicalClinicalPair(target?.[key]);
      return {
        // Stable identity allows freshness diagnostics to name the exact phase.
        // Identity is part of the snapshot so reordering phases is detectable.
        phaseId: stage?.id == null ? `phase-${stages.indexOf(stage) + 1}` : String(stage.id),
        // Phase start/end dates participate in predecessor overlap selection
        // and therefore can change a later phase's starting strut state.
        startDate: stage?.startDate ?? null,
        // A predecessor's end boundary is an input to this phase's handoff,
        // not an input to the predecessor's own prescription.
        predecessorEndDate: predecessor?.endDate ?? null,
        target: canonicalTarget
      };
    });
  }
  function normalizeSavedPhaseBoundaries(phases) {
    const list = Array.isArray(phases) ? phases : [];
    return list.map((phase, index) => {
      if (!phase || Object.prototype.hasOwnProperty.call(phase, "predecessorEndDate")) return phase;
      // R1491 and earlier stored each phase's own endDate but did not project
      // that boundary onto the receiving phase. Recover it from the immediately
      // preceding saved phase when the historical value is available.
      const predecessor = index > 0 ? list[index - 1] : null;
      return { ...phase, predecessorEndDate: predecessor?.endDate ?? null };
    });
  }
  function capturePlanInputBasis(c) {
    return {
      schemaVersion: "1.4.0",
      laterality: canonicalLaterality(c),
      mounting: canonicalClinicalParameterSet(c?.mounting, "mounting"),
      deformity: canonicalClinicalParameterSet(c?.deformity, "deformity"),
      // Includes ring/tab/strut identities and revisions plus S1-S6 initial lengths.
      hardware: captureHardwareBasis(c),
      phases: canonicalPhaseTargets(c)
    };
  }
  function sharedPlanInputBasis(basis) {
    return {
      laterality: basis?.laterality ?? null,
      mounting: basis?.mounting ?? null,
      deformity: basis?.deformity ?? null,
      hardware: basis?.hardware ?? null
    };
  }
  function phaseSnapshotWithSharedBasis(phase, basis) {
    return {
      ...JSON.parse(JSON.stringify(phase)),
      sharedBasis: JSON.parse(JSON.stringify(sharedPlanInputBasis(basis)))
    };
  }
  const hardwareReasonCodes = new Set([
    "ring-proximal", "ring-distal", "ring-hardware-basis", "initial-strut-lengths",
    "hardware-basis-unrecorded", "legacy-hardware-configuration-changed",
    "legacy-day0-measurements-changed", "legacy-laterality-changed",
    "frame-hardware-reference", "master-tab-ring-role", "frame-hardware-configuration",
    "strut-S1-hardware", "strut-S2-hardware", "strut-S3-hardware",
    "strut-S4-hardware", "strut-S5-hardware", "strut-S6-hardware",
    // Legacy R110/R111 reason codes: reconcile them against current values too.
    "initial-strut-lengths-changed", "ring-hardware-input-changed"
  ]);
  const reconstructionLateralityReasonCodes = new Set([
    "reconstruction-laterality-changed", "reconstruction-laterality-baseline-unavailable"
  ]);
  const legacyPlanInputReasonCodes = new Set([
    "mounting-edit", "mounting-commit", "deformity-edit", "deformity-commit"
  ]);
  const planInputReasonCodes = new Set([
    "mounting-input-changed", "deformity-input-changed", "phase-target-input-changed",
    "phase-plan-baseline-unavailable", "phase-shared-input-changed", "phase-order-changed",
    "plan-input-baseline-unavailable", "plan-laterality-changed", "plan-laterality-baseline-unavailable",
    ...hardwareReasonCodes, ...legacyPlanInputReasonCodes,
    "new-reconstruction-applied", "xray-reconstruction-input-changed"
  ]);
  function normalizeLegacyPlanStatus(status) {
    const out = status && typeof status === "object" ? { ...status } : { status: "current" };
    const reasons = Array.isArray(out.reasons) ? out.reasons.slice() : [];
    // Older cases stored one reason string rather than a reasons array. Move it
    // into the canonical structure so reconciliation can remove it when a
    // comparable plan input baseline proves the original values were restored.
    if (typeof out.reason === "string" && out.reason.trim()) {
      if (!reasons.some(item => item?.code === out.reason)) {
        reasons.push({ code: out.reason, message: legacyPlanReasonMessage(out.reason),
          changedAt: out.changedAt ?? null, legacy: true });
      }
    }
    delete out.reason;
    out.reasons = reasons;
    if (reasons.length) out.status = "outdated";
    else if (out.status === "outdated") out.status = "current";
    return out;
  }
  function legacyPlanReasonMessage(code) {
    return ({
      "mounting-edit": "Mounting parameters changed.",
      "mounting-commit": "Mounting parameters changed.",
      "deformity-edit": "Deformity parameters changed.",
      "deformity-commit": "Deformity parameters changed.",
      "new-reconstruction-applied": "A new 3D reconstruction was applied.",
      "phase-target-input-changed": "A phase target or schedule changed; the named phase needs replanning.",
      "plan-laterality-changed": "Treated tibia laterality changed.",
      "plan-laterality-baseline-unavailable": "This saved plan has no recorded treated-side baseline. Update the adjustment plan to establish one.",
      "xray-reconstruction-input-changed": "X-ray annotations changed; reconstruction must be reapplied.",
      "ring-hardware-input-changed": "Ring hardware configuration changed.",
      "initial-strut-lengths-changed": "Initial strut lengths changed."
    })[code] || "Treatment-plan inputs changed.";
  }
  function replaceReasonFamily(status, codes, desired, now) {
    const normalized = normalizeLegacyPlanStatus(status);
    const current = normalized.reasons;
    const retained = current.filter(item => !codes.has(item?.code));
    const priorFamily = current.filter(item => codes.has(item?.code));

    // Preserve an existing reason record when its semantic content is
    // unchanged. Reconciliation runs again after syncCurrentCase() dispatches
    // case-sync-completed; refreshing changedAt on every pass would make the
    // CASE appear modified forever and keep persistFreshness()'s queue alive.
    const nextFamily = desired.map(item => {
      const prior = priorFamily.find(existing =>
        existing?.code === item?.code && existing?.message === item?.message);
      return prior || { ...item, changedAt: now };
    });
    const merged = retained.concat(nextFamily);
    const nextStatus = merged.length ? "outdated" : "current";
    const reasonsUnchanged = JSON.stringify(current) === JSON.stringify(merged);
    const statusUnchanged = normalized.status === nextStatus;

    if (reasonsUnchanged && statusUnchanged) return normalized;

    const result = {
      ...normalized,
      status: nextStatus,
      reasons: merged,
      changedAt: merged.length ? (reasonsUnchanged && normalized.changedAt ? normalized.changedAt : now) : undefined
    };
    delete result.reason;
    return result;
  }
  function currentHardwareReasons(c) {
    const saved = c?.reconstruction?.hardwareBasis;
    // Missing comparison data is UNKNOWN unless a saved mechanics basis can
    // independently verify the exact current hardware and six Day-0 readings.
    if (!saved) return [];
    return compareHardwareBasis(c, saved);
  }
  function currentPlanInputReasons(c, saved) {
    // A legacy CASE may have no comparable phase history. R1487 supports a
    // cumulative, phase-scoped baseline: each successful phase commit records
    // that phase's targets AND the shared clinical/hardware inputs used then.
    if (!saved || !Array.isArray(saved.phases)) return null;
    const reasons = [];
    const currentShared = {
      laterality: canonicalLaterality(c),
      mounting: canonicalClinicalParameterSet(c?.mounting, "mounting"),
      deformity: canonicalClinicalParameterSet(c?.deformity, "deformity"),
      hardware: captureHardwareBasis(c)
    };
    const currentPhases = canonicalPhaseTargets(c);
    const stages = Array.isArray(c?.treatment?.stages) ? c.treatment.stages : [];
    // Phase snapshots are keyed by stable phase identity, never array length
    // or position. Adding a new phase must not erase the baselines of phases
    // that were already planned; deleting a phase must not shift another
    // phase's snapshot onto its former neighbour.
    const savedPhases = normalizeSavedPhaseBoundaries(saved.phases);
    const savedById = new Map();
    savedPhases.forEach((item, index) => {
      if (!item) return;
      if (item.phaseId != null) savedById.set(String(item.phaseId), item);
      // Legacy phase snapshots did not always persist IDs. They may be
      // associated by position only when the complete phase arrays have the
      // same length; otherwise positional migration would risk cross-wiring.
      else if (savedPhases.length === currentPhases.length && currentPhases[index]?.phaseId != null) {
        savedById.set(String(currentPhases[index].phaseId), item);
      }
    });
    const currentIds = currentPhases.map((phase, index) => String(phase?.phaseId ?? `phase-${index + 1}`));
    const savedIds = savedPhases.map((item, index) => item?.phaseId == null
      ? (savedPhases.length === currentPhases.length ? currentIds[index] : null)
      : String(item.phaseId)).filter(Boolean);
    const hasPhaseSharedBasis = savedPhases.some(item => item && item.sharedBasis && typeof item.sharedBasis === "object");
    const matchedSnapshots = currentIds.map(id => savedById.get(id) ?? null);
    const allPhasesHaveSharedBasis = matchedSnapshots.length > 0 &&
      matchedSnapshots.every(item => item && item.sharedBasis && typeof item.sharedBasis === "object");
    const firstSharedSnapshot = allPhasesHaveSharedBasis ? matchedSnapshots[0].sharedBasis : null;
    const allPhasesShareOneBasis = !!firstSharedSnapshot && matchedSnapshots.every(item => equalJson(item.sharedBasis, firstSharedSnapshot));

    // If every phase was generated against the same shared-input snapshot,
    // preserve the familiar domain-specific warning. If phase snapshots are
    // mixed/partial, identify only the phase(s) generated against old inputs.
    if (!hasPhaseSharedBasis || allPhasesShareOneBasis) {
      const sharedSaved = allPhasesShareOneBasis ? firstSharedSnapshot : saved;
      if (!Object.prototype.hasOwnProperty.call(sharedSaved, "laterality")) {
        reasons.push({ code: "plan-laterality-baseline-unavailable", message: "This saved plan has no recorded treated-side baseline. Update the adjustment plan to establish one." });
      } else if (sharedSaved.laterality !== currentShared.laterality) {
        reasons.push({ code: "plan-laterality-changed", message: "Treated tibia laterality changed." });
      }
      if (!equalClinicalParameters(sharedSaved.mounting, c?.mounting ?? null, "mounting")) reasons.push({ code: "mounting-input-changed", message: "Mounting parameters changed." });
      if (!equalClinicalParameters(sharedSaved.deformity, c?.deformity ?? null, "deformity")) reasons.push({ code: "deformity-input-changed", message: "Deformity parameters changed." });
      for (const item of compareHardwareBasis(c, sharedSaved.hardware)) reasons.push(item);
    }

    const currentIdSet = new Set(currentIds);
    const priorOrderStillPresent = savedIds.filter(id => currentIdSet.has(id));
    const currentOrderOfSaved = currentIds.filter(id => savedById.has(id));
    const savedOrderChanged = priorOrderStillPresent.length > 1 &&
      (priorOrderStillPresent.length !== currentOrderOfSaved.length ||
       priorOrderStillPresent.some((id, index) => id !== currentOrderOfSaved[index]));
    if (savedOrderChanged) {
      reasons.push({
        code: "phase-order-changed",
        message: "The phase sequence changed since the saved planner baseline; review and regenerate the affected phase sequence."
      });
    }

    for (let index = 0; index < currentPhases.length; index++) {
      const current = currentPhases[index] ?? null;
      const phaseId = String(current?.phaseId ?? `phase-${index + 1}`);
      const prior = savedById.get(phaseId) ?? null;
      const stage = stages[index];
      const phaseName = String(stage?.name || `Phase ${index + 1}`).trim();

      if (!prior) {
        reasons.push({
          code: "phase-plan-baseline-unavailable",
          phaseId: String(phaseId), phaseName,
          message: `${phaseName} has no recorded planner baseline yet; run its planner.`
        });
        continue;
      }

      if (prior.sharedBasis && typeof prior.sharedBasis === "object") {
        if (!allPhasesShareOneBasis && !equalJson(prior.sharedBasis, currentShared)) {
          reasons.push({
            code: "phase-shared-input-changed",
            phaseId: String(phaseId), phaseName,
            message: `Shared clinical or hardware inputs changed since ${phaseName} was planned; replan ${phaseName}.`
          });
        }
      } else if (hasPhaseSharedBasis) {
        // Mixed legacy/new snapshots: the legacy phase still depends on the
        // top-level shared baseline, which must remain comparable.
        const legacySharedChanged =
          saved.laterality !== currentShared.laterality ||
          !equalClinicalParameters(saved.mounting, c?.mounting ?? null, "mounting") ||
          !equalClinicalParameters(saved.deformity, c?.deformity ?? null, "deformity") ||
          compareHardwareBasis(c, saved.hardware).length > 0;
        if (legacySharedChanged) {
          reasons.push({
            code: "phase-shared-input-changed",
            phaseId: String(phaseId), phaseName,
            message: `Shared planner inputs changed since the saved ${phaseName} baseline; replan ${phaseName}.`
          });
        }
      }

      if (!equalPhaseSnapshot(prior, current)) {
        reasons.push({
          code: "phase-target-input-changed",
          phaseId: String(phaseId), phaseName,
          message: `${phaseName} has changed planner inputs and needs replanning.`
        });
      }
    }
    return reasons;
  }

  function inspectLegacyMechanicsBaseline(c) {
    const basis = c?.reconstruction?.mechanicsBasis;
    const api = window.ReconstructionMechanicsBasis;
    if (!basis || typeof api?.validateAgainstCase !== "function") return { kind: "unavailable" };
    const lengths = getInitialStruts(c);
    if (!Array.isArray(lengths) || lengths.length !== 6 || lengths.some(v => !Number.isFinite(Number(v)))) {
      return { kind: "unavailable", issues: ["day0-measurements-unavailable"] };
    }
    try {
      const validation = api.validateAgainstCase(basis, c, lengths);
      if (validation?.valid === true) return { kind: "verified", lengths };
      return { kind: "mismatch", issues: Array.isArray(validation?.issues) ? validation.issues : ["legacy-mechanics-basis-invalid"], lengths };
    } catch (error) {
      return { kind: "unavailable", error: String(error?.message || error) };
    }
  }
  function legacyMechanicsMismatchReasons(c, inspection) {
    const reasons = [];
    const issues = new Set(inspection?.issues || []);
    if (issues.has("hardware-configuration-changed")) {
      reasons.push({
        code: "legacy-hardware-configuration-changed",
        message: "Frame hardware configuration differs from the saved reconstruction fingerprint. This legacy CASE does not retain the original field-level hardware details."
      });
    }
    if (issues.has("day0-measurements-changed")) {
      const saved = c?.reconstruction?.mechanicsBasis?.day0Measurements?.measurements || [];
      const current = inspection?.lengths || [];
      const changed = ["S1","S2","S3","S4","S5","S6"].filter((id, i) => {
        const prior = Number(saved.find(item => item?.strutId === id)?.measuredLengthMm);
        return Number.isFinite(prior) && Number.isFinite(Number(current[i])) && Math.abs(prior - Number(current[i])) > 1e-9;
      });
      reasons.push({
        code: "legacy-day0-measurements-changed",
        message: changed.length ? `Initial strut lengths changed (${changed.join(", ")}).` : "Day-0 physical strut measurements differ from the saved reconstruction basis."
      });
    }
    if (issues.has("laterality-changed")) {
      reasons.push({ code: "legacy-laterality-changed", message: "CASE laterality differs from the saved reconstruction basis." });
    }
    if (!reasons.length) reasons.push({
      code: "legacy-hardware-configuration-changed",
      message: "The saved reconstruction mechanics basis no longer validates against the current frame and Day-0 measurements."
    });
    return reasons;
  }
  function setUnknownHardwareBaseline(f, now) {
    const prior = f.reconstruction && typeof f.reconstruction === "object"
      ? f.reconstruction : { status: "current", reasons: [] };
    const retained = (Array.isArray(prior.reasons) ? prior.reasons : [])
      .filter(item => item?.code !== "hardware-basis-unrecorded");
    const unknownReason = {
      code: "hardware-basis-unrecorded",
      message: "No verifiable saved hardware baseline is available; a frame change cannot be compared with the reconstruction baseline. This does not establish that the reconstruction is outdated."
    };
    f.reconstruction = {
      ...prior,
      status: retained.length ? "outdated" : "unknown",
      reasons: retained.length ? retained : [unknownReason],
      baselineStatus: "unavailable",
      changedAt: retained.length ? now : undefined
    };
  }
  function reconcileReconstructionHardwareFreshness(c, now) {
    const f = ensureState(c);
    if (!hasReconstruction(c)) return false;
    let savedHardwareBasis = c?.reconstruction?.hardwareBasis;
    if (!savedHardwareBasis) {
      const inspection = inspectLegacyMechanicsBaseline(c);
      if (inspection.kind === "verified") {
        // Safe migration: ReconstructionMechanicsBasis validates the saved
        // hardware fingerprint, six physical Day-0 readings and laterality
        // against the current CASE before today's values become a baseline.
        savedHardwareBasis = captureHardwareBasis(c);
        c.reconstruction.hardwareBasis = savedHardwareBasis;
        c.reconstruction.hardwareBasisRecovery = {
          status: "verified",
          version: "1.0.0",
          source: "reconstruction.mechanicsBasis",
          verifiedAt: now
        };
        f.reconstruction = replaceReasonFamily(f.reconstruction, hardwareReasonCodes, [], now);
        f.reconstruction.baselineStatus = "available";
        f.reconstruction.baselineSource = "verified-mechanics-basis";
        return true;
      }
      if (inspection.kind === "mismatch") {
        const desired = legacyMechanicsMismatchReasons(c, inspection);
        f.reconstruction = replaceReasonFamily(f.reconstruction, hardwareReasonCodes, desired, now);
        f.reconstruction.baselineStatus = "mismatch";
        return true;
      }
      setUnknownHardwareBaseline(f, now);
      return true;
    }
    const desired = currentHardwareReasons(c);
    f.reconstruction = replaceReasonFamily(f.reconstruction, hardwareReasonCodes, desired, now);
    f.reconstruction.baselineStatus = "available";
    return true;
  }
  function reconcilePlanInputFreshness(c, now) {
    const f = ensureState(c);
    if (!hasPlan(c)) return false;
    f.treatmentPlan = normalizeLegacyPlanStatus(f.treatmentPlan);
    const savedBasis = f.treatmentPlan?.inputBasis;
    const desired = currentPlanInputReasons(c, savedBasis);
    if (desired) {
      f.treatmentPlan = replaceReasonFamily(f.treatmentPlan, planInputReasonCodes, desired, now);
      f.treatmentPlan.baselineStatus = "available";
    } else {
      // These two reasons are obsolete: neither an X-ray edit nor the act of
      // applying reconstruction is itself a direct planner input.
      f.treatmentPlan = removeReasonCodes(f.treatmentPlan,
        new Set(["new-reconstruction-applied", "xray-reconstruction-input-changed"]), now);
      const alreadyMarked = f.treatmentPlan.reasons.some(item => item?.code === "plan-input-baseline-unavailable");
      if (!alreadyMarked) {
        f.treatmentPlan.reasons.push({
          code: "plan-input-baseline-unavailable",
          message: "This saved plan has no complete recorded input baseline, including its phase targets. Update the adjustment plan once to establish one.",
          changedAt: now
        });
      }
      f.treatmentPlan.status = "outdated";
      f.treatmentPlan.baselineStatus = "unavailable";
    }
    return true;
  }
  function reconcileReconstructionLateralityFreshness(c, now) {
    if (!hasReconstruction(c)) return false;
    const saved = c?.reconstruction?.hardwareBasis;
    // If no comparable saved reconstruction basis exists, retain the existing
    // UNKNOWN state rather than inventing an outdated finding.
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return false;
    const codes = reconstructionLateralityReasonCodes;
    let desired;
    if (!Object.prototype.hasOwnProperty.call(saved, "laterality")) {
      desired = [{ code: "reconstruction-laterality-baseline-unavailable", message: "This saved reconstruction has no recorded treated-side baseline; re-run and apply reconstruction after confirming the treated tibia." }];
    } else if (saved.laterality !== canonicalLaterality(c)) {
      desired = [{ code: "reconstruction-laterality-changed", message: "Treated tibia laterality changed since reconstruction." }];
    } else {
      desired = [];
    }
    const f = ensureState(c);
    f.reconstruction = replaceReasonFamily(f.reconstruction, codes, desired, now);
    return true;
  }
  function reconcileParameterFreshness(c, now, options = {}) {
    if (options.reconstruction !== false) {
      reconcileReconstructionHardwareFreshness(c, now);
      reconcileReconstructionLateralityFreshness(c, now);
    }
    if (options.plan !== false) reconcilePlanInputFreshness(c, now);
  }
  function equalJson(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  function addReason(status, code, message, now) {
    if (!status || typeof status !== "object") status = { status: "outdated", reasons: [] };
    if (!Array.isArray(status.reasons)) status.reasons = [];
    // A real detected change supersedes the informational missing-baseline
    // notice; do not display both as if they were equivalent findings.
    if (code !== "hardware-basis-unrecorded") {
      status.reasons = status.reasons.filter(item => item?.code !== "hardware-basis-unrecorded");
    }
    if (!status.reasons.some(item => item?.code === code)) {
      status.reasons.push({ code, message, changedAt: now });
    }
    status.status = "outdated";
    status.changedAt = now;
    return status;
  }
  function reasonMessages(status, fallback) {
    const reasons = Array.isArray(status?.reasons) ? status.reasons : [];
    if (reasons.length) return reasons.map(item => item.message).filter(Boolean);
    if (status?.reason) return [fallback(status.reason)];
    return [];
  }
  function compareHardwareBasis(c, saved) {
    const current = captureHardwareBasis(c);
    const changes = [];
    if (saved?.rings && !equalJson(saved.rings, current.rings)) {
      const oldR = saved.rings;
      const newR = current.rings;
      for (const role of ["proximal", "distal"]) {
        const legacyKey = role === "proximal" ? "legacyProximalDiameterMm" : "legacyDistalDiameterMm";
        if (!equalJson(oldR?.[role], newR?.[role]) || oldR?.[legacyKey] !== newR?.[legacyKey]) {
          changes.push({ code: `ring-${role}`, message: role === "proximal" ? "Proximal ring size/configuration changed." : "Distal ring size/configuration changed." });
        }
      }
      if (changes.length === 0 && (oldR?.anchorRadiusMm !== newR?.anchorRadiusMm || oldR?.hardwareId !== newR?.hardwareId || oldR?.hardwareRevision !== newR?.hardwareRevision)) {
        changes.push({ code: "ring-hardware-basis", message: "Ring hardware geometry or hardware revision changed." });
      }
    }
    if (Array.isArray(saved?.initialStrutLengthsMm) && Array.isArray(current.initialStrutLengthsMm) &&
        !equalJson(saved.initialStrutLengthsMm, current.initialStrutLengthsMm)) {
      const ids = ["S1","S2","S3","S4","S5","S6"];
      const changed = ids.filter((id, i) => Math.abs(Number(saved.initialStrutLengthsMm[i]) - Number(current.initialStrutLengthsMm[i])) > 1e-9);
      changes.push({ code: "initial-strut-lengths", message: `Initial strut lengths changed (${changed.join(", ")}).` });
    }
    const oldConfig = saved?.configuration;
    const newConfig = current.configuration;
    if (oldConfig && newConfig) {
      if (!equalJson(oldConfig.hardwareRef, newConfig.hardwareRef)) {
        changes.push({ code: "frame-hardware-reference", message: "Frame hardware ID or revision changed." });
      }
      if (oldConfig.masterTabRingRole !== newConfig.masterTabRingRole) {
        changes.push({ code: "master-tab-ring-role", message: "Master-tab ring assignment changed." });
      }
      for (const role of ["proximal", "distal"]) {
        if (!equalJson(oldConfig.rings?.[role], newConfig.rings?.[role])) {
          const alreadyReported = changes.some(item => item.code === `ring-${role}`);
          if (!alreadyReported) changes.push({ code: `ring-${role}`, message: role === "proximal" ? "Proximal ring component, revision, mount or tab layout changed." : "Distal ring component, revision, mount or tab layout changed." });
        }
      }
      for (const id of ["S1","S2","S3","S4","S5","S6"]) {
        if (!equalJson(oldConfig.struts?.[id], newConfig.struts?.[id])) {
          changes.push({ code: `strut-${id}-hardware`, message: `${id} strut hardware component or type changed.` });
        }
      }
    }
    if (saved?.configurationFingerprint && current.configurationFingerprint &&
        saved.configurationFingerprint !== current.configurationFingerprint && changes.length === 0) {
      changes.push({ code: "frame-hardware-configuration", message: "Frame hardware configuration changed." });
    }
    return changes;
  }
  function hostFor(kind) {
    if (kind === "reconstruction") {
      return document.getElementById("xrayReconstructionWorkflowStatus")?.parentElement ||
        document.getElementById("xrayProductionResultStatus")?.parentElement ||
        document.getElementById("xrayWipStatus")?.parentElement;
    }
    return document.getElementById("plannerStatusSection") ||
      document.getElementById("updateAdjustmentPlanButton")?.parentElement ||
      document.getElementById("treatmentPlanStatus")?.parentElement;
  }
  function renderOne(kind, status) {
    const id = ids[kind];
    let el = document.getElementById(id);
    if (!status) { el?.remove(); return; }
    if (!el) {
      const host = hostFor(kind);
      if (!host) return;
      el = document.createElement("div");
      el.id = id;
      el.setAttribute("role", "status");
      el.style.cssText = "margin:8px 0;padding:8px 10px;border-left:4px solid #b7791f;background:#fff8e6;font-weight:600;white-space:normal;";
      host.prepend(el);
    }
    const outdated = status.status === "outdated";
    const unknown = status.status === "unknown";
    const messages = kind === "reconstruction"
      ? reasonMessages(status, reason => reason === "xray-annotation-edit" ? "X-ray annotations changed." : "Reconstruction inputs changed.")
      : reasonMessages(status, reason => ({
          "mounting-edit": "Mounting parameters changed.",
          "mounting-commit": "Mounting parameters changed.",
          "deformity-edit": "Deformity parameters changed.",
          "deformity-commit": "Deformity parameters changed.",
          "xray-reconstruction-input-changed": "X-ray annotations changed; reconstruction must be reapplied.",
          "new-reconstruction-applied": "A new 3D reconstruction was applied.",
          "phase-target-input-changed": "A phase target or schedule changed; the named phase needs replanning.",
          "ring-hardware-input-changed": "Ring hardware configuration changed.",
          "initial-strut-lengths-changed": "Initial strut lengths changed.",
          "legacy-hardware-configuration-changed": "Frame hardware configuration changed since reconstruction.",
          "legacy-day0-measurements-changed": "Initial Day-0 physical strut measurements changed.",
          "legacy-laterality-changed": "CASE laterality changed since reconstruction.",
          "reconstruction-laterality-changed": "Treated tibia laterality changed since reconstruction.",
          "reconstruction-laterality-baseline-unavailable": "Saved reconstruction has no treated-side baseline; re-run reconstruction.",
          "plan-laterality-changed": "Treated tibia laterality changed.",
          "plan-laterality-baseline-unavailable": "Saved plan has no treated-side baseline; update the adjustment plan.",
          "plan-input-baseline-unavailable": "This saved plan has no recorded input baseline. Update the adjustment plan to establish one."
        }[reason] || "Treatment-plan inputs changed."));
    if (kind === "reconstruction") {
      el.textContent = outdated
        ? "RECONSTRUCTION OUTDATED — " + (messages.length ? messages.join(" ") : "Re-run reconstruction before using these parameters.")
        : unknown
          ? "RECONSTRUCTION STATUS UNKNOWN — " + (messages.length ? messages.join(" ") : "No saved hardware baseline is available. A frame change cannot be compared; this is not evidence that the reconstruction is outdated.")
          : "RECONSTRUCTION CURRENT — Applied reconstruction matches the current X-ray and recorded hardware basis.";
    } else {
      el.textContent = outdated
        ? "TREATMENT PLAN OUTDATED — " + (messages.length ? messages.join(" ") : "Update the adjustment plan before relying on it.")
        : "TREATMENT PLAN CURRENT — Plan matches the committed correction inputs.";
    }
    el.dataset.freshness = status.status;
    el.dataset.build = VERSION;
    el.style.borderLeftColor = outdated ? "#b7791f" : unknown ? "#64748b" : "#27834a";
    el.style.background = outdated ? "#fff8e6" : unknown ? "#f1f5f9" : "#edf8f0";
  }
  function render() {
    const c = activeCase();
    if (!c) {
      renderOne("reconstruction", null);
      renderOne("treatmentPlan", null);
      return;
    }
    // Rendering is read-only: do not add workflow metadata during import validation.
    const f = c.workflowFreshness && typeof c.workflowFreshness === "object" && !Array.isArray(c.workflowFreshness)
      ? c.workflowFreshness : {};
    const reconstructionStatus = f.reconstruction || (hasReconstruction(c) ? { status: "current", reasons: [] } : null);
    const treatmentPlanStatus = f.treatmentPlan || (hasPlan(c) ? { status: "current", reasons: [] } : null);
    renderOne("reconstruction", reconstructionStatus);
    renderOne("treatmentPlan", treatmentPlanStatus);
  }
  let persistenceInFlight = false;
  let persistencePending = false;
  async function persistFreshness() {
    if (persistenceInFlight) { persistencePending = true; return; }
    persistenceInFlight = true;
    try {
      do {
        persistencePending = false;
        if (typeof window.syncCurrentCase === "function") await window.syncCurrentCase();
        const coordinator = window.CaseChangeCoordinator;
        if (coordinator && typeof coordinator.emit === "function") {
          coordinator.emit({ domain: "case", operation: "update", source: "system", reason: "workflow-freshness-updated" });
        }
      } while (persistencePending);
    } catch (error) {
      console.warn("[R1172.9.117] Could not commit workflow freshness state:", error);
    } finally {
      persistenceInFlight = false;
      render();
      if (persistencePending) void persistFreshness();
    }
  }
  function onCommittedChange(event) {
    const d = event?.detail || {};
    if (d.source === "system") return;
    const c = activeCase();
    if (!c) return;
    const currentId = caseId(c);
    if (d.caseId != null && currentId != null && String(d.caseId) !== String(currentId)) return;
    const relevant = d.domain === "xray" || d.domain === "phases" ||
      (d.domain === "case" && ["mounting", "deformity", "laterality", "frame", "reconstruction", "treatment"].includes(d.source));
    if (!relevant) return;
    const f = ensureState(c);
    const now = new Date().toISOString();
    let changed = false;

    if (d.domain === "xray" && hasAppliedReconstruction(c)) {
      const view = d.view === "AP" || d.view === "LAT" ? d.view : null;
      if (view) reconcileXrayViewFreshness(c, view, now);
      else {
        f.reconstruction = addReason(f.reconstruction, "xray-image-annotations", "X-ray observations changed; live AP/LAT baseline comparison was unavailable.", now);
      }
      // X-ray edits do not directly invalidate the adjustment plan. Reconcile
      // only the planner's own saved inputs to clear obsolete legacy X-ray reasons.
      if (hasPlan(c)) reconcilePlanInputFreshness(c, now);
      changed = true;
    } else if (d.domain === "case" && d.source === "frame") {
      // Only frame/hardware edits can invalidate the X-ray reconstruction.
      // The treatment plan also depends on frame geometry and Day-0 lengths.
      reconcileParameterFreshness(c, now, { reconstruction: true, plan: true });
      changed = true;
    } else if (d.domain === "case" && d.source === "laterality") {
      // A treated-side change alters clinical interpretation for both applied
      // reconstruction and the planner input basis. Algorithms are unchanged.
      reconcileParameterFreshness(c, now, { reconstruction: true, plan: true });
      changed = true;
    } else if (d.domain === "case" && ["mounting", "deformity"].includes(d.source)) {
      // These are downstream clinical correction inputs, not X-ray observation
      // or frame-hardware inputs. They may stale a plan, never reconstruction.
      reconcileParameterFreshness(c, now, { reconstruction: false, plan: true });
      changed = true;
    } else if (d.domain === "phases") {
      // Phase target values/directions are direct planner inputs. Phase names,
      // notes and selection changes compare equal and therefore do not stale it.
      reconcileParameterFreshness(c, now, { reconstruction: false, plan: true });
      changed = true;
    } else if (d.domain === "case" && d.source === "reconstruction" && hasReconstruction(c)) {
      c.reconstruction.hardwareBasis = captureHardwareBasis(c);
      c.reconstruction.productionApply = {
        status: "applied", version: "1.0.0", appliedAt: now,
        parameterBaselineVersion: c.reconstruction.parameterBaselineVersion ?? null,
        xrayObservationBasisVersion: c.reconstruction.xrayObservationBasisVersion ?? null
      };
      f.reconstruction = { status: "current", reasons: [], appliedAt: now };
      if (hasPlan(c)) {
        // Reconstruction Apply is not itself a planner input. Reconcile the
        // actual post-Apply frame/mounting/deformity/phase inputs against the
        // committed plan baseline. If they match, no planner rerun is needed.
        reconcilePlanInputFreshness(c, now);
      }
      changed = true;
    } else if (d.domain === "case" && d.source === "treatment" &&
        d.reason === "adjustment-plan-committed" && hasPlan(c)) {
      const completedIds = Array.isArray(d.completedPhaseIds)
        ? new Set(d.completedPhaseIds.map(String)) : null;
      const currentBasis = capturePlanInputBasis(c);
      const priorBasis = f.treatmentPlan?.inputBasis;

      if (!completedIds) {
        // Fail closed: an unscoped event cannot prove which prescriptions were
        // regenerated. It must never advance any phase or shared input baseline.
        reconcilePlanInputFreshness(c, now);
      } else {
        const stages = Array.isArray(c?.treatment?.stages) ? c.treatment.stages : [];
        const priorBasis = f.treatmentPlan?.inputBasis;
        const priorPhases = normalizeSavedPhaseBoundaries(priorBasis?.phases);
        const priorById = new Map();
        priorPhases.forEach((item, index) => {
          if (!item) return;
          if (item.phaseId != null) priorById.set(String(item.phaseId), item);
          else if (priorPhases.length === currentBasis.phases.length) {
            priorById.set(String(currentBasis.phases[index]?.phaseId ?? `phase-${index + 1}`), item);
          }
        });
        // Rebuild the phase array in current CASE order while retaining each
        // existing snapshot by stable ID. New phases get null; removed phases
        // disappear. A phase-count change must never erase unrelated history.
        const nextBasis = {
          ...JSON.parse(JSON.stringify(priorBasis || currentBasis)),
          phases: currentBasis.phases.map(phase => priorById.has(String(phase.phaseId))
            ? JSON.parse(JSON.stringify(priorById.get(String(phase.phaseId))))
            : null)
        };
        const currentShared = sharedPlanInputBasis(currentBasis);

        stages.forEach((stage, index) => {
          const phaseId = stage?.id != null ? String(stage.id) : `phase-${index + 1}`;
          if (completedIds.has(phaseId) && currentBasis.phases[index]) {
            nextBasis.phases[index] = phaseSnapshotWithSharedBasis(currentBasis.phases[index], currentBasis);
          }
        });

        // Keep legacy top-level fields for compatibility. They are advanced
        // only after every phase has a scoped snapshot matching the same live
        // shared-input basis. Each phase's own sharedBasis remains authoritative.
        const allPhasesCovered = stages.length > 0 && stages.every((stage, index) => {
          const phase = nextBasis.phases[index];
          return !!phase && !!phase.sharedBasis && equalJson(phase.sharedBasis, currentShared);
        });
        if (allPhasesCovered) {
          nextBasis.laterality = currentBasis.laterality;
          nextBasis.mounting = currentBasis.mounting;
          nextBasis.deformity = currentBasis.deformity;
          nextBasis.hardware = currentBasis.hardware;
        }

        f.treatmentPlan = {
          ...f.treatmentPlan,
          inputBasisVersion: "1.4.0", baselineStatus: "available",
          inputBasis: nextBasis, updatedAt: now
        };
        reconcilePlanInputFreshness(c, now);
      }
      changed = true;
    }

    if (changed) {
      render();
      void persistFreshness();
    } else {
      render();
    }
  }

  function reconcileLegacyBaselineOnCaseReady() {
    // R1235: CASE import has a strict source-equality check immediately after
    // syncCurrentCase(). Do not mutate the imported CASE during that transaction.
    // The importer explicitly invokes reconcileAfterCaseImport() only after
    // source equality and parameter translation have passed.
    if (window.__R1235_CASE_IMPORT_VALIDATION_IN_PROGRESS === true) {
      render();
      return;
    }
    const c = activeCase();
    if (!c) { render(); return; }
    const before = JSON.stringify({
      hardwareBasis: c?.reconstruction?.hardwareBasis ?? null,
      hardwareBasisRecovery: c?.reconstruction?.hardwareBasisRecovery ?? null,
      reconstructionFreshness: c?.workflowFreshness?.reconstruction ?? null,
      treatmentPlanFreshness: c?.workflowFreshness?.treatmentPlan ?? null
    });
    const now = new Date().toISOString();
    if (hasReconstruction(c) && !c?.reconstruction?.hardwareBasis &&
        !["available", "unavailable", "mismatch"].includes(c?.workflowFreshness?.reconstruction?.baselineStatus)) {
      reconcileReconstructionHardwareFreshness(c, now);
    }
    // Laterality is checked independently on every CASE-ready/open pass. This
    // catches older saved hardware bases that predate the side field without
    // broadening the legacy hardware-baseline migration behavior.
    if (hasReconstruction(c)) reconcileReconstructionLateralityFreshness(c, now);
    // Validate saved planner baselines on open/import too. A pre-R1238 plan
    // without historical phase targets cannot safely be displayed as CURRENT.
    if (hasPlan(c)) reconcilePlanInputFreshness(c, now);
    const after = JSON.stringify({
      hardwareBasis: c?.reconstruction?.hardwareBasis ?? null,
      hardwareBasisRecovery: c?.reconstruction?.hardwareBasisRecovery ?? null,
      reconstructionFreshness: c?.workflowFreshness?.reconstruction ?? null,
      treatmentPlanFreshness: c?.workflowFreshness?.treatmentPlan ?? null
    });
    render();
    if (before !== after) void persistFreshness();
  }

  window.addEventListener("case-data-changed", onCommittedChange);
  window.addEventListener("case-sync-completed", reconcileLegacyBaselineOnCaseReady);
  window.addEventListener("workspace-activated", reconcileLegacyBaselineOnCaseReady);
  window.addEventListener("application-operating-mode-changed", render);
  document.addEventListener("DOMContentLoaded", reconcileLegacyBaselineOnCaseReady);
  window.WorkflowFreshness = Object.freeze({
    version: VERSION,
    refresh: render,
    hasReconstruction,
    hasAppliedReconstruction,
    hasPlan,
    normalizeXrayObservation,
    reconcileXrayViewFreshness,
    reconcileAfterCaseImport: reconcileLegacyBaselineOnCaseReady
  });
  render();
})();

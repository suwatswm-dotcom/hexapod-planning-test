/* H5.4.1 — exact-revision hardware visual asset registry and runtime guards. */
(function (root) {
  'use strict';

  const REGISTRY_SCHEMA_VERSION = '1.0.0';
  const MANIFEST_SCHEMA_VERSION = '1.0.0';
  const SAFE_RELATIVE_URI = /^(?!\/)(?![a-zA-Z][a-zA-Z0-9+.-]*:)(?!.*(?:^|\/)\.\.(?:\/|$))[^\\?#]+$/;

  function fail(message) { throw new Error('[HardwareAssetLibrary] ' + message); }
  function isObject(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  function nonEmpty(value) { return typeof value === 'string' && value.trim().length > 0; }
  function isSemver(value) { return typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value); }
  function isSafeRelativeUri(value) { return nonEmpty(value) && SAFE_RELATIVE_URI.test(value); }
  function assertRef(ref, label) {
    if (!isObject(ref) || !nonEmpty(ref.componentId) || !isSemver(ref.revision)) fail(label + ' must contain componentId and exact semantic revision.');
  }

  function validateRegistry(registry) {
    const errors = [];
    if (!isObject(registry)) return ['registry must be an object'];
    if (registry.schemaVersion !== REGISTRY_SCHEMA_VERSION) errors.push('registry.schemaVersion must be ' + REGISTRY_SCHEMA_VERSION);
    if (!nonEmpty(registry.registryId)) errors.push('registry.registryId is required');
    if (!Array.isArray(registry.assets)) errors.push('registry.assets must be an array');
    const seen = new Set();
    (Array.isArray(registry.assets) ? registry.assets : []).forEach((record, index) => {
      const at = 'assets[' + index + ']';
      if (!isObject(record)) { errors.push(at + ' must be an object'); return; }
      if (!/^asset\.[a-z0-9][a-z0-9._-]*$/.test(record.assetId || '')) errors.push(at + '.assetId is invalid');
      if (!isSemver(record.revision)) errors.push(at + '.revision must be exact semantic version');
      if (!isSafeRelativeUri(record.manifestUri)) errors.push(at + '.manifestUri must be a safe repository-relative URI');
      try { assertRef(record.componentRef, at + '.componentRef'); } catch (e) { errors.push(e.message); }
      if (!['draft', 'approved', 'deprecated'].includes(record.status)) errors.push(at + '.status is invalid');
      const key = String(record.assetId) + '@' + String(record.revision);
      if (seen.has(key)) errors.push(at + ' duplicates ' + key);
      seen.add(key);
    });
    return errors;
  }

  function validateBindings(bindings, registry) {
    const errors = [];
    if (!isObject(bindings) || bindings.schemaVersion !== '1.0.0' || !Array.isArray(bindings.bindings)) {
      return ['component visual bindings must use schemaVersion 1.0.0 and contain a bindings array'];
    }
    const assets = new Set((registry && Array.isArray(registry.assets) ? registry.assets : []).map(x => x.assetId + '@' + x.revision));
    const seen = new Set();
    bindings.bindings.forEach((binding, index) => {
      const at = 'bindings[' + index + ']';
      if (!isObject(binding)) { errors.push(at + ' must be an object'); return; }
      try { assertRef(binding.componentRef, at + '.componentRef'); } catch (e) { errors.push(e.message); }
      if (!['default', 'preview'].includes(binding.role)) errors.push(at + '.role must be default or preview in H5.4.1');
      if (!isObject(binding.assetRef) || !nonEmpty(binding.assetRef.assetId) || !isSemver(binding.assetRef.revision)) {
        errors.push(at + '.assetRef must contain assetId and exact revision');
      } else if (!assets.has(binding.assetRef.assetId + '@' + binding.assetRef.revision)) {
        errors.push(at + ' references an asset revision absent from registry');
      }
      const key = [binding.componentRef && binding.componentRef.componentId, binding.componentRef && binding.componentRef.revision, binding.role].join('@');
      if (seen.has(key)) errors.push(at + ' duplicates component/role binding ' + key);
      seen.add(key);
    });
    return errors;
  }

  function validateManifest(manifest) {
    const errors = [];
    if (!isObject(manifest)) return ['manifest must be an object'];
    if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) errors.push('manifest.schemaVersion must be ' + MANIFEST_SCHEMA_VERSION);
    if (!/^asset\.[a-z0-9][a-z0-9._-]*$/.test(manifest.assetId || '')) errors.push('manifest.assetId is invalid');
    if (!isSemver(manifest.revision)) errors.push('manifest.revision must be exact semantic version');
    if (!nonEmpty(manifest.displayName)) errors.push('manifest.displayName is required');
    try { assertRef(manifest.componentRef, 'manifest.componentRef'); } catch (e) { errors.push(e.message); }
    if (!['draft', 'approved', 'deprecated'].includes(manifest.status)) errors.push('manifest.status is invalid');
    if (!isObject(manifest.roles) || !isObject(manifest.roles.default)) errors.push('manifest.roles.default is required');
    if (isObject(manifest.roles)) {
      Object.entries(manifest.roles).forEach(([role, file]) => {
        if (!/^[a-z][a-zA-Z0-9_-]*$/.test(role)) errors.push('invalid visual role name: ' + role);
        if (!isObject(file) || !isSafeRelativeUri(file.uri)) errors.push('roles.' + role + '.uri must be a safe relative URI');
        if (role === 'default' && (!file || file.format !== 'glb' || !/\.glb$/i.test(file.uri || ''))) errors.push('roles.default must reference a .glb file');
        if (role === 'preview' && (!file || !['png', 'jpg', 'webp'].includes(file.format))) errors.push('roles.preview format must be png, jpg or webp');
      });
    }
    if (!isObject(manifest.coordinateFrame)) errors.push('manifest.coordinateFrame is required');
    else {
      if (!nonEmpty(manifest.coordinateFrame.frameId)) errors.push('coordinateFrame.frameId is required');
      if (!['right', 'left'].includes(manifest.coordinateFrame.handedness)) errors.push('coordinateFrame.handedness is invalid');
      if (manifest.coordinateFrame.lengthUnit !== 'm') errors.push('coordinateFrame.lengthUnit must be metres (m) for glTF');
      if (!['X', 'Y', 'Z'].includes(manifest.coordinateFrame.upAxis)) errors.push('coordinateFrame.upAxis is invalid');
      if (!['X', 'Y', 'Z', '-X', '-Y', '-Z'].includes(manifest.coordinateFrame.forwardAxis)) errors.push('coordinateFrame.forwardAxis is invalid');
    }
    const transform = manifest.assetToComponent;
    if (!isObject(transform) || !nonEmpty(transform.targetFrameId) || transform.matrixLayout !== 'column-major' || !Array.isArray(transform.matrix) || transform.matrix.length !== 16 || !transform.matrix.every(Number.isFinite)) {
      errors.push('assetToComponent must declare targetFrameId and a finite 4x4 column-major matrix');
    }
    if (!isObject(manifest.scene) || !nonEmpty(manifest.scene.rootNodeName) || !Array.isArray(manifest.scene.movingParts)) errors.push('manifest.scene must declare rootNodeName and movingParts');
    if (!isObject(manifest.provenance) || !nonEmpty(manifest.provenance.sourceType) || !nonEmpty(manifest.provenance.description)) errors.push('manifest.provenance sourceType and description are required');
    if (!isObject(manifest.validation) || !['not-validated', 'passed', 'failed'].includes(manifest.validation.status)) errors.push('manifest.validation.status is invalid');
    (Array.isArray(manifest.anchors) ? manifest.anchors : []).forEach((anchor, i) => {
      if (!isObject(anchor) || !nonEmpty(anchor.anchorId) || !Array.isArray(anchor.position) || anchor.position.length !== 3 || !anchor.position.every(Number.isFinite) || !nonEmpty(anchor.frameId)) errors.push('manifest.anchors[' + i + '] is invalid');
    });
    (Array.isArray(manifest.pivots) ? manifest.pivots : []).forEach((pivot, i) => {
      if (!isObject(pivot) || !nonEmpty(pivot.pivotId) || !nonEmpty(pivot.nodeName) || !Array.isArray(pivot.origin) || pivot.origin.length !== 3 || !pivot.origin.every(Number.isFinite) || !Array.isArray(pivot.axis) || pivot.axis.length !== 3 || !pivot.axis.every(Number.isFinite) || !nonEmpty(pivot.frameId)) errors.push('manifest.pivots[' + i + '] is invalid');
    });
    return errors;
  }

  function resolveAsset(registry, assetId, revision, options) {
    if (!isSemver(revision)) fail('exact asset revision is required; implicit latest is not supported.');
    const record = (registry && Array.isArray(registry.assets) ? registry.assets : []).find(x => x.assetId === assetId && x.revision === revision);
    if (!record) fail('asset not found: ' + assetId + '@' + revision);
    const allowDraft = !!(options && options.allowDraft);
    if (record.status !== 'approved' && !(allowDraft && record.status === 'draft')) fail('asset is not approved for runtime use: ' + assetId + '@' + revision + ' (' + record.status + ')');
    return record;
  }

  function resolveComponentBinding(bindings, componentId, componentRevision, role) {
    const exactRole = role || 'default';
    if (!isSemver(componentRevision)) fail('exact physical component revision is required for visual binding lookup.');
    const binding = (bindings && Array.isArray(bindings.bindings) ? bindings.bindings : []).find(x =>
      x.componentRef.componentId === componentId && x.componentRef.revision === componentRevision && x.role === exactRole);
    if (!binding) fail('no exact visual binding for ' + componentId + '@' + componentRevision + ' role ' + exactRole);
    return binding.assetRef;
  }

  function resolveRelativeUri(baseUri, relativeUri) {
    if (!isSafeRelativeUri(relativeUri)) fail('unsafe asset URI: ' + relativeUri);
    return new URL(relativeUri, baseUri).href;
  }

  const api = {
    version: '1.0.0',
    validateRegistry,
    validateBindings,
    validateManifest,
    resolveAsset,
    resolveComponentBinding,
    resolveRelativeUri,
    isSafeRelativeUri
  };
  root.HardwareAssetRegistry = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

/* H5.4.1 — renderer-neutral visual asset loader interface. */
(function (root) {
  'use strict';

  function createAssetLoader(options) {
    const opts = options || {};
    const registryApi = opts.registryApi || root.HardwareAssetRegistry;
    if (!registryApi) throw new Error('HardwareAssetRegistry must be loaded before creating the asset loader.');
    if (!opts.registry || !opts.bindings) throw new Error('Asset registry and component bindings are required.');
    if (typeof opts.loadManifest !== 'function') throw new Error('loadManifest(uri) adapter is required.');
    if (typeof opts.loadGlb !== 'function') throw new Error('loadGlb(uri, manifest) renderer adapter is required.');
    if (typeof opts.baseUri !== 'string' || !opts.baseUri) throw new Error('baseUri is required.');

    // One parsed asset per immutable asset identity for the lifetime of this
    // loader. Cache the in-flight Promise too, so concurrent Sx requests share
    // one manifest fetch and one GLTF parse. Failed loads are evicted for retry.
    const assetPromiseCache = new Map();
    let cacheHits = 0;
    let cacheMisses = 0;

    async function loadAsset(assetId, revision, loadOptions) {
      const record = registryApi.resolveAsset(opts.registry, assetId, revision, loadOptions);
      const cacheKey = assetId + '@' + revision;
      if (assetPromiseCache.has(cacheKey)) {
        cacheHits++;
        return assetPromiseCache.get(cacheKey);
      }

      cacheMisses++;
      const pending = (async () => {
        const manifestUri = registryApi.resolveRelativeUri(opts.baseUri, record.manifestUri);
        const manifest = await opts.loadManifest(manifestUri);
        const errors = registryApi.validateManifest(manifest);
        if (errors.length) throw new Error('Invalid asset manifest: ' + errors.join('; '));
        if (manifest.assetId !== assetId || manifest.revision !== revision) {
          throw new Error('Manifest identity does not match registry record ' + assetId + '@' + revision);
        }
        if (manifest.componentRef.componentId !== record.componentRef.componentId || manifest.componentRef.revision !== record.componentRef.revision) {
          throw new Error('Manifest physical component reference does not match registry record.');
        }
        if (record.status !== manifest.status) throw new Error('Registry and manifest approval statuses do not match.');
        const glbUri = registryApi.resolveRelativeUri(opts.baseUri, manifest.roles.default.uri);
        const sceneAsset = await opts.loadGlb(glbUri, manifest);
        return Object.freeze({ assetId, revision, manifest, glbUri, sceneAsset });
      })();

      assetPromiseCache.set(cacheKey, pending);
      try {
        return await pending;
      } catch (error) {
        if (assetPromiseCache.get(cacheKey) === pending) assetPromiseCache.delete(cacheKey);
        throw error;
      }
    }

    async function loadComponent(componentId, componentRevision, role, loadOptions) {
      const assetRef = registryApi.resolveComponentBinding(opts.bindings, componentId, componentRevision, role || 'default');
      return loadAsset(assetRef.assetId, assetRef.revision, loadOptions);
    }

    function getCacheStats() {
      return Object.freeze({ entries: assetPromiseCache.size, hits: cacheHits, misses: cacheMisses });
    }

    return Object.freeze({ loadAsset, loadComponent, getCacheStats });
  }

  const api = { createAssetLoader };
  root.HardwareAssetLoader = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

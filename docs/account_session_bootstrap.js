/* R1515.2 — application-level Supabase authentication bootstrap.
 * Auth/session verification is independent of Patient workspace DOM. Cloud
 * case-list presentation and selected-case enrichment remain in patient.js
 * for this incremental extraction; the existing startup readiness contract is
 * preserved until that UI is moved to Account & Cases.
 */
(function installAccountSessionBootstrap(global) {
  'use strict';
  if (global.AccountSessionBootstrap?.VERSION === 'R1515.2') return;

  async function restoreAndVerify(storageApi) {
    const api = storageApi || global.SupabaseCaseStorage;
    if (!api || typeof api.getSavedConfig !== 'function' ||
        typeof api.restoreSession !== 'function' || typeof api.getUser !== 'function') {
      return { configured: false, signedIn: false, user: null, reason: 'storage-adapter-unavailable' };
    }
    const config = api.getSavedConfig();
    if (!config) return { configured: false, signedIn: false, user: null, reason: 'not-configured' };
    const restored = await api.restoreSession();
    if (!restored?.signedIn) {
      return { configured: !!restored?.configured, signedIn: false, user: null, reason: 'no-active-session' };
    }
    // Verify with auth.getUser() through the adapter; do not trust a cached
    // session object alone as proof of an authenticated account.
    const user = await api.getUser();
    if (!user?.id) return { configured: true, signedIn: false, user: null, reason: 'user-verification-failed' };
    return { configured: true, signedIn: true, user };
  }

  const ready = Promise.resolve().then(() => restoreAndVerify()).catch(error => ({
    configured: !!global.SupabaseCaseStorage?.getSavedConfig?.(),
    signedIn: false,
    user: null,
    reason: 'session-restore-failed',
    error: error?.message || String(error)
  }));

  global.AccountSessionBootstrap = Object.freeze({ VERSION: 'R1515.2', restoreAndVerify, ready });
})(window);

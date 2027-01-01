/* R1515.3 — shared, DOM-free cloud case data service.
 * This module owns cloud case/revision retrieval. Workspace controllers own
 * rendering and selection controls. It deliberately delegates all persistence,
 * authentication, ownership and RLS enforcement to SupabaseCaseStorage.
 */
(function installAccountCaseService(global) {
  'use strict';
  if (global.AccountCaseService?.VERSION === 'R1515.3') return;

  function storage(api) {
    const value = api || global.SupabaseCaseStorage;
    if (!value || typeof value.listCases !== 'function' || typeof value.listRevisions !== 'function') {
      throw new Error('AccountCaseService requires the existing SupabaseCaseStorage adapter.');
    }
    return value;
  }

  async function loadCases(api) {
    const rows = await storage(api).listCases();
    if (!Array.isArray(rows)) throw new Error('SupabaseCaseStorage.listCases() returned an invalid result.');
    return rows.map(row => ({ ...row }));
  }

  async function loadRevisions(caseId, api) {
    const id = String(caseId || '').trim();
    if (!id) return [];
    const rows = await storage(api).listRevisions(id);
    if (!Array.isArray(rows)) throw new Error('SupabaseCaseStorage.listRevisions() returned an invalid result.');
    return rows.map(row => ({ ...row }));
  }

  function findSelectedCase(rows, selectedCaseId) {
    const id = String(selectedCaseId || '').trim();
    return (Array.isArray(rows) ? rows : []).find(row => row && row.id === id) || null;
  }

  function buildSessionCaseContext(rows, selectedCaseId) {
    const row = findSelectedCase(rows, selectedCaseId);
    return {
      selectedCaseId: row?.id || '',
      selectedCaseName: row?.case_name || '',
      selectedCaseRevisionId: row?.current_revision_id || null,
      selectedCasePatientName: row?.patient_name || ''
    };
  }

  global.AccountCaseService = Object.freeze({
    VERSION: 'R1515.3', loadCases, loadRevisions, findSelectedCase, buildSessionCaseContext
  });
})(window);

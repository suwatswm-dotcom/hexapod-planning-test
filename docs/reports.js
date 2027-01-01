/* R1512 — saved-case clinical report generation. No planner or FK execution. */
(function(root){
  'use strict';

  const TARGET_FIELDS = [
    ['ap_translation', 'AP translation', 'mm'],
    ['ap_angulation', 'AP angulation', '°'],
    ['lat_translation', 'LAT translation', 'mm'],
    ['lat_angulation', 'LAT angulation', '°'],
    ['bone_length', 'Bone length', 'mm'],
    ['bone_rotation', 'Bone rotation', '°']
  ];

  const MOUNTING_FIELDS = [
    ['ap_offset', 'AP reference-ring offset', 'mm'],
    ['ap_tilt', 'AP reference-ring tilt', '°'],
    ['lat_offset', 'LAT reference-ring offset', 'mm'],
    ['lat_tilt', 'LAT reference-ring tilt', '°'],
    ['axial_offset', 'Axial reference-ring offset', 'mm'],
    ['master_rotation', 'Master-tab rotation', '°']
  ];

  const cleanText = value => value === null || value === undefined || String(value).trim() === '' ? 'Not recorded' : String(value).trim();
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const numberText = value => Number.isFinite(Number(value)) ? Number(value).toFixed(2) : 'Not recorded';
  const finiteNumber = value => value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value));
  const titleCase = value => cleanText(value).toLowerCase().replace(/[_-]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());

  function formatDate(value){
    if(!value) return 'Not scheduled';
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
    if(match) return `${match[3]}/${match[2]}/${match[1]}`;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? cleanText(value) : parsed.toLocaleDateString();
  }

  function addDays(dateValue, offset){
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateValue || ''));
    if(!match) return null;
    const date = new Date(Number(match[1]), Number(match[2])-1, Number(match[3]));
    date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  }

  function pairValue(pair, unit){
    if(!pair || pair.value === null || pair.value === undefined || String(pair.value).trim() === '') return 'Not recorded';
    const value = numberText(pair.value);
    const direction = pair.direction ? ` ${titleCase(pair.direction)}` : '';
    return `${value} ${unit}${direction}`.trim();
  }

  function targetRows(target){
    return TARGET_FIELDS.map(([key,label,unit]) => ({label, value:pairValue(target?.[key], unit)}));
  }

  function mountingRows(mounting){
    return MOUNTING_FIELDS.map(([key,label,unit]) => ({label, value:pairValue(mounting?.[key], unit)}));
  }

  function physicalScheduleRows(prescription, referenceRole, startDate){
    const sourceRows = Array.isArray(prescription?.strut_array) ? prescription.strut_array : [];
    if(!sourceRows.length) return {available:false, rows:[], headers:['S1','S2','S3','S4','S5','S6'], mappingNote:''};

    const ids = Array.isArray(prescription?.strut_ids) ? prescription.strut_ids.map(id => String(id).toUpperCase()) : null;
    const validIds = !!ids && ids.length === 6 && new Set(ids).size === 6 && ids.every(id => /^S[1-6]$/.test(id));
    const canAssumeIdentity = String(referenceRole || 'PROXIMAL').toUpperCase() === 'PROXIMAL' && !ids;
    const mapped = validIds || canAssumeIdentity;
    const headers = mapped ? ['S1','S2','S3','S4','S5','S6'] : ['Slot 1','Slot 2','Slot 3','Slot 4','Slot 5','Slot 6'];
    const slotIndexByPhysicalId = validIds
      ? Object.fromEntries(ids.map((id,index) => [id,index]))
      : {S1:0,S2:1,S3:2,S4:3,S5:4,S6:5};

    const rows = sourceRows.map((row,index) => {
      const validRow = Array.isArray(row) && row.length === 6 && row.every(value => Number.isFinite(Number(value)));
      const values = validRow
        ? (mapped ? ['S1','S2','S3','S4','S5','S6'].map(id => numberText(row[slotIndexByPhysicalId[id]])) : row.map(numberText))
        : Array(6).fill('—');
      const date = index === 0 ? null : addDays(startDate, index - 1);
      return {day:index, label:index === 0 ? 'Day 0' : `Day ${index}`, date:date ? formatDate(date) : '—', values, valid:validRow};
    });
    return {
      available:true,
      rows,
      headers,
      mappingNote: mapped ? '' : 'Physical S1–S6 identity mapping is unavailable for this saved prescription. Values are shown in stored planner-slot order.'
    };
  }

  function buildHardwareModel(frame){
    const f = frame && typeof frame === 'object' ? frame : {};
    const cfg = f.hardwareConfiguration && typeof f.hardwareConfiguration === 'object' ? f.hardwareConfiguration : {};
    const ref = cfg.hardwareRef || f.hardwareRef || {};
    const rings = cfg.rings || {};
    const ringModel = role => {
      const ring = rings[role] || {};
      const legacyDiameter = role === 'proximal' ? f.proximal_ring_diameter : f.distal_ring_diameter;
      const diameter = ring.nominalDiameterMm ?? legacyDiameter;
      return {
        role: titleCase(role),
        ringType: ring.ringType ? titleCase(ring.ringType) : 'Not recorded',
        size: finiteNumber(diameter) ? `${numberText(diameter)} mm` : 'Not recorded',
        diameterBasis: ring.diameterBasis ? titleCase(ring.diameterBasis) : 'Not recorded',
        mountLocation: ring.mountLocation ? titleCase(ring.mountLocation) : 'Not recorded',
        component: ring.componentId ? `${ring.componentId} · Rev ${cleanText(ring.componentRevision)}` : 'Not recorded',
        tabLayout: ring.tabLayoutId ? titleCase(ring.tabLayoutId) : 'Not applicable / not recorded'
      };
    };
    const struts = cfg.struts && typeof cfg.struts === 'object' ? cfg.struts : {};
    return {
      hardwareId: cleanText(ref.hardwareId),
      hardwareRevision: cleanText(ref.revision),
      schemaVersion: cleanText(cfg.schemaVersion),
      masterTabRingRole: cfg.masterTabRingRole ? titleCase(cfg.masterTabRingRole) : 'Not recorded',
      rings: [ringModel('proximal'), ringModel('distal')],
      struts: ['S1','S2','S3','S4','S5','S6'].map(id => {
        const item = struts[id] || {};
        const range = finiteNumber(item.minLengthMm) && finiteNumber(item.maxLengthMm)
          ? `${numberText(item.minLengthMm)}–${numberText(item.maxLengthMm)} mm` : 'Not recorded';
        return {
          id,
          type: item.type ? titleCase(item.type) : 'Not recorded',
          family: item.family ? titleCase(item.family) : 'Not recorded',
          productCode: cleanText(item.productCode),
          component: item.componentId ? `${item.componentId} · Rev ${cleanText(item.componentRevision)}` : 'Not recorded',
          range,
          initialLength: finiteNumber(item.initialLengthMm) ? `${numberText(item.initialLengthMm)} mm` : 'Not recorded'
        };
      }),
      hasStructuredConfiguration: !!f.hardwareConfiguration
    };
  }

  function buildReportModel(caseData, generatedAt = new Date()){
    const c = caseData && typeof caseData === 'object' ? caseData : {};
    const stages = Array.isArray(c.treatment?.stages) ? c.treatment.stages : [];
    const resolvedRole = typeof root.resolveCaseReferenceRole === 'function' ? root.resolveCaseReferenceRole(c) : null;
    const referenceRole = String(resolvedRole || c.referenceRole || c.mounting?.reference_role || c.referenceParameters?.activeRole || 'PROXIMAL').toUpperCase();
    const loc = c.deformity?.loc;
    const locRows = loc?.enabled ? [
      {label:'LOC AP offset', value:pairValue(loc.ap,'mm')},
      {label:'LOC LAT offset', value:pairValue(loc.lat,'mm')},
      {label:'LOC axial offset', value:pairValue(loc.axial,'mm')}
    ] : [];

    return {
      generatedAt: generatedAt instanceof Date ? generatedAt.toLocaleDateString() : cleanText(generatedAt),
      caseName: cleanText(c.metadata?.case_name),
      patientName: cleanText(c.patient?.patient_name),
      patientId: cleanText(c.patient?.patient_id),
      hospital: cleanText(c.patient?.hospital),
      surgeon: cleanText(c.patient?.surgeon),
      laterality: c.laterality ? `${titleCase(c.laterality)} tibia` : 'Not recorded',
      referenceRole,
      plannerMode: titleCase(c.metadata?.planner || 'normal'),
      deformity: targetRows(c.deformity),
      locEnabled: !!loc?.enabled,
      locRows,
      mounting: mountingRows(c.mounting),
      hardware: buildHardwareModel(c.frame),
      phases: stages.map((stage,index) => {
        const startDate = stage?.startDate || stage?.prescription?.start_date || null;
        const prescription = stage?.prescription || null;
        const schedule = physicalScheduleRows(prescription, prescription?.reference_role || referenceRole, startDate);
        return {
          index:index+1,
          name:cleanText(stage?.name || `Phase ${index+1}`),
          notes:cleanText(stage?.notes),
          status:titleCase(stage?.status || 'target'),
          startDate:formatDate(startDate),
          endDate:formatDate(stage?.endDate),
          duration:schedule.available ? `${schedule.rows.length - 1} adjustment days` : 'Not planned',
          durationDays:schedule.available ? Math.max(0, schedule.rows.length - 1) : null,
          target:targetRows(stage?.target),
          schedule,
          hasSavedPrescription:schedule.available
        };
      })
    };
  }

  function renderKeyValueTable(rows){
    return `<table class="clinical-report-kv"><tbody>${rows.map(row => `<tr><th>${escapeHtml(row.label)}</th><td>${escapeHtml(row.value)}</td></tr>`).join('')}</tbody></table>`;
  }

  function renderHardware(model){
    const identity = [
      {label:'Hardware system', value:model.hardwareId},
      {label:'Hardware revision', value:model.hardwareRevision},
      {label:'Configuration schema', value:model.schemaVersion},
      {label:'Master-tab ring', value:model.masterTabRingRole}
    ];
    const rings = model.rings.map(ring => `
      <h3>${escapeHtml(ring.role)} ring</h3>
      ${renderKeyValueTable([
        {label:'Ring type',value:ring.ringType},
        {label:'Nominal size / diameter',value:ring.size},
        {label:'Diameter basis',value:ring.diameterBasis},
        {label:'Mounting',value:ring.mountLocation},
        {label:'Catalog component',value:ring.component},
        {label:'Tab layout',value:ring.tabLayout}
      ])}`).join('');
    const struts = `<h2>Strut configuration</h2><table class="clinical-report-schedule clinical-report-hardware-struts"><thead><tr><th>Physical strut</th><th>Type / size</th><th>Product code</th><th>Adjustment range</th><th>Initial length</th><th>Catalog component</th></tr></thead><tbody>${model.struts.map(item => `<tr><th>${escapeHtml(item.id)}</th><td>${escapeHtml(item.type)}</td><td>${escapeHtml(item.productCode)}</td><td>${escapeHtml(item.range)}</td><td>${escapeHtml(item.initialLength)}</td><td>${escapeHtml(item.component)}</td></tr>`).join('')}</tbody></table>`;
    const note = model.hasStructuredConfiguration ? '' : '<p class="clinical-report-note">A structured hardware configuration is not present in this saved case. Only legacy ring diameter values, when available, are shown; ring type, mount mode and strut catalog identity are not inferred.</p>';
    return `${renderKeyValueTable(identity)}${rings}${struts}${note}`;
  }

  function renderSchedule(schedule){
    if(!schedule.available) return '<p class="clinical-report-empty">No saved daily adjustment prescription for this phase. The report does not generate or recalculate a plan.</p>';
    const head = schedule.headers.map(id => `<th>${escapeHtml(id)}</th>`).join('');
    const body = schedule.rows.map(row => `<tr class="${row.valid ? '' : 'clinical-report-invalid-row'}"><th>${escapeHtml(row.label)}</th><td>${escapeHtml(row.date)}</td>${row.values.map(value => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('');
    return `${schedule.mappingNote ? `<p class="clinical-report-note">${escapeHtml(schedule.mappingNote)}</p>` : ''}<table class="clinical-report-schedule"><thead><tr><th>Day</th><th>Date</th>${head}</tr></thead><tbody>${body}</tbody></table><p class="clinical-report-footnote">Strut lengths are displayed in millimetres to two decimal places. Day 0 is the initial reference row; Day 1 is the first adjustment day.</p>`;
  }

  function renderReportHtml(model){
    const phases = model.phases.length ? model.phases.map(phase => `
      <section class="clinical-report-page clinical-report-phase ${phase.index === model.phases.length ? 'clinical-report-last' : ''}">
        <div class="clinical-report-kicker">TREATMENT PLAN · PHASE ${phase.index}</div>
        <h1>${escapeHtml(phase.name)}</h1>
        <div class="clinical-report-meta-grid">
          <div><span>Status</span><strong>${escapeHtml(phase.status)}</strong></div>
          <div><span>Start date</span><strong>${escapeHtml(phase.startDate)}</strong></div>
          <div><span>End date</span><strong>${escapeHtml(phase.endDate)}</strong></div>
          <div><span>Duration</span><strong>${escapeHtml(phase.duration)}</strong></div>
        </div>
        <h2>Phase target</h2>
        ${renderKeyValueTable(phase.target)}
        ${phase.notes !== 'Not recorded' ? `<h3>Phase notes</h3><p>${escapeHtml(phase.notes)}</p>` : ''}
        <h2>Daily adjustment plan</h2>
        ${renderSchedule(phase.schedule)}
      </section>`).join('') : '<section class="clinical-report-page"><h1>Treatment phases</h1><p class="clinical-report-empty">No treatment phases are currently saved in this case.</p></section>';

    return `
      <article class="clinical-report-document">
        <section class="clinical-report-page clinical-report-cover">
          <div class="clinical-report-brand">ORTHOPEDIC HEXAPOD PLANNING &amp; SIMULATION</div>
          <div class="clinical-report-cover-rule"></div>
          <div class="clinical-report-cover-content">
            <div class="clinical-report-kicker">CLINICAL CASE DOCUMENTATION</div>
            <h1>Correction Report</h1>
            <p class="clinical-report-cover-case">${escapeHtml(model.caseName)}</p>
            <div class="clinical-report-cover-details">
              <div><span>Patient</span><strong>${escapeHtml(model.patientName)}</strong></div>
              <div><span>Patient ID</span><strong>${escapeHtml(model.patientId)}</strong></div>
              <div><span>Treated bone</span><strong>${escapeHtml(model.laterality)}</strong></div>
              <div><span>Hospital</span><strong>${escapeHtml(model.hospital)}</strong></div>
              <div><span>Surgeon</span><strong>${escapeHtml(model.surgeon)}</strong></div>
              <div><span>Reference</span><strong>${escapeHtml(model.referenceRole)}</strong></div>
            </div>
          </div>
          <div class="clinical-report-cover-footer"><span>Generated ${escapeHtml(model.generatedAt)}</span><span>${model.phases.length} treatment phase(s)</span></div>
        </section>

        <section class="clinical-report-page">
          <div class="clinical-report-kicker">01 · INITIAL CONDITION</div>
          <h1>Deformity</h1>
          <p class="clinical-report-intro">Recorded deformity parameters for the treated bone.</p>
          ${renderKeyValueTable(model.deformity)}
          <h2>Location of Concern</h2>
          ${model.locEnabled ? renderKeyValueTable(model.locRows) : '<p class="clinical-report-empty">No Location of Concern recorded.</p>'}
        </section>

        <section class="clinical-report-page">
          <div class="clinical-report-kicker">02 · FRAME CONFIGURATION</div>
          <h1>Hardware</h1>
          <p class="clinical-report-intro">Saved physical frame and catalog selections.</p>
          ${renderHardware(model.hardware)}
        </section>

        <section class="clinical-report-page">
          <div class="clinical-report-kicker">03 · FRAME RELATIONSHIP</div>
          <h1>Mounting</h1>
          <div class="clinical-report-meta-grid"><div><span>Reference role</span><strong>${escapeHtml(model.referenceRole)}</strong></div><div><span>Planner mode</span><strong>${escapeHtml(model.plannerMode)}</strong></div></div>
          ${renderKeyValueTable(model.mounting)}
        </section>

        ${phases}
        <footer class="clinical-report-document-footer">Generated from the saved case record. Existing prescriptions are reproduced as stored; no planning or FK calculation was run to generate this report.</footer>
      </article>`;
  }

  function generateReport(){
    const caseData = root.currentCase || root.CASE || root.caseData;
    const preview = document.getElementById('clinicalReportPreview');
    const status = document.getElementById('clinicalReportStatus');
    if(!preview) return;
    if(!caseData){
      preview.innerHTML = '<p class="clinical-report-empty">No active case is available. Open or create a case before generating a report.</p>';
      if(status) status.textContent = 'No active case.';
      return;
    }
    try{
      const model = buildReportModel(caseData);
      preview.innerHTML = renderReportHtml(model);
      if(status) status.textContent = `Report generated from saved case data · ${model.phases.length} phase(s) · no planner recalculation.`;
    }catch(error){
      preview.innerHTML = `<p class="clinical-report-error">Report generation failed: ${escapeHtml(error?.message || error)}</p>`;
      if(status) status.textContent = 'Report generation failed.';
    }
  }

  function initializeReportsWorkspace(){
    const generate = document.getElementById('genReportButton');
    const print = document.getElementById('printReportButton');
    if(generate && !generate.dataset.bound){
      generate.addEventListener('click', generateReport);
      generate.dataset.bound = 'true';
    }
    if(print && !print.dataset.bound){
      print.addEventListener('click', () => {
        generateReport();
        root.setTimeout(() => root.print(), 50);
      });
      print.dataset.bound = 'true';
    }
    generateReport();
  }

  const api = {buildReportModel, buildHardwareModel, renderReportHtml, physicalScheduleRows, formatDate, generateReport};
  root.HexapodReport = api;
  if(root.WorkspaceManager){
    root.WorkspaceManager.register('reports', {
      initialize: initializeReportsWorkspace,
      enter: async function(){ generateReport(); },
      leave: async function(){}
    });
  }
  if(!root.WorkspaceManager && typeof window !== 'undefined') root.onload = initializeReportsWorkspace;
})(window);

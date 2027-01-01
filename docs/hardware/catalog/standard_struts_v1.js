/* H5.3.2 — initial Standard Strut catalog entries transcribed from the
 * project owner's supplied product-description image (page 11).
 * Ranges are catalog data supplied by the project owner; not independently
 * physically verified. These are not Quick Adjust or Polyaxial struts.
 */
(function(root){
  'use strict';
  const entries = [
    { componentId:'project.strut.standard.long', revision:'1.0.0', productCode:'03.312.818', family:'STANDARD', type:'LONG', displayName:'Long', minLengthMm:184, maxLengthMm:309 },
    { componentId:'project.strut.standard.medium', revision:'1.0.0', productCode:'03.312.817', family:'STANDARD', type:'MEDIUM', displayName:'Medium', minLengthMm:126, maxLengthMm:193 },
    { componentId:'project.strut.standard.short', revision:'1.0.0', productCode:'03.312.816', family:'STANDARD', type:'SHORT', displayName:'Short', minLengthMm:97, maxLengthMm:135 },
    { componentId:'project.strut.standard.x-short', revision:'1.0.0', productCode:'03.312.815', family:'STANDARD', type:'X_SHORT', displayName:'X-Short', minLengthMm:81, maxLengthMm:103 },
    { componentId:'project.strut.standard.xx-short', revision:'1.0.0', productCode:'03.312.814', family:'STANDARD', type:'XX_SHORT', displayName:'XX-Short', minLengthMm:65, maxLengthMm:82 }
  ].map(Object.freeze);
  const api = Object.freeze({
    schemaVersion:'1.0.0', family:'STANDARD_STRUTS_REFERENCE',
    provenance:'project-owner-supplied-product-description-image',
    entries:Object.freeze(entries),
    getByType(type){ return entries.find(x => x.type === String(type).toUpperCase()) || null; },
    getByComponentId(id){ return entries.find(x => x.componentId === id) || null; },
    inferTypeForLength(mm){
      const n=Number(mm);
      return entries.find(x => n >= x.minLengthMm && n <= x.maxLengthMm) || null;
    }
  });
  root.HardwareStrutCatalog = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

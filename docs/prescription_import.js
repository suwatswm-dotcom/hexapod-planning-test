/* R1471 — Strict Prescription Verification spreadsheet import.
 * Required columns: Day, S1, S2, S3, S4, S5, S6 (or Strut 1..6).
 * Day 0 is mandatory; subsequent rows must be sequential Day 1, Day 2, ... .
 */
(function(root){
    'use strict';

    const CASE_KEY = 'verification_prescription';
    const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    let sheetJsPromise = null;

    function fail(message){ throw new Error(message); }
    function normalizeHeader(value){ return String(value == null ? '' : value).trim().toLowerCase().replace(/[^a-z0-9]/g, ''); }
    function isBlankRow(row){ return !Array.isArray(row) || row.every(value => value == null || String(value).trim() === ''); }

    function parseDay(value, rowNumber, expectedDay){
        if(value == null || String(value).trim() === '') fail('Worksheet row ' + rowNumber + ': Day is blank. The prescription must begin with Day 0.');
        const number = typeof value === 'number' ? value : Number(String(value).trim());
        if(!Number.isInteger(number) || number < 0) fail('Worksheet row ' + rowNumber + ': Day must be a non-negative whole number.');
        if(number !== expectedDay) fail('Worksheet row ' + rowNumber + ': expected Day ' + expectedDay + ' but found Day ' + number + '. Day 0 is required and day numbers must be sequential without gaps or duplicates.');
        return number;
    }

    function parseNumericStrutRow(row, rowNumber){
        const cells = Array.isArray(row) ? row.slice() : [];
        if(cells.length !== 7) fail('Worksheet row ' + rowNumber + ' must contain exactly seven cells: Day, S1, S2, S3, S4, S5, S6. Found ' + cells.length + '.');
        return cells.slice(1).map((value, index) => {
            if(value == null || String(value).trim() === '') fail('Worksheet row ' + rowNumber + ', S' + (index + 1) + ' is blank.');
            const number = typeof value === 'number' ? value : Number(String(value).trim());
            if(!Number.isFinite(number) || number <= 0) fail('Worksheet row ' + rowNumber + ', S' + (index + 1) + ' must be a positive finite number.');
            return number;
        });
    }

    function normalizeWorksheetRows(inputRows){
        if(!Array.isArray(inputRows)) fail('The selected worksheet could not be read as rows.');
        const rows = inputRows.filter(row => !isBlankRow(row));
        if(!rows.length) fail('The selected worksheet is empty.');
        const header = Array.isArray(rows[0]) ? rows[0].slice() : [];
        const normalized = header.map(normalizeHeader);
        const acceptedStrutHeaders = [
            ['strut1','s1'], ['strut2','s2'], ['strut3','s3'],
            ['strut4','s4'], ['strut5','s5'], ['strut6','s6']
        ];
        const validHeader = header.length === 7 && normalized[0] === 'day' &&
            acceptedStrutHeaders.every((aliases, index) => aliases.includes(normalized[index + 1]));
        if(!validHeader){
            fail('Invalid prescription format. The first row must contain exactly these seven column headers in this order: Day, S1, S2, S3, S4, S5, S6 (or Day, Strut 1, Strut 2, Strut 3, Strut 4, Strut 5, Strut 6). A Day column is mandatory.');
        }
        const dataRows = rows.slice(1);
        if(!dataRows.length) fail('No prescription data rows were found below the required Day, S1-S6 headers.');
        if(dataRows.length > 500) fail('The prescription contains ' + dataRows.length + ' rows. The current limit is 500 rows including Day 0.');
        const dayNumbers = [];
        const strutRows = [];
        dataRows.forEach((row, index) => {
            const rowNumber = index + 2;
            if(!Array.isArray(row) || row.length !== 7) fail('Worksheet row ' + rowNumber + ' must contain exactly seven cells: Day, S1, S2, S3, S4, S5, S6.');
            dayNumbers.push(parseDay(row[0], rowNumber, index));
            strutRows.push(parseNumericStrutRow(row, rowNumber));
        });
        if(dayNumbers[0] !== 0) fail('The first prescription data row must be Day 0.');
        return { strutRows, dayNumbers, headerPresent:true, rowCount:strutRows.length,
            daysNeeded:strutRows.length - 1 };
    }

    function detectDelimiter(text){
        const firstLine = String(text).replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || '';
        const counts = { ',': 0, ';': 0, '\t': 0 };
        let quoted = false;
        for(let i = 0; i < firstLine.length; i++){
            const ch = firstLine[i];
            if(ch === '"'){
                if(quoted && firstLine[i + 1] === '"'){ i++; continue; }
                quoted = !quoted;
            }else if(!quoted && Object.prototype.hasOwnProperty.call(counts, ch)) counts[ch]++;
        }
        return Object.keys(counts).sort((a,b) => counts[b] - counts[a])[0];
    }

    function parseDelimitedText(text){
        const delimiter = detectDelimiter(text);
        const source = String(text).replace(/^\uFEFF/, '');
        const rows = [];
        let row = [], cell = '', quoted = false;
        for(let i = 0; i < source.length; i++){
            const ch = source[i];
            if(ch === '"'){
                if(quoted && source[i + 1] === '"'){ cell += '"'; i++; }
                else quoted = !quoted;
            }else if(ch === delimiter && !quoted){ row.push(cell); cell = ''; }
            else if((ch === '\n' || ch === '\r') && !quoted){
                if(ch === '\r' && source[i + 1] === '\n') i++;
                row.push(cell); cell = '';
                if(!isBlankRow(row)) rows.push(row);
                row = [];
            }else cell += ch;
        }
        row.push(cell);
        if(!isBlankRow(row)) rows.push(row);
        if(quoted) fail('The CSV file contains an unclosed quoted cell.');
        return rows;
    }

    function loadSheetJs(){
        if(root.XLSX && typeof root.XLSX.read === 'function') return Promise.resolve(root.XLSX);
        if(sheetJsPromise) return sheetJsPromise;
        sheetJsPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = SHEETJS_URL;
            script.async = true;
            script.onload = () => root.XLSX && typeof root.XLSX.read === 'function'
                ? resolve(root.XLSX)
                : reject(new Error('SheetJS loaded but its XLSX API was not found.'));
            script.onerror = () => reject(new Error('The Excel reader could not load. Check internet access to the official SheetJS CDN, or save the workbook as CSV and import that instead.'));
            document.head.appendChild(script);
        }).catch(error => { sheetJsPromise = null; throw error; });
        return sheetJsPromise;
    }

    async function readFileRows(file){
        const extension = String(file.name || '').split('.').pop().toLowerCase();
        if(extension === 'csv') return parseDelimitedText(await file.text());
        if(extension !== 'xlsx' && extension !== 'xls') fail('Please select an .xlsx, .xls, or .csv file.');
        const XLSX = await loadSheetJs();
        const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
        if(!workbook || !Array.isArray(workbook.SheetNames) || !workbook.SheetNames.length) fail('The Excel workbook contains no worksheets.');
        const sheet = workbook.Sheets && workbook.Sheets[workbook.SheetNames[0]];
        if(!sheet) fail('The first worksheet could not be opened.');
        return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false });
    }

    async function importFile(file){
        if(!file) fail('Choose a prescription file first.');
        if(file.size > 10 * 1024 * 1024) fail('The selected file is larger than 10 MB.');
        const parsed = normalizeWorksheetRows(await readFileRows(file));
        if(typeof root.ensureCurrentCase !== 'function' || typeof root.syncCurrentCase !== 'function') fail('The active CASE commit functions are unavailable.');
        const caseData = await root.ensureCurrentCase();
        if(!caseData.treatment || typeof caseData.treatment !== 'object') caseData.treatment = {};
        caseData.treatment[CASE_KEY] = {
            schema_version: 2,
            source_file: String(file.name || 'Imported prescription'),
            imported_at: new Date().toISOString(),
            row_count: parsed.rowCount,
            days_needed: parsed.daysNeeded,
            day_zero_included: true,
            day_zero_row_index: 0,
            day_numbers: parsed.dayNumbers,
            strut_rows: parsed.strutRows
        };
        await root.syncCurrentCase();
        if(typeof root.noteCaseCommitted === 'function') root.noteCaseCommitted('verification prescription imported');
        if(typeof root.emitCommittedCaseChange === 'function') root.emitCommittedCaseChange('treatment', 'verification-prescription-imported');
        else if(typeof root.CaseChangeCoordinator?.emit === 'function') root.CaseChangeCoordinator.emit({ domain: 'case', operation: 'update', source: 'treatment', reason: 'verification-prescription-imported' });
        return parsed;
    }

    async function clearImportedPrescription(){
        if(typeof root.ensureCurrentCase !== 'function' || typeof root.syncCurrentCase !== 'function') fail('The active CASE commit functions are unavailable.');
        const caseData = await root.ensureCurrentCase();
        if(caseData.treatment && Object.prototype.hasOwnProperty.call(caseData.treatment, CASE_KEY)){
            delete caseData.treatment[CASE_KEY];
            await root.syncCurrentCase();
            if(typeof root.noteCaseCommitted === 'function') root.noteCaseCommitted('verification prescription cleared');
            if(typeof root.emitCommittedCaseChange === 'function') root.emitCommittedCaseChange('treatment', 'verification-prescription-cleared');
        }
    }

    async function renderStatus(){
        const status = document.getElementById('verificationPrescriptionImportStatus');
        const clearButton = document.getElementById('clearVerificationPrescriptionButton');
        if(!status) return;
        const caseData = typeof root.ensureCurrentCase === 'function' ? await root.ensureCurrentCase() : null;
        const imported = caseData && caseData.treatment ? caseData.treatment[CASE_KEY] : null;
        const builtIn = !imported || !Array.isArray(imported.strut_rows) || !imported.strut_rows.length;
        const rows = builtIn ? (root.HexapodPrescriptionVerification?.fixedStrutRows?.() || []) : imported.strut_rows;
        status.title = '';
        if(!builtIn && imported.day_zero_included === false){
            status.textContent = 'Saved prescription needs re-import';
            status.title = 'This saved prescription uses the retired Day-1-start format. Re-import it using the required Day, S1, S2, S3, S4, S5, S6 format beginning at Day 0.';
            if(clearButton){ clearButton.disabled = false; clearButton.hidden = false; }
            return;
        }
        const dayCount = Math.max(0, rows.length - 1);
        const dayNumbers = !builtIn && Array.isArray(imported.day_numbers) ? imported.day_numbers : rows.map((_, index) => index);
        if(dayNumbers.length !== rows.length || dayNumbers.some((day, index) => Number(day) !== index)){
            status.textContent = 'Saved prescription is inconsistent';
            status.title = 'The saved prescription Day column is inconsistent with its strut rows. Re-import the file using the required Day, S1, S2, S3, S4, S5, S6 format.';
            if(clearButton){ clearButton.disabled = false; clearButton.hidden = false; }
            return;
        }
        if(builtIn){
            status.textContent = 'Built-in · ' + rows.length + ' rows (Day 0–' + dayCount + ')';
            status.title = rows.length + ' source rows, Day 0 through Day ' + dayCount + '. Day 0 supplies the six Frame initial lengths during Prescription Verification.';
            if(clearButton){ clearButton.disabled = true; clearButton.hidden = true; }
        }else{
            status.textContent = 'Imported · ' + (imported.source_file || 'prescription') + ' · ' + rows.length + ' rows';
            status.title = rows.length + ' source rows, Day 0 through Day ' + dayCount + '. The prescription supplies Day 0; Frame initial lengths are read-only during Prescription Verification. Imported at: ' + (imported.imported_at || 'unknown time');
            if(clearButton){ clearButton.disabled = false; clearButton.hidden = false; }
        }
    }

    root.PrescriptionVerificationImport = {
        version: 'R1474', importFile, clearImportedPrescription, renderStatus,
        parseDelimitedText, normalizeWorksheetRows
    };
})(window);

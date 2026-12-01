/**
 * Zero-dependency OOXML (.xlsx) workbook generator for browser/web exports.
 * Produces valid Excel 2007+ workbooks with merged/centered title & section
 * headings, bold column headers, normal data cells, borders, UTF-8 (including
 * Bengali script), and auto-fitted column widths.
 */

export type XlsxRowKind = 'plain' | 'title' | 'subtitle' | 'meta' | 'section' | 'header' | 'data' | 'total';

export type XlsxRow = {
  cells: (string | number | null | undefined)[];
  kind?: XlsxRowKind;
  /** Merge this row from column A across the sheet's full column width. */
  mergeFullRow?: boolean;
};

export type XlsxSheet = {
  name: string;
  rows: XlsxRow[];
};

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const STYLE_INDEX: Record<XlsxRowKind, number> = {
  plain: 0,
  title: 1,
  subtitle: 2,
  meta: 3,
  section: 4,
  header: 5,
  data: 6,
  total: 7,
};

const ROW_HEIGHT: Partial<Record<XlsxRowKind, number>> = {
  title: 28,
  subtitle: 20,
  section: 24,
  header: 22,
  total: 20,
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function xmlEscape(value: string): string {
  return value
    // Strip illegal XML 1.0 control characters
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function sanitizeSheetName(raw: string, used: Set<string>, fallbackIndex: number): string {
  const cleaned = (raw || '')
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || `Sheet ${fallbackIndex}`;
  let name = cleaned;
  let counter = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${counter++})`;
    name = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(name.toLowerCase());
  return name;
}

function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    // Give Bengali / non-ASCII glyphs a slightly wider estimate
    width += ch.charCodeAt(0) > 127 ? 1.25 : 1;
  }
  return width;
}

function buildWorksheetXml(rows: XlsxRow[]): string {
  const maxCols = Math.max(
    1,
    ...rows.map(r => (r.mergeFullRow ? 1 : r.cells.length)),
  );
  const colWidths: number[] = Array(maxCols).fill(0);
  const rowXml: string[] = [];
  const mergeRefs: string[] = [];

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const kind = row.kind ?? 'plain';
    const styleIdx = STYLE_INDEX[kind];
    const rowNum = r + 1;
    const cellsXml: string[] = [];

    if (row.mergeFullRow && maxCols > 1) {
      const raw = row.cells[0];
      const str = raw === null || raw === undefined ? '' : String(raw);
      cellsXml.push(`<c r="A${rowNum}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${xmlEscape(str)}</t></is></c>`);
      for (let c = 1; c < maxCols; c++) {
        cellsXml.push(`<c r="${colLetter(c)}${rowNum}" s="${styleIdx}"/>`);
      }
      mergeRefs.push(`A${rowNum}:${colLetter(maxCols - 1)}${rowNum}`);
    } else {
      for (let c = 0; c < row.cells.length; c++) {
        const raw = row.cells[c];
        const str = raw === null || raw === undefined ? '' : String(raw);
        const len = Math.ceil(displayWidth(str)) + 4;
        if (len > (colWidths[c] ?? 0)) colWidths[c] = len;
        if (!str && styleIdx === 0) continue;
        const ref = `${colLetter(c)}${rowNum}`;
        cellsXml.push(`<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${xmlEscape(str)}</t></is></c>`);
      }
    }

    const ht = ROW_HEIGHT[kind];
    const htAttr = ht ? ` ht="${ht}" customHeight="1"` : '';
    rowXml.push(`<row r="${rowNum}"${htAttr}>${cellsXml.join('')}</row>`);
  }

  const colsXml = colWidths.length
    ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(44, Math.max(12, w))}" customWidth="1"/>`).join('')}</cols>`
    : '';

  const mergesXml = mergeRefs.length
    ? `<mergeCells count="${mergeRefs.length}">${mergeRefs.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
    : '';

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    colsXml,
    `<sheetData>${rowXml.join('')}</sheetData>`,
    mergesXml,
    '</worksheet>',
  ].join('');
}

function buildStylesXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<fonts count="5">',
    // 0: Normal 10pt (data values)
    '<font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>',
    // 1: Bold 14pt heading (report title)
    '<font><b/><sz val="14"/><color rgb="FF123D64"/><name val="Calibri"/></font>',
    // 2: Normal 10pt muted (subtitle / meta)
    '<font><sz val="10"/><color rgb="FF475569"/><name val="Calibri"/></font>',
    // 3: Bold 12pt heading (section title e.g. বিক্রয়)
    '<font><b/><sz val="12"/><color rgb="FF123D64"/><name val="Calibri"/></font>',
    // 4: Bold 10pt (column headers & total row)
    '<font><b/><sz val="10"/><color rgb="FF123D64"/><name val="Calibri"/></font>',
    '</fonts>',
    '<fills count="5">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>',
    '</fills>',
    '<borders count="3">',
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    '<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>',
    '<border><left style="thin"><color rgb="FFE2E8F0"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border>',
    '</borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="8">',
    // 0: plain
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    // 1: title (bold 14pt, centered)
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    // 2: subtitle (normal 10pt muted, centered)
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    // 3: meta (normal 10pt muted, centered)
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    // 4: section (bold 12pt heading, shaded, centered, bordered)
    '<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    // 5: header (bold 10pt, light blue fill, centered, bordered)
    '<xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    // 6: data (normal 10pt, light border)
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    // 7: total (bold 10pt, soft fill, bordered)
    '<xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    '</cellXfs>',
    '</styleSheet>',
  ].join('');
}

function buildZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encodeUtf8(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, data);
    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of localParts) { out.set(part, pos); pos += part.length; }
  for (const part of centralParts) { out.set(part, pos); pos += part.length; }
  out.set(eocd, pos);
  return out;
}

export function buildXlsxBytes(sheets: XlsxSheet[]): Uint8Array {
  const safeSheets = sheets.length ? sheets : [{ name: 'Report', rows: [] }];
  const usedNames = new Set<string>();
  const normalized = safeSheets.map((s, idx) => ({
    name: sanitizeSheetName(s.name, usedNames, idx + 1),
    rows: s.rows,
  }));

  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...normalized.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
    '</Types>',
  ].join('');

  const rootRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '</Relationships>',
  ].join('');

  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<sheets>',
    ...normalized.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`),
    '</sheets>',
    '</workbook>',
  ].join('');

  const workbookRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...normalized.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`),
    `<Relationship Id="rId${normalized.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    '</Relationships>',
  ].join('');

  const entries: Array<{ name: string; data: Uint8Array }> = [
    { name: '[Content_Types].xml', data: encodeUtf8(contentTypes) },
    { name: '_rels/.rels', data: encodeUtf8(rootRels) },
    { name: 'xl/workbook.xml', data: encodeUtf8(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encodeUtf8(workbookRels) },
    { name: 'xl/styles.xml', data: encodeUtf8(buildStylesXml()) },
    ...normalized.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: encodeUtf8(buildWorksheetXml(s.rows)),
    })),
  ];

  return buildZip(entries);
}

export function ensureXlsxFilename(filename: string): string {
  const trimmed = (filename || 'report').trim();
  if (/\.xlsx$/i.test(trimmed)) return trimmed;
  if (/\.csv$/i.test(trimmed)) return trimmed.replace(/\.csv$/i, '.xlsx');
  return `${trimmed}.xlsx`;
}

export function downloadXlsx(filename: string, sheets: XlsxSheet[]): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const bytes = buildXlsxBytes(sheets);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: XLSX_MIME });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = ensureXlsxFilename(filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch (err) {
    console.error('XLSX download error:', err);
    return false;
  }
}

/** Parse RFC-4180 CSV text into rows for seamless .xlsx conversion. */
export function parseCsvRows(csvContent: string): string[][] {
  const text = csvContent.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

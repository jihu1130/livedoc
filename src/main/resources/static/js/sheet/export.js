// 스프레드시트 → Excel(.xlsx) / CSV 파일
import { formatValue, isError, NUMBER_FORMATS } from './formula.js';

const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';

/** 내용이 있는 마지막 행·열 (없으면 -1) */
const usedSize = (cells) => {
  let maxR = -1;
  let maxC = -1;
  for (const [k, raw] of cells.entries()) {
    if (raw === '' || raw === undefined) continue;
    const [r, c] = k.split(',').map(Number);
    maxR = Math.max(maxR, r);
    maxC = Math.max(maxC, c);
  }
  return { maxR, maxC };
};

/** CSV: 계산된 값으로. Excel에서 한글이 깨지지 않도록 BOM을 붙인다 */
export const buildCsv = (cells, values) => {
  const { maxR, maxC } = usedSize(cells);
  const quote = (s) => (/[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [];
  for (let r = 0; r <= maxR; r++) {
    const row = [];
    for (let c = 0; c <= maxC; c++) row.push(quote(formatValue(values.get(`${r},${c}`) ?? null)));
    lines.push(row.join(','));
  }
  return new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
};

/**
 * Excel: 수식은 수식 그대로(계산된 값도 함께) 넣어서 Excel에서 다시 계산된다.
 * sheets: [{ name, cells, values, colWidths(열 번호 → px), styles(숫자 형식 fmt), merges }] → 시트마다 한 장
 * (글자색·채우기·테두리는 무료판 SheetJS가 지원하지 않아 빠진다)
 */
export const buildXlsx = async (sheets) => {
  const XLSX = await import(XLSX_URL);
  const wb = XLSX.utils.book_new();
  const used = new Set();
  sheets.forEach(({ name: sheetName, cells, values, colWidths, styles = new Map(), merges = new Map() }, i) => {
    const { maxR, maxC } = usedSize(cells);
    const ws = {};
    for (const [k, raw] of cells.entries()) {
      if (raw === '' || raw === undefined) continue;
      const [r, c] = k.split(',').map(Number);
      const v = values.get(k) ?? null;
      const cell = {};
      if (typeof v === 'number') Object.assign(cell, { t: 'n', v });
      else if (typeof v === 'boolean') Object.assign(cell, { t: 'b', v });
      else if (isError(v)) Object.assign(cell, { t: 's', v: v.code });
      else Object.assign(cell, { t: 's', v: v === null ? '' : String(v) });
      if (raw.startsWith('=') && raw.length > 1) cell.f = raw.slice(1);
      const fmt = NUMBER_FORMATS[styles.get(k)?.fmt];
      if (fmt && cell.t === 'n') cell.z = fmt.excel;
      ws[XLSX.utils.encode_cell({ r, c })] = cell;
    }
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(maxR, 0), c: Math.max(maxC, 0) } });
    const mergeList = [];
    for (const [k, m] of merges.entries()) {
      const [r, c] = k.split(',').map(Number);
      mergeList.push({ s: { r, c }, e: { r: r + m.rs - 1, c: c + m.cs - 1 } });
    }
    if (mergeList.length) ws['!merges'] = mergeList;
    ws['!cols'] = Array.from({ length: Math.max(maxC + 1, 1) }, (_, c) => ({ wpx: colWidths(c) }));
    // 시트 이름: 31자, []:*?/\ 불가, 서로 달라야 함
    let name = (sheetName || '').replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${name.slice(0, 27)} (${n})`;
    used.add(name.toLowerCase());
    XLSX.utils.book_append_sheet(wb, ws, name);
  });
  const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
};

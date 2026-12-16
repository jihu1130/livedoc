// 스프레드시트(엑셀) 편집 화면
//
// Yjs 데이터
// - cells  (Y.Map): "행,열"(0부터) → 입력한 그대로의 문자열 ("12", "안녕", "=SUM(A1:A3)")
// - styles (Y.Map): "행,열" → { bold, italic, align, color, fill, border, fmt }
// - cols   (Y.Map): 열 번호 → 너비(px)
// - merges (Y.Map): 병합 왼쪽 위 "행,열" → { rs, cs } (행·열 개수)
// - extras (Y.Map): 필터·조건부 서식·차트 (sheet/tools.js 참고)
// - title  (Y.Text): 제목
// 시트 여러 장: 첫 시트(id 'main')는 위 이름 그대로, 다른 시트는 이름 뒤에 ":시트id" (cells:ab12 …)
// - sheetOrder (Y.Array): 시트 id 순서 (비어 있으면 첫 시트 하나뿐)
// - sheetNames (Y.Map): 시트 id → 이름
// 접속자 상태(Awareness)의 sel: 내가 선택한 범위 { r, c, r1, c1, r2, c2 } → 다른 사람 화면에 색 테두리로 표시
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { openDocument, createRole, bindTitle, trackRecent, toast } from './common/shell.js';
import { setupHistory } from './common/history.js';
import { setupSearchText } from './common/search-text.js';
import { setupPresence, guardAwareness } from './common/presence.js';
import { connect, SAME_ACCOUNT } from './common/sync.js';
import { setupShare } from './common/share.js';
import { setupExportMenu, downloadBlob, fileNameOf } from './common/export.js';
import { buildCsv, buildXlsx } from './sheet/export.js';
import { setupSheetGuide } from './sheet/guide.js';
import { setupSheetTools } from './sheet/tools.js';
import { ruleStyleAt } from './sheet/data.js';
import { cleanRaw, safeSheetMaps } from './sheet/validate.js';
import { setupVersions, replaceText, replaceMap, replaceArray } from './common/versions.js';
import {
  colName, cellName, evaluateFormula, literalValue, formatValue, formatCell, isError, CellError, shiftRefs, renameSheetRefs,
} from './sheet/formula.js';

const ROWS = 100;
const COLS = 26;
const DEFAULT_WIDTH = 100;
const MIN_WIDTH = 40;
const LOCAL = 'local-edit'; // 내 편집 transaction 표시 (실행 취소 대상)

const { roomId, access, initialTitle } = await openDocument('SHEET');

// ---------- Yjs ----------
const doc = new Y.Doc();
const MAIN = 'main';
const sheetOrder = doc.getArray('sheetOrder');
const sheetNames = doc.getMap('sheetNames');
const MAP_NAMES = ['cells', 'styles', 'cols', 'merges', 'extras'];
/** 시트 하나의 Y.Map 네 개 */
const sheetMaps = (id, d = doc) => Object.fromEntries(MAP_NAMES.map((n) => [n, d.getMap(id === MAIN ? n : `${n}:${id}`)]));
/** 시트 id 순서 (같은 id가 겹쳐 들어가도 한 번만) */
const sheetIds = (arr = sheetOrder) => {
  const ids = [...new Set(arr.toArray().filter((v) => typeof v === 'string'))];
  return ids.length ? ids : [MAIN];
};
const sheetNameOf = (id, names = sheetNames) => names.get(id) || (id === MAIN ? '시트1' : '시트');
/** sheetMaps와 같지만 셀·서식·병합을 읽을 때 검사한다 (다른 사람이 보낸 이상한 값 거르기) */
const viewMaps = (id, d = doc) => safeSheetMaps(sheetMaps(id, d), ROWS, COLS);

// 지금 보고 있는 시트 (아래 코드는 모두 이 네 개를 쓴다)
let currentSheet = MAIN;
let cells;
let styles;
let cols;
let merges;
let extras;
({ cells, styles, cols, merges, extras } = viewMaps(MAIN));
const awareness = new Awareness(doc);
guardAwareness(awareness); // 다른 사람의 이름·색 검사 (다른 화면 코드보다 먼저)
// captureTimeout 0: 빠르게 이어서 해도 동작마다 따로 실행 취소
// SAME_ACCOUNT: 같은 계정의 다른 창에서 한 편집도 이 창에서 되돌릴 수 있다
// 다른 시트의 Map은 처음 볼 때 범위에 더한다 (watchSheet)
const undoManager = new Y.UndoManager([sheetOrder, sheetNames, ...Object.values(sheetMaps(MAIN))], { trackedOrigins: new Set([LOCAL, SAME_ACCOUNT]), captureTimeout: 0 });

const key = (r, c) => `${r},${c}`;

// ---------- 표 그리기 ----------
const wrap = document.getElementById('grid-wrap');
const table = document.getElementById('grid');
const selLayer = document.getElementById('sel-layer');
const editor = document.getElementById('cell-editor');
const formulaInput = document.getElementById('formula');
const cellNameEl = document.getElementById('cell-name');

const colgroup = document.createElement('colgroup');
const colEls = [];
colgroup.append(Object.assign(document.createElement('col'), { className: 'row-head-col' }));
for (let c = 0; c < COLS; c++) {
  const col = document.createElement('col');
  colEls.push(col);
  colgroup.append(col);
}
const thead = document.createElement('thead');
const headRow = document.createElement('tr');
headRow.append(Object.assign(document.createElement('th'), { className: 'corner' }));
const colHeads = [];
for (let c = 0; c < COLS; c++) {
  const th = document.createElement('th');
  th.className = 'col-head';
  th.dataset.c = c;
  th.textContent = colName(c);
  const handle = document.createElement('span');
  handle.className = 'col-resize';
  handle.dataset.c = c;
  th.append(handle);
  colHeads.push(th);
  headRow.append(th);
}
thead.append(headRow);
const tbody = document.createElement('tbody');
const cellEls = [];
const rowHeads = [];
for (let r = 0; r < ROWS; r++) {
  const tr = document.createElement('tr');
  const th = document.createElement('th');
  th.className = 'row-head';
  th.dataset.r = r;
  th.textContent = r + 1;
  rowHeads.push(th);
  tr.append(th);
  const row = [];
  for (let c = 0; c < COLS; c++) {
    const td = document.createElement('td');
    td.dataset.r = r;
    td.dataset.c = c;
    row.push(td);
    tr.append(td);
  }
  cellEls.push(row);
  tbody.append(tr);
}
table.append(colgroup, thead, tbody);

const applyWidths = () => {
  for (let c = 0; c < COLS; c++) colEls[c].style.width = `${cols.get(String(c)) ?? DEFAULT_WIDTH}px`;
};
applyWidths();

// ---------- 값 계산 ----------
const rawOf = (r, c) => cells.get(key(r, c)) ?? '';

/**
 * 시트 id의 모든 셀 값 계산 (d: 문서, 버전 미리보기면 그 버전).
 * 수식은 참조를 따라가며 다른 시트(매출!A1)도 계산하고, 순환 참조는 #CYCLE!
 */
const computeAll = (id = currentSheet, d = doc) => {
  const names = d.getMap('sheetNames');
  const byName = new Map(sheetIds(d.getArray('sheetOrder')).map((x) => [sheetNameOf(x, names).toLowerCase(), x]));
  const all = new Map(); // 시트 id → (키 → 값)
  const visiting = new Set();
  const valuesOf = (sid) => {
    if (!all.has(sid)) all.set(sid, new Map());
    return all.get(sid);
  };
  const cellsOf = (sid) => d.getMap(sid === MAIN ? 'cells' : `cells:${sid}`);
  const valueOf = (sid, r, c) => {
    if (r < 0 || c < 0 || r >= ROWS || c >= COLS) return undefined;
    const k = key(r, c);
    const values = valuesOf(sid);
    if (values.has(k)) return values.get(k);
    const raw = cleanRaw(cellsOf(sid).get(k)) ?? undefined;
    if (raw === undefined ||!raw.startsWith('=') || raw.length === 1) {
      const v = literalValue(raw);
      values.set(k, v);
      return v;
    }
    const vk = `${sid}|${k}`;
    if (visiting.has(vk)) return new CellError('#CYCLE!');
    visiting.add(vk);
    const v = evaluateFormula(raw.slice(1), (rr, cc, sheet) => {
      if (sheet == null) return valueOf(sid, rr, cc);
      const target = byName.get(sheet.toLowerCase());
      return target === undefined ? undefined : valueOf(target, rr, cc);
    });
    visiting.delete(vk);
    values.set(k, v);
    return v;
  };
  for (const k of cellsOf(id).keys()) {
    const [r, c] = k.split(',').map(Number);
    valueOf(id, r, c);
  }
  return valuesOf(id);
};

/** 모든 시트의 수식을 fn(수식 본문, 시트 id)으로 고친다 (writeCells 안에서) */
const rewriteFormulas = (fn) => {
  for (const sid of sheetIds()) {
    const map = viewMaps(sid).cells;
    for (const [k, raw] of [...map.entries()]) {
      if (!raw.startsWith('=')) continue;
      const next = `=${fn(raw.slice(1), sid)}`;
      if (next !== raw) map.set(k, next);
    }
  }
};
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

let shownKeys = new Set(); // 지난번에 내용·서식이 있던 칸 (지워진 칸을 비우기 위해)
let tools = null; // 정렬·필터·조건부 서식·차트 (아래에서 만든다)
let shownValues = new Map(); // 지금 시트의 계산 값 (정렬·필터·차트가 쓴다)
const renderCells = () => {
  const values = computeAll();
  shownValues = values;
  const rules = extras.get('rules');
  const keys = new Set([...cells.keys(), ...styles.keys()]);
  for (const k of new Set([...keys, ...shownKeys])) {
    const [r, c] = k.split(',').map(Number);
    const td = cellEls[r]?.[c];
    if (!td) continue;
    const v = values.get(k) ?? null;
    const st = styles.get(k) ?? {};
    const rs = rules && ruleStyleAt(rules, r, c, v);
    paintCell(td, v, rs ? { ...st, fill: rs.fill, color: rs.color } : st);
    td.title = isError(v) ? errorHint(v.code) : '';
  }
  shownKeys = keys;
  updateToolbar();
  tools?.render();
};
/** 셀 하나에 값과 서식 입히기 (편집 화면·버전 미리보기 공통) */
const paintCell = (td, v, st) => {
  td.textContent = formatCell(v, st.fmt);
  td.classList.toggle('num', typeof v === 'number');
  td.classList.toggle('err', isError(v));
  td.classList.toggle('bold', !!st.bold);
  td.classList.toggle('italic', !!st.italic);
  td.classList.toggle('bordered', !!st.border);
  td.style.textAlign = st.align ?? '';
  td.style.color = st.color ?? '';
  td.style.background = st.fill ?? '';
};

// ---------- 셀 병합 ----------
/** (r, c)를 덮는 병합 { r, c, rs, cs } (없으면 null) */
const mergeAt = (r, c) => {
  const own = merges.get(key(r, c));
  if (own) return { r, c, ...own };
  for (const [k, m] of merges.entries()) {
    const [mr, mc] = k.split(',').map(Number);
    if (r >= mr && r < mr + m.rs && c >= mc && c < mc + m.cs) return { r: mr, c: mc, ...m };
  }
  return null;
};
/** 범위에 걸친 병합을 모두 감싸도록 넓히기 */
const expandRange = (rg) => {
  const out = { ...rg };
  let changed = true;
  while (changed) {
    changed = false;
    for (const [k, m] of merges.entries()) {
      const [mr, mc] = k.split(',').map(Number);
      const mr2 = mr + m.rs - 1;
      const mc2 = mc + m.cs - 1;
      if (mr > out.r2 || mr2 < out.r1 || mc > out.c2 || mc2 < out.c1) continue;
      if (mr < out.r1 || mr2 > out.r2 || mc < out.c1 || mc2 > out.c2) {
        out.r1 = Math.min(out.r1, mr); out.r2 = Math.max(out.r2, mr2);
        out.c1 = Math.min(out.c1, mc); out.c2 = Math.max(out.c2, mc2);
        changed = true;
      }
    }
  }
  return out;
};
let shownMerges = [];
const renderMerges = () => {
  for (const td of shownMerges) {
    td.rowSpan = 1;
    td.colSpan = 1;
    td.classList.remove('covered');
  }
  shownMerges = [];
  for (const [k, m] of merges.entries()) {
    const [r, c] = k.split(',').map(Number);
    for (let i = r; i < Math.min(r + m.rs, ROWS); i++) {
      for (let j = c; j < Math.min(c + m.cs, COLS); j++) {
        const td = cellEls[i][j];
        if (i === r && j === c) {
          td.rowSpan = m.rs;
          td.colSpan = m.cs;
        } else td.classList.add('covered');
        shownMerges.push(td);
      }
    }
  }
};
const errorHint = (code) => ({
  '#ERROR!': '수식 문법이 잘못되었습니다.',
  '#NAME?': '없는 함수입니다. (SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, IF, IFERROR, AND, OR, NOT, ROUND, ABS, SUMIF, COUNTIF, AVERAGEIF, VLOOKUP)',
  '#REF!': '없는 셀이나 없는 시트를 참조했습니다.',
  '#N/A': 'VLOOKUP에서 찾는 값이 없습니다.',
  '#DIV/0!': '0으로 나눴습니다.',
  '#VALUE!': '숫자가 필요한 곳에 문자가 있습니다.',
  '#CYCLE!': '수식이 자기 자신을 참조합니다(순환 참조).',
}[code] ?? '');

// ---------- 선택 ----------
// active: 입력 대상 셀(범위를 시작한 칸, 드래그해도 그대로), extent: 범위의 반대쪽 끝. 범위 = active ~ extent
let active = { r: 0, c: 0 };
let extent = { r: 0, c: 0 };
const range = () => expandRange({
  r1: Math.min(active.r, extent.r), r2: Math.max(active.r, extent.r),
  c1: Math.min(active.c, extent.c), c2: Math.max(active.c, extent.c),
});
/** 입력 대상 셀이 차지하는 칸 (병합이면 병합 전체) */
const activeRange = () => {
  const m = mergeAt(active.r, active.c);
  return m
    ? { r1: m.r, c1: m.c, r2: m.r + m.rs - 1, c2: m.c + m.cs - 1 }
    : { r1: active.r, c1: active.c, r2: active.r, c2: active.c };
};
const clamp = (v, max) => Math.max(0, Math.min(max - 1, v));

/** 셀 범위의 표 안 위치 (표 왼쪽 위 기준 px). 병합으로 숨은 칸도 있으니 머리글 위치로 잰다 */
const rowShown = (r) => !tbody.rows[r].hidden;
const boxOf = ({ r1, c1, r2, c2 }) => {
  const left = colHeads[c1].offsetLeft;
  // 필터로 숨은 행은 높이가 없다: 범위 안에서 보이는 첫 행·끝 행으로 잰다
  let a = r1;
  let b = r2;
  while (a < r2 && !rowShown(a)) a++;
  while (b > a && !rowShown(b)) b--;
  const top = rowShown(a) ? rowHeads[a].offsetTop : (rowHeads.slice(a).find((th, i) => rowShown(a + i))?.offsetTop ?? table.offsetHeight);
  return {
    left, top,
    width: colHeads[c2].offsetLeft + colHeads[c2].offsetWidth - left,
    height: rowShown(b) ? rowHeads[b].offsetTop + rowHeads[b].offsetHeight - top : 0,
  };
};
const placeBox = (el, box) => {
  el.style.left = `${box.left}px`;
  el.style.top = `${box.top}px`;
  el.style.width = `${box.width}px`;
  el.style.height = `${box.height}px`;
};

const selBox = Object.assign(document.createElement('div'), { className: 'sel-range' });
const activeBox = Object.assign(document.createElement('div'), { className: 'sel-active' });
selLayer.append(selBox, activeBox);

const renderSelection = () => {
  const rg = range();
  placeBox(selBox, boxOf(rg));
  const ar = activeRange();
  const single = rg.r1 === ar.r1 && rg.r2 === ar.r2 && rg.c1 === ar.c1 && rg.c2 === ar.c2;
  selBox.hidden = single;
  placeBox(activeBox, boxOf(ar));
  if (!editing) placeEditor();
  for (const th of colHeads) th.classList.toggle('on', th.dataset.c >= rg.c1 && th.dataset.c <= rg.c2);
  for (const th of rowHeads) th.classList.toggle('on', th.dataset.r >= rg.r1 && th.dataset.r <= rg.r2);
  cellNameEl.textContent = single
    ? cellName(active.r, active.c)
    : `${cellName(rg.r1, rg.c1)}:${cellName(rg.r2, rg.c2)}`;
  if (document.activeElement !== formulaInput) formulaInput.value = rawOf(active.r, active.c);
  updateToolbar();
  awareness.setLocalStateField('sel', { r: active.r, c: active.c, ...rg, sheet: currentSheet });
};

/** 셀이 보이도록 표 스크롤 (고정된 머리글에 가리지 않게) */
const scrollIntoView = () => {
  const td = cellEls[active.r][active.c];
  const headW = rowHeads[0].offsetWidth;
  const headH = thead.offsetHeight;
  if (td.offsetLeft - headW < wrap.scrollLeft) wrap.scrollLeft = td.offsetLeft - headW;
  else if (td.offsetLeft + td.offsetWidth > wrap.scrollLeft + wrap.clientWidth) {
    wrap.scrollLeft = td.offsetLeft + td.offsetWidth - wrap.clientWidth;
  }
  if (td.offsetTop - headH < wrap.scrollTop) wrap.scrollTop = td.offsetTop - headH;
  else if (td.offsetTop + td.offsetHeight > wrap.scrollTop + wrap.clientHeight) {
    wrap.scrollTop = td.offsetTop + td.offsetHeight - wrap.clientHeight;
  }
};

const select = (r, c, extend = false) => {
  if (extend) {
    extent = { r: clamp(r, ROWS), c: clamp(c, COLS) };
  } else {
    active = { r: clamp(r, ROWS), c: clamp(c, COLS) };
    // 병합으로 가려진 칸이면 병합 왼쪽 위로
    const m = mergeAt(active.r, active.c);
    if (m) active = { r: m.r, c: m.c };
    extent = { ...active };
  }
  renderSelection();
  scrollIntoView();
};

// ---------- 다른 사람의 선택 ----------
const remoteBoxes = new Map();
const renderRemoteSelections = () => {
  const seen = new Set();
  for (const [id, state] of awareness.getStates()) {
    if (id === doc.clientID || !state.sel || !state.user) continue;
    const mine = awareness.getLocalState()?.user?.account;
    if (mine && state.user.account === mine) continue; // 내 계정의 다른 창
    const { sel, user } = state;
    if ((sel.sheet ?? MAIN) !== currentSheet) continue; // 다른 시트를 보는 사람
    if (![sel.r1, sel.r2, sel.r, sel.c1, sel.c2, sel.c].every(Number.isInteger)) continue;
    if (sel.r2 >= ROWS || sel.c2 >= COLS || sel.r1 < 0 || sel.c1 < 0) continue;
    seen.add(id);
    let el = remoteBoxes.get(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'sel-remote';
      el.append(Object.assign(document.createElement('span'), { className: 'tag' }));
      selLayer.prepend(el);
      remoteBoxes.set(id, el);
    }
    placeBox(el, boxOf(sel));
    el.style.borderColor = user.color;
    el.style.setProperty('--fill', user.color);
    const tag = el.querySelector('.tag');
    tag.textContent = user.name;
    tag.style.background = user.color;
  }
  for (const [id, el] of remoteBoxes) {
    if (!seen.has(id)) {
      el.remove();
      remoteBoxes.delete(id);
    }
  }
};

// ---------- 권한 ----------
const titleInput = document.getElementById('doc-title');
const roleBadge = document.getElementById('role-badge');
const shareBtn = document.getElementById('share');
const toolbar = document.getElementById('sheet-toolbar');
const applyRole = () => {
  const can = role.canEdit();
  if (!can && editing) cancelEdit();
  titleInput.readOnly = !can;
  formulaInput.readOnly = !can;
  document.body.classList.toggle('read-only', !can);
  for (const b of toolbar.querySelectorAll('button, select')) b.disabled = !can;
  if (!can) for (const id of ['palette', 'sheet-menu']) document.getElementById(id).hidden = true;
  document.getElementById('add-sheet').hidden = !can;
  roleBadge.hidden = can;
  shareBtn.hidden = role.get() !== 'OWNER';
};
const role = createRole(access.role, () => { applyRole(); renderTabs(); });
setupShare(roomId, shareBtn, toast);

// ---------- 값 쓰기 ----------
const MAX_CELL_LENGTH = 5000;
const writeCells = (fn) => {
  if (!role.canEdit()) return;
  doc.transact(fn, LOCAL);
};
const setRaw = (r, c, raw) => {
  const k = key(r, c);
  if (raw === '') cells.delete(k);
  else if (cells.get(k) !== raw) cells.set(k, raw.slice(0, MAX_CELL_LENGTH));
};
const clearRange = () => writeCells(() => {
  const { r1, r2, c1, c2 } = range();
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cells.delete(key(r, c));
});

// ---------- 셀 입력 ----------
// 입력창(cell-editor)은 항상 선택한 셀 위에 투명하게 놓여 키보드 입력을 받는다.
// 글자를 치면(한글 조합 포함) 바로 보이며 입력 상태가 된다.
// editing: null(입력 안 함) | 'enter'(바로 입력 시작: 방향키로 확정·이동) | 'edit'(더블클릭·F2: 방향키는 글자 사이 이동)
let editing = null;

const placeEditor = () => {
  const box = boxOf(activeRange());
  editor.style.left = `${box.left}px`;
  editor.style.top = `${box.top}px`;
  editor.style.minWidth = `${box.width}px`;
  editor.style.height = `${box.height}px`;
  editor.style.width = `${box.width}px`;
};
const focusGrid = () => editor.focus({ preventScroll: true });

const startEdit = (mode, value) => {
  if (!role.canEdit()) return;
  editing = mode;
  placeEditor();
  if (value !== undefined) editor.value = value;
  editor.classList.add('editing');
  const st = styles.get(key(active.r, active.c)) ?? {};
  editor.classList.toggle('bold', !!st.bold);
  editor.classList.toggle('italic', !!st.italic);
  fitEditor();
  focusGrid();
};
const fitEditor = () => {
  // 글자가 길면 오른쪽으로 넓어진다
  editor.style.width = '0';
  editor.style.width = `${Math.max(editor.scrollWidth + 4, parseFloat(editor.style.minWidth))}px`;
};
const endEdit = () => {
  editing = null;
  editor.value = '';
  editor.classList.remove('editing');
  placeEditor();
};
const commitEdit = () => {
  if (!editing) return;
  const value = editor.value;
  const { r, c } = active;
  endEdit();
  writeCells(() => setRaw(r, c, value));
};
const cancelEdit = () => {
  endEdit();
  formulaInput.value = rawOf(active.r, active.c);
};

editor.addEventListener('input', () => {
  if (!editing) startEdit('enter');
  formulaInput.value = editor.value;
  fitEditor();
});

/** 한 칸 이동. 병합된 칸에서는 병합 바깥으로 넘어간다 */
const step = (dr, dc) => {
  const ar = activeRange();
  let r = dr > 0 ? ar.r2 + 1 : dr < 0 ? ar.r1 - 1 : active.r;
  while (dr && r >= 0 && r < ROWS && !rowShown(r)) r += dr; // 필터로 숨은 행은 건너뛴다
  if (r < 0 || r >= ROWS) r = active.r;
  const c = dc > 0 ? ar.c2 + 1 : dc < 0 ? ar.c1 - 1 : active.c;
  select(r, c);
};
/** 선택 범위의 모든 칸에 같은 값 쓰기 (병합으로 가려진 칸은 빼고). 선택은 그대로 둔다 */
const fillRange = (value) => {
  const { r1, r2, c1, c2 } = range();
  writeCells(() => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const m = mergeAt(r, c);
        if (!m || (m.r === r && m.c === c)) setRaw(r, c, value);
      }
    }
  });
  renderSelection();
};
const moveKeys = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

editor.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중
  const mod = e.ctrlKey || e.metaKey;

  if (editing) {
    if (e.key === 'Enter' && mod) { // Ctrl+Enter: 선택한 칸 전체에 같은 값
      e.preventDefault();
      const value = editor.value;
      endEdit();
      fillRange(value);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commitEdit();
      step(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      commitEdit();
      step(0, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    } else if (editing === 'enter' && moveKeys[e.key]) {
      e.preventDefault();
      commitEdit();
      const [dr, dc] = moveKeys[e.key];
      step(dr, dc);
    }
    return;
  }

  // Alt+↑/↓: 이전·다음 시트 (Ctrl+PageUp/Down은 브라우저가 탭 전환에 써서 쓸 수 없다)
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const ids = sheetIds();
    const next = ids[ids.indexOf(currentSheet) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) switchSheet(next);
    return;
  }
  if (moveKeys[e.key]) {
    e.preventDefault();
    const [dr, dc] = moveKeys[e.key];
    if (mod) { // Ctrl+방향키: 끝으로
      const from = e.shiftKey ? extent : active;
      const r = dr ? (dr > 0 ? ROWS - 1 : 0) : from.r;
      const c = dc ? (dc > 0 ? COLS - 1 : 0) : from.c;
      select(r, c, e.shiftKey);
    } else if (e.shiftKey) { // 범위 늘리기: 입력 대상 셀은 그대로, 반대쪽 끝이 움직인다
      select(extent.r + dr, extent.c + dc, true);
    } else {
      step(dr, dc);
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    step(e.shiftKey ? -1 : 1, 0);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    step(0, e.shiftKey ? -1 : 1);
  } else if (e.key === 'F2') {
    e.preventDefault();
    startEdit('edit', rawOf(active.r, active.c));
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    clearRange();
  } else if (e.key === 'Home') {
    e.preventDefault();
    select(mod ? 0 : active.r, 0, e.shiftKey);
  } else if (e.key === 'End') {
    e.preventDefault();
    select(mod ? ROWS - 1 : active.r, COLS - 1, e.shiftKey);
  } else if (e.shiftKey && e.key === 'F11') { // 엑셀과 같은 시트 추가
    e.preventDefault();
    addSheet();
  } else if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) undoManager.redo(); else undoManager.undo();
  } else if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    undoManager.redo();
  } else if (mod && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    toggleStyle('bold');
  } else if (mod && e.key.toLowerCase() === 'i') {
    e.preventDefault();
    toggleStyle('italic');
  } else if (mod && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    active = { r: 0, c: 0 };
    extent = { r: ROWS - 1, c: COLS - 1 };
    renderSelection();
  } else if (!role.canEdit() && !mod && e.key.length === 1) {
    e.preventDefault(); // 보기 전용: 입력 막기
  }
});

// ---------- 복사·붙여넣기 (엑셀·구글 시트와 같은 탭 구분 텍스트) ----------
const rangeAsText = () => {
  const { r1, r2, c1, c2 } = range();
  const values = computeAll();
  const lines = [];
  for (let r = r1; r <= r2; r++) {
    const row = [];
    for (let c = c1; c <= c2; c++) row.push(formatValue(values.get(key(r, c)) ?? null));
    lines.push(row.join('\t'));
  }
  return lines.join('\n');
};
editor.addEventListener('copy', (e) => {
  if (editing) return;
  e.preventDefault();
  e.clipboardData.setData('text/plain', rangeAsText());
});
editor.addEventListener('cut', (e) => {
  if (editing) return;
  e.preventDefault();
  e.clipboardData.setData('text/plain', rangeAsText());
  clearRange();
});
editor.addEventListener('paste', (e) => {
  if (editing) return;
  e.preventDefault();
  if (!role.canEdit()) return;
  const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!text) return;
  const rows = text.split('\n').map((line) => line.split('\t'));
  const { r1, c1 } = range();
  writeCells(() => {
    rows.forEach((row, i) => row.forEach((value, j) => {
      const r = r1 + i;
      const c = c1 + j;
      if (r >= ROWS || c >= COLS) return;
      const m = mergeAt(r, c);
      if (!m || (m.r === r && m.c === c)) setRaw(r, c, value); // 병합으로 가려진 칸은 건너뛴다
    }));
  });
  active = { r: r1, c: c1 };
  const widest = rows.reduce((n, row) => Math.max(n, row.length), 0);
  extent = { r: clamp(r1 + rows.length - 1, ROWS), c: clamp(c1 + widest - 1, COLS) };
  renderSelection();
});

// ---------- 마우스 ----------
let dragging = false;
table.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || e.target.classList.contains('col-resize')) return;
  const td = e.target.closest('td');
  const colHead = e.target.closest('.col-head');
  const rowHead = e.target.closest('.row-head');
  if (!td && !colHead && !rowHead && !e.target.closest('.corner')) return;
  e.preventDefault();
  if (editing) commitEdit();
  if (td) {
    select(Number(td.dataset.r), Number(td.dataset.c), e.shiftKey);
    dragging = true;
  } else if (colHead) { // 열 전체 선택
    const c = Number(colHead.dataset.c);
    active = { r: 0, c: e.shiftKey ? active.c : c };
    extent = { r: ROWS - 1, c };
    renderSelection();
  } else if (rowHead) { // 행 전체 선택
    const r = Number(rowHead.dataset.r);
    active = { r: e.shiftKey ? active.r : r, c: 0 };
    extent = { r, c: COLS - 1 };
    renderSelection();
  } else { // 왼쪽 위 모서리: 전체 선택
    active = { r: 0, c: 0 };
    extent = { r: ROWS - 1, c: COLS - 1 };
    renderSelection();
  }
  focusGrid();
});
table.addEventListener('mouseover', (e) => {
  if (!dragging) return;
  const td = e.target.closest('td');
  if (td) {
    extent = { r: Number(td.dataset.r), c: Number(td.dataset.c) };
    renderSelection();
  }
});
window.addEventListener('mouseup', () => { dragging = false; });
table.addEventListener('dblclick', (e) => {
  const td = e.target.closest('td');
  if (!td) return;
  select(Number(td.dataset.r), Number(td.dataset.c));
  startEdit('edit', rawOf(active.r, active.c));
});

// ---------- 열 너비 조절 ----------
table.addEventListener('mousedown', (e) => {
  if (!e.target.classList.contains('col-resize')) return;
  e.preventDefault();
  e.stopPropagation();
  const c = Number(e.target.dataset.c);
  const startX = e.clientX;
  const startW = colEls[c].getBoundingClientRect().width;
  let width = startW;
  document.body.classList.add('resizing');
  const onMove = (ev) => {
    width = Math.round(Math.max(MIN_WIDTH, startW + ev.clientX - startX));
    colEls[c].style.width = `${width}px`;
    renderSelection();
    renderRemoteSelections();
  };
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    document.body.classList.remove('resizing');
    if (role.canEdit() && width !== startW) writeCells(() => cols.set(String(c), width));
    else applyWidths();
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
});

// ---------- 수식 입력줄 ----------
formulaInput.addEventListener('focus', () => {
  if (editing) cancelEdit();
});
formulaInput.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    fillRange(formulaInput.value);
    focusGrid();
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    const { r, c } = active;
    writeCells(() => setRaw(r, c, formulaInput.value));
    focusGrid();
    if (e.key === 'Enter') select(r + 1, c);
    else select(r, c + 1);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    formulaInput.value = rawOf(active.r, active.c);
    focusGrid();
  }
});

// ---------- 서식 ----------
const styleOf = (r, c) => styles.get(key(r, c)) ?? {};
const updateStyle = (patch) => writeCells(() => {
  const { r1, r2, c1, c2 } = range();
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const next = { ...styleOf(r, c), ...patch };
      for (const [k, v] of Object.entries(next)) if (!v) delete next[k];
      if (Object.keys(next).length) styles.set(key(r, c), next);
      else styles.delete(key(r, c));
    }
  }
});
const toggleStyle = (name) => updateStyle({ [name]: !styleOf(active.r, active.c)[name] });

// ---------- 팝업 (색 고르기, 행·열 메뉴) ----------
const palette = document.getElementById('palette');
const menu = document.getElementById('sheet-menu');
const numFmt = document.getElementById('num-fmt');
const COLORS = [
  '#111827', '#4b5563', '#9ca3af', '#ffffff', '#dc2626', '#ea580c', '#ca8a04', '#16a34a',
  '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#fee2e2', '#ffedd5', '#fef9c3', '#dcfce7',
  '#cffafe', '#dbeafe', '#ede9fe', '#fce7f3', '#fecaca', '#fde68a', '#bbf7d0', '#bfdbfe',
];
const dialog = document.getElementById('sheet-dialog');
const closePops = () => {
  palette.hidden = true;
  menu.hidden = true;
  dialog.hidden = true;
};
const openPop = (el, x, y) => {
  closePops();
  el.hidden = false;
  // 화면 밖으로 나가지 않게
  el.style.left = `${Math.max(4, Math.min(x, window.innerWidth - el.offsetWidth - 8))}px`;
  el.style.top = `${Math.max(4, Math.min(y, window.innerHeight - el.offsetHeight - 8))}px`;
};
const openPalette = (btn, prop) => {
  palette.replaceChildren();
  for (const color of COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.background = color;
    b.title = color;
    b.addEventListener('click', () => {
      updateStyle({ [prop]: color });
      closePops();
      focusGrid();
    });
    palette.append(b);
  }
  const reset = Object.assign(document.createElement('button'), { type: 'button', className: 'reset' });
  reset.textContent = prop === 'color' ? '기본 글자색' : '채우기 없음';
  reset.addEventListener('click', () => {
    updateStyle({ [prop]: null });
    closePops();
    focusGrid();
  });
  palette.append(reset);
  const rect = btn.getBoundingClientRect();
  openPop(palette, rect.left, rect.bottom + 4);
};
for (const pop of [palette, menu]) pop.addEventListener('mousedown', (e) => e.preventDefault());
document.addEventListener('mousedown', (e) => {
  if (!palette.contains(e.target) && !menu.contains(e.target) && !dialog.contains(e.target)
    && !e.target.closest('[data-pop], #rowcol, #data-menu, #cond, .filter-btn')) closePops();
});
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePops(); });
wrap.addEventListener('scroll', closePops);

// ---------- 정렬·필터, 조건부 서식, 차트 ----------
tools = setupSheetTools({
  ROWS, COLS, key,
  maps: () => ({ cells, styles, merges, extras }),
  values: () => shownValues,
  writeCells,
  range,
  active: () => active,
  setSelection: (r1, c1, r2, c2) => {
    active = { r: r1, c: c1 };
    extent = { r: r2, c: c2 };
    renderSelection();
  },
  canEdit: () => role.canEdit(),
  boxOf,
  placeBox,
  wrap,
  rowEls: (r) => tbody.rows[r],
  menu,
  dialog,
  openPop,
  closePops,
  toast,
  focusGrid,
  relayout: () => { renderSelection(); renderRemoteSelections(); },
});

// ---------- 셀 병합 ----------
const toggleMerge = () => {
  if (!role.canEdit()) return;
  const rg = range();
  const own = merges.get(key(rg.r1, rg.c1));
  // 이미 그 병합 하나만 골랐으면 해제
  if (own && rg.r2 - rg.r1 + 1 === own.rs && rg.c2 - rg.c1 + 1 === own.cs) {
    writeCells(() => merges.delete(key(rg.r1, rg.c1)));
    renderSelection();
    return;
  }
  if (rg.r1 === rg.r2 && rg.c1 === rg.c2) {
    toast('병합할 셀을 두 칸 이상 선택하세요.');
    return;
  }
  let others = 0;
  for (let r = rg.r1; r <= rg.r2; r++) {
    for (let c = rg.c1; c <= rg.c2; c++) if ((r !== rg.r1 || c !== rg.c1) && rawOf(r, c) !== '') others++;
  }
  if (others && !confirm('병합하면 왼쪽 위 셀의 값만 남고 나머지 값은 지워집니다. 계속할까요?')) return;
  writeCells(() => {
    // 겹쳐서 화면에 안 보이던 병합까지 원래 Map에서 지운다
    for (const k of [...sheetMaps(currentSheet).merges.keys()]) {
      const [mr, mc] = k.split(',').map(Number);
      if (mr >= rg.r1 && mr <= rg.r2 && mc >= rg.c1 && mc <= rg.c2) merges.delete(k);
    }
    for (let r = rg.r1; r <= rg.r2; r++) {
      for (let c = rg.c1; c <= rg.c2; c++) if (r !== rg.r1 || c !== rg.c1) cells.delete(key(r, c));
    }
    merges.set(key(rg.r1, rg.c1), { rs: rg.r2 - rg.r1 + 1, cs: rg.c2 - rg.c1 + 1 });
  });
  active = { r: rg.r1, c: rg.c1 };
  extent = { ...active };
  renderSelection();
};

// ---------- 행·열 삽입/삭제 ----------
/** 한 축의 위치 p를 옮긴 결과 (삭제된 위치면 null) */
const shiftPos = (p, at, count) => {
  if (count > 0) return p >= at ? p + count : p;
  if (p < at) return p;
  if (p >= at - count) return p + count;
  return null;
};
/** map을 entries 목록과 똑같이 맞추기 (바뀐 것만 쓴다) */
const syncMap = (map, entries) => {
  const next = new Map(entries);
  for (const k of [...map.keys()]) if (!next.has(k)) map.delete(k);
  for (const [k, v] of next) if (JSON.stringify(map.get(k)) !== JSON.stringify(v)) map.set(k, v);
};
/**
 * axis 'row' | 'col' 방향으로 at 위치에 count칸 삽입(count > 0) 또는 삭제(count < 0).
 * 셀 내용·서식·병합·열 너비가 함께 옮겨지고, 수식의 참조도 따라 고쳐진다.
 */
const shiftGrid = (axis, at, count) => {
  if (!role.canEdit()) return;
  const limit = axis === 'row' ? ROWS : COLS;
  const moveKey = (k) => {
    const [r, c] = k.split(',').map(Number);
    const p = shiftPos(axis === 'row' ? r : c, at, count);
    if (p === null) return null;
    return axis === 'row' ? key(p, c) : key(r, p);
  };
  if (count > 0) {
    // 끝에서 밀려나는 칸에 내용이 있으면 거절
    for (const k of [...cells.keys(), ...merges.keys()]) {
      const [r, c] = k.split(',').map(Number);
      const m = merges.get(k);
      const last = (axis === 'row' ? r + (m ? m.rs - 1 : 0) : c + (m ? m.cs - 1 : 0));
      if (last >= at && last + count >= limit) {
        toast(`표 끝(${axis === 'row' ? `${ROWS}행` : `${colName(COLS - 1)}열`})에 내용이 있어 더 넣을 수 없습니다.`);
        return;
      }
    }
  }
  const here = sheetNameOf(currentSheet);
  writeCells(() => {
    // 다른 시트에서 이 시트를 가리키는 수식(시트1!A5)도 함께 옮긴다
    for (const sid of sheetIds()) {
      if (sid === currentSheet) continue;
      const map = viewMaps(sid).cells;
      for (const [k, raw] of [...map.entries()]) {
        if (!raw.startsWith('=')) continue;
        const next = `=${shiftRefs(raw.slice(1), axis, at, count, { home: false, target: here })}`;
        if (next !== raw) map.set(k, next);
      }
    }
    const nextCells = [];
    for (const [k, raw] of cells.entries()) {
      const nk = moveKey(k);
      if (nk === null) continue;
      const fixed = raw.startsWith('=') ? `=${shiftRefs(raw.slice(1), axis, at, count, { home: true, target: here })}` : raw;
      nextCells.push([nk, fixed]);
    }
    const nextStyles = [];
    for (const [k, st] of styles.entries()) {
      const nk = moveKey(k);
      if (nk !== null) nextStyles.push([nk, st]);
    }
    const nextMerges = [];
    for (const [k, m] of merges.entries()) {
      const [r, c] = k.split(',').map(Number);
      const start = axis === 'row' ? r : c;
      const end = start + (axis === 'row' ? m.rs : m.cs) - 1;
      let s;
      let e;
      if (count > 0) {
        s = start >= at ? start + count : start;
        e = end >= at ? end + count : end;
      } else {
        s = shiftPos(start, at, count) ?? at;
        e = shiftPos(end, at, count) ?? at - 1;
      }
      if (e < s) continue;
      const nm = axis === 'row' ? { rs: e - s + 1, cs: m.cs } : { rs: m.rs, cs: e - s + 1 };
      if (nm.rs * nm.cs > 1) nextMerges.push([axis === 'row' ? key(s, c) : key(r, s), nm]);
    }
    // 표 밖으로 밀려난 칸은 버린다 (내용은 위에서 막았으니 서식만 있을 수 있다)
    const inGrid = ([k]) => {
      const [r, c] = k.split(',').map(Number);
      return r < ROWS && c < COLS;
    };
    syncMap(cells, nextCells.filter(inGrid));
    syncMap(styles, nextStyles.filter(inGrid));
    syncMap(merges, nextMerges);
    tools.shiftExtras(axis, at, count);
    if (axis === 'col') {
      const nextCols = [];
      for (const [k, w] of cols.entries()) {
        const p = shiftPos(Number(k), at, count);
        if (p !== null && p < COLS) nextCols.push([String(p), w]);
      }
      syncMap(cols, nextCols);
    }
  });
};

/** 행·열 메뉴 (툴바 버튼과 오른쪽 클릭 공통) */
const openRowColMenu = (x, y) => {
  const rg = range();
  const rows = rg.r2 - rg.r1 + 1;
  const colsN = rg.c2 - rg.c1 + 1;
  const can = role.canEdit();
  const own = merges.get(key(rg.r1, rg.c1));
  const merged = own && own.rs === rows && own.cs === colsN;
  const rowLabel = rows > 1 ? `${rows}행` : '행';
  const colLabel = colsN > 1 ? `${colsN}열` : '열';
  const items = [
    [`위에 ${rowLabel} 삽입`, () => shiftGrid('row', rg.r1, rows)],
    [`아래에 ${rowLabel} 삽입`, () => shiftGrid('row', rg.r2 + 1, rows)],
    [`${rows > 1 ? `${rg.r1 + 1}~${rg.r2 + 1}행` : `${rg.r1 + 1}행`} 삭제`, () => shiftGrid('row', rg.r1, -rows)],
    null,
    [`왼쪽에 ${colLabel} 삽입`, () => shiftGrid('col', rg.c1, colsN)],
    [`오른쪽에 ${colLabel} 삽입`, () => shiftGrid('col', rg.c2 + 1, colsN)],
    [`${colsN > 1 ? `${colName(rg.c1)}~${colName(rg.c2)}열` : `${colName(rg.c1)}열`} 삭제`, () => shiftGrid('col', rg.c1, -colsN)],
    null,
    [merged ? '병합 해제' : '셀 병합', toggleMerge, !merged && rows * colsN < 2],
  ];
  menu.replaceChildren();
  for (const item of items) {
    if (!item) {
      menu.append(document.createElement('hr'));
      continue;
    }
    const [label, run, disabled] = item;
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
    b.setAttribute('role', 'menuitem');
    b.disabled = !can || !!disabled;
    b.addEventListener('click', () => {
      closePops();
      if (editing) commitEdit();
      run();
      focusGrid();
    });
    menu.append(b);
  }
  openPop(menu, x, y);
};
table.addEventListener('contextmenu', (e) => {
  const td = e.target.closest('td');
  const colHead = e.target.closest('.col-head');
  const rowHead = e.target.closest('.row-head');
  if (!td && !colHead && !rowHead) return;
  e.preventDefault();
  if (editing) commitEdit();
  // 선택 범위 밖을 누르면 그 칸(행·열)을 선택
  const rg = range();
  if (td) {
    const r = Number(td.dataset.r);
    const c = Number(td.dataset.c);
    if (r < rg.r1 || r > rg.r2 || c < rg.c1 || c > rg.c2) select(r, c);
  } else if (colHead) {
    const c = Number(colHead.dataset.c);
    if (c < rg.c1 || c > rg.c2 || rg.r1 !== 0 || rg.r2 !== ROWS - 1) {
      active = { r: 0, c };
      extent = { r: ROWS - 1, c };
      renderSelection();
    }
  } else {
    const r = Number(rowHead.dataset.r);
    if (r < rg.r1 || r > rg.r2 || rg.c1 !== 0 || rg.c2 !== COLS - 1) {
      active = { r, c: 0 };
      extent = { r, c: COLS - 1 };
      renderSelection();
    }
  }
  focusGrid();
  openRowColMenu(e.clientX, e.clientY);
});

toolbar.addEventListener('mousedown', (e) => {
  if (e.target.closest('select')) return; // 선택 상자는 열려야 한다
  e.preventDefault(); // 누를 때 셀 포커스 유지
});
toolbar.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (editing) commitEdit();
  if (btn.dataset.pop) {
    if (!palette.hidden && palette.dataset.for === btn.dataset.pop) closePops();
    else {
      openPalette(btn, btn.dataset.pop);
      palette.dataset.for = btn.dataset.pop;
    }
    return;
  }
  closePops();
  if (btn.id === 'rowcol') {
    const rect = btn.getBoundingClientRect();
    openRowColMenu(rect.left, rect.bottom + 4);
    return;
  }
  if (btn.id === 'data-menu' || btn.id === 'cond') {
    const rect = btn.getBoundingClientRect();
    if (btn.id === 'data-menu') tools.openDataMenu(rect.left, rect.bottom + 4);
    else tools.openRulesDialog(rect.left, rect.bottom + 4);
    return;
  }
  if (btn.id === 'chart') {
    tools.insertChart();
    focusGrid();
    return;
  }
  if (btn.dataset.style) toggleStyle(btn.dataset.style);
  else if (btn.dataset.align) {
    const cur = styleOf(active.r, active.c).align;
    updateStyle({ align: cur === btn.dataset.align ? null : btn.dataset.align });
  } else if (btn.id === 'merge') toggleMerge();
  else if (btn.id === 'undo') undoManager.undo();
  else if (btn.id === 'redo') undoManager.redo();
  focusGrid();
});
numFmt.addEventListener('change', () => {
  if (editing) commitEdit();
  updateStyle({ fmt: numFmt.value || null });
  focusGrid();
});
const colorBar = document.getElementById('color-bar');
const fillBar = document.getElementById('fill-bar');
const updateToolbar = () => {
  const st = styleOf(active.r, active.c);
  for (const b of toolbar.querySelectorAll('[data-style]')) b.classList.toggle('on', !!st[b.dataset.style]);
  for (const b of toolbar.querySelectorAll('[data-align]')) b.classList.toggle('on', st.align === b.dataset.align);
  numFmt.value = st.fmt ?? '';
  colorBar.style.background = st.color ?? '#111827';
  fillBar.style.background = st.fill ?? '#fde68a';
  document.getElementById('merge').classList.toggle('on', !!merges.get(key(active.r, active.c)));
};

// ---------- 제목, 최근 문서 ----------
const ytitle = bindTitle(doc, titleInput, '제목 없는 스프레드시트');

// ---------- 버전 기록 ----------
/** 버전 미리보기: 내용이 있는 범위만 값으로 표 그리기 */
const renderSheetPreview = (vdoc, container) => {
  const title = document.createElement('h1');
  title.className = 'version-doc-title';
  title.textContent = vdoc.getText('title').toString().trim() || '제목 없는 스프레드시트';
  container.append(title);
  const ids = sheetIds(vdoc.getArray('sheetOrder'));
  for (const id of ids) {
    const { cells: vcells, styles: vstyles, merges: vmerges } = viewMaps(id, vdoc);
    if (ids.length > 1) {
      const h = document.createElement('h2');
      h.className = 'version-sheet-name';
      h.textContent = sheetNameOf(id, vdoc.getMap('sheetNames'));
      container.append(h);
    }
    container.append(previewTable(computeAll(id, vdoc), vcells, vstyles, vmerges));
  }
};
/** 버전 미리보기: 내용이 있는 범위만 값으로 표 그리기 */
const previewTable = (values, vcells, vstyles, vmerges) => {
  let maxR = 0;
  let maxC = 0;
  for (const k of vcells.keys()) {
    const [r, c] = k.split(',').map(Number);
    maxR = Math.max(maxR, r);
    maxC = Math.max(maxC, c);
  }
  const t = document.createElement('table');
  t.className = 'grid version-grid';
  const head = t.createTHead().insertRow();
  head.append(document.createElement('th'));
  for (let c = 0; c <= Math.max(maxC, 4); c++) {
    const th = document.createElement('th');
    th.textContent = colName(c);
    head.append(th);
  }
  const body = t.createTBody();
  for (let r = 0; r <= Math.max(maxR, 9); r++) {
    const tr = body.insertRow();
    const th = document.createElement('th');
    th.className = 'row-head';
    th.textContent = r + 1;
    tr.append(th);
    for (let c = 0; c <= Math.max(maxC, 4); c++) {
      const td = tr.insertCell();
      const v = values.get(key(r, c)) ?? null;
      paintCell(td, v, vstyles.get(key(r, c)) ?? {});
    }
  }
  for (const [k, m] of vmerges.entries()) {
    const [r, c] = k.split(',').map(Number);
    for (let i = r; i < r + m.rs; i++) {
      for (let j = c; j < c + m.cs; j++) {
        const td = body.rows[i]?.cells[j + 1];
        if (!td) continue;
        if (i === r && j === c) {
          td.rowSpan = m.rs;
          td.colSpan = m.cs;
        } else td.classList.add('covered');
      }
    }
  }
  return t;
};
setupVersions({
  roomId,
  doc,
  canEdit: () => role.canEdit(),
  toast,
  authorName: () => awareness.getLocalState()?.user?.name,
  renderPreview: renderSheetPreview,
  restore: (vdoc) => {
    // 지금 있는 시트와 그 버전의 시트 모두 (버전에 없는 시트는 비워진다)
    for (const id of new Set([...sheetIds(), ...sheetIds(vdoc.getArray('sheetOrder'))])) {
      const now = sheetMaps(id);
      const then = sheetMaps(id, vdoc);
      for (const n of MAP_NAMES) replaceMap(now[n], then[n]);
    }
    replaceMap(sheetNames, vdoc.getMap('sheetNames'));
    replaceArray(sheetOrder, vdoc.getArray('sheetOrder'));
    replaceText(doc.getText('title'), vdoc.getText('title'));
  },
});

// ---------- 내보내기 ----------
const exportTitle = () => ytitle.toString().trim() || '제목 없는 스프레드시트';
setupExportMenu([
  {
    label: 'Excel (.xlsx)',
    hint: '모든 시트, 수식·열 너비·병합·숫자 형식 포함 (색·테두리 제외)',
    run: async () => {
      const sheets = sheetIds().map((id) => {
        const m = viewMaps(id);
        return {
          name: sheetNameOf(id), cells: m.cells, values: computeAll(id), styles: m.styles, merges: m.merges,
          colWidths: (c) => m.cols.get(String(c)) ?? DEFAULT_WIDTH,
        };
      });
      const blob = await buildXlsx(sheets);
      downloadBlob(blob, fileNameOf(exportTitle(), 'xlsx'));
    },
  },
  {
    label: 'CSV (.csv)',
    hint: '지금 보는 시트의 계산된 값만, 쉼표로 구분',
    run: async () => downloadBlob(buildCsv(cells, computeAll()), fileNameOf(exportTitle(), 'csv')),
  },
], toast);
titleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    focusGrid();
  }
});
const touchRecent = trackRecent(roomId, () => ytitle.toString().trim() || rawOf(0, 0).slice(0, 60), () => role.canEdit());
ytitle.observe(touchRecent);

// ---------- 변경 반영 ----------
// 시트마다 한 번씩 관찰을 건다. 지금 보는 시트가 아니면 화면은 그대로 둔다
const watched = new Map(); // 시트 id → Map 네 개
const watchSheet = (id) => {
  if (watched.has(id)) return;
  const m = sheetMaps(id);
  watched.set(id, m);
  if (id !== MAIN) undoManager.addToScope(Object.values(m));
  const mine = (fn) => () => { if (currentSheet === id) fn(); };
  m.cells.observe(() => {
    touchRecent();
    renderCells(); // 다른 시트가 바뀌어도 이 시트의 수식(매출!A1)이 달라질 수 있다
    if (currentSheet !== id) return;
    if (!editing && document.activeElement !== formulaInput) formulaInput.value = rawOf(active.r, active.c);
  });
  m.styles.observe(mine(renderCells));
  m.extras.observe(mine(renderCells));
  m.merges.observe(mine(() => {
    renderMerges();
    // 선택 칸이 새 병합에 가려졌으면 병합 왼쪽 위로
    const mg = mergeAt(active.r, active.c);
    if (mg && (mg.r !== active.r || mg.c !== active.c) && extent.r === active.r && extent.c === active.c) {
      active = { r: mg.r, c: mg.c };
      extent = { ...active };
    }
    renderSelection();
    renderRemoteSelections();
    updateToolbar();
  }));
  m.cols.observe(mine(() => {
    applyWidths();
    renderSelection();
    renderRemoteSelections();
  }));
};
watchSheet(MAIN);

// ---------- 시트 탭 ----------
const tabsEl = document.getElementById('sheet-tabs');
const tabList = document.getElementById('sheet-tab-list');
const addSheetBtn = document.getElementById('add-sheet');
const lastSel = new Map(); // 시트 id → 마지막 선택 (시트를 오가도 제자리)

const switchSheet = (id) => {
  if (id === currentSheet || !sheetIds().includes(id)) return;
  if (editing) commitEdit();
  closePops();
  lastSel.set(currentSheet, { active, extent, x: wrap.scrollLeft, y: wrap.scrollTop });
  watchSheet(id);
  currentSheet = id;
  ({ cells, styles, cols, merges, extras } = safeSheetMaps(watched.get(id), ROWS, COLS));
  const back = lastSel.get(id);
  active = back?.active ?? { r: 0, c: 0 };
  extent = back?.extent ?? { ...active };
  applyWidths();
  renderMerges();
  renderCells();
  renderSelection();
  renderRemoteSelections();
  wrap.scrollLeft = back?.x ?? 0;
  wrap.scrollTop = back?.y ?? 0;
  renderTabs();
  focusGrid();
};

const nextSheetName = () => {
  const used = new Set(sheetIds().map((id) => sheetNameOf(id)));
  let n = sheetIds().length + 1;
  while (used.has(`시트${n}`)) n++;
  return `시트${n}`;
};
const addSheet = () => {
  if (!role.canEdit()) return;
  const id = Math.random().toString(36).slice(2, 8);
  writeCells(() => {
    if (sheetOrder.length === 0) sheetOrder.push([MAIN]);
    sheetNames.set(id, nextSheetName());
    sheetOrder.push([id]);
  });
  switchSheet(id);
};
/** 시트 순서를 ids로 바꾼다 */
const setOrder = (ids) => writeCells(() => {
  sheetOrder.delete(0, sheetOrder.length);
  sheetOrder.insert(0, ids);
});
const moveSheet = (id, delta) => {
  const ids = sheetIds();
  const i = ids.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  setOrder(ids);
};
const deleteSheet = (id) => {
  const ids = sheetIds();
  if (!role.canEdit() || ids.length < 2) return;
  const m = sheetMaps(id);
  if (m.cells.size && !confirm(`'${sheetNameOf(id)}' 시트를 삭제할까요? 시트 안의 내용도 함께 지워집니다. (실행 취소로 되돌릴 수 있습니다)`)) return;
  const i = ids.indexOf(id);
  if (currentSheet === id) switchSheet(ids[i + 1] ?? ids[i - 1]);
  writeCells(() => {
    for (const map of Object.values(m)) for (const k of [...map.keys()]) map.delete(k);
    // 지운 시트를 가리키던 수식은 #REF!
    const gone = sheetNameOf(id);
    rewriteFormulas((src) => renameSheetRefs(src, (n) => (sameName(n, gone) ? null : undefined)));
    sheetNames.delete(id);
    setOrder(ids.filter((x) => x !== id));
  });
};
const duplicateSheet = (id) => {
  if (!role.canEdit()) return;
  const nid = Math.random().toString(36).slice(2, 8);
  const from = sheetMaps(id);
  const to = sheetMaps(nid);
  writeCells(() => {
    for (const n of MAP_NAMES) for (const [k, v] of from[n].entries()) to[n].set(k, v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
    const ids = sheetIds();
    ids.splice(ids.indexOf(id) + 1, 0, nid);
    // 31자로 자른 뒤에 겹치는지 본다 (대소문자 무시, 수식의 시트 이름처럼)
    const base = sheetNameOf(id);
    const used = new Set(ids.map((x) => sheetNameOf(x).toLowerCase()));
    const fit = (suffix) => `${base.slice(0, 31 - suffix.length)}${suffix}`;
    let name = fit(' 사본');
    for (let n = 2; used.has(name.toLowerCase()); n++) name = fit(` 사본 ${n}`);
    sheetNames.set(nid, name);
    setOrder(ids);
  });
  switchSheet(nid);
};
/** 사용법의 '연습용 시트': 예제 가계부 (수식·함수·숫자 형식을 직접 눌러 보며 배우기) */
const PRACTICE = [
  ['항목', '금액', '분류', '메모'],
  ['월급', '2500000', '수입', '숫자는 오른쪽에 붙어요'],
  ['월세', '600000', '지출'],
  ['식비', '450000', '지출'],
  ['교통비', '80000', '지출'],
  ['통신비', '55000', '지출'],
  [],
  ['총 지출', '=SUMIF(C2:C6,"지출",B2:B6)', '', '← 이 칸을 눌러 위 수식 입력줄을 보세요'],
  ['남은 돈', '=B2-B8', '', '월급 − 총 지출'],
  ['지출 평균', '=AVERAGEIF(C2:C6,"지출",B2:B6)', '', '지출 항목의 평균'],
  ['가장 큰 지출', '=MAX(B3:B6)'],
  ['저축 가능?', '=IF(B9>=500000,"충분해요","아껴 써요")', '', 'B9이 50만 원 이상인지'],
];
const makePractice = () => {
  if (!role.canEdit()) return;
  const id = Math.random().toString(36).slice(2, 8);
  const m = sheetMaps(id);
  const used = new Set(sheetIds().map((x) => sheetNameOf(x).toLowerCase()));
  let name = '연습';
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `연습 ${n}`;
  writeCells(() => {
    PRACTICE.forEach((row, r) => row.forEach((v, c) => { if (v) m.cells.set(key(r, c), v); }));
    for (let c = 0; c < 4; c++) m.styles.set(key(0, c), { bold: true, fill: '#dbeafe', border: true });
    for (let r = 1; r < PRACTICE.length; r++) {
      if (PRACTICE[r][1]) m.styles.set(key(r, 1), { fmt: 'currency' });
      if (PRACTICE[r][3]) m.styles.set(key(r, 3), { color: '#4b5563', italic: true });
    }
    for (const r of [7, 8]) m.styles.set(key(r, 0), { bold: true });
    m.cols.set('3', 260);
    if (sheetOrder.length === 0) sheetOrder.push([MAIN]);
    sheetNames.set(id, name);
    sheetOrder.push([id]);
  });
  switchSheet(id);
  select(7, 1);
  toast('연습용 시트를 만들었어요. 금액을 바꿔 보면 아래 계산이 저절로 바뀝니다.');
};

/** 탭 안에서 바로 이름 고치기 */
const renameSheet = (id) => {
  if (!role.canEdit()) return;
  const tab = tabList.querySelector(`[data-sheet="${CSS.escape(id)}"]`);
  if (!tab) return;
  const input = Object.assign(document.createElement('input'), {
    type: 'text', className: 'sheet-tab-input', value: sheetNameOf(id), maxLength: 31,
  });
  input.setAttribute('aria-label', '시트 이름');
  tab.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    input.remove(); // 먼저 빼야 renderTabs가 탭을 다시 그린다
    if (save && name && name !== sheetNameOf(id)) {
      const old = sheetNameOf(id);
      if (sheetIds().some((x) => x !== id && sameName(sheetNameOf(x), name))) toast('같은 이름의 시트가 이미 있습니다.');
      else {
        writeCells(() => {
          // 이 시트를 가리키던 수식도 새 이름으로
          rewriteFormulas((src) => renameSheetRefs(src, (n) => (sameName(n, old) ? name : undefined)));
          sheetNames.set(id, name);
        });
      }
    }
    renderTabs();
    focusGrid();
  };
  // 한글 조합 중 Enter는 조합만 끝내므로, 조합이 끝난 뒤 확정한다
  let enterAfterCompose = false;
  input.addEventListener('compositionend', () => {
    if (enterAfterCompose) setTimeout(() => finish(true));
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) {
      if (e.key === 'Enter') enterAfterCompose = true;
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
};
const openSheetMenu = (id, x, y) => {
  const ids = sheetIds();
  const i = ids.indexOf(id);
  const items = [
    ['이름 바꾸기', () => renameSheet(id)],
    ['복제', () => duplicateSheet(id)],
    null,
    ['왼쪽으로 이동', () => moveSheet(id, -1), i === 0],
    ['오른쪽으로 이동', () => moveSheet(id, 1), i === ids.length - 1],
    null,
    ['삭제', () => deleteSheet(id), ids.length < 2],
  ];
  menu.replaceChildren();
  for (const item of items) {
    if (!item) { menu.append(document.createElement('hr')); continue; }
    const [label, run, disabled] = item;
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
    b.setAttribute('role', 'menuitem');
    b.disabled = !role.canEdit() || !!disabled;
    b.addEventListener('click', () => { closePops(); run(); });
    menu.append(b);
  }
  openPop(menu, x, y - menu.offsetHeight);
  // 위쪽으로 열기 (탭은 화면 아래에 있다)
  menu.style.top = `${Math.max(4, y - menu.offsetHeight - 4)}px`;
};
function renderTabs() {
  if (tabList.querySelector('.sheet-tab-input')) return; // 이름 고치는 중
  const ids = sheetIds();
  if (!ids.includes(currentSheet)) { switchSheet(ids[0]); return; }
  tabList.replaceChildren(...ids.map((id) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'sheet-tab', textContent: sheetNameOf(id) });
    b.dataset.sheet = id;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(id === currentSheet));
    b.title = '두 번 누르면 이름 바꾸기, 오른쪽 클릭하면 메뉴';
    const wrapEl = Object.assign(document.createElement('div'), { className: 'sheet-tab-wrap' });
    wrapEl.append(b);
    // 손을 대면 보이는 삭제 버튼 (편집 권한이 있고 시트가 두 장 이상일 때)
    if (role.canEdit() && ids.length > 1) {
      const x = Object.assign(document.createElement('button'), { type: 'button', className: 'sheet-tab-close', textContent: '×' });
      x.dataset.close = id;
      x.title = `'${sheetNameOf(id)}' 시트 삭제`;
      x.setAttribute('aria-label', x.title);
      wrapEl.append(x);
    }
    return wrapEl;
  }));
  tabList.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
tabList.addEventListener('click', (e) => {
  const close = e.target.closest('.sheet-tab-close');
  if (close) { deleteSheet(close.dataset.close); return; }
  const tab = e.target.closest('.sheet-tab');
  if (tab) switchSheet(tab.dataset.sheet);
});
tabList.addEventListener('dblclick', (e) => {
  const tab = e.target.closest('.sheet-tab');
  if (tab) renameSheet(tab.dataset.sheet);
});
tabList.addEventListener('contextmenu', (e) => {
  const tab = e.target.closest('.sheet-tab');
  if (!tab) return;
  e.preventDefault();
  switchSheet(tab.dataset.sheet);
  openSheetMenu(tab.dataset.sheet, e.clientX, e.clientY);
});
tabsEl.addEventListener('mousedown', (e) => {
  if (!e.target.closest('input')) e.preventDefault(); // 셀 포커스 유지
});
addSheetBtn.addEventListener('click', addSheet);
sheetOrder.observe(() => {
  for (const id of sheetIds()) watchSheet(id);
  renderTabs();
  renderCells();
});
sheetNames.observe(() => { renderTabs(); renderCells(); });
// 실행 취소한 내용이 다른 시트에 있으면 그 시트로
undoManager.on('stack-item-popped', (e) => {
  for (const type of e.changedParentTypes.keys()) {
    for (const [id, m] of watched) {
      if (id !== currentSheet && Object.values(m).includes(type) && sheetIds().includes(id)) { switchSheet(id); return; }
    }
  }
});

// ---------- 사용법 ----------
setupSheetGuide({ button: document.getElementById('guide'), canEdit: () => role.canEdit(), makePractice });

// ---------- 접속자 ----------
// 마우스 위치는 표 기준 (표 안 스크롤 위치가 달라도 같은 셀 위에 보이도록)
await setupPresence({ doc, awareness, origin: () => table, toast });
awareness.on('change', renderRemoteSelections);

applyRole();
renderTabs();
renderMerges();
renderCells();
renderSelection();
focusGrid();

// ---------- 서버 연결 ----------
// ---------- 편집 기록 · 내용 검색용 본문 ----------
setupHistory({ roomId, toast });
const sendSearchText = setupSearchText({
  roomId,
  doc,
  canEdit: () => role.canEdit(),
  extract: () => {
    // 시트 이름과 칸에 입력한 글자 (수식은 빼고)
    const parts = [];
    for (const id of sheetIds()) {
      parts.push(sheetNameOf(id));
      for (const raw of sheetMaps(id).cells.values()) if (typeof raw === 'string' && !raw.startsWith('=')) parts.push(raw);
    }
    return parts.join(' ');
  },
});

connect({
  roomId,
  doc,
  awareness,
  canEdit: role.canEdit,
  onRole: role.set,
  onSynced: () => {
    sendSearchText(); // 처음 열 때 한 번 (이전 문서도 검색되게)
    titleInput.value = ytitle.toString();
    if (initialTitle && ytitle.length === 0 && role.canEdit()) {
      ytitle.insert(0, initialTitle);
      titleInput.value = initialTitle;
    }
  },
});


// 스프레드시트(엑셀) 편집 화면
//
// Yjs 데이터
// - cells  (Y.Map): "행,열"(0부터) → 입력한 그대로의 문자열 ("12", "안녕", "=SUM(A1:A3)")
// - styles (Y.Map): "행,열" → { bold, italic, align }
// - cols   (Y.Map): 열 번호 → 너비(px)
// - title  (Y.Text): 제목
// 접속자 상태(Awareness)의 sel: 내가 선택한 범위 { r, c, r1, c1, r2, c2 } → 다른 사람 화면에 색 테두리로 표시
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { openDocument, createRole, bindTitle, trackRecent, toast } from './common/shell.js';
import { setupPresence } from './common/presence.js';
import { connect } from './common/sync.js';
import { setupShare } from './common/share.js';
import { setupExportMenu, downloadBlob, fileNameOf } from './common/export.js';
import { buildCsv, buildXlsx } from './sheet/export.js';
import { colName, cellName, evaluateFormula, literalValue, formatValue, isError, CellError } from './sheet/formula.js';

const ROWS = 100;
const COLS = 26;
const DEFAULT_WIDTH = 100;
const MIN_WIDTH = 40;
const LOCAL = 'local-edit'; // 내 편집 transaction 표시 (실행 취소 대상)

const { roomId, access, initialTitle } = await openDocument('SHEET');

// ---------- Yjs ----------
const doc = new Y.Doc();
const cells = doc.getMap('cells');
const styles = doc.getMap('styles');
const cols = doc.getMap('cols');
const awareness = new Awareness(doc);
// captureTimeout 0: 빠르게 이어서 해도 동작마다 따로 실행 취소
const undoManager = new Y.UndoManager([cells, styles, cols], { trackedOrigins: new Set([LOCAL]), captureTimeout: 0 });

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

/** 모든 셀 값 계산 (수식은 참조를 따라가며, 순환 참조는 #CYCLE!) */
const computeAll = () => {
  const values = new Map();
  const visiting = new Set();
  const valueOf = (r, c) => {
    if (r < 0 || c < 0 || r >= ROWS || c >= COLS) return undefined;
    const k = key(r, c);
    if (values.has(k)) return values.get(k);
    const raw = cells.get(k);
    if (raw === undefined || !raw.startsWith('=') || raw.length === 1) {
      const v = literalValue(raw);
      values.set(k, v);
      return v;
    }
    if (visiting.has(k)) return new CellError('#CYCLE!');
    visiting.add(k);
    const v = evaluateFormula(raw.slice(1), valueOf);
    visiting.delete(k);
    values.set(k, v);
    return v;
  };
  for (const k of cells.keys()) {
    const [r, c] = k.split(',').map(Number);
    valueOf(r, c);
  }
  return values;
};

let shownKeys = new Set(); // 지난번에 내용·서식이 있던 칸 (지워진 칸을 비우기 위해)
const renderCells = () => {
  const values = computeAll();
  const keys = new Set([...cells.keys(), ...styles.keys()]);
  for (const k of new Set([...keys, ...shownKeys])) {
    const [r, c] = k.split(',').map(Number);
    const td = cellEls[r]?.[c];
    if (!td) continue;
    const v = values.get(k) ?? null;
    const st = styles.get(k) ?? {};
    td.textContent = formatValue(v);
    td.classList.toggle('num', typeof v === 'number');
    td.classList.toggle('err', isError(v));
    td.classList.toggle('bold', !!st.bold);
    td.classList.toggle('italic', !!st.italic);
    td.style.textAlign = st.align ?? '';
    td.title = isError(v) ? errorHint(v.code) : '';
  }
  shownKeys = keys;
  updateToolbar();
};
const errorHint = (code) => ({
  '#ERROR!': '수식 문법이 잘못되었습니다.',
  '#NAME?': '없는 함수입니다. (SUM, AVERAGE, MIN, MAX, COUNT, IF, ROUND, ABS)',
  '#REF!': '없는 셀을 참조했습니다.',
  '#DIV/0!': '0으로 나눴습니다.',
  '#VALUE!': '숫자가 필요한 곳에 문자가 있습니다.',
  '#CYCLE!': '수식이 자기 자신을 참조합니다(순환 참조).',
}[code] ?? '');

// ---------- 선택 ----------
// active: 입력 대상 셀, anchor: 범위 선택 시작점. 범위 = anchor ~ active
let active = { r: 0, c: 0 };
let anchor = { r: 0, c: 0 };
const range = () => ({
  r1: Math.min(anchor.r, active.r), r2: Math.max(anchor.r, active.r),
  c1: Math.min(anchor.c, active.c), c2: Math.max(anchor.c, active.c),
});
const clamp = (v, max) => Math.max(0, Math.min(max - 1, v));

/** 셀 범위의 표 안 위치 (표 왼쪽 위 기준 px) */
const boxOf = ({ r1, c1, r2, c2 }) => {
  const a = cellEls[r1][c1];
  const b = cellEls[r2][c2];
  return {
    left: a.offsetLeft, top: a.offsetTop,
    width: b.offsetLeft + b.offsetWidth - a.offsetLeft,
    height: b.offsetTop + b.offsetHeight - a.offsetTop,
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
  selBox.hidden = rg.r1 === rg.r2 && rg.c1 === rg.c2;
  placeBox(activeBox, boxOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c }));
  if (!editing) placeEditor();
  for (const th of colHeads) th.classList.toggle('on', th.dataset.c >= rg.c1 && th.dataset.c <= rg.c2);
  for (const th of rowHeads) th.classList.toggle('on', th.dataset.r >= rg.r1 && th.dataset.r <= rg.r2);
  cellNameEl.textContent = rg.r1 === rg.r2 && rg.c1 === rg.c2
    ? cellName(active.r, active.c)
    : `${cellName(rg.r1, rg.c1)}:${cellName(rg.r2, rg.c2)}`;
  if (document.activeElement !== formulaInput) formulaInput.value = rawOf(active.r, active.c);
  updateToolbar();
  awareness.setLocalStateField('sel', { r: active.r, c: active.c, ...rg });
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
  active = { r: clamp(r, ROWS), c: clamp(c, COLS) };
  if (!extend) anchor = { ...active };
  renderSelection();
  scrollIntoView();
};

// ---------- 다른 사람의 선택 ----------
const remoteBoxes = new Map();
const renderRemoteSelections = () => {
  const seen = new Set();
  for (const [id, state] of awareness.getStates()) {
    if (id === doc.clientID || !state.sel || !state.user) continue;
    const { sel, user } = state;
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
  for (const b of toolbar.querySelectorAll('button')) b.disabled = !can;
  roleBadge.hidden = can;
  shareBtn.hidden = role.get() !== 'OWNER';
};
const role = createRole(access.role, applyRole);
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
  const box = boxOf({ r1: active.r, c1: active.c, r2: active.r, c2: active.c });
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

const moveKeys = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

editor.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중
  const mod = e.ctrlKey || e.metaKey;

  if (editing) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitEdit();
      select(active.r + (e.shiftKey ? -1 : 1), active.c);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      commitEdit();
      select(active.r, active.c + (e.shiftKey ? -1 : 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    } else if (editing === 'enter' && moveKeys[e.key]) {
      e.preventDefault();
      commitEdit();
      const [dr, dc] = moveKeys[e.key];
      select(active.r + dr, active.c + dc);
    }
    return;
  }

  if (moveKeys[e.key]) {
    e.preventDefault();
    const [dr, dc] = moveKeys[e.key];
    if (mod) { // Ctrl+방향키: 끝으로
      const r = dr ? (dr > 0 ? ROWS - 1 : 0) : active.r;
      const c = dc ? (dc > 0 ? COLS - 1 : 0) : active.c;
      select(r, c, e.shiftKey);
    } else {
      select(active.r + dr, active.c + dc, e.shiftKey);
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    select(active.r + (e.shiftKey ? -1 : 1), active.c);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    select(active.r, active.c + (e.shiftKey ? -1 : 1));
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
    anchor = { r: 0, c: 0 };
    active = { r: ROWS - 1, c: COLS - 1 };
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
      if (r1 + i < ROWS && c1 + j < COLS) setRaw(r1 + i, c1 + j, value);
    }));
  });
  anchor = { r: r1, c: c1 };
  active = { r: clamp(r1 + rows.length - 1, ROWS), c: clamp(c1 + Math.max(...rows.map((r) => r.length)) - 1, COLS) };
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
    if (!e.shiftKey) anchor = { r: 0, c };
    else anchor = { r: 0, c: anchor.c };
    active = { r: ROWS - 1, c };
    renderSelection();
  } else if (rowHead) { // 행 전체 선택
    const r = Number(rowHead.dataset.r);
    anchor = { r: e.shiftKey ? anchor.r : r, c: 0 };
    active = { r, c: COLS - 1 };
    renderSelection();
  } else { // 왼쪽 위 모서리: 전체 선택
    anchor = { r: 0, c: 0 };
    active = { r: ROWS - 1, c: COLS - 1 };
    renderSelection();
  }
  focusGrid();
});
table.addEventListener('mouseover', (e) => {
  if (!dragging) return;
  const td = e.target.closest('td');
  if (td) {
    active = { r: Number(td.dataset.r), c: Number(td.dataset.c) };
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
  if (e.key === 'Enter' || e.key === 'Tab') {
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

toolbar.addEventListener('mousedown', (e) => e.preventDefault()); // 누를 때 셀 포커스 유지
toolbar.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (editing) commitEdit();
  if (btn.dataset.style) toggleStyle(btn.dataset.style);
  else if (btn.dataset.align) {
    const cur = styleOf(active.r, active.c).align;
    updateStyle({ align: cur === btn.dataset.align ? null : btn.dataset.align });
  } else if (btn.id === 'undo') undoManager.undo();
  else if (btn.id === 'redo') undoManager.redo();
  focusGrid();
});
const updateToolbar = () => {
  const st = styleOf(active.r, active.c);
  for (const b of toolbar.querySelectorAll('[data-style]')) b.classList.toggle('on', !!st[b.dataset.style]);
  for (const b of toolbar.querySelectorAll('[data-align]')) b.classList.toggle('on', st.align === b.dataset.align);
};

// ---------- 제목, 최근 문서 ----------
const ytitle = bindTitle(doc, titleInput, '제목 없는 스프레드시트');

// ---------- 내보내기 ----------
const exportTitle = () => ytitle.toString().trim() || '제목 없는 스프레드시트';
const widthOf = (c) => cols.get(String(c)) ?? DEFAULT_WIDTH;
setupExportMenu([
  {
    label: 'Excel (.xlsx)',
    hint: '수식은 수식 그대로, 열 너비 포함',
    run: async () => {
      const blob = await buildXlsx(cells, computeAll(), widthOf, exportTitle());
      downloadBlob(blob, fileNameOf(exportTitle(), 'xlsx'));
    },
  },
  {
    label: 'CSV (.csv)',
    hint: '계산된 값만, 쉼표로 구분',
    run: async () => downloadBlob(buildCsv(cells, computeAll()), fileNameOf(exportTitle(), 'csv')),
  },
], toast);
titleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    focusGrid();
  }
});
const touchRecent = trackRecent(roomId, () => ytitle.toString().trim() || rawOf(0, 0).slice(0, 60));
ytitle.observe(touchRecent);

// ---------- 변경 반영 ----------
cells.observe(() => {
  renderCells();
  touchRecent();
  if (!editing && document.activeElement !== formulaInput) formulaInput.value = rawOf(active.r, active.c);
});
styles.observe(renderCells);
cols.observe(() => {
  applyWidths();
  renderSelection();
  renderRemoteSelections();
});

// ---------- 접속자 ----------
// 마우스 위치는 표 기준 (표 안 스크롤 위치가 달라도 같은 셀 위에 보이도록)
await setupPresence({ doc, awareness, origin: () => table, toast });
awareness.on('change', renderRemoteSelections);

applyRole();
renderCells();
renderSelection();
focusGrid();

// ---------- 서버 연결 ----------
connect({
  roomId,
  doc,
  awareness,
  canEdit: role.canEdit,
  onRole: role.set,
  onSynced: () => {
    titleInput.value = ytitle.toString();
    if (initialTitle && ytitle.length === 0 && role.canEdit()) {
      ytitle.insert(0, initialTitle);
      titleInput.value = initialTitle;
    }
  },
});


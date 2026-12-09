// 그림판 편집 화면: SVG + Yjs
//
// Yjs 데이터
// - shapes (Y.Map): 도형 id → { type, x, y, w, h, points, stroke, width, fill, text, size }
//   type: pen(자유 곡선, points) | line(points 두 개) | rect | ellipse (x, y, w, h) | text (x, y, text, size)
// - order  (Y.Array): 도형 id 순서 (뒤에 있을수록 위에 그림)
// - title  (Y.Text): 제목
// 도형 하나를 통째로 저장하므로 서로 다른 도형을 동시에 고쳐도 충돌하지 않는다.
// 접속자 상태(Awareness)의 drawing: 지금 그리는 중인 도형 → 다른 사람 화면에 흐리게 보임
// 좌표는 모두 "그림 좌표"(확대·이동과 무관). 화면 좌표와는 view { x, y, k }로 바꾼다.
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { openDocument, createRole, bindTitle, trackRecent, toast } from './common/shell.js';
import { setupPresence } from './common/presence.js';
import { connect, SAME_ACCOUNT } from './common/sync.js';
import { setupShare } from './common/share.js';
import { setupExportMenu, downloadBlob, fileNameOf } from './common/export.js';
import { setupVersions, replaceText, replaceMap, replaceArray } from './common/versions.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const LOCAL = 'local-edit'; // 내 편집 transaction 표시 (실행 취소 대상)
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const DRAFT_INTERVAL_MS = 50; // 그리는 중인 선을 보내는 간격

const { roomId, access, initialTitle } = await openDocument('DRAW');

// ---------- Yjs ----------
const doc = new Y.Doc();
const shapes = doc.getMap('shapes');
const order = doc.getArray('order');
const awareness = new Awareness(doc);
// SAME_ACCOUNT: 같은 계정의 다른 창에서 한 편집도 이 창에서 되돌릴 수 있다
const undoManager = new Y.UndoManager([shapes, order], { trackedOrigins: new Set([LOCAL, SAME_ACCOUNT]), captureTimeout: 0 });

const newId = () => `${doc.clientID.toString(36)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const edit = (fn) => doc.transact(fn, LOCAL);

/** 지금 그릴 순서대로 도형 id (순서 목록에 없는 도형도 뒤에 붙인다: 동시에 편집한 경우 대비) */
const orderedIds = () => {
  const seen = new Set();
  const ids = [];
  for (const id of order.toArray()) {
    if (shapes.has(id) && !seen.has(id)) { seen.add(id); ids.push(id); }
  }
  for (const id of shapes.keys()) if (!seen.has(id)) ids.push(id);
  return ids;
};

const addShape = (shape) => {
  const id = newId();
  edit(() => {
    shapes.set(id, shape);
    order.push([id]);
  });
  return id;
};

const deleteShapes = (ids) => {
  if (!ids.length) return;
  edit(() => {
    for (const id of ids) shapes.delete(id);
    // 뒤에서부터 지워야 앞 번호가 밀리지 않는다
    const arr = order.toArray();
    for (let i = arr.length - 1; i >= 0; i--) if (ids.includes(arr[i])) order.delete(i, 1);
  });
};

// ---------- 도형 → SVG ----------
const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  return el;
};

const pathOf = (points) => {
  if (!points?.length) return '';
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M${x} ${y}l0.01 0`; // 점 하나도 보이도록
  }
  // 점 사이를 부드럽게 (중점을 잇는 2차 곡선)
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
  }
  const last = points[points.length - 1];
  return `${d}L${last[0]} ${last[1]}`;
};

const TEXT_FONT = '"Noto Sans KR", "Malgun Gothic", sans-serif';

/** 도형의 보이는 SVG 요소 */
const drawShape = (s) => {
  const common = { stroke: s.stroke, 'stroke-width': s.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  switch (s.type) {
    case 'pen':
    case 'line':
      return svgEl('path', { ...common, d: pathOf(s.points), fill: 'none' });
    case 'rect':
      return svgEl('rect', { ...common, x: s.x, y: s.y, width: s.w, height: s.h, rx: 2, fill: s.fill || 'none' });
    case 'ellipse':
      return svgEl('ellipse', { ...common, cx: s.x + s.w / 2, cy: s.y + s.h / 2, rx: s.w / 2, ry: s.h / 2, fill: s.fill || 'none' });
    case 'text': {
      const size = s.size || 20;
      const t = svgEl('text', { x: s.x, y: s.y, fill: s.stroke, 'font-size': size, 'font-family': TEXT_FONT, 'dominant-baseline': 'hanging' });
      String(s.text ?? '').split('\n').forEach((line, i) => {
        const span = svgEl('tspan', { x: s.x, y: s.y + i * size * 1.3 });
        span.textContent = line || ' ';
        t.append(span);
      });
      return t;
    }
    default:
      return svgEl('g');
  }
}

/** 도형 하나의 그룹: 보이는 요소 + (선이 가늘어도 잘 잡히도록) 넓은 투명 영역 */
const buildShapeNode = (id, s) => {
  const g = svgEl('g', { 'data-id': id });
  const visible = drawShape(s);
  g.append(visible);
  if (s.type !== 'text') {
    const hit = visible.cloneNode(true);
    hit.setAttribute('stroke', 'transparent');
    hit.setAttribute('stroke-width', Math.max((s.width || 1) + 8, 12));
    if (s.fill) hit.setAttribute('fill', 'transparent');
    g.append(hit);
  }
  return g;
};

// ---------- 화면 ----------
const wrap = document.getElementById('draw-wrap');
const canvas = document.getElementById('canvas');
const world = document.getElementById('world');
const shapesLayer = document.getElementById('shapes');
const remoteLayer = document.getElementById('remote-drafts');
const draftLayer = document.getElementById('draft');
const selectionLayer = document.getElementById('selection');
const textEditor = document.getElementById('text-editor');
const zoomResetBtn = document.getElementById('zoom-reset');

const view = { x: 40, y: 40, k: 1 };
let presence = null;
const applyView = () => {
  world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
  zoomResetBtn.textContent = `${Math.round(view.k * 100)}%`;
  renderSelection();
  placeTextEditor();
  presence?.renderPointers();
};
const toWorld = (clientX, clientY) => {
  const r = canvas.getBoundingClientRect();
  return { x: (clientX - r.left - view.x) / view.k, y: (clientY - r.top - view.y) / view.k };
};
const toClient = (x, y) => {
  const r = canvas.getBoundingClientRect();
  return { x: r.left + view.x + x * view.k, y: r.top + view.y + y * view.k };
};
const zoomAt = (k, clientX, clientY) => {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
  const r = canvas.getBoundingClientRect();
  const cx = clientX ?? r.left + r.width / 2;
  const cy = clientY ?? r.top + r.height / 2;
  const p = toWorld(cx, cy);
  view.k = next;
  view.x = cx - r.left - p.x * next;
  view.y = cy - r.top - p.y * next;
  applyView();
};

// 그려진 도형 노드 캐시 (같은 내용이면 다시 만들지 않음)
const nodes = new Map(); // id → { g, json }
const render = () => {
  const ids = orderedIds();
  const alive = new Set(ids);
  for (const [id, n] of nodes) {
    if (!alive.has(id)) { n.g.remove(); nodes.delete(id); }
  }
  ids.forEach((id, i) => {
    const s = shapes.get(id);
    const json = JSON.stringify(s);
    let n = nodes.get(id);
    if (!n || n.json !== json) {
      const g = buildShapeNode(id, s);
      if (n) n.g.replaceWith(g);
      n = { g, json };
      nodes.set(id, n);
    }
    if (shapesLayer.children[i] !== n.g) shapesLayer.insertBefore(n.g, shapesLayer.children[i] ?? null);
  });
  for (const id of [...selected]) if (!shapes.has(id)) selected.delete(id);
  renderSelection();
};

// ---------- 선택 ----------
const selected = new Set();
/** 그룹들의 경계 상자 (그림 좌표) */
const bboxOf = (ids) => {
  let box = null;
  for (const id of ids) {
    const g = nodes.get(id)?.g;
    if (!g) continue;
    const b = g.firstChild.getBBox();
    const pad = (shapes.get(id)?.width || 0) / 2;
    const cur = { x1: b.x - pad, y1: b.y - pad, x2: b.x + b.width + pad, y2: b.y + b.height + pad };
    box = box ? {
      x1: Math.min(box.x1, cur.x1), y1: Math.min(box.y1, cur.y1), x2: Math.max(box.x2, cur.x2), y2: Math.max(box.y2, cur.y2),
    } : cur;
  }
  return box;
};
function renderSelection() {
  selectionLayer.replaceChildren();
  if (!selected.size) { updateToolbar(); return; }
  const pad = 4 / view.k;
  for (const id of selected) {
    const box = bboxOf([id]);
    if (!box) continue;
    selectionLayer.append(svgEl('rect', {
      x: box.x1 - pad, y: box.y1 - pad, width: box.x2 - box.x1 + pad * 2, height: box.y2 - box.y1 + pad * 2,
      class: 'sel-box', 'stroke-width': 1.5 / view.k, 'stroke-dasharray': `${5 / view.k} ${4 / view.k}`,
    }));
  }
  updateToolbar();
}
const select = (ids) => {
  selected.clear();
  for (const id of ids) selected.add(id);
  renderSelection();
};

// ---------- 도구·스타일 ----------
const toolbar = document.getElementById('draw-toolbar');
const strokeInput = document.getElementById('stroke-color');
const fillInput = document.getElementById('fill-color');
const fillNoneBtn = document.getElementById('fill-none');
const widthSelect = document.getElementById('stroke-width');
const style = { stroke: strokeInput.value, fill: null, width: Number(widthSelect.value) };
let tool = 'pen';

const setTool = (next) => {
  if (!role.canEdit() && !['select', 'hand'].includes(next)) next = 'hand';
  commitText();
  tool = next;
  if (tool !== 'select') select([]);
  canvas.dataset.tool = tool;
  updateToolbar();
};

function updateToolbar() {
  for (const b of toolbar.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === tool);
  // 도형을 고르면 그 도형의 스타일을 보여준다
  const first = selected.size ? shapes.get([...selected][0]) : null;
  const shown = first ? { stroke: first.stroke, fill: first.fill ?? null, width: first.width } : style;
  strokeInput.value = shown.stroke;
  if (shown.fill) fillInput.value = shown.fill;
  fillNoneBtn.classList.toggle('on', !shown.fill);
  fillNoneBtn.textContent = shown.fill ? '채우기 있음' : '채우기 없음';
  if (shown.width) widthSelect.value = String(shown.width);
  document.getElementById('delete').disabled = !selected.size || !role.canEdit();
  document.getElementById('undo').disabled = !role.canEdit() || !undoManager.canUndo();
  document.getElementById('redo').disabled = !role.canEdit() || !undoManager.canRedo();
}

/** 스타일을 바꾸면 고른 도형에도 적용 */
const applyStyle = (patch) => {
  Object.assign(style, patch);
  if (!selected.size || !role.canEdit()) { updateToolbar(); return; }
  edit(() => {
    for (const id of selected) {
      const s = shapes.get(id);
      if (!s) continue;
      const next = { ...s, ...patch };
      // 펜·직선·글상자에는 채우기가 없다
      if ('fill' in patch && !['rect', 'ellipse'].includes(s.type)) delete next.fill;
      if ('width' in patch && s.type === 'text') { delete next.width; next.size = 12 + patch.width * 3; }
      shapes.set(id, next);
    }
  });
};
strokeInput.addEventListener('change', () => applyStyle({ stroke: strokeInput.value }));
fillInput.addEventListener('change', () => applyStyle({ fill: fillInput.value }));
fillNoneBtn.addEventListener('click', () => {
  const first = selected.size ? shapes.get([...selected][0]) : null;
  const hasFill = first ? !!first.fill : !!style.fill;
  applyStyle({ fill: hasFill ? null : fillInput.value });
});
widthSelect.addEventListener('change', () => applyStyle({ width: Number(widthSelect.value) }));

toolbar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.tool) setTool(b.dataset.tool);
  else if (b.id === 'delete') deleteSelected();
  else if (b.id === 'undo') undo();
  else if (b.id === 'redo') redo();
  else if (b.id === 'zoom-in') zoomAt(view.k * 1.25);
  else if (b.id === 'zoom-out') zoomAt(view.k / 1.25);
  else if (b.id === 'zoom-reset') zoomAt(1);
  else if (b.id === 'zoom-fit') fitView();
});

const undo = () => { if (role.canEdit()) { commitText(); undoManager.undo(); } };
const redo = () => { if (role.canEdit()) undoManager.redo(); };
const deleteSelected = () => {
  if (!role.canEdit()) return;
  deleteShapes([...selected]);
  select([]);
};
undoManager.on('stack-item-added', updateToolbar);
undoManager.on('stack-item-popped', updateToolbar);

const fitView = () => {
  const box = bboxOf(orderedIds());
  if (!box) { view.x = 40; view.y = 40; view.k = 1; applyView(); return; }
  const r = canvas.getBoundingClientRect();
  const pad = 40;
  const k = Math.min(2, Math.max(MIN_ZOOM,
    Math.min((r.width - pad * 2) / Math.max(1, box.x2 - box.x1), (r.height - pad * 2) / Math.max(1, box.y2 - box.y1))));
  view.k = k;
  view.x = (r.width - (box.x2 - box.x1) * k) / 2 - box.x1 * k;
  view.y = (r.height - (box.y2 - box.y1) * k) / 2 - box.y1 * k;
  applyView();
};

// ---------- 그리는 중 (내 화면 + 다른 사람에게 Awareness로) ----------
let draftTimer = null;
const showDraft = (shape) => {
  draftLayer.replaceChildren(...(shape ? [drawShape(shape)] : []));
  if (draftTimer) return;
  draftTimer = setTimeout(() => {
    draftTimer = null;
    awareness.setLocalStateField('drawing', currentDraft);
  }, DRAFT_INTERVAL_MS);
};
let currentDraft = null;
const setDraft = (shape) => {
  currentDraft = shape;
  showDraft(shape);
};
const clearDraft = () => {
  currentDraft = null;
  draftLayer.replaceChildren();
  clearTimeout(draftTimer);
  draftTimer = null;
  awareness.setLocalStateField('drawing', null);
};

const renderRemoteDrafts = () => {
  const els = [];
  for (const [id, state] of awareness.getStates()) {
    if (id === doc.clientID || !state.drawing) continue;
    const el = drawShape(state.drawing);
    el.setAttribute('opacity', '0.55');
    els.push(el);
  }
  remoteLayer.replaceChildren(...els);
};
awareness.on('change', renderRemoteDrafts);

/** 펜 선의 점 줄이기 (Ramer–Douglas–Peucker) */
const simplify = (pts, tol) => {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let max = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
};
const round = (n) => Math.round(n * 10) / 10;

// ---------- 마우스·펜 입력 ----------
let spaceDown = false;
let gesture = null; // 지금 하고 있는 동작
const shapeIdAt = (clientX, clientY) => {
  const el = document.elementFromPoint(clientX, clientY);
  return el && shapesLayer.contains(el) ? el.closest('[data-id]')?.dataset.id : null;
};

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.button !== 1) return;
  if (!textEditor.hidden) { commitText(); if (tool === 'text') return; }
  canvas.setPointerCapture(e.pointerId);
  const p = toWorld(e.clientX, e.clientY);

  // 화면 이동: 손 도구, 스페이스+드래그, 가운데 버튼
  if (tool === 'hand' || spaceDown || e.button === 1) {
    gesture = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    canvas.classList.add('panning');
    return;
  }

  if (tool === 'select') {
    const id = shapeIdAt(e.clientX, e.clientY);
    if (!id) { select([]); gesture = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y }; return; }
    if (e.shiftKey) {
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      renderSelection();
    } else if (!selected.has(id)) {
      select([id]);
    }
    if (role.canEdit() && selected.size) gesture = { kind: 'move', start: p, dx: 0, dy: 0, ids: [...selected] };
    return;
  }
  if (!role.canEdit()) return;

  if (tool === 'eraser') {
    undoManager.stopCapturing();
    gesture = { kind: 'erase', erased: new Set() };
    eraseAt(e.clientX, e.clientY);
    return;
  }
  if (tool === 'text') {
    e.preventDefault();
    const id = shapeIdAt(e.clientX, e.clientY);
    if (id && shapes.get(id)?.type === 'text') openTextEditor(id); // 있는 글상자를 누르면 고치기
    else openTextEditor(null, p);
    return;
  }
  const base = { stroke: style.stroke, width: style.width };
  if (tool === 'pen') {
    gesture = { kind: 'draw', shape: { type: 'pen', ...base, points: [[round(p.x), round(p.y)]] } };
  } else if (tool === 'line') {
    gesture = { kind: 'draw', start: p, shape: { type: 'line', ...base, points: [[p.x, p.y], [p.x, p.y]] } };
  } else if (tool === 'rect' || tool === 'ellipse') {
    gesture = { kind: 'draw', start: p, shape: { type: tool, ...base, fill: style.fill, x: p.x, y: p.y, w: 0, h: 0 } };
  }
  if (gesture) setDraft(gesture.shape);
});

canvas.addEventListener('pointermove', (e) => {
  if (!gesture) return;
  const p = toWorld(e.clientX, e.clientY);
  if (gesture.kind === 'pan') {
    view.x = gesture.vx + e.clientX - gesture.sx;
    view.y = gesture.vy + e.clientY - gesture.sy;
    applyView();
  } else if (gesture.kind === 'move') {
    gesture.dx = p.x - gesture.start.x;
    gesture.dy = p.y - gesture.start.y;
    // 옮기는 동안은 내 화면에서만 움직이고, 놓을 때 한 번에 저장한다
    for (const id of gesture.ids) nodes.get(id)?.g.setAttribute('transform', `translate(${gesture.dx} ${gesture.dy})`);
    selectionLayer.setAttribute('transform', `translate(${gesture.dx} ${gesture.dy})`);
  } else if (gesture.kind === 'erase') {
    for (const ev of e.getCoalescedEvents?.() ?? [e]) eraseAt(ev.clientX, ev.clientY);
  } else if (gesture.kind === 'draw') {
    const s = gesture.shape;
    if (s.type === 'pen') {
      for (const ev of e.getCoalescedEvents?.() ?? [e]) {
        const q = toWorld(ev.clientX, ev.clientY);
        s.points.push([round(q.x), round(q.y)]);
      }
    } else if (s.type === 'line') {
      let { x, y } = p;
      if (e.shiftKey) { // 수평·수직·45도로 맞춤
        const dx = x - gesture.start.x;
        const dy = y - gesture.start.y;
        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(dx, dy);
        x = gesture.start.x + Math.cos(a) * len;
        y = gesture.start.y + Math.sin(a) * len;
      }
      s.points = [[gesture.start.x, gesture.start.y], [x, y]];
    } else {
      let w = p.x - gesture.start.x;
      let h = p.y - gesture.start.y;
      if (e.shiftKey) { // 정사각형·정원
        const m = Math.max(Math.abs(w), Math.abs(h));
        w = Math.sign(w || 1) * m;
        h = Math.sign(h || 1) * m;
      }
      s.x = Math.min(gesture.start.x, gesture.start.x + w);
      s.y = Math.min(gesture.start.y, gesture.start.y + h);
      s.w = Math.abs(w);
      s.h = Math.abs(h);
    }
    setDraft(s);
  }
});

const endGesture = () => {
  if (!gesture) return;
  const g = gesture;
  gesture = null;
  canvas.classList.remove('panning');
  if (g.kind === 'move') {
    for (const id of g.ids) nodes.get(id)?.g.removeAttribute('transform');
    selectionLayer.removeAttribute('transform');
    if (Math.abs(g.dx) < 0.5 && Math.abs(g.dy) < 0.5) return;
    const dx = round(g.dx);
    const dy = round(g.dy);
    edit(() => {
      for (const id of g.ids) {
        const s = shapes.get(id);
        if (!s) continue;
        const moved = { ...s };
        if (s.points) moved.points = s.points.map(([x, y]) => [round(x + dx), round(y + dy)]);
        if (s.x !== undefined) { moved.x = round(s.x + dx); moved.y = round(s.y + dy); }
        shapes.set(id, moved);
      }
    });
  } else if (g.kind === 'erase') {
    undoManager.stopCapturing();
  } else if (g.kind === 'draw') {
    const s = g.shape;
    clearDraft();
    if (s.type === 'pen') {
      s.points = simplify(s.points, 0.6 / view.k);
    } else if (s.type === 'line') {
      const [[x1, y1], [x2, y2]] = s.points;
      if (Math.hypot(x2 - x1, y2 - y1) * view.k < 3) return; // 그냥 누른 것
      s.points = s.points.map(([x, y]) => [round(x), round(y)]);
    } else {
      if (s.w * view.k < 3 && s.h * view.k < 3) return;
      Object.assign(s, { x: round(s.x), y: round(s.y), w: round(s.w), h: round(s.h) });
      if (!s.fill) delete s.fill;
    }
    addShape(s);
  }
};
canvas.addEventListener('pointerup', endGesture);
canvas.addEventListener('pointercancel', endGesture);

// 지우개: 지나간 도형을 지운다. 한 번 긋는 동안 지운 것은 실행 취소 한 번에 되살아난다
const eraseAt = (clientX, clientY) => {
  const id = shapeIdAt(clientX, clientY);
  if (!id || gesture?.erased?.has(id)) return;
  gesture?.erased?.add(id);
  undoManager.captureTimeout = 60_000;
  deleteShapes([id]);
  undoManager.captureTimeout = 0;
};

// 더블클릭: 글상자 고치기
canvas.addEventListener('dblclick', (e) => {
  if (!role.canEdit()) return;
  const id = shapeIdAt(e.clientX, e.clientY);
  if (id && shapes.get(id)?.type === 'text') openTextEditor(id);
});

// 휠: 화면 이동, Ctrl(⌘)+휠: 확대·축소
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    zoomAt(view.k * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
  } else {
    view.x -= e.deltaX;
    view.y -= e.deltaY;
    applyView();
  }
}, { passive: false });

// ---------- 글상자 ----------
let textEdit = null; // { id | null, x, y, size, stroke }
function placeTextEditor() {
  if (!textEdit) return;
  const at = toClient(textEdit.x, textEdit.y);
  const r = wrap.getBoundingClientRect();
  textEditor.style.left = `${at.x - r.left}px`;
  textEditor.style.top = `${at.y - r.top}px`;
  textEditor.style.fontSize = `${textEdit.size * view.k}px`;
  textEditor.style.color = textEdit.stroke;
  // 내용에 맞춰 크기 조절
  textEditor.style.height = 'auto';
  textEditor.style.width = 'auto';
  textEditor.style.height = `${textEditor.scrollHeight}px`;
  textEditor.style.width = `${Math.max(40, textEditor.scrollWidth + 4)}px`;
}
const openTextEditor = (id, p) => {
  const s = id ? shapes.get(id) : null;
  textEdit = s
    ? { id, x: s.x, y: s.y, size: s.size || 20, stroke: s.stroke }
    : { id: null, x: p.x, y: p.y, size: 12 + style.width * 3, stroke: style.stroke };
  textEditor.value = s?.text ?? '';
  textEditor.hidden = false;
  nodes.get(id)?.g.setAttribute('visibility', 'hidden');
  placeTextEditor();
  // pointerdown 직후 포커스가 캔버스로 돌아가지 않도록 한 박자 늦게
  setTimeout(() => { textEditor.focus(); textEditor.select(); }, 0);
};
function commitText() {
  if (!textEdit) return;
  const { id, x, y, size, stroke } = textEdit;
  textEdit = null;
  const text = textEditor.value.replace(/\s+$/, '');
  textEditor.hidden = true;
  if (id) nodes.get(id)?.g.removeAttribute('visibility');
  if (!role.canEdit()) return;
  if (id) {
    const s = shapes.get(id);
    if (!s) return;
    if (!text) deleteShapes([id]);
    else if (text !== s.text) edit(() => shapes.set(id, { ...s, text }));
  } else if (text) {
    addShape({ type: 'text', x: round(x), y: round(y), text, size, stroke });
  }
}
textEditor.addEventListener('input', placeTextEditor);
textEditor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') { textEditor.value = textEdit?.id ? shapes.get(textEdit.id)?.text ?? '' : ''; commitText(); }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commitText(); }
});
textEditor.addEventListener('blur', commitText);

// ---------- 단축키 ----------
const TOOL_KEYS = { v: 'select', h: 'hand', p: 'pen', l: 'line', r: 'rect', o: 'ellipse', t: 'text', e: 'eraser' };
const typing = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
document.addEventListener('keydown', (e) => {
  if (typing(document.activeElement) || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (e.key === ' ') { spaceDown = true; canvas.classList.add('space'); e.preventDefault(); return; }
  if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === 'a' && tool === 'select') { e.preventDefault(); select(orderedIds()); return; }
  if (mod && (k === '=' || k === '+')) { e.preventDefault(); zoomAt(view.k * 1.25); return; }
  if (mod && k === '-') { e.preventDefault(); zoomAt(view.k / 1.25); return; }
  if (mod && k === '0') { e.preventDefault(); zoomAt(1); return; }
  if (mod || e.altKey) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
  if (e.key === 'Escape') { select([]); return; }
  if (TOOL_KEYS[k]) setTool(TOOL_KEYS[k]);
});
document.addEventListener('keyup', (e) => {
  if (e.key === ' ') { spaceDown = false; canvas.classList.remove('space'); }
});
window.addEventListener('blur', () => { spaceDown = false; canvas.classList.remove('space'); });

// ---------- 권한 ----------
const titleInput = document.getElementById('doc-title');
const roleBadge = document.getElementById('role-badge');
const shareBtn = document.getElementById('share');
const applyRole = () => {
  const canEdit = role.canEdit();
  titleInput.readOnly = !canEdit;
  document.body.classList.toggle('read-only', !canEdit);
  roleBadge.hidden = canEdit;
  shareBtn.hidden = role.get() !== 'OWNER';
  for (const el of toolbar.querySelectorAll('[data-edit]')) {
    el.hidden = !canEdit;
  }
  if (!canEdit) {
    commitText();
    clearDraft();
    if (!['select', 'hand'].includes(tool)) setTool('hand');
  }
  updateToolbar();
};
const role = createRole(access.role, applyRole);
applyRole();
setTool(role.canEdit() ? 'pen' : 'hand');
setupShare(roomId, shareBtn, toast);

// ---------- 제목 ----------
const ytitle = bindTitle(doc, titleInput, '제목 없는 그림');

// ---------- 그리기 반영 ----------
shapes.observe(render);
order.observe(render);
applyView();
new ResizeObserver(() => presence?.renderPointers()).observe(canvas);

// ---------- SVG 만들기 (내보내기·버전 미리보기) ----------
/** 도형 목록으로 독립된 SVG 문서를 만든다. 크기는 그림에 맞춤 */
const buildSvg = (list, { background = '#ffffff' } = {}) => {
  // 경계 상자는 화면 밖 임시 SVG에 그려서 잰다
  const probe = svgEl('svg', { width: 0, height: 0, style: 'position:absolute;left:-9999px;top:0' });
  const g = svgEl('g');
  probe.append(g);
  document.body.append(probe);
  let box = null;
  for (const s of list) {
    const el = drawShape(s);
    g.append(el);
    const b = el.getBBox();
    const pad = (s.width || 0) / 2;
    const cur = [b.x - pad, b.y - pad, b.x + b.width + pad, b.y + b.height + pad];
    box = box ? [Math.min(box[0], cur[0]), Math.min(box[1], cur[1]), Math.max(box[2], cur[2]), Math.max(box[3], cur[3])] : cur;
  }
  probe.remove();
  const margin = 20;
  const [x1, y1, x2, y2] = box ?? [0, 0, 400, 300];
  const w = Math.ceil(x2 - x1 + margin * 2);
  const h = Math.ceil(y2 - y1 + margin * 2);
  const svg = svgEl('svg', { xmlns: SVG_NS, width: w, height: h, viewBox: `${x1 - margin} ${y1 - margin} ${w} ${h}` });
  if (background) svg.append(svgEl('rect', { x: x1 - margin, y: y1 - margin, width: w, height: h, fill: background }));
  for (const s of list) svg.append(drawShape(s));
  return { svg, width: w, height: h };
};
const shapeList = (ymap, yarr) => {
  const seen = new Set();
  const list = [];
  for (const id of yarr.toArray()) if (ymap.has(id) && !seen.has(id)) { seen.add(id); list.push(ymap.get(id)); }
  for (const [id, s] of ymap.entries()) if (!seen.has(id)) list.push(s);
  return list;
};

// ---------- 버전 기록 ----------
setupVersions({
  roomId,
  doc,
  canEdit: () => role.canEdit(),
  toast,
  authorName: () => awareness.getLocalState()?.user?.name,
  renderPreview: (vdoc, container) => {
    const title = document.createElement('h1');
    title.className = 'version-doc-title';
    title.textContent = vdoc.getText('title').toString().trim() || '제목 없는 그림';
    const list = shapeList(vdoc.getMap('shapes'), vdoc.getArray('order'));
    const { svg } = buildSvg(list);
    svg.classList.add('version-draw');
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    container.append(title, svg);
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = '빈 그림입니다.';
      container.append(empty);
    }
  },
  restore: (vdoc) => {
    replaceMap(shapes, vdoc.getMap('shapes'));
    replaceArray(order, vdoc.getArray('order'));
    replaceText(doc.getText('title'), vdoc.getText('title'));
  },
});

// ---------- 내보내기 ----------
const exportTitle = () => ytitle.toString().trim() || '제목 없는 그림';
const svgText = (svg) => `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}`;
setupExportMenu([
  {
    label: 'PNG 이미지',
    hint: '흰 배경, 2배 해상도',
    run: async () => {
      const { svg, width, height } = buildSvg(shapeList(shapes, order));
      const img = new Image();
      const url = URL.createObjectURL(new Blob([svgText(svg)], { type: 'image/svg+xml' }));
      try {
        await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
        const scale = 2;
        const c = Object.assign(document.createElement('canvas'), { width: width * scale, height: height * scale });
        const ctx = c.getContext('2d');
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);
        const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
        downloadBlob(blob, fileNameOf(exportTitle(), 'png'));
      } finally {
        URL.revokeObjectURL(url);
      }
    },
  },
  {
    label: 'SVG',
    hint: '확대해도 깨지지 않는 벡터 그림',
    run: async () => {
      const { svg } = buildSvg(shapeList(shapes, order), { background: null });
      downloadBlob(new Blob([svgText(svg)], { type: 'image/svg+xml' }), fileNameOf(exportTitle(), 'svg'));
    },
  },
], toast);

titleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    titleInput.blur();
  }
});

// ---------- 최근 문서 기록 ----------
const touchRecent = trackRecent(roomId, () => ytitle.toString().trim());
ytitle.observe(touchRecent);
shapes.observe(touchRecent);

// ---------- 접속자 (포인터는 그림 좌표로 공유: 확대·이동이 달라도 같은 자리에 보임) ----------
presence = await setupPresence({ doc, awareness, origin: () => canvas, toast, toDoc: toWorld, toClient });

// ---------- 서버 연결 ----------
let firstSync = true;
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
    // 처음 열 때 그림 전체가 보이도록
    if (firstSync) {
      firstSync = false;
      if (shapes.size) fitView();
    }
    undoManager.clear();
    updateToolbar();
  },
});

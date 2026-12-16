// 그림판 편집 화면: SVG + Yjs
//
// Yjs 데이터
// - shapes (Y.Map): 도형 id → { type, x, y, w, h, points, stroke, width, fill, text, size }
//   type: pen(자유 곡선, points) | line(points 두 개) | rect | ellipse (x, y, w, h) | text (x, y, text, size)
//         | image (x, y, w, h, src: 서버에 올린 이미지 주소 /api/images/{id})
// - order  (Y.Array): 도형 id 순서 (뒤에 있을수록 위에 그림)
// - title  (Y.Text): 제목
// - layers (Y.Map): 레이어 id → { name, hidden, locked }
// - layerOrder (Y.Array): 레이어 id 순서 (아래 → 위)
//   도형의 layer: 속한 레이어 id. 없으면(레이어 이전에 그린 그림) 기본 레이어, 지워진 레이어면 맨 아래 레이어로 본다.
//   레이어를 한 번도 만들지 않은 그림은 layers가 비어 있고, 'base'("레이어 1") 하나가 있는 것으로 본다.
//   그리는 순서 = 레이어 순서, 같은 레이어 안에서는 order 순서.
// 도형 하나를 통째로 저장하므로 서로 다른 도형을 동시에 고쳐도 충돌하지 않는다.
// 접속자 상태(Awareness)의 drawing: 지금 그리는 중인 도형 → 다른 사람 화면에 흐리게 보임
// 좌표는 모두 "그림 좌표"(확대·이동과 무관). 화면 좌표와는 view { x, y, k }로 바꾼다.
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { openDocument, createRole, bindTitle, trackRecent, toast } from './common/shell.js';
import { setupHistory } from './common/history.js';
import { setupSearchText } from './common/search-text.js';
import { setupPresence, guardAwareness } from './common/presence.js';
import { connect, SAME_ACCOUNT } from './common/sync.js';
import { setupShare } from './common/share.js';
import { setupExportMenu, downloadBlob, fileNameOf } from './common/export.js';
import { setupVersions, replaceText, replaceMap, replaceArray } from './common/versions.js';
import { setupDrawGuide } from './draw/guide.js';
import { copyImageToDoc } from './common/image-copy.js';
import * as K from './draw/shapes.js';
import { svgEl, round, simplify, strokePad, ATTACHABLE, BOXY } from './draw/shapes.js';
import { BASE_LAYER, layerIdsOf, layerInfoOf, layerOfShape, sortByLayer, idsInOrder } from './draw/layer-model.js';
import { buildSvgOf, shapeList, inlineImages, svgText } from './draw/export.js';
import { setupLayersPanel } from './draw/layers-panel.js';
import { setupImageInsert } from './draw/images.js';
import { cleanShape, safeShapeMap } from './draw/validate.js';

const LOCAL = 'local-edit'; // 내 편집 transaction 표시 (실행 취소 대상)
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const DRAFT_INTERVAL_MS = 50; // 그리는 중인 선을 보내는 간격

const { roomId, access, initialTitle } = await openDocument('DRAW');

// ---------- Yjs ----------
const doc = new Y.Doc();
const yShapes = doc.getMap('shapes');
const shapes = safeShapeMap(yShapes); // 읽을 때 도형 형식 검사 (draw/validate.js)
const order = doc.getArray('order');
const layers = doc.getMap('layers');
const layerOrder = doc.getArray('layerOrder');
const awareness = new Awareness(doc);
guardAwareness(awareness); // 다른 사람의 이름·색 검사 (다른 화면 코드보다 먼저)
// SAME_ACCOUNT: 같은 계정의 다른 창에서 한 편집도 이 창에서 되돌릴 수 있다
const undoManager = new Y.UndoManager([yShapes, order, layers, layerOrder], { trackedOrigins: new Set([LOCAL, SAME_ACCOUNT]), captureTimeout: 0 });

const newId = () => `${doc.clientID.toString(36)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
// 권한이 없으면 쓰지 않는다 (그리는 도중·이미지를 올리는 도중에 보기 전용이 된 경우: 서버가 버려 화면만 어긋남)
const edit = (fn) => { if (role.canEdit()) doc.transact(fn, LOCAL); };

const layerIds = () => layerIdsOf(layers, layerOrder);
const layerInfo = (id) => layerInfoOf(layers, id);
const layerOf = (s) => layerOfShape(s, layerIds());
let activeLayer = BASE_LAYER; // 새로 그리는 도형이 들어갈 레이어 (내 화면에서만)
let layerPanel = null; // 레이어 창 (draw/layers-panel.js, 아래에서 만든다)
const renderLayerPanel = () => layerPanel?.render();
/** 지금 그릴 순서대로 도형 id (숨긴 레이어 포함) */
const orderedIds = () => sortByLayer(idsInOrder(shapes, order), (id) => shapes.get(id), layerIds());
const isHiddenShape = (id) => !!layerInfo(layerOf(shapes.get(id))).hidden;
/** 누르기·고르기·지우기로 잡을 수 있는 도형 (숨기거나 잠근 레이어는 안 됨) */
const pickable = (id) => {
  const s = shapes.get(id);
  if (!s) return false;
  const info = layerInfo(layerOf(s));
  return !info.hidden && !info.locked;
};
const pickableIds = () => orderedIds().filter(pickable);

const addShape = (shape) => {
  const id = newId();
  edit(() => {
    shapes.set(id, { ...shape, layer: activeLayer });
    order.push([id]);
  });
  return id;
};

const deleteShapes = (ids) => {
  if (!ids.length) return;
  edit(() => {
    // 지울 도형에 붙은 화살표는 지금 자리에 끝을 고정한다 (화살표는 남김)
    const gone = new Set(ids);
    for (const [aid, a] of shapes.entries()) {
      if (a.type !== 'arrow' || gone.has(aid) || !(gone.has(a.from) || gone.has(a.to))) continue;
      const ends = arrowEnds(a, shapeLookup).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
      const next = { ...a, points: ends };
      if (gone.has(a.from)) delete next.from;
      if (gone.has(a.to)) delete next.to;
      shapes.set(aid, next);
    }
    for (const id of ids) shapes.delete(id);
    // 뒤에서부터 지워야 앞 번호가 밀리지 않는다
    const arr = order.toArray();
    for (let i = arr.length - 1; i >= 0; i--) if (ids.includes(arr[i])) order.delete(i, 1);
  });
};

// ---------- 도형 → SVG (draw/shapes.js) ----------
// 글상자 크기는 화면에 그려진 요소로 재므로, 지금 화면의 요소를 찾는 elOf를 넘긴다
const elOf = (id) => (id ? nodes.get(id)?.g.firstChild : null);
const shapeLookup = (id) => shapes.get(id);
const boundsOf = (s, id) => K.boundsOf(s, elOf(id));
const arrowEnds = (s, lookup) => K.arrowEnds(s, lookup, elOf);
const drawShape = (s, lookup = shapeLookup) => K.drawShape(s, lookup, elOf);
const buildShapeNode = (id, s, lookup = shapeLookup) => K.buildShapeNode(id, s, lookup, elOf);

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
  const ids = orderedIds().filter((id) => !isHiddenShape(id)); // 숨긴 레이어는 그리지 않는다
  const alive = new Set(ids);
  for (const [id, n] of nodes) {
    if (!alive.has(id)) { n.g.remove(); nodes.delete(id); }
  }
  ids.forEach((id, i) => {
    const s = shapes.get(id);
    // 화살표는 붙은 도형이 바뀌어도 다시 그린다
    const json = s.type === 'arrow'
      ? JSON.stringify([s, s.from && shapes.get(s.from), s.to && shapes.get(s.to)])
      : JSON.stringify(s);
    let n = nodes.get(id);
    if (!n || n.json !== json) {
      const g = buildShapeNode(id, s);
      if (n) n.g.replaceWith(g);
      n = { g, json };
      nodes.set(id, n);
    }
    if (shapesLayer.children[i] !== n.g) shapesLayer.insertBefore(n.g, shapesLayer.children[i] ?? null);
  });
  // 지워졌거나 숨기거나 잠근 레이어의 도형은 선택에서 뺀다
  for (const id of [...selected]) if (!pickable(id)) selected.delete(id);
  renderSelection();
  renderLayerPanel();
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
    const pad = strokePad(shapes.get(id));
    const cur = { x1: b.x - pad, y1: b.y - pad, x2: b.x + b.width + pad, y2: b.y + b.height + pad };
    box = box ? {
      x1: Math.min(box.x1, cur.x1), y1: Math.min(box.y1, cur.y1), x2: Math.max(box.x2, cur.x2), y2: Math.max(box.y2, cur.y2),
    } : cur;
  }
  return box;
};
/** 선택한 것 하나가 화살표면 그 id */
const singleArrow = () => {
  if (selected.size !== 1) return null;
  const [id] = selected;
  return shapes.get(id)?.type === 'arrow' ? id : null;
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
  if (role.canEdit() && tool === 'select') {
    const r = 5 / view.k;
    const arrowId = singleArrow();
    if (arrowId) {
      // 화살표 하나: 양 끝 손잡이 (끌어서 다른 도형에 다시 붙이기)
      arrowEnds(shapes.get(arrowId), shapeLookup).forEach(([x, y], i) => {
        selectionLayer.append(svgEl('circle', {
          cx: x, cy: y, r: r * 1.2, class: 'handle round', 'data-handle': `end${i}`, 'stroke-width': 1.5 / view.k,
        }));
      });
    } else {
      // 크기 조절: 고른 것 전체를 감싸는 상자의 네 모서리
      const box = bboxOf(selected);
      if (box) {
        const corners = { nw: [box.x1, box.y1], ne: [box.x2, box.y1], sw: [box.x1, box.y2], se: [box.x2, box.y2] };
        for (const [name, [x, y]] of Object.entries(corners)) {
          selectionLayer.append(svgEl('rect', {
            x: x - r, y: y - r, width: r * 2, height: r * 2, class: `handle ${name}`, 'data-handle': name, 'stroke-width': 1.5 / view.k,
          }));
        }
      }
    }
  }
  updateToolbar();
}

// ---------- 크기 조절·화살표 끝 옮기기 (끄는 동안 내 화면에서만 다시 그림, 놓을 때 저장) ----------
/** 도형을 (ax, ay) 기준으로 sx, sy배 늘인다. 선 굵기는 그대로, 글상자는 글자 크기를 바꾼다 */
const scaleShape = (s, ax, ay, sx, sy) => {
  const m = { ...s };
  const fx = (x) => round(ax + (x - ax) * sx);
  const fy = (y) => round(ay + (y - ay) * sy);
  if (s.points) m.points = s.points.map(([x, y, ...rest]) => [fx(x), fy(y), ...rest]);
  if (BOXY.has(s.type)) {
    const x1 = fx(s.x);
    const x2 = fx(s.x + s.w);
    const y1 = fy(s.y);
    const y2 = fy(s.y + s.h);
    Object.assign(m, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: round(Math.abs(x2 - x1)), h: round(Math.abs(y2 - y1)) });
  } else if (s.type === 'text') {
    const k = Math.max(0.1, Math.min(Math.abs(sx), Math.abs(sy)));
    m.size = Math.max(6, Math.round((s.size || 20) * k * 10) / 10);
    // 뒤집혀도 글자는 왼쪽 위 기준
    const b = boundsOf(s, null);
    m.x = Math.min(fx(s.x), fx(s.x + b.w));
    m.y = Math.min(fy(s.y), fy(s.y + b.h));
  }
  return m;
};

/** over(id → 바뀐 도형)대로 그 도형들과 거기 붙은 화살표를 내 화면에서만 다시 그린다 */
const previewShapes = (over) => {
  const lookup = (id) => over.get(id) ?? shapes.get(id);
  for (const [id, s] of shapes.entries()) {
    const touched = over.has(id) || (s.type === 'arrow' && (over.has(s.from) || over.has(s.to)));
    const n = nodes.get(id);
    if (!touched || !n) continue;
    const fresh = buildShapeNode(id, lookup(id), lookup);
    n.g.replaceWith(fresh);
    n.g = fresh;
    n.json = ''; // 다음 render()에서 저장된 내용으로 다시 그림
  }
};
const select = (ids) => {
  selected.clear();
  for (const id of ids) selected.add(id);
  // 고른 도형이 모두 한 레이어에 있으면 그 레이어를 지금 레이어로
  const ls = new Set([...selected].map((id) => layerOf(shapes.get(id))));
  if (ls.size === 1) [activeLayer] = ls;
  renderSelection();
  renderLayerPanel();
};

// ---------- 도구·스타일 ----------
const toolbar = document.getElementById('draw-toolbar');
const strokeInput = document.getElementById('stroke-color');
const fillInput = document.getElementById('fill-color');
const fillNoneBtn = document.getElementById('fill-none');
const widthSelect = document.getElementById('stroke-width');
const headSelect = document.getElementById('arrow-head');
const style = { stroke: strokeInput.value, fill: null, width: Number(widthSelect.value), head: 'end' };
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
  const shown = first ? { stroke: first.stroke, fill: first.fill ?? null, width: first.width, head: first.head } : style;
  if (first?.type === 'arrow' || !first) headSelect.value = shown.head ?? 'end';
  // 화살촉은 화살표 도구이거나 화살표를 골랐을 때만
  headSelect.hidden = !role.canEdit()
    || !(tool === 'arrow' || [...selected].some((id) => shapes.get(id)?.type === 'arrow'));
  strokeInput.value = shown.stroke;
  if (shown.fill) fillInput.value = shown.fill;
  fillNoneBtn.classList.toggle('on', !shown.fill);
  fillNoneBtn.textContent = shown.fill ? '채우기 있음' : '채우기 없음';
  if (shown.width) widthSelect.value = String(shown.width);
  document.getElementById('delete').disabled = !selected.size || !role.canEdit();
  document.getElementById('to-front').disabled = !selected.size || !role.canEdit();
  document.getElementById('to-back').disabled = !selected.size || !role.canEdit();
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
      if (!s || s.type === 'image') continue; // 이미지에는 색·굵기가 없다
      const next = { ...s, ...patch };
      // 펜·직선·글상자에는 채우기가 없다
      if ('fill' in patch && !['rect', 'ellipse'].includes(s.type)) delete next.fill;
      if ('width' in patch && s.type === 'text') { delete next.width; next.size = 12 + patch.width * 3; }
      if ('head' in patch && s.type !== 'arrow') delete next.head;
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
headSelect.addEventListener('change', () => applyStyle({ head: headSelect.value }));

toolbar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.tool) setTool(b.dataset.tool);
  else if (b.id === 'delete') deleteSelected();
  else if (b.id === 'to-front') reorderSelected('front');
  else if (b.id === 'to-back') reorderSelected('back');
  else if (b.id === 'undo') undo();
  else if (b.id === 'redo') redo();
});
// 확대·축소 버튼은 캔버스 오른쪽 아래에 떠 있다
document.getElementById('draw-zoom').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'zoom-in') zoomAt(view.k * 1.25);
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
// ---------- 겹치는 순서 ----------
/** 고른 도형의 겹치는 순서를 바꾼다. where: 'front' 맨 앞 | 'back' 맨 뒤 | 'forward' 한 칸 앞 | 'backward' 한 칸 뒤 */
const reorderSelected = (where) => {
  if (!role.canEdit() || !selected.size) return;
  const ids = orderedIds();
  let next;
  if (where === 'front') next = [...ids.filter((id) => !selected.has(id)), ...ids.filter((id) => selected.has(id))];
  else if (where === 'back') next = [...ids.filter((id) => selected.has(id)), ...ids.filter((id) => !selected.has(id))];
  else {
    // 고른 도형을 옆의 고르지 않은 도형 하나와 자리 바꾸기 (앞으로면 뒤쪽부터 처리해서 서로 밀지 않게)
    next = [...ids];
    const fwd = where === 'forward';
    for (let n = 0; n < next.length; n++) {
      const i = fwd ? next.length - 1 - n : n;
      const j = fwd ? i + 1 : i - 1;
      if (selected.has(next[i]) && j >= 0 && j < next.length && !selected.has(next[j])) [next[i], next[j]] = [next[j], next[i]];
    }
  }
  if (next.every((id, i) => id === ids[i]) && order.length === ids.length) return;
  edit(() => {
    order.delete(0, order.length);
    order.insert(0, next);
  });
};

undoManager.on('stack-item-added', updateToolbar);
undoManager.on('stack-item-popped', updateToolbar);

const fitView = () => {
  const box = bboxOf(orderedIds().filter((id) => !isHiddenShape(id)));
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
    if (id === doc.clientID) continue;
    const s = cleanShape(state.drawing); // 보기 권한만 있어도 보낼 수 있으므로 검사
    if (!s) continue;
    const el = drawShape(s);
    el.setAttribute('opacity', '0.55');
    els.push(el);
  }
  remoteLayer.replaceChildren(...els);
};
awareness.on('change', renderRemoteDrafts);

/** 끄는 동안 사이사이 이벤트까지 (지원하지 않거나 비어 있으면 그 이벤트 하나) */
const coalesced = (e) => { const list = e.getCoalescedEvents?.(); return list?.length ? list : [e]; };
/** 펜 점 하나. pressure면 세기(0~1, 소수 둘째 자리)를 세 번째 값으로 */
const penPoint = (p, e, pressure) => {
  const pt = [round(p.x), round(p.y)];
  if (pressure) pt.push(Math.round(Math.min(1, Math.max(0, e.pressure || 0)) * 100) / 100);
  return pt;
};

// ---------- 마우스·펜 입력 ----------
let spaceDown = false;
let gesture = null; // 지금 하고 있는 동작
const shapeIdAt = (clientX, clientY) => {
  const el = document.elementFromPoint(clientX, clientY);
  const id = el && shapesLayer.contains(el) ? el.closest('[data-id]')?.dataset.id : null;
  return id && pickable(id) ? id : null;
};
/** 화살표를 붙일 수 있는 도형 (화살표끼리는 붙이지 않음) */
const attachableAt = (clientX, clientY) => {
  const id = shapeIdAt(clientX, clientY);
  if (id && ATTACHABLE.has(shapes.get(id)?.type)) return id;
  // 채우기 없는 사각형·원·글상자는 안쪽을 눌러도 붙인다 (위에 있는 것부터)
  const p = toWorld(clientX, clientY);
  const ids = pickableIds();
  for (let i = ids.length - 1; i >= 0; i--) {
    const s = shapes.get(ids[i]);
    if (!['rect', 'ellipse', 'text', 'image'].includes(s.type)) continue;
    const b = boundsOf(s, ids[i]);
    if (!b) continue;
    const inside = s.type === 'ellipse'
      ? ((p.x - b.x - b.w / 2) / (b.w / 2 || 1)) ** 2 + ((p.y - b.y - b.h / 2) / (b.h / 2 || 1)) ** 2 <= 1
      : p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
    if (inside) return ids[i];
  }
  return null;
};
/** 화살표가 붙을 도형 둘레에 점선 표시 */
const attachLayer = svgEl('g', { class: 'attach-targets' });
draftLayer.before(attachLayer);
const showAttachTargets = (ids) => {
  const els = [];
  const pad = 5 / view.k;
  for (const id of ids) {
    const s = id && shapes.get(id);
    const b = s && boundsOf(s, id);
    if (!b) continue;
    const w = (s.width || 0) / 2 + pad;
    els.push(svgEl('rect', {
      x: b.x - w, y: b.y - w, width: b.w + w * 2, height: b.h + w * 2, rx: 4 / view.k,
      class: 'attach-box', 'stroke-width': 2 / view.k, 'stroke-dasharray': `${4 / view.k} ${3 / view.k}`,
    }));
  }
  attachLayer.replaceChildren(...els);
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
    const handle = e.target.closest?.('[data-handle]')?.dataset.handle;
    if (handle && role.canEdit()) {
      if (handle.startsWith('end')) {
        const id = singleArrow();
        gesture = { kind: 'arrow-end', id, end: Number(handle.slice(3)), shape: shapes.get(id) };
      } else {
        const box = bboxOf(selected);
        // 끄는 모서리의 반대쪽 모서리를 고정점으로
        const ax = handle.includes('w') ? box.x2 : box.x1;
        const ay = handle.includes('n') ? box.y2 : box.y1;
        const cx = handle.includes('w') ? box.x1 : box.x2;
        const cy = handle.includes('n') ? box.y1 : box.y2;
        gesture = { kind: 'resize', ids: [...selected], ax, ay, w0: cx - ax, h0: cy - ay, over: new Map() };
      }
      return;
    }
    const id = shapeIdAt(e.clientX, e.clientY);
    if (!id) {
      // 빈 곳을 끌면 범위 선택 (Shift면 지금 선택에 더함)
      const base = e.shiftKey ? [...selected] : [];
      if (!e.shiftKey) select([]);
      const box = svgEl('rect', { class: 'marquee', 'stroke-width': 1 / view.k });
      draftLayer.append(box);
      gesture = { kind: 'marquee', start: p, base, box };
      return;
    }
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
  if (!activeLayerUsable()) return;
  if (tool === 'text') {
    e.preventDefault();
    const id = shapeIdAt(e.clientX, e.clientY);
    if (id && shapes.get(id)?.type === 'text') openTextEditor(id); // 있는 글상자를 누르면 고치기
    else openTextEditor(null, p);
    return;
  }
  const base = { stroke: style.stroke, width: style.width };
  if (tool === 'pen') {
    // 스타일러스면 점마다 누르는 세기를 함께 저장 ([x, y, 세기]). 마우스·손가락은 세기가 없으므로 [x, y]
    const pressure = e.pointerType === 'pen';
    gesture = { kind: 'draw', pressure, shape: { type: 'pen', ...base, points: [penPoint(p, e, pressure)] } };
  } else if (tool === 'line') {
    gesture = { kind: 'draw', start: p, shape: { type: 'line', ...base, points: [[p.x, p.y], [p.x, p.y]] } };
  } else if (tool === 'arrow') {
    // 도형 위에서 시작하면 그 도형에 붙는다
    const from = attachableAt(e.clientX, e.clientY);
    const shape = { type: 'arrow', ...base, head: style.head, points: [[p.x, p.y], [p.x, p.y]] };
    if (from) shape.from = from;
    gesture = { kind: 'draw', start: p, shape };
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
    followArrows(gesture);
  } else if (gesture.kind === 'marquee') {
    const g = gesture;
    const x1 = Math.min(g.start.x, p.x);
    const y1 = Math.min(g.start.y, p.y);
    const x2 = Math.max(g.start.x, p.x);
    const y2 = Math.max(g.start.y, p.y);
    Object.entries({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 }).forEach(([k, v]) => g.box.setAttribute(k, v));
    // 상자에 걸친 도형을 모두 고른다
    const hit = pickableIds().filter((id) => {
      const b = bboxOf([id]);
      return b && b.x2 >= x1 && b.x1 <= x2 && b.y2 >= y1 && b.y1 <= y2;
    });
    select([...new Set([...g.base, ...hit])]);
  } else if (gesture.kind === 'resize') {
    const g = gesture;
    let sx = g.w0 ? (p.x - g.ax) / g.w0 : 1;
    let sy = g.h0 ? (p.y - g.ay) / g.h0 : 1;
    // Shift, 또는 글상자·여러 개를 고른 경우는 비율 유지
    const keepRatio = e.shiftKey || g.ids.length > 1 || g.ids.some((id) => ['text', 'image'].includes(shapes.get(id)?.type));
    if (keepRatio) {
      const k = Math.max(Math.abs(sx), Math.abs(sy));
      sx = Math.sign(sx || 1) * k;
      sy = Math.sign(sy || 1) * k;
    }
    // 너무 작아지지 않게 (0이면 되돌릴 수 없음)
    const minS = 4 / (Math.max(Math.abs(g.w0), Math.abs(g.h0)) * view.k || 1);
    if (Math.abs(sx) < minS) sx = Math.sign(sx || 1) * minS;
    if (Math.abs(sy) < minS) sy = Math.sign(sy || 1) * minS;
    g.over = new Map(g.ids.map((id) => [id, scaleShape(shapes.get(id), g.ax, g.ay, sx, sy)]));
    previewShapes(g.over);
    renderSelection();
  } else if (gesture.kind === 'arrow-end') {
    const g = gesture;
    const s = { ...g.shape, points: g.shape.points.map((q) => [...q]) };
    const key = g.end === 0 ? 'from' : 'to';
    const other = g.end === 0 ? s.to : s.from;
    const target = attachableAt(e.clientX, e.clientY);
    if (target && target !== other) s[key] = target;
    else delete s[key];
    s.points[g.end] = [round(p.x), round(p.y)];
    g.next = s;
    previewShapes(new Map([[g.id, s]]));
    showAttachTargets([s.from, s.to]);
  } else if (gesture.kind === 'erase') {
    for (const ev of coalesced(e)) eraseAt(ev.clientX, ev.clientY);
  } else if (gesture.kind === 'draw') {
    const s = gesture.shape;
    if (s.type === 'pen') {
      for (const ev of coalesced(e)) {
        s.points.push(penPoint(toWorld(ev.clientX, ev.clientY), ev, gesture.pressure));
      }
    } else if (s.type === 'arrow') {
      // 끝이 다른 도형 위에 있으면 그 도형에 붙인다 (표시: 도형 둘레에 점선)
      const to = attachableAt(e.clientX, e.clientY);
      if (to && to !== s.from) s.to = to; else delete s.to;
      let { x, y } = p;
      if (e.shiftKey && !s.to && !s.from) {
        const dx = x - gesture.start.x;
        const dy = y - gesture.start.y;
        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(dx, dy);
        x = gesture.start.x + Math.cos(a) * len;
        y = gesture.start.y + Math.sin(a) * len;
      }
      s.points = [[gesture.start.x, gesture.start.y], [x, y]];
      showAttachTargets([s.from, s.to]);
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
    if (Math.abs(g.dx) < 0.5 && Math.abs(g.dy) < 0.5) { render(); return; }
    const dx = round(g.dx);
    const dy = round(g.dy);
    edit(() => {
      for (const id of g.ids) {
        const s = shapes.get(id);
        if (!s) continue;
        const moved = { ...s };
        if (s.points) moved.points = s.points.map(([x, y, ...rest]) => [round(x + dx), round(y + dy), ...rest]);
        if (s.x !== undefined) { moved.x = round(s.x + dx); moved.y = round(s.y + dy); }
        shapes.set(id, moved);
      }
    });
  } else if (g.kind === 'marquee') {
    g.box.remove();
  } else if (g.kind === 'resize') {
    if (!g.over.size) { render(); return; }
    edit(() => { for (const [id, s] of g.over) if (shapes.has(id)) shapes.set(id, s); });
  } else if (g.kind === 'arrow-end') {
    showAttachTargets([]);
    if (!g.next) { render(); return; }
    edit(() => { if (shapes.has(g.id)) shapes.set(g.id, g.next); });
  } else if (g.kind === 'erase') {
    undoManager.stopCapturing();
  } else if (g.kind === 'draw') {
    const s = g.shape;
    clearDraft();
    if (s.type === 'arrow') showAttachTargets([]);
    if (s.type === 'pen') {
      s.points = simplify(s.points, 0.6 / view.k);
    } else if (s.type === 'arrow') {
      const [[x1, y1], [x2, y2]] = s.points;
      // 그냥 누른 것은 취소 (다른 도형에 붙였으면 짧아도 됨)
      if (!s.to && Math.hypot(x2 - x1, y2 - y1) * view.k < 6) return;
      s.points = s.points.map(([x, y]) => [round(x), round(y)]);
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

/** 도형을 옮기는 동안 거기 붙은 화살표도 내 화면에서 따라 그린다 (저장은 놓을 때) */
const shifted = (s, dx, dy) => {
  const m = { ...s };
  if (s.points) m.points = s.points.map(([x, y, ...rest]) => [x + dx, y + dy, ...rest]);
  if (s.x !== undefined) { m.x = s.x + dx; m.y = s.y + dy; }
  return m;
};
function followArrows(g) {
  const moving = new Set(g.ids);
  const lookup = (id) => {
    const s = shapes.get(id);
    return s && moving.has(id) ? shifted(s, g.dx, g.dy) : s;
  };
  for (const [id, s] of shapes.entries()) {
    if (s.type !== 'arrow' || moving.has(id) || !(moving.has(s.from) || moving.has(s.to))) continue;
    const n = nodes.get(id);
    if (!n) continue;
    const fresh = buildShapeNode(id, s, lookup);
    n.g.replaceWith(fresh);
    n.g = fresh;
    n.json = ''; // 다음 render()에서 저장된 내용으로 다시 그림
  }
}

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
const TOOL_KEYS = { v: 'select', h: 'hand', p: 'pen', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', e: 'eraser' };
const typing = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
document.addEventListener('keydown', (e) => {
  if (typing(document.activeElement) || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (e.key === ' ') { spaceDown = true; canvas.classList.add('space'); e.preventDefault(); return; }
  if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === 'a') { e.preventDefault(); setTool('select'); select(pickableIds()); return; }
  if (mod && k === 'd') { e.preventDefault(); duplicateSelected(); return; }
  // Ctrl+] 한 칸 앞, Ctrl+[ 한 칸 뒤, Shift까지 누르면 맨 앞·맨 뒤 (자판 배치와 무관하게 e.code로)
  if (mod && (e.code === 'BracketRight' || e.code === 'BracketLeft')) {
    e.preventDefault();
    const up = e.code === 'BracketRight';
    reorderSelected(e.shiftKey ? (up ? 'front' : 'back') : (up ? 'forward' : 'backward'));
    return;
  }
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

// ---------- 복사·잘라내기·붙여넣기·복제 ----------
// 시스템 클립보드에 글자로 넣으므로 다른 탭·다른 그림판에도 붙여넣을 수 있다
const CLIP_PREFIX = 'livedoc-draw:';
/** 고른 도형을 복사용으로 꺼낸다. 함께 고르지 않은 도형에 붙은 화살표 끝은 지금 자리에 고정 */
const copyPayload = () => {
  const ids = orderedIds().filter((id) => selected.has(id));
  const picked = new Set(ids);
  return ids.map((id) => {
    const s = { ...shapes.get(id) };
    if (s.type === 'arrow' && ((s.from && !picked.has(s.from)) || (s.to && !picked.has(s.to)))) {
      const ends = arrowEnds(s, shapeLookup).map(([x, y]) => [round(x), round(y)]);
      s.points = ends;
      if (s.from && !picked.has(s.from)) delete s.from;
      if (s.to && !picked.has(s.to)) delete s.to;
    }
    return { id, s };
  });
};
/** 꺼낸 도형들을 새 id로 넣고 고른다. 서로 붙은 화살표는 새 도형끼리 다시 잇는다 */
let pasteCount = 0;
let lastClip = '';
const pasteItems = (items, offset) => {
  if (!role.canEdit() || !items.length || !activeLayerUsable()) return;
  const idMap = new Map(items.map(({ id }) => [id, newId()]));
  const move = (x) => round(x + offset);
  edit(() => {
    for (const { id, s } of items) {
      const clean = cleanShape(s); // 클립보드 내용은 누구나 만들 수 있다 (외부 이미지 주소 등)
      if (!clean) continue;
      const c = { ...clean };
      if (c.points) c.points = c.points.map(([x, y, ...rest]) => [move(x), move(y), ...rest]);
      if (c.x !== undefined) { c.x = move(c.x); c.y = move(c.y); }
      if (c.from) c.from = idMap.get(c.from);
      if (c.to) c.to = idMap.get(c.to);
      c.layer = activeLayer; // 붙여넣은 도형은 지금 레이어로
      shapes.set(idMap.get(id), c);
      order.push([idMap.get(id)]);
    }
  });
  setTool('select');
  select([...idMap.values()]);
};
const duplicateSelected = () => {
  if (selected.size) pasteItems(copyPayload(), 20);
};
document.addEventListener('copy', (e) => {
  if (typing(document.activeElement) || !selected.size) return;
  e.preventDefault();
  lastClip = CLIP_PREFIX + JSON.stringify(copyPayload());
  pasteCount = 0;
  e.clipboardData.setData('text/plain', lastClip);
});
document.addEventListener('cut', (e) => {
  if (typing(document.activeElement) || !selected.size || !role.canEdit()) return;
  e.preventDefault();
  lastClip = CLIP_PREFIX + JSON.stringify(copyPayload());
  pasteCount = 0;
  e.clipboardData.setData('text/plain', lastClip);
  deleteSelected();
});
document.addEventListener('paste', (e) => {
  if (typing(document.activeElement) || !role.canEdit()) return;
  const files = imageFiles(e.clipboardData);
  if (files.length) {
    e.preventDefault();
    insertImages(files, viewCenter());
    return;
  }
  const text = e.clipboardData.getData('text/plain');
  if (!text.startsWith(CLIP_PREFIX)) return;
  e.preventDefault();
  let items;
  try {
    items = JSON.parse(text.slice(CLIP_PREFIX.length));
  } catch {
    return;
  }
  if (!Array.isArray(items)) return;
  // 같은 것을 여러 번 붙이면 조금씩 비켜서
  if (text !== lastClip) { lastClip = text; pasteCount = 0; }
  pasteCount += 1;
  const offset = pasteCount * 20;
  const valid = items.filter((it) => it && typeof it.id === 'string' && it.s && typeof it.s.type === 'string');
  // 다른 문서의 이미지는 이 문서로 복사한 주소로 바꿔서 넣는다 (같은 문서 이미지는 서버가 그대로 돌려줌)
  const srcs = [...new Set(valid.filter((it) => it.s.type === 'image').map((it) => it.s.src))];
  if (!srcs.length) { pasteItems(valid, offset); return; }
  Promise.all(srcs.map(async (src) => [src, await copyImageToDoc(roomId, src)])).then((pairs) => {
    const map = new Map(pairs);
    pasteItems(valid.map((it) => (it.s.type === 'image' ? { ...it, s: { ...it.s, src: map.get(it.s.src) } } : it)), offset);
  });
});

// ---------- 레이어 창 (draw/layers-panel.js) ----------
layerPanel = setupLayersPanel({
  layers, layerOrder, shapes, edit, newId, toast, deleteShapes, selected,
  layerIds, layerInfo, layerOf, orderedIds,
  canEdit: () => role.canEdit(),
  getActive: () => activeLayer,
  setActive: (id) => { activeLayer = id; },
});
const activeLayerUsable = () => layerPanel.activeLayerUsable();

// ---------- 이미지 넣기 (draw/images.js) ----------
const { insertImages, imageFiles, viewCenter } = setupImageInsert({
  roomId, canvas, wrap, toWorld, toast, round, addShape, select, setTool, commitText, activeLayerUsable,
  canEdit: () => role.canEdit(),
  zoom: () => view.k,
});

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
  renderLayerPanel();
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
layers.observe(render);
layerOrder.observe(render);
applyView();
new ResizeObserver(() => presence?.renderPointers()).observe(canvas);

// ---------- SVG 만들기 (draw/export.js) ----------
const buildSvg = (list, opts) => buildSvgOf(list, (s, lookup) => drawShape(s, lookup), { lookup: shapeLookup, ...opts });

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
    const list = shapeList(vdoc);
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
    replaceMap(yShapes, vdoc.getMap('shapes'));
    replaceArray(order, vdoc.getArray('order'));
    replaceMap(layers, vdoc.getMap('layers'));
    replaceArray(layerOrder, vdoc.getArray('layerOrder'));
    replaceText(doc.getText('title'), vdoc.getText('title'));
  },
});

// ---------- 내보내기 ----------
const exportTitle = () => ytitle.toString().trim() || '제목 없는 그림';
setupExportMenu([
  {
    label: 'PNG 이미지',
    hint: '흰 배경, 2배 해상도',
    run: async () => {
      const { svg, width, height } = buildSvg(shapeList(doc));
      await inlineImages(svg);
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
      const { svg } = buildSvg(shapeList(doc), { background: null });
      await inlineImages(svg);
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
const touchRecent = trackRecent(roomId, () => ytitle.toString().trim(), () => role.canEdit());
ytitle.observe(touchRecent);
shapes.observe(touchRecent);

// ---------- 접속자 (포인터는 그림 좌표로 공유: 확대·이동이 달라도 같은 자리에 보임) ----------
presence = await setupPresence({ doc, awareness, origin: () => canvas, toast, toDoc: toWorld, toClient });

// ---------- 사용법 ----------
setupDrawGuide({ button: document.getElementById('guide') });

// ---------- 서버 연결 ----------
let firstSync = true;
// ---------- 편집 기록 · 내용 검색용 본문 ----------
setupHistory({ roomId, toast });
const sendSearchText = setupSearchText({
  roomId,
  doc,
  canEdit: () => role.canEdit(),
  extract: () => {
    // 글상자의 글자와 레이어 이름
    const parts = [...shapes.values()].filter((s) => s.type === 'text').map((s) => s.text);
    if (layers.size) parts.push(...layerIds().map((id) => layerInfo(id).name));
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
    // 처음 열 때 그림 전체가 보이도록
    if (firstSync) {
      firstSync = false;
      if (shapes.size) fitView();
    }
    undoManager.clear();
    updateToolbar();
  },
});

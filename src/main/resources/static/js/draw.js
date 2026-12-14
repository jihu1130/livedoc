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
import { setupPresence } from './common/presence.js';
import { connect, SAME_ACCOUNT } from './common/sync.js';
import { setupShare } from './common/share.js';
import { setupExportMenu, downloadBlob, fileNameOf } from './common/export.js';
import { setupVersions, replaceText, replaceMap, replaceArray } from './common/versions.js';
import { setupDrawGuide } from './draw/guide.js';
import { copyImageToDoc } from './common/image-copy.js';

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
const layers = doc.getMap('layers');
const layerOrder = doc.getArray('layerOrder');
const awareness = new Awareness(doc);
// SAME_ACCOUNT: 같은 계정의 다른 창에서 한 편집도 이 창에서 되돌릴 수 있다
const undoManager = new Y.UndoManager([shapes, order, layers, layerOrder], { trackedOrigins: new Set([LOCAL, SAME_ACCOUNT]), captureTimeout: 0 });

const newId = () => `${doc.clientID.toString(36)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const edit = (fn) => doc.transact(fn, LOCAL);

// ---------- 레이어 (어느 문서에나 쓰도록 Yjs 타입을 받는다: 지금 문서·버전 미리보기) ----------
const BASE_LAYER = 'base';
/** 레이어 id 목록 (아래 → 위). 순서 목록에 없는 레이어는 위에 붙인다. 하나도 없으면 기본 레이어 하나 */
const layerIdsOf = (lmap, larr) => {
  const seen = new Set();
  const ids = [];
  for (const id of larr.toArray()) if (lmap.has(id) && !seen.has(id)) { seen.add(id); ids.push(id); }
  for (const id of lmap.keys()) if (!seen.has(id)) ids.push(id);
  return ids.length ? ids : [BASE_LAYER];
};
const layerInfoOf = (lmap, id) => lmap.get(id) ?? { name: '레이어 1' };
/** 도형이 속한 레이어. layer가 없으면(레이어 이전 그림) 기본 레이어, 그것도 지워졌으면 맨 아래 */
const layerOfShape = (s, lids) => {
  if (s?.layer && lids.includes(s.layer)) return s.layer;
  return lids.includes(BASE_LAYER) ? BASE_LAYER : lids[0];
};
/** 도형 id를 레이어 순서로 (같은 레이어 안에서는 원래 순서 유지) */
const sortByLayer = (ids, get, lids) => {
  const rank = new Map(lids.map((l, i) => [l, i]));
  const r = (id) => rank.get(layerOfShape(get(id), lids));
  return ids.map((id, i) => [id, i]).sort((a, b) => r(a[0]) - r(b[0]) || a[1] - b[1]).map(([id]) => id);
};
/** ymap·yarr 순서대로 도형 id (순서 목록에 없는 도형도 뒤에 붙인다: 동시에 편집한 경우 대비) */
const idsInOrder = (ymap, yarr) => {
  const seen = new Set();
  const ids = [];
  for (const id of yarr.toArray()) if (ymap.has(id) && !seen.has(id)) { seen.add(id); ids.push(id); }
  for (const id of ymap.keys()) if (!seen.has(id)) ids.push(id);
  return ids;
};

const layerIds = () => layerIdsOf(layers, layerOrder);
const layerInfo = (id) => layerInfoOf(layers, id);
const layerOf = (s) => layerOfShape(s, layerIds());
let activeLayer = BASE_LAYER; // 새로 그리는 도형이 들어갈 레이어 (내 화면에서만)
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

// ---------- 필압 ----------
// 점에 세기(세 번째 값)가 있는 펜 선은 굵기가 바뀌므로 하나의 path로 그릴 수 없다.
// pathOf와 같은 곡선을 점 하나당 한 조각으로 나눠 조각마다 굵기를 준다 (둥근 끝이 이음매를 가림).
const hasPressure = (s) => s.type === 'pen' && s.points?.[0]?.length > 2;
/** 세기 0~1 → 선 굵기 배수 (0.5가 원래 굵기) */
const pressureScale = (p) => 0.3 + 1.4 * p;
const MAX_PRESSURE_SCALE = pressureScale(1);
/** 경계 상자에 더할 선 굵기의 절반 (필압 선은 가장 굵을 때 기준) */
const strokePad = (s) => ((s?.width || 0) / 2) * (s && hasPressure(s) ? MAX_PRESSURE_SCALE : 1);
const pressurePen = (s, common) => {
  const g = svgEl('g', { fill: 'none' });
  const pts = s.points;
  const width = (i) => round(Math.max(0.3, s.width * pressureScale(pts[i][2] ?? 0.5)));
  const add = (d, i) => g.append(svgEl('path', { ...common, d, 'stroke-width': width(i) }));
  if (pts.length < 3) {
    add(pathOf(pts), pts.length - 1);
    return g;
  }
  const mid = (i) => [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
  add(`M${pts[0][0]} ${pts[0][1]}L${mid(0).join(' ')}`, 0);
  for (let i = 1; i < pts.length - 1; i++) {
    add(`M${mid(i - 1).join(' ')}Q${pts[i][0]} ${pts[i][1]} ${mid(i).join(' ')}`, i);
  }
  const n = pts.length - 1;
  add(`M${mid(n - 1).join(' ')}L${pts[n][0]} ${pts[n][1]}`, n);
  return g;
};

const TEXT_FONT ='"Noto Sans KR", "Malgun Gothic", sans-serif';

// ---------- 화살표·연결선 ----------
// { type: 'arrow', points: [[x1, y1], [x2, y2]], from, to, head, stroke, width }
// from·to: 붙은 도형 id (없으면 points의 그 끝 좌표를 그대로 씀). 붙은 끝은 그릴 때마다 도형 테두리로 계산하므로
// 도형을 옮기면 따라온다. head: 'end'(기본) | 'both' | 'none'(연결선)
const ATTACHABLE = new Set(['rect', 'ellipse', 'text', 'pen', 'line', 'image']);
const BOXY = new Set(['rect', 'ellipse', 'image']); // x, y, w, h로 그리는 도형

/** 도형의 경계 상자 { x, y, w, h } (그림 좌표). 글상자는 그려진 크기, 없으면 글자 수로 어림 */
const boundsOf = (s, id) => {
  if (BOXY.has(s.type)) return { x: s.x, y: s.y, w: s.w, h: s.h };
  if (s.type === 'text') {
    const el = id && nodes.get(id)?.g.firstChild;
    if (el?.isConnected) {
      const b = el.getBBox();
      if (b.width || b.height) return { x: b.x, y: b.y, w: b.width, h: b.height };
    }
    const lines = String(s.text ?? '').split('\n');
    const size = s.size || 20;
    return { x: s.x, y: s.y, w: Math.max(...lines.map((l) => l.length)) * size * 0.9, h: lines.length * size * 1.3 };
  }
  if (s.points?.length) {
    const xs = s.points.map((p) => p[0]);
    const ys = s.points.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  return null;
};

/** 도형 가운데에서 toward 쪽으로 나간 직선이 도형 테두리와 만나는 점 (gap만큼 바깥) */
const edgePoint = (s, id, toward, gap) => {
  const b = boundsOf(s, id);
  if (!b) return null;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [cx, cy];
  const hw = b.w / 2 + (s.width || 0) / 2;
  const hh = b.h / 2 + (s.width || 0) / 2;
  let t; // 가운데 → 테두리까지 (dx, dy) 배수
  if (s.type === 'ellipse') t = 1 / Math.sqrt((dx / Math.max(hw, 1e-6)) ** 2 + (dy / Math.max(hh, 1e-6)) ** 2);
  else t = Math.min(Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity);
  t = Math.min(t, 1); // 상대 끝이 도형 안이면 그 점까지
  return [cx + dx * t + (dx / len) * gap, cy + dy * t + (dy / len) * gap];
};
const centerOf = (s, id) => {
  const b = boundsOf(s, id);
  return b ? [b.x + b.w / 2, b.y + b.h / 2] : null;
};

/** 화살표의 실제 양 끝 (붙은 도형이 있으면 테두리 위). lookup(id): 도형 찾기 */
const arrowEnds = (s, lookup) => {
  let [a, b] = s.points;
  const from = s.from && s.from !== s.to ? lookup(s.from) : null;
  const to = s.to && s.from !== s.to ? lookup(s.to) : null;
  const gap = 3 + (s.width || 2) / 2;
  const fromC = from && centerOf(from, s.from);
  const toC = to && centerOf(to, s.to);
  // 붙은 끝은 상대 끝(붙었으면 그 도형 가운데) 쪽 테두리로
  if (from) a = edgePoint(from, s.from, toC ?? b, gap) ?? a;
  if (to) b = edgePoint(to, s.to, fromC ?? a, gap) ?? b;
  return [a, b];
};

/** 화살촉 (선 끝 b에서 a 반대쪽을 향하는 삼각형) */
const headPath = (a, b, width) => {
  const size = Math.max(9, width * 3.2);
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const spread = Math.PI / 7;
  const p1 = [b[0] - size * Math.cos(ang - spread), b[1] - size * Math.sin(ang - spread)];
  const p2 = [b[0] - size * Math.cos(ang + spread), b[1] - size * Math.sin(ang + spread)];
  return `M${b[0]} ${b[1]}L${p1[0]} ${p1[1]}L${p2[0]} ${p2[1]}Z`;
};

/** 화살표 선: 화살촉 안쪽까지만 그어 끝이 뭉툭하게 튀어나오지 않게 */
const arrowLine = (a, b, s) => {
  const size = Math.max(9, (s.width || 2) * 3.2) * 0.8;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  const head = s.head ?? 'end';
  const cut = Math.min(size, len / 2);
  const start = head === 'both' ? [a[0] + ux * cut, a[1] + uy * cut] : a;
  const end = head === 'none' ? b : [b[0] - ux * cut, b[1] - uy * cut];
  return `M${start[0]} ${start[1]}L${end[0]} ${end[1]}`;
};

const shapeLookup = (id) => shapes.get(id);

/** 도형의 보이는 SVG 요소. lookup: 화살표가 붙은 도형을 찾는 함수 (내보내기·미리보기는 그 문서의 것) */
const drawShape = (s, lookup = shapeLookup) => {
  const common = { stroke: s.stroke, 'stroke-width': s.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  switch (s.type) {
    case 'arrow': {
      const [a, b] = arrowEnds(s, lookup);
      const g = svgEl('g');
      g.append(svgEl('path', { ...common, d: arrowLine(a, b, s), fill: 'none' }));
      const head = s.head ?? 'end';
      if (head !== 'none') g.append(svgEl('path', { d: headPath(a, b, s.width), fill: s.stroke, stroke: s.stroke, 'stroke-width': 1, 'stroke-linejoin': 'round' }));
      if (head === 'both') g.append(svgEl('path', { d: headPath(b, a, s.width), fill: s.stroke, stroke: s.stroke, 'stroke-width': 1, 'stroke-linejoin': 'round' }));
      return g;
    }
    case 'pen':
      if (hasPressure(s)) return pressurePen(s, common);
      return svgEl('path', { ...common, d: pathOf(s.points), fill: 'none' });
    case 'line':
      return svgEl('path', { ...common, d: pathOf(s.points), fill: 'none' });
    case 'rect':
      return svgEl('rect', { ...common, x: s.x, y: s.y, width: s.w, height: s.h, rx: 2, fill: s.fill || 'none' });
    case 'ellipse':
      return svgEl('ellipse', { ...common, cx: s.x + s.w / 2, cy: s.y + s.h / 2, rx: s.w / 2, ry: s.h / 2, fill: s.fill || 'none' });
    case 'image':
      return svgEl('image', { href: s.src, x: s.x, y: s.y, width: s.w, height: s.h, preserveAspectRatio: 'none' });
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
const buildShapeNode = (id, s, lookup = shapeLookup) => {
  const g = svgEl('g', { 'data-id': id });
  const visible = drawShape(s, lookup);
  g.append(visible);
  if (s.type === 'arrow') {
    const [a, b] = arrowEnds(s, lookup);
    g.append(svgEl('path', {
      d: `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`, stroke: 'transparent', fill: 'none', 'stroke-width': Math.max((s.width || 1) + 8, 12),
    }));
  } else if (hasPressure(s)) {
    // 조각마다 굵기가 달라 복제 대신 곡선 하나로 넓게 잡는다
    g.append(svgEl('path', {
      d: pathOf(s.points), stroke: 'transparent', fill: 'none', 'stroke-linecap': 'round',
      'stroke-width': Math.max(s.width * MAX_PRESSURE_SCALE + 8, 12),
    }));
  } else if (s.type !== 'text' && s.type !== 'image') {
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
      const c = { ...s };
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

// ---------- 레이어 창 ----------
// 숨기기·잠그기·이름·순서는 문서에 저장되어 모두에게 같게 보인다. "지금 레이어"만 창마다 다르다.
/** 지금 레이어에 그릴 수 있는지 (숨기거나 잠갔으면 알려 주고 false) */
function activeLayerUsable() {
  const info = layerInfo(activeLayer);
  if (info.hidden || info.locked) {
    toast(`'${info.name}' 레이어가 ${info.hidden ? '숨겨져' : '잠겨'} 있어 그릴 수 없습니다.`);
    return false;
  }
  return true;
}
/** 레이어를 처음 고칠 때 기본 레이어를 문서에 실제로 만든다 (edit 안에서 부른다) */
const ensureLayers = () => {
  if (layers.size) return;
  layers.set(BASE_LAYER, { name: '레이어 1' });
  layerOrder.push([BASE_LAYER]);
};
const setLayerOrder = (ids) => {
  layerOrder.delete(0, layerOrder.length);
  layerOrder.insert(0, ids);
};
const patchLayer = (id, patch) => edit(() => {
  ensureLayers();
  layers.set(id, { ...layerInfo(id), ...patch });
});
const addLayer = () => {
  const ids = layerIds();
  const used = new Set(ids.map((id) => layerInfo(id).name));
  let n = ids.length + 1;
  while (used.has(`레이어 ${n}`)) n++;
  const id = newId();
  edit(() => {
    ensureLayers();
    layers.set(id, { name: `레이어 ${n}` });
    // 지금 레이어 바로 위에
    const cur = layerIds().filter((l) => l !== id);
    cur.splice(cur.indexOf(activeLayer) + 1, 0, id);
    setLayerOrder(cur);
  });
  activeLayer = id;
  renderLayerPanel();
};
const deleteLayer = (id) => {
  const ids = layerIds();
  if (ids.length <= 1) { toast('마지막 레이어는 지울 수 없습니다.'); return; }
  const inside = orderedIds().filter((sid) => layerOf(shapes.get(sid)) === id);
  const { name } = layerInfo(id);
  if (inside.length && !confirm(`'${name}' 레이어와 그 안의 도형 ${inside.length}개를 지울까요?`)) return;
  edit(() => {
    ensureLayers();
    deleteShapes(inside);
    layers.delete(id);
    setLayerOrder(ids.filter((l) => l !== id));
  });
  if (activeLayer === id) {
    // 지운 레이어 바로 아래 레이어로 (맨 아래였으면 새 맨 아래)
    const rest = ids.filter((l) => l !== id);
    activeLayer = rest[Math.max(0, ids.indexOf(id) - 1)];
  }
  renderLayerPanel();
};
/** 레이어를 한 칸 위(+1)·아래(-1)로 */
const moveLayer = (id, dir) => {
  const ids = layerIds();
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  edit(() => { ensureLayers(); setLayerOrder(ids); });
};
/** 고른 도형을 레이어로 옮긴다 */
const moveSelectionTo = (id) => {
  if (!selected.size) { toast('옮길 도형을 먼저 고르세요.'); return; }
  edit(() => {
    ensureLayers();
    for (const sid of selected) {
      const s = shapes.get(sid);
      if (s) shapes.set(sid, { ...s, layer: id });
    }
  });
  activeLayer = id;
  renderLayerPanel();
};

const ICON_EYE = '<svg viewBox="0 0 16 16"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 16 16"><path d="M2 2l12 12M6.4 3.8A6.6 6.6 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.9 2.4M4.2 5.1A11 11 0 0 0 1.5 8S3.9 12.5 8 12.5a6.4 6.4 0 0 0 3-.8"/></svg>';
const ICON_LOCK = '<svg viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
const ICON_UNLOCK = '<svg viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/></svg>';

let renamingLayer = null; // 이름을 고치는 중인 레이어 id
function renderLayerPanel() {
  const list = document.getElementById('layer-list');
  if (!list) return;
  const ids = layerIds();
  if (!ids.includes(activeLayer)) activeLayer = ids[ids.length - 1];
  const canEdit = role.canEdit();
  const counts = new Map(ids.map((id) => [id, 0]));
  for (const s of shapes.values()) { const l = layerOf(s); counts.set(l, counts.get(l) + 1); }
  const rows = [...ids].reverse().map((id) => {
    const info = layerInfo(id);
    const li = document.createElement('li');
    li.dataset.layer = id;
    li.className = [id === activeLayer && 'on', info.hidden && 'hidden-layer'].filter(Boolean).join(' ');
    li.innerHTML = `
      <button type="button" class="layer-eye" data-act="hide" title="${info.hidden ? '보이기' : '숨기기'}" aria-pressed="${!!info.hidden}">${info.hidden ? ICON_EYE_OFF : ICON_EYE}</button>
      <button type="button" class="layer-lock" data-act="lock" title="${info.locked ? '잠금 풀기' : '잠그기'}" aria-pressed="${!!info.locked}">${info.locked ? ICON_LOCK : ICON_UNLOCK}</button>
      <span class="layer-name"></span><small class="layer-count"></small>`;
    li.querySelector('.layer-count').textContent = counts.get(id);
    const name = li.querySelector('.layer-name');
    if (renamingLayer === id && canEdit) {
      const input = Object.assign(document.createElement('input'), { value: info.name, maxLength: 40, className: 'layer-rename' });
      name.replaceWith(input);
      setTimeout(() => { input.focus(); input.select(); }, 0);
    } else {
      name.textContent = info.name;
      name.title = canEdit ? '두 번 눌러 이름 바꾸기' : '';
    }
    for (const b of li.querySelectorAll('[data-act]')) b.disabled = !canEdit;
    return li;
  });
  list.replaceChildren(...rows);
  const i = ids.indexOf(activeLayer);
  document.getElementById('layer-up').disabled = !canEdit || i === ids.length - 1;
  document.getElementById('layer-down').disabled = !canEdit || i === 0;
  document.getElementById('layer-delete').disabled = !canEdit || ids.length <= 1;
  document.getElementById('layer-move-sel').disabled = !canEdit || !selected.size;
  document.getElementById('layer-add').disabled = !canEdit;
}
{
  const panel = document.getElementById('draw-layers');
  const list = document.getElementById('layer-list');
  const toggle = document.getElementById('layers-toggle');
  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.classList.toggle('on', !panel.hidden);
    renderLayerPanel();
  });
  const finishRename = (input, save) => {
    const id = renamingLayer;
    renamingLayer = null;
    const name = input.value.trim();
    if (save && name && name !== layerInfo(id).name) patchLayer(id, { name });
    renderLayerPanel();
  };
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-layer]');
    if (!li || e.target.closest('.layer-rename')) return;
    const id = li.dataset.layer;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'hide') patchLayer(id, { hidden: !layerInfo(id).hidden });
    else if (act === 'lock') patchLayer(id, { locked: !layerInfo(id).locked });
    activeLayer = id;
    renderLayerPanel();
  });
  list.addEventListener('dblclick', (e) => {
    const li = e.target.closest('li[data-layer]');
    if (!li || e.target.closest('[data-act]') || !role.canEdit()) return;
    renamingLayer = li.dataset.layer;
    renderLayerPanel();
  });
  list.addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('layer-rename')) return;
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) finishRename(e.target, true);
    if (e.key === 'Escape') finishRename(e.target, false);
  });
  list.addEventListener('focusout', (e) => {
    if (e.target.classList.contains('layer-rename') && renamingLayer) finishRename(e.target, true);
  });
  document.getElementById('layer-add').addEventListener('click', () => { if (role.canEdit()) addLayer(); });
  document.getElementById('layer-delete').addEventListener('click', () => { if (role.canEdit()) deleteLayer(activeLayer); });
  document.getElementById('layer-up').addEventListener('click', () => { if (role.canEdit()) moveLayer(activeLayer, 1); });
  document.getElementById('layer-down').addEventListener('click', () => { if (role.canEdit()) moveLayer(activeLayer, -1); });
  document.getElementById('layer-move-sel').addEventListener('click', () => { if (role.canEdit()) moveSelectionTo(activeLayer); });
}

// ---------- 이미지 넣기 (툴바 버튼, 붙여넣기, 끌어다 놓기) ----------
// 파일은 서버에 올리고(문서와 같은 이미지 저장소) 그림에는 주소만 넣는다
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_SIDE = 480; // 처음 넣을 때 긴 쪽 최대 길이 (화면 픽셀)
const imageFiles = (dt) => [...(dt?.files ?? [])].filter((f) => f.type.startsWith('image/'));
const viewCenter = () => {
  const r = canvas.getBoundingClientRect();
  return toWorld(r.left + r.width / 2, r.top + r.height / 2);
};
const naturalSize = (url) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve({ w: img.naturalWidth || 200, h: img.naturalHeight || 150 });
  img.onerror = () => resolve({ w: 200, h: 150 });
  img.src = url;
});
const uploadImage = async (file) => {
  if (file.size > MAX_IMAGE_BYTES) throw new Error('이미지는 5MB까지 넣을 수 있습니다.');
  const res = await fetch(`/api/docs/${roomId}/images`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? '이미지를 올리지 못했습니다.');
  return body.url;
};
/** 이미지들을 at(그림 좌표) 가운데에 넣고 고른다. 여러 장이면 조금씩 비켜서 */
const insertImages = async (files, at) => {
  if (!role.canEdit() || !files.length || !activeLayerUsable()) return;
  commitText();
  toast(files.length > 1 ? `이미지 ${files.length}장을 올리는 중...` : '이미지를 올리는 중...');
  const ids = [];
  for (const [i, file] of files.entries()) {
    try {
      const src = await uploadImage(file);
      const nat = await naturalSize(src);
      // 지금 확대 비율에서 화면에 MAX_IMAGE_SIDE 픽셀 이하로 보이게
      const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(nat.w, nat.h)) / view.k;
      const w = round(nat.w * k);
      const h = round(nat.h * k);
      if (!role.canEdit()) return;
      ids.push(addShape({ type: 'image', src, x: round(at.x - w / 2 + i * 20), y: round(at.y - h / 2 + i * 20), w, h }));
    } catch (err) {
      toast(err.message);
    }
  }
  if (ids.length) { setTool('select'); select(ids); }
};
const imageInput = document.getElementById('image-file');
document.getElementById('insert-image').addEventListener('click', () => { if (role.canEdit()) imageInput.click(); });
imageInput.addEventListener('change', () => {
  const files = imageFiles(imageInput);
  imageInput.value = '';
  insertImages(files, viewCenter());
});
wrap.addEventListener('dragover', (e) => {
  if (!role.canEdit() || ![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
wrap.addEventListener('drop', (e) => {
  const files = imageFiles(e.dataTransfer);
  if (!files.length) return;
  e.preventDefault();
  insertImages(files, toWorld(e.clientX, e.clientY));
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

// ---------- SVG 만들기 (내보내기·버전 미리보기) ----------
/** 도형 목록으로 독립된 SVG 문서를 만든다. 크기는 그림에 맞춤. list.lookup: 화살표가 붙은 도형 찾기 */
const buildSvg = (list, { background = '#ffffff' } = {}) => {
  const lookup = list.lookup ?? shapeLookup;
  // 경계 상자는 화면 밖 임시 SVG에 그려서 잰다
  const probe = svgEl('svg', { width: 0, height: 0, style: 'position:absolute;left:-9999px;top:0' });
  const g = svgEl('g');
  probe.append(g);
  document.body.append(probe);
  let box = null;
  for (const s of list) {
    const el = drawShape(s, lookup);
    g.append(el);
    const b = el.getBBox();
    const pad = strokePad(s);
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
  for (const s of list) svg.append(drawShape(s, lookup));
  return { svg, width: w, height: h };
};
/** 그 문서의 도형 목록 (레이어 순서대로, 숨긴 레이어는 뺌). 화살표는 숨긴 도형에도 붙은 자리를 그대로 쓴다 */
const shapeList = (src) => {
  const ymap = src.getMap('shapes');
  const lmap = src.getMap('layers');
  const lids = layerIdsOf(lmap, src.getArray('layerOrder'));
  const ids = sortByLayer(idsInOrder(ymap, src.getArray('order')), (id) => ymap.get(id), lids)
    .filter((id) => !layerInfoOf(lmap, layerOfShape(ymap.get(id), lids)).hidden);
  const list = ids.map((id) => ymap.get(id));
  list.lookup = (id) => ymap.get(id);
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
    replaceMap(shapes, vdoc.getMap('shapes'));
    replaceArray(order, vdoc.getArray('order'));
    replaceMap(layers, vdoc.getMap('layers'));
    replaceArray(layerOrder, vdoc.getArray('layerOrder'));
    replaceText(doc.getText('title'), vdoc.getText('title'));
  },
});

// ---------- 내보내기 ----------
const exportTitle = () => ytitle.toString().trim() || '제목 없는 그림';
/** 내보낼 SVG 안 이미지 주소를 data: URL로 바꾼다 (PNG 변환·SVG 파일 단독으로도 보이게) */
const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = reject;
  r.readAsDataURL(blob);
});
const inlineImages = async (svg) => {
  const cache = new Map();
  await Promise.all([...svg.querySelectorAll('image')].map(async (el) => {
    const src = el.getAttribute('href');
    if (!src || src.startsWith('data:')) return;
    if (!cache.has(src)) {
      cache.set(src, fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject())).then(blobToDataUrl).catch(() => null));
    }
    const data = await cache.get(src);
    if (data) el.setAttribute('href', data); else el.remove();
  }));
  return svg;
};
const svgText = (svg) => `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}`;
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
const touchRecent = trackRecent(roomId, () => ytitle.toString().trim());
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

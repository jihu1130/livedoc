// 그림판 도형 그리기·기하 (상태 없는 함수). 도형 데이터 구조는 draw.js 맨 위 설명 참고.
// 화살표는 붙은 도형을 lookup(id)로 찾고, 글상자 크기는 elOf(id)가 주는 화면의 요소로 잰다 (없으면 어림).

export const SVG_NS = 'http://www.w3.org/2000/svg';

/** 펜 선의 점 줄이기 (Ramer–Douglas–Peucker) */
export const simplify = (pts, tol) => {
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
export const round = (n) => Math.round(n * 10) / 10;

export const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  return el;
};

export const pathOf = (points) => {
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
export const hasPressure = (s) => s.type === 'pen' && s.points?.[0]?.length > 2;
/** 세기 0~1 → 선 굵기 배수 (0.5가 원래 굵기) */
export const pressureScale = (p) => 0.3 + 1.4 * p;
export const MAX_PRESSURE_SCALE = pressureScale(1);
/** 경계 상자에 더할 선 굵기의 절반 (필압 선은 가장 굵을 때 기준) */
export const strokePad = (s) => ((s?.width || 0) / 2) * (s && hasPressure(s) ? MAX_PRESSURE_SCALE : 1);
export const pressurePen = (s, common) => {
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

export const TEXT_FONT ='"Noto Sans KR", "Malgun Gothic", sans-serif';

// ---------- 화살표·연결선 ----------
// { type: 'arrow', points: [[x1, y1], [x2, y2]], from, to, head, stroke, width }
// from·to: 붙은 도형 id (없으면 points의 그 끝 좌표를 그대로 씀). 붙은 끝은 그릴 때마다 도형 테두리로 계산하므로
// 도형을 옮기면 따라온다. head: 'end'(기본) | 'both' | 'none'(연결선)
export const ATTACHABLE = new Set(['rect', 'ellipse', 'text', 'pen', 'line', 'image']);
export const BOXY = new Set(['rect', 'ellipse', 'image']); // x, y, w, h로 그리는 도형

/** 도형의 경계 상자 { x, y, w, h } (그림 좌표). 글상자는 화면에 그려진 요소 el로 재고, 없으면 글자 수로 어림 */
export const boundsOf = (s, el) => {
  if (BOXY.has(s.type)) return { x: s.x, y: s.y, w: s.w, h: s.h };
  if (s.type === 'text') {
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
export const edgePoint = (s, el, toward, gap) => {
  const b = boundsOf(s, el);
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
export const centerOf = (s, el) => {
  const b = boundsOf(s, el);
  return b ? [b.x + b.w / 2, b.y + b.h / 2] : null;
};

/** 화살표의 실제 양 끝 (붙은 도형이 있으면 테두리 위). lookup(id): 도형 찾기, elOf(id): 화면의 그 도형 요소 */
export const arrowEnds = (s, lookup, elOf = () => null) => {
  let [a, b] = s.points;
  const from = s.from && s.from !== s.to ? lookup(s.from) : null;
  const to = s.to && s.from !== s.to ? lookup(s.to) : null;
  const gap = 3 + (s.width || 2) / 2;
  const fromC = from && centerOf(from, elOf(s.from));
  const toC = to && centerOf(to, elOf(s.to));
  // 붙은 끝은 상대 끝(붙었으면 그 도형 가운데) 쪽 테두리로
  if (from) a = edgePoint(from, elOf(s.from), toC ?? b, gap) ?? a;
  if (to) b = edgePoint(to, elOf(s.to), fromC ?? a, gap) ?? b;
  return [a, b];
};

/** 화살촉 (선 끝 b에서 a 반대쪽을 향하는 삼각형) */
export const headPath = (a, b, width) => {
  const size = Math.max(9, width * 3.2);
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const spread = Math.PI / 7;
  const p1 = [b[0] - size * Math.cos(ang - spread), b[1] - size * Math.sin(ang - spread)];
  const p2 = [b[0] - size * Math.cos(ang + spread), b[1] - size * Math.sin(ang + spread)];
  return `M${b[0]} ${b[1]}L${p1[0]} ${p1[1]}L${p2[0]} ${p2[1]}Z`;
};

/** 화살표 선: 화살촉 안쪽까지만 그어 끝이 뭉툭하게 튀어나오지 않게 */
export const arrowLine = (a, b, s) => {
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

/** 도형의 보이는 SVG 요소. lookup: 화살표가 붙은 도형을 찾는 함수 (내보내기·미리보기는 그 문서의 것) */
export const drawShape = (s, lookup, elOf) => {
  const common = { stroke: s.stroke, 'stroke-width': s.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  switch (s.type) {
    case 'arrow': {
      const [a, b] = arrowEnds(s, lookup, elOf);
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
};

/** 도형 하나의 그룹: 보이는 요소 + (선이 가늘어도 잘 잡히도록) 넓은 투명 영역 */
export const buildShapeNode = (id, s, lookup, elOf) => {
  const g = svgEl('g', { 'data-id': id });
  const visible = drawShape(s, lookup, elOf);
  g.append(visible);
  if (s.type === 'arrow') {
    const [a, b] = arrowEnds(s, lookup, elOf);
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

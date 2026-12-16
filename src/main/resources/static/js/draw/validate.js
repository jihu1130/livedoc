// 다른 사람이 보낸 도형 검사 (화면과 무관한 순수 함수).
// 저장된 도형·그리는 중인 도형(Awareness)·붙여넣은 도형 모두 이걸 거쳐서 그린다.
// 형식이 틀리면 null(없는 도형으로 본다): 이상한 값 하나로 그림판 전체가 멈추지 않게,
// 이미지는 이 서버의 이미지 주소만 (외부 주소를 모든 사람이 불러오지 않게).
import { IMAGE_URL } from '../common/image-copy.js';

const TYPES = new Set(['pen', 'line', 'arrow', 'rect', 'ellipse', 'text', 'image']);
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const HEADS = new Set(['end', 'both', 'none']);
const LIMIT = 1e7; // 좌표 절댓값 한도
const MAX_POINTS = 20000;
const MAX_TEXT = 10000;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= LIMIT ? v : null);
const point = (p) => {
  if (!Array.isArray(p)) return null;
  const x = num(p[0]);
  const y = num(p[1]);
  if (x === null || y === null) return null;
  const pr = p.length > 2 ? num(p[2]) : null;
  return pr !== null && pr >= 0 && pr <= 1 ? [x, y, pr] : [x, y];
};

const cache = new WeakMap(); // 원래 객체 → 검사 결과 (Y.Map은 같은 값이면 같은 객체를 돌려준다)

/** 검사한 도형 (아는 항목만 담은 새 객체) 또는 null */
export const cleanShape = (s) => {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  if (cache.has(s)) return cache.get(s);
  const out = check(s);
  cache.set(s, out);
  return out;
};

const check = (s) => {
  if (!TYPES.has(s.type)) return null;
  const out = { type: s.type };
  if (s.type === 'image') {
    if (typeof s.src !== 'string' || !IMAGE_URL.test(s.src)) return null;
    out.src = s.src;
  } else {
    out.stroke = typeof s.stroke === 'string' && COLOR.test(s.stroke) ? s.stroke : '#111827';
  }
  if (['rect', 'ellipse', 'image'].includes(s.type)) {
    for (const k of ['x', 'y', 'w', 'h']) {
      const v = num(s[k]);
      if (v === null) return null;
      out[k] = v;
    }
    if (out.w < 0 || out.h < 0) return null;
  } else if (s.type === 'text') {
    out.x = num(s.x);
    out.y = num(s.y);
    if (out.x === null || out.y === null) return null;
    out.text = typeof s.text === 'string' ? s.text.slice(0, MAX_TEXT) : '';
    const size = num(s.size);
    out.size = size !== null && size >= 1 && size <= 1000 ? size : 20;
  } else {
    if (!Array.isArray(s.points) || !s.points.length) return null;
    const pts = s.points.slice(0, s.type === 'pen' ? MAX_POINTS : 2).map(point);
    if (pts.some((p) => !p)) return null;
    if (s.type !== 'pen' && pts.length < 2) return null;
    out.points = pts;
  }
  if (s.type !== 'image' && s.type !== 'text') {
    const w = num(s.width);
    out.width = w !== null && w > 0 && w <= 100 ? w : 2;
  }
  if ((s.type === 'rect' || s.type === 'ellipse') && typeof s.fill === 'string' && COLOR.test(s.fill)) out.fill = s.fill;
  if (s.type === 'arrow') {
    if (HEADS.has(s.head)) out.head = s.head;
    for (const k of ['from', 'to']) if (typeof s[k] === 'string') out[k] = s[k];
  }
  if (typeof s.layer === 'string') out.layer = s.layer;
  return out;
};

/** 읽기는 검사해서, 쓰기는 그대로 넘기는 Y.Map 감싸개 (형식이 틀린 도형은 없는 것으로 보인다) */
export const safeShapeMap = (ymap) => new Proxy(ymap, {
  get(t, p) {
    if (p === 'get') return (k) => cleanShape(t.get(k)) ?? undefined;
    if (p === 'has') return (k) => cleanShape(t.get(k)) !== null;
    if (p === 'entries' || p === Symbol.iterator) {
      return function* entries() { for (const [k, v] of t.entries()) { const c = cleanShape(v); if (c) yield [k, c]; } };
    }
    if (p === 'values') return function* values() { for (const v of t.values()) { const c = cleanShape(v); if (c) yield c; } };
    if (p === 'keys') return function* keys() { for (const [k, v] of t.entries()) if (cleanShape(v)) yield k; };
    const v = Reflect.get(t, p, t);
    return typeof v === 'function' ? v.bind(t) : v;
  },
});

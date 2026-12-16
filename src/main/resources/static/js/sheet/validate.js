// 다른 사람이 보낸 시트 데이터 검사 (화면과 무관한 순수 함수).
// 편집 권한이 있는 누구든 Y.Map에 아무 값이나 넣을 수 있으므로, 읽을 때 걸러서
// 이상한 값 하나 때문에 모든 사람의 화면이 멈추거나 외부 주소를 불러오지 않게 한다.

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const ALIGNS = new Set(['left', 'center', 'right']);
const MAX_RAW = 5000;

/** 셀 값: 문자열만 (숫자·참거짓은 글자로). 그 밖에는 null(없는 칸) */
export const cleanRaw = (v) => {
  if (typeof v === 'string') return v.length > MAX_RAW ? v.slice(0, MAX_RAW) : v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return String(v).toUpperCase();
  return null;
};

/** 서식: 아는 항목만, 색은 #rgb·#rrggbb(aa)만 (url() 등 막기) */
export const cleanStyle = (v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  for (const name of ['bold', 'italic', 'border']) if (v[name]) out[name] = true;
  if (ALIGNS.has(v.align)) out.align = v.align;
  if (typeof v.fmt === 'string' && /^[a-z]{1,20}$/i.test(v.fmt)) out.fmt = v.fmt;
  for (const name of ['color', 'fill']) if (typeof v[name] === 'string' && COLOR.test(v[name])) out[name] = v[name];
  return Object.keys(out).length ? out : null;
};

const parseKey = (k, rows, cols) => {
  const m = /^(\d+),(\d+)$/.exec(k);
  if (!m) return null;
  const r = Number(m[1]);
  const c = Number(m[2]);
  return r < rows && c < cols ? [r, c] : null;
};

/**
 * 병합 목록 정리: 키·크기가 올바르고 표 안으로 자른 것, 서로 겹치면 앞(위·왼쪽)의 것만.
 * 두 사람이 겹치는 범위를 동시에 병합해도 모든 화면이 같은 결과를 보도록 순서를 정해 고른다.
 * 돌려주는 값: [[키, { rs, cs }], ...]
 */
export const cleanMerges = (entries, rows, cols) => {
  const list = [];
  for (const [k, m] of entries) {
    const at = parseKey(k, rows, cols);
    if (!at || !m || typeof m !== 'object') continue;
    if (!Number.isInteger(m.rs) || !Number.isInteger(m.cs) || m.rs < 1 || m.cs < 1) continue;
    const rs = Math.min(m.rs, rows - at[0]);
    const cs = Math.min(m.cs, cols - at[1]);
    if (rs * cs < 2) continue;
    list.push({ k, r: at[0], c: at[1], rs, cs });
  }
  list.sort((a, b) => a.r - b.r || a.c - b.c);
  const kept = [];
  for (const m of list) {
    const hit = kept.some((o) => m.r < o.r + o.rs && o.r < m.r + m.rs && m.c < o.c + o.cs && o.c < m.c + m.cs);
    if (!hit) kept.push(m);
  }
  return kept.map(({ k, rs, cs }) => [k, { rs, cs }]);
};

/** 읽기는 걸러서, 쓰기는 그대로 넘기는 Y.Map 감싸개 */
const filtered = (ymap, clean) => new Proxy(ymap, {
  get(t, p) {
    if (p === 'get') return (k) => clean(t.get(k)) ?? undefined;
    if (p === 'entries' || p === Symbol.iterator) {
      return function* entries() { for (const [k, v] of t.entries()) { const c = clean(v); if (c !== null) yield [k, c]; } };
    }
    if (p === 'values') return function* values() { for (const v of t.values()) { const c = clean(v); if (c !== null) yield c; } };
    if (p === 'keys') return function* keys() { for (const [k, v] of t.entries()) if (clean(v) !== null) yield k; };
    const v = Reflect.get(t, p, t);
    return typeof v === 'function' ? v.bind(t) : v;
  },
});
const mergeView = (ymap, rows, cols) => new Proxy(ymap, {
  get(t, p) {
    const list = () => cleanMerges(t.entries(), rows, cols);
    if (p === 'get') return (k) => list().find(([mk]) => mk === k)?.[1];
    if (p === 'entries' || p === Symbol.iterator) return () => list()[Symbol.iterator]();
    if (p === 'values') return () => list().map(([, m]) => m)[Symbol.iterator]();
    if (p === 'keys') return () => list().map(([k]) => k)[Symbol.iterator]();
    const v = Reflect.get(t, p, t);
    return typeof v === 'function' ? v.bind(t) : v;
  },
});

/** 시트 하나의 Map들을 읽기 검사하는 것으로 감싼다 (실행 취소 범위에는 원래 Map을 쓸 것) */
export const safeSheetMaps = (m, rows, cols) => ({
  ...m,
  cells: filtered(m.cells, cleanRaw),
  styles: filtered(m.styles, cleanStyle),
  merges: mergeView(m.merges, rows, cols),
});

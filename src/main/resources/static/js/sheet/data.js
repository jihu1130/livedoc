// 스프레드시트 데이터 도구: 정렬, 필터, 조건부 서식, 차트 (화면과 무관한 계산만)
// 값(v)은 formula.js의 계산 결과: 숫자, 문자열, 불(true/false), 오류(CellError), 빈 칸(null)
import { isError, formatValue, colName } from './formula.js';

const isBlank = (v) => v === null || v === undefined || v === '';

/** 글자 비교: 안의 숫자는 숫자 크기대로 (item2 < item10), 대소문자 무시 */
const naturalCompare = (a, b) => {
  const pa = a.toLowerCase().match(/\d+|\D+/g) ?? [];
  const pb = b.toLowerCase().match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === y) continue;
    if (/^\d/.test(x) && /^\d/.test(y)) return Number(x) - Number(y) || x.length - y.length;
    return x < y ? -1 : 1;
  }
  return pa.length - pb.length;
};

/** 정렬 비교: 숫자 < 글자 < 참/거짓 < 오류 < 빈 칸 (빈 칸은 내림차순이어도 맨 아래) */
const rank = (v) => {
  if (isBlank(v)) return 4;
  if (isError(v)) return 3;
  if (typeof v === 'boolean') return 2;
  if (typeof v === 'number') return 0;
  return 1;
};
export const compareValues = (a, b) => {
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return a - b;
  if (ra === 1) return naturalCompare(String(a), String(b));
  if (ra === 2) return Number(a) - Number(b);
  return 0;
};

/**
 * 행 r1..r2를 열 c 값으로 정렬한 순서 (원래 행 번호 목록). 같은 값은 원래 순서를 지킨다.
 * valueAt(r, c): 그 칸의 값
 */
export const sortedRows = (r1, r2, c, desc, valueAt) => {
  const rows = [];
  for (let r = r1; r <= r2; r++) rows.push(r);
  return rows.sort((x, y) => {
    const a = valueAt(x, c);
    const b = valueAt(y, c);
    if (isBlank(a) !== isBlank(b)) return isBlank(a) ? 1 : -1; // 빈 칸은 항상 아래
    const d = compareValues(a, b);
    return (desc ? -d : d) || x - y;
  });
};

/**
 * (r, c)를 둘러싼 데이터 덩어리 (엑셀의 '현재 영역'): 빈 행·열로 둘러싸일 때까지 넓힌다.
 * has(r, c): 그 칸에 내용이 있는지. 덩어리가 없으면 그 칸 하나.
 */
export const dataRegion = (r, c, has, rows, cols) => {
  let rg = { r1: r, c1: c, r2: r, c2: c };
  const rowHas = (rr, a, b) => { for (let cc = a; cc <= b; cc++) if (has(rr, cc)) return true; return false; };
  const colHas = (cc, a, b) => { for (let rr = a; rr <= b; rr++) if (has(rr, cc)) return true; return false; };
  for (let grew = true; grew;) {
    grew = false;
    const { r1, c1, r2, c2 } = rg;
    if (r1 > 0 && rowHas(r1 - 1, Math.max(0, c1 - 1), Math.min(cols - 1, c2 + 1))) { rg.r1--; grew = true; }
    if (r2 < rows - 1 && rowHas(r2 + 1, Math.max(0, c1 - 1), Math.min(cols - 1, c2 + 1))) { rg.r2++; grew = true; }
    if (c1 > 0 && colHas(c1 - 1, Math.max(0, r1 - 1), Math.min(rows - 1, r2 + 1))) { rg.c1--; grew = true; }
    if (c2 < cols - 1 && colHas(c2 + 1, Math.max(0, r1 - 1), Math.min(rows - 1, r2 + 1))) { rg.c2++; grew = true; }
    rg = { ...rg };
  }
  return rg;
};

/**
 * 첫 행이 제목 줄로 보이는지: 첫 행이 모두 글자이고, 그 아래 어느 열에 숫자가 있거나 첫 행이 굵게.
 */
export const looksLikeHeader = (first, second, bold = false) => {
  if (!first.length || first.some((v) => typeof v !== 'string' || v === '')) return false;
  return bold || second.some((v) => typeof v === 'number');
};

// ---------- 필터 ----------
/** 필터 목록에 보일 값의 글자 (빈 칸은 '(빈 칸)') */
export const BLANK_LABEL = '(빈 칸)';
export const filterLabel = (v) => (isBlank(v) ? BLANK_LABEL : (isError(v) ? v.code : formatValue(v)));

/** 열 c의 r1..r2에 있는 서로 다른 값 목록 (정렬해서) */
export const distinctValues = (r1, r2, c, valueAt) => {
  const seen = new Map();
  for (let r = r1; r <= r2; r++) {
    const v = valueAt(r, c);
    const label = filterLabel(v);
    if (!seen.has(label)) seen.set(label, v);
  }
  return [...seen.entries()].sort((a, b) => compareValues(a[1], b[1])).map(([label]) => label);
};

/**
 * 필터 { r1(제목 행), c1, r2, c2, hide: { 열: [숨길 값 글자] } } 로 숨길 행 번호 집합.
 * 제목 행은 숨기지 않는다.
 */
export const hiddenRows = (filter, valueAt) => {
  const out = new Set();
  if (!filter) return out;
  const hide = Object.entries(filter.hide ?? {}).filter(([, list]) => list?.length).map(([c, list]) => [Number(c), new Set(list)]);
  if (!hide.length) return out;
  for (let r = filter.r1 + 1; r <= filter.r2; r++) {
    if (hide.some(([c, set]) => set.has(filterLabel(valueAt(r, c))))) out.add(r);
  }
  return out;
};

// ---------- 조건부 서식 ----------
/** 조건 종류: [이름, 값 칸 수] */
export const RULE_OPS = {
  gt: ['보다 큼', 1],
  gte: ['이상', 1],
  lt: ['보다 작음', 1],
  lte: ['이하', 1],
  eq: ['와 같음', 1],
  ne: ['와 다름', 1],
  between: ['사이 (포함)', 2],
  contains: ['글자 포함', 1],
  error: ['오류', 0],
};
const asNumber = (x) => (typeof x === 'number' ? x : (String(x).trim() !== '' && Number.isFinite(Number(x)) ? Number(x) : null));
const same = (v, x) => {
  const n = asNumber(x);
  if (typeof v === 'number' && n !== null) return v === n;
  return String(isBlank(v) ? '' : v).toLowerCase() === String(x).toLowerCase();
};

/** 값 v가 규칙 { op, a, b }에 맞는지. 빈 칸은 어느 규칙에도 맞지 않는다 */
export const matchRule = (rule, v) => {
  if (isBlank(v)) return false;
  if (rule.op === 'error') return isError(v);
  if (isError(v)) return false;
  switch (rule.op) {
    case 'contains': return String(formatValue(v)).toLowerCase().includes(String(rule.a ?? '').toLowerCase());
    case 'eq': return same(v, rule.a);
    case 'ne': return !same(v, rule.a);
    default: break;
  }
  const a = asNumber(rule.a);
  if (typeof v !== 'number' || a === null) return false;
  switch (rule.op) {
    case 'gt': return v > a;
    case 'gte': return v >= a;
    case 'lt': return v < a;
    case 'lte': return v <= a;
    case 'between': {
      const b = asNumber(rule.b);
      return b !== null && v >= Math.min(a, b) && v <= Math.max(a, b);
    }
    default: return false;
  }
};

/** 규칙 목록 중 (r, c)에 걸리는 첫 규칙의 { fill, color } (없으면 null). 위에 있는 규칙이 먼저 */
export const ruleStyleAt = (rules, r, c, v) => {
  for (const rule of rules ?? []) {
    if (r < rule.r1 || r > rule.r2 || c < rule.c1 || c > rule.c2) continue;
    if (matchRule(rule, v)) return { fill: rule.fill, color: rule.color };
  }
  return null;
};

/** 규칙을 사람이 읽는 글로: "B2:B10 > 100" */
export const describeRule = (rule) => {
  const where = `${colName(rule.c1)}${rule.r1 + 1}:${colName(rule.c2)}${rule.r2 + 1}`;
  const sym = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', ne: '≠' }[rule.op];
  if (sym) return `${where} ${sym} ${rule.a}`;
  if (rule.op === 'between') return `${where} ${rule.a}~${rule.b}`;
  if (rule.op === 'contains') return `${where} '${rule.a}' 포함`;
  return `${where} 오류`;
};

// ---------- 범위 옮기기 (행·열 삽입/삭제) ----------
/** 범위 { r1, c1, r2, c2, ... }를 행·열 삽입/삭제에 맞춰 옮긴 것 (다 지워졌으면 null) */
export const shiftRange = (rg, axis, at, count) => {
  const [k1, k2] = axis === 'row' ? ['r1', 'r2'] : ['c1', 'c2'];
  let lo = rg[k1];
  let hi = rg[k2];
  if (count > 0) {
    if (lo >= at) lo += count;
    if (hi >= at) hi += count;
  } else {
    const n = -count;
    const move = (p) => (p < at ? p : (p >= at + n ? p - n : null));
    const nlo = move(lo) ?? at;
    const nhi = move(hi) ?? at - 1;
    if (nhi < nlo) return null;
    lo = nlo;
    hi = nhi;
  }
  return { ...rg, [k1]: lo, [k2]: hi };
};

// ---------- 차트 ----------
/**
 * 범위로 차트 데이터 만들기. 첫 열은 항목 이름(글자면), 첫 행은 계열 이름(글자면).
 * 반환: { labels: [..], series: [{ name, values: [숫자|null] }] }
 */
export const chartData = (rg, valueAt) => {
  const text = (v) => typeof v === 'string' && v !== '';
  const width = rg.c2 - rg.c1 + 1;
  let headerRow = true;
  for (let c = rg.c1 + (width > 1 ? 1 : 0); c <= rg.c2; c++) if (!text(valueAt(rg.r1, c)) && !isBlank(valueAt(rg.r1, c))) headerRow = false;
  if (rg.r1 === rg.r2) headerRow = false;
  let labelCol = width > 1;
  for (let r = rg.r1 + (headerRow ? 1 : 0); r <= rg.r2; r++) if (typeof valueAt(r, rg.c1) === 'number') labelCol = false;
  const startR = rg.r1 + (headerRow ? 1 : 0);
  const startC = rg.c1 + (labelCol ? 1 : 0);
  const labels = [];
  for (let r = startR; r <= rg.r2; r++) labels.push(labelCol ? filterLabel(valueAt(r, rg.c1)) : String(r - startR + 1));
  const series = [];
  for (let c = startC; c <= rg.c2; c++) {
    const name = headerRow ? String(valueAt(rg.r1, c) ?? '') : `${colName(c)}열`;
    const values = [];
    for (let r = startR; r <= rg.r2; r++) {
      const v = valueAt(r, c);
      values.push(typeof v === 'number' ? v : null);
    }
    series.push({ name, values });
  }
  // 숫자가 하나도 없는 열(분류 같은 글자 열)은 빼기
  const numeric = series.filter((x) => x.values.some((v) => v !== null));
  return { labels, series: numeric.length ? numeric : series };
};

export const CHART_COLORS = ['#2563eb', '#ea580c', '#16a34a', '#db2777', '#7c3aed', '#0891b2', '#ca8a04', '#4b5563'];
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const short = (n) => {
  const a = Math.abs(n);
  if (a >= 1e8) return `${+(n / 1e8).toFixed(1)}억`;
  if (a >= 1e4) return `${+(n / 1e4).toFixed(1)}만`;
  return String(+n.toFixed(2));
};
/** 눈금: 0을 포함하고 보기 좋은 간격 */
export const niceScale = (min, max, ticks = 5) => {
  let lo = Math.min(0, min);
  let hi = Math.max(0, max);
  if (lo === hi) hi = lo + 1;
  const raw = (hi - lo) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
  return { lo, hi, step, ticks: out };
};

/** 차트 SVG 글자 (type: 'bar' 막대, 'line' 꺾은선, 'pie' 원) */
export const chartSvg = ({ labels, series }, type, w = 480, h = 300) => {
  const parts = [];
  const legend = (items) => items.map(([name, color], i) => {
    const rows = Math.ceil(items.length / 4);
    const x = 12 + (i % 4) * ((w - 24) / 4);
    const y = h - 14 - (rows - 1 - Math.floor(i / 4)) * 16;
    return `<rect x="${x}" y="${y - 8}" width="10" height="10" rx="2" fill="${color}"/><text x="${x + 14}" y="${y + 1}" font-size="11">${esc(String(name).slice(0, 14))}</text>`;
  }).join('');
  const values = series.flatMap((s) => s.values).filter((v) => v !== null);
  if (!labels.length || !values.length) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="13" fill="#6b7280">숫자가 있는 칸을 골라 주세요</text></svg>`;
  }
  if (type === 'pie') {
    const s = series[0];
    const items = s.values.map((v, i) => [labels[i], Math.max(0, v ?? 0)]).filter(([, v]) => v > 0);
    const total = items.reduce((t, [, v]) => t + v, 0);
    const legendRows = Math.ceil(items.length / 4);
    const cx = w / 2;
    const cy = (h - legendRows * 16 - 10) / 2 + 4;
    const rad = Math.max(20, Math.min(cx, cy) - 12);
    let ang = -Math.PI / 2;
    items.forEach(([label, v], i) => {
      const color = CHART_COLORS[i % CHART_COLORS.length];
      const a2 = ang + (v / total) * Math.PI * 2;
      if (items.length === 1) parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${color}"/>`);
      else {
        const large = a2 - ang > Math.PI ? 1 : 0;
        const p = (a) => `${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
        parts.push(`<path d="M${cx} ${cy}L${p(ang)}A${rad} ${rad} 0 ${large} 1 ${p(a2)}Z" fill="${color}" stroke="#fff" stroke-width="1.5"><title>${esc(label)}: ${esc(short(v))} (${Math.round((v / total) * 100)}%)</title></path>`);
      }
      ang = a2;
    });
    parts.push(legend(items.map(([label], i) => [label, CHART_COLORS[i % CHART_COLORS.length]])));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="sans-serif" fill="#374151">${parts.join('')}</svg>`;
  }
  const legendRows = Math.ceil(series.length / 4);
  const left = 48;
  const right = w - 12;
  const top = 14;
  const bottom = h - 28 - legendRows * 16;
  const sc = niceScale(Math.min(...values), Math.max(...values));
  const y = (v) => bottom - ((v - sc.lo) / (sc.hi - sc.lo)) * (bottom - top);
  for (const t of sc.ticks) {
    parts.push(`<line x1="${left}" x2="${right}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke="${t === 0 ? '#9ca3af' : '#e5e7eb'}"/>`);
    parts.push(`<text x="${left - 6}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end" font-size="11">${esc(short(t))}</text>`);
  }
  const band = (right - left) / labels.length;
  const every = Math.ceil(labels.length / Math.max(1, Math.floor((right - left) / 60)));
  labels.forEach((label, i) => {
    if (i % every) return;
    parts.push(`<text x="${(left + band * (i + 0.5)).toFixed(1)}" y="${bottom + 16}" text-anchor="middle" font-size="11">${esc(String(label).slice(0, 10))}</text>`);
  });
  series.forEach((s, si) => {
    const color = CHART_COLORS[si % CHART_COLORS.length];
    if (type === 'line') {
      let d = '';
      s.values.forEach((v, i) => {
        if (v === null) return;
        const x = left + band * (i + 0.5);
        d += `${d && s.values[i - 1] !== null ? 'L' : 'M'}${x.toFixed(1)} ${y(v).toFixed(1)}`;
        parts.push(`<circle cx="${x.toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" fill="${color}"><title>${esc(labels[i])} ${esc(s.name)}: ${esc(short(v))}</title></circle>`);
      });
      parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="2"/>`);
    } else {
      const gap = band * 0.2;
      const bw = (band - gap) / series.length;
      s.values.forEach((v, i) => {
        if (v === null) return;
        const x = left + band * i + gap / 2 + bw * si;
        const y0 = y(Math.max(0, sc.lo));
        const y1 = y(v);
        parts.push(`<rect x="${x.toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${Math.abs(y1 - y0).toFixed(1)}" fill="${color}"><title>${esc(labels[i])} ${esc(s.name)}: ${esc(short(v))}</title></rect>`);
      });
    }
  });
  parts.push(legend(series.map((s, i) => [s.name, CHART_COLORS[i % CHART_COLORS.length]])));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="sans-serif" fill="#374151">${parts.join('')}</svg>`;
};

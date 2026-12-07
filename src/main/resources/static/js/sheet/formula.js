// 스프레드시트 수식 계산 (=A1+B2, =SUM(A1:A10) 등)
//
// 지원: 숫자, "문자열", TRUE/FALSE, 셀 참조(A1), 범위(A1:B3),
//       + - * / ^ & (문자열 잇기), 비교 = <> < > <= >=, 괄호, 단항 -, 퍼센트(%)
// 함수: SUM AVERAGE MIN MAX COUNT IF ROUND ABS
// 오류: #ERROR!(문법) #NAME?(없는 함수) #REF!(없는 셀) #DIV/0! #VALUE! #CYCLE!(순환 참조)

export class CellError {
  constructor(code) { this.code = code; }
  toString() { return this.code; }
}
const err = (code) => new CellError(code);
export const isError = (v) => v instanceof CellError;

/** 열 번호(0부터) → 이름 (0 → A, 25 → Z, 26 → AA) */
export const colName = (c) => {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
/** "B3" → { r: 2, c: 1 } */
export const parseRef = (ref) => {
  const m = /^([A-Z]+)([0-9]+)$/.exec(ref.toUpperCase());
  if (!m) return null;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m[2]) - 1, c: c - 1 };
};
export const cellName = (r, c) => `${colName(c)}${r + 1}`;

// ---------- 토큰 ----------
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|("(?:[^"]|"")*")|([A-Za-z]+[0-9]+(?::[A-Za-z]+[0-9]+)?)|([A-Za-z_][A-Za-z0-9_.]*)|(<>|<=|>=|[-+*/^&=<>(),%]))/y;

const tokenize = (src) => {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    if (/^\s*$/.test(src.slice(TOKEN.lastIndex))) break;
    const m = TOKEN.exec(src);
    if (!m) throw err('#ERROR!');
    if (m[1]) tokens.push({ t: 'num', v: Number(m[1]) });
    else if (m[2]) tokens.push({ t: 'str', v: m[2].slice(1, -1).replace(/""/g, '"') });
    else if (m[3]) tokens.push({ t: 'ref', v: m[3].toUpperCase() });
    else if (m[4]) tokens.push({ t: 'name', v: m[4].toUpperCase() });
    else tokens.push({ t: 'op', v: m[5] });
  }
  return tokens;
};

// ---------- 문법 분석 (우선순위: 비교 < & < +- < */ < ^ < 단항 < %) ----------
const parse = (tokens) => {
  let i = 0;
  const peek = () => tokens[i];
  const isOp = (...ops) => peek()?.t === 'op' && ops.includes(peek().v);
  const expect = (v) => {
    if (!isOp(v)) throw err('#ERROR!');
    i++;
  };
  const binary = (next, ops, kind = 'bin') => () => {
    let left = next();
    while (isOp(...ops)) {
      const op = tokens[i++].v;
      left = { k: kind, op, a: left, b: next() };
    }
    return left;
  };
  const primary = () => {
    const tok = tokens[i++];
    if (!tok) throw err('#ERROR!');
    if (tok.t === 'num') return { k: 'val', v: tok.v };
    if (tok.t === 'str') return { k: 'val', v: tok.v };
    if (tok.t === 'ref') {
      const [from, to] = tok.v.split(':');
      return to ? { k: 'range', from: parseRef(from), to: parseRef(to) } : { k: 'ref', at: parseRef(from) };
    }
    if (tok.t === 'name') {
      if (tok.v === 'TRUE' || tok.v === 'FALSE') return { k: 'val', v: tok.v === 'TRUE' };
      expect('(');
      const args = [];
      if (!isOp(')')) {
        do { args.push(comparison()); } while (isOp(',') && ++i);
      }
      expect(')');
      return { k: 'call', name: tok.v, args };
    }
    if (tok.v === '(') {
      const e = comparison();
      expect(')');
      return e;
    }
    throw err('#ERROR!');
  };
  const percent = () => {
    let e = primary();
    while (isOp('%')) { i++; e = { k: 'bin', op: '/', a: e, b: { k: 'val', v: 100 } }; }
    return e;
  };
  const unary = () => {
    if (isOp('-', '+')) {
      const op = tokens[i++].v;
      const e = unary();
      return op === '-' ? { k: 'neg', a: e } : e;
    }
    return percent();
  };
  const power = binary(unary, ['^']);
  const mul = binary(power, ['*', '/']);
  const add = binary(mul, ['+', '-']);
  const concat = binary(add, ['&']);
  const comparison = binary(concat, ['=', '<>', '<', '>', '<=', '>='], 'cmp');
  const tree = comparison();
  if (i !== tokens.length) throw err('#ERROR!');
  return tree;
};

// ---------- 계산 ----------
const toNumber = (v) => {
  if (isError(v)) throw v;
  if (v === null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  if (Number.isNaN(n)) throw err('#VALUE!');
  return n;
};
const toText = (v) => {
  if (isError(v)) throw v;
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
};

/** 함수 인자를 값 목록으로 (범위는 펼친다). 범위 안의 빈 칸·문자는 숫자 함수에서 건너뛴다 */
const numbersOf = (args) => {
  const out = [];
  for (const a of args) {
    if (a.range) {
      for (const v of a.range) {
        if (isError(v)) throw v;
        if (typeof v === 'number') out.push(v);
      }
    } else {
      out.push(toNumber(a.value));
    }
  }
  return out;
};

const FUNCTIONS = {
  SUM: (args) => numbersOf(args).reduce((s, n) => s + n, 0),
  AVERAGE: (args) => {
    const ns = numbersOf(args);
    if (!ns.length) throw err('#DIV/0!');
    return ns.reduce((s, n) => s + n, 0) / ns.length;
  },
  MIN: (args) => { const ns = numbersOf(args); return ns.length ? Math.min(...ns) : 0; },
  MAX: (args) => { const ns = numbersOf(args); return ns.length ? Math.max(...ns) : 0; },
  COUNT: (args) => numbersOf(args).length,
  ABS: (args) => Math.abs(toNumber(args[0]?.value ?? null)),
  ROUND: (args) => {
    const n = toNumber(args[0]?.value ?? null);
    const d = args[1] ? toNumber(args[1].value) : 0;
    const f = 10 ** d;
    return Math.round(n * f) / f;
  },
  IF: (args) => {
    if (args.length < 2) throw err('#VALUE!');
    const cond = args[0].value;
    if (isError(cond)) throw cond;
    const truthy = typeof cond === 'string' ? cond !== '' : !!toNumber(cond);
    return truthy ? args[1].value : (args[2]?.value ?? false);
  },
};

const compare = (op, a, b) => {
  if (isError(a)) throw a;
  if (isError(b)) throw b;
  const bothNum = typeof (a ?? 0) !== 'string' && typeof (b ?? 0) !== 'string';
  const x = bothNum ? toNumber(a) : toText(a).toLowerCase();
  const y = bothNum ? toNumber(b) : toText(b).toLowerCase();
  switch (op) {
    case '=': return x === y;
    case '<>': return x !== y;
    case '<': return x < y;
    case '>': return x > y;
    case '<=': return x <= y;
    default: return x >= y;
  }
};

/**
 * 식 계산. getValue(r, c): 그 셀의 계산된 값 (없는 칸이면 null, 범위 밖이면 undefined)
 */
const evaluate = (node, getValue) => {
  const ev = (n) => evaluate(n, getValue);
  switch (node.k) {
    case 'val': return node.v;
    case 'ref': {
      const v = node.at && getValue(node.at.r, node.at.c);
      if (v === undefined) throw err('#REF!');
      return v;
    }
    case 'range': throw err('#VALUE!'); // 범위는 함수 인자로만
    case 'neg': return -toNumber(ev(node.a));
    case 'cmp': return compare(node.op, ev(node.a), ev(node.b));
    case 'bin': {
      if (node.op === '&') return toText(ev(node.a)) + toText(ev(node.b));
      const a = toNumber(ev(node.a));
      const b = toNumber(ev(node.b));
      switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '^': return a ** b;
        default:
          if (b === 0) throw err('#DIV/0!');
          return a / b;
      }
    }
    case 'call': {
      const fn = FUNCTIONS[node.name];
      if (!fn) throw err('#NAME?');
      const args = node.args.map((a) => {
        if (a.k !== 'range') {
          try { return { value: ev(a) }; } catch (e) { if (isError(e)) return { value: e }; throw e; }
        }
        const r1 = Math.min(a.from.r, a.to.r); const r2 = Math.max(a.from.r, a.to.r);
        const c1 = Math.min(a.from.c, a.to.c); const c2 = Math.max(a.from.c, a.to.c);
        const range = [];
        for (let r = r1; r <= r2; r++) {
          for (let c = c1; c <= c2; c++) {
            const v = getValue(r, c);
            if (v === undefined) throw err('#REF!');
            range.push(v);
          }
        }
        return { range };
      });
      const result = fn(args);
      if (isError(result)) throw result;
      return result;
    }
    default: throw err('#ERROR!');
  }
};

const parsed = new Map(); // 같은 식은 한 번만 분석

/** 수식(맨 앞 '=' 제외) 계산. 오류는 CellError 값으로 돌려준다 */
export const evaluateFormula = (src, getValue) => {
  // 행·열 삭제로 참조가 사라진 수식 (shiftRefs가 #REF!로 바꿔 둔 것)
  if (src.includes('#REF!')) return err('#REF!');
  try {
    let tree = parsed.get(src);
    if (!tree) {
      tree = parse(tokenize(src));
      if (parsed.size > 5000) parsed.clear();
      parsed.set(src, tree);
    }
    const v = evaluate(tree, getValue);
    if (typeof v === 'number' && !Number.isFinite(v)) return err('#DIV/0!');
    return v;
  } catch (e) {
    if (isError(e)) return e;
    return err('#ERROR!');
  }
};

/** 입력값(문자열) → 값: '=...' 수식은 null 반환(따로 계산), 숫자처럼 보이면 숫자, 아니면 문자 */
export const literalValue = (raw) => {
  if (raw === undefined || raw === '') return null;
  const t = raw.trim();
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return Number(t);
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return Number(t.replace(/,/g, '')); // 1,234,567
  if (/^[-+]?(\d+\.?\d*|\.\d+)%$/.test(t)) return Number(t.slice(0, -1)) / 100;
  const upper = t.toUpperCase();
  if (upper === 'TRUE' || upper === 'FALSE') return upper === 'TRUE';
  return raw;
};

/** 화면 표시용 문자열 */
export const formatValue = (v) => {
  if (v === null || v === undefined) return '';
  if (isError(v)) return v.code;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(Number(v.toPrecision(12)));
  return String(v);
};

// ---------- 행·열 삽입/삭제에 맞춰 수식의 참조 옮기기 ----------

/**
 * 한 축(행 또는 열)의 위치 p를 옮긴다.
 * count > 0: at 위치에 count개 삽입 (at 이상은 뒤로)
 * count < 0: at부터 -count개 삭제 (지워진 위치면 null)
 */
const shiftIndex = (p, at, count) => {
  if (count > 0) return p >= at ? p + count : p;
  const n = -count;
  if (p < at) return p;
  if (p >= at + n) return p - n;
  return null;
};

/**
 * 수식(맨 앞 '=' 제외)의 셀 참조를 행·열 삽입/삭제에 맞춰 고친다.
 * axis: 'row' | 'col'. 지워진 칸을 가리키던 참조는 #REF!가 된다.
 * 범위(A1:B5)는 안쪽에 넣으면 늘어나고, 일부를 지우면 줄어든다.
 */
export const shiftRefs = (src, axis, at, count) => {
  const pos = (ref) => (axis === 'row' ? ref.r : ref.c);
  const withPos = (ref, p) => (axis === 'row' ? { r: p, c: ref.c } : { r: ref.r, c: p });
  return src.replace(/("(?:[^"]|"")*")|([A-Za-z]+[0-9]+)(?::([A-Za-z]+[0-9]+))?/g, (m, str, a, b) => {
    if (str) return str; // 문자열 안은 그대로
    const ra = parseRef(a);
    if (!ra) return m;
    if (!b) {
      const p = shiftIndex(pos(ra), at, count);
      if (p === null) return '#REF!';
      const s = withPos(ra, p);
      return cellName(s.r, s.c);
    }
    const rb = parseRef(b);
    if (!rb) return m;
    const lo = Math.min(pos(ra), pos(rb));
    const hi = Math.max(pos(ra), pos(rb));
    let p1;
    let p2;
    if (count > 0) {
      p1 = lo >= at ? lo + count : lo;
      p2 = hi >= at ? hi + count : hi;
    } else {
      p1 = shiftIndex(lo, at, count) ?? at;
      p2 = shiftIndex(hi, at, count) ?? at - 1;
      if (p2 < p1) return '#REF!';
    }
    const first = pos(ra) <= pos(rb) ? [ra, rb] : [rb, ra];
    const s1 = withPos(first[0], p1);
    const s2 = withPos(first[1], p2);
    return `${cellName(s1.r, s1.c)}:${cellName(s2.r, s2.c)}`;
  });
};

// ---------- 숫자 표시 형식 ----------

/** 표시 형식: 화면 이름, 엑셀 형식 문자열 */
export const NUMBER_FORMATS = {
  comma: { label: '1,234', excel: '#,##0' },
  decimal2: { label: '1,234.00', excel: '#,##0.00' },
  currency: { label: '₩1,234', excel: '"₩"#,##0' },
  percent: { label: '12%', excel: '0%' },
};

const numberFormatters = {
  comma: new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }),
  decimal2: new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  currency: new Intl.NumberFormat('ko-KR', { style: 'currency', currency: 'KRW' }),
  percent: new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 0 }),
};

/** 셀 값을 표시 형식(fmt)에 맞춰 문자열로. 숫자가 아니면 기본 표시 */
export const formatCell = (v, fmt) => {
  if (typeof v !== 'number' || !numberFormatters[fmt]) return formatValue(v);
  return numberFormatters[fmt].format(v);
};

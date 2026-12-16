// 다른 사람이 보낸 시트·그림 데이터 검사
import { cleanRaw, cleanStyle, cleanMerges, safeSheetMaps } from '../../main/resources/static/js/sheet/validate.js';
import { cleanShape, safeShapeMap } from '../../main/resources/static/js/draw/validate.js';

const same = (actual, expected, what = '') => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what} 기대 ${e}, 실제 ${a}`);
};
const IMG = '/api/images/0123456789abcdef0123456789abcdef';

export const tests = [
  ['셀 값: 문자열만, 숫자·참거짓은 글자로, 나머지는 없는 칸', () => {
    same(cleanRaw('=A1+1'), '=A1+1');
    same(cleanRaw(12), '12');
    same(cleanRaw(true), 'TRUE');
    for (const bad of [null, undefined, {}, [], NaN]) same(cleanRaw(bad), null, JSON.stringify(bad));
    same(cleanRaw('x'.repeat(6000)).length, 5000);
  }],
  ['서식: 아는 항목만, 색은 #hex만', () => {
    same(cleanStyle({ bold: true, align: 'center', fill: '#fde68a', fmt: 'currency' }), { bold: true, align: 'center', fmt: 'currency', fill: '#fde68a' });
    same(cleanStyle({ fill: 'url(https://evil.example/x)', color: 'red;x', align: 'evil' }), null);
    same(cleanStyle('bold'), null);
  }],
  ['병합: 표 안으로 자르고, 이상한 키·크기는 버림', () => {
    same(cleanMerges([['98,24', { rs: 1e9, cs: 5 }]], 100, 26), [['98,24', { rs: 2, cs: 2 }]]);
    same(cleanMerges([['-1,0', { rs: 2, cs: 2 }], ['a', { rs: 2, cs: 2 }], ['0,0', { rs: -3, cs: 2 }], ['1,1', { rs: 1.5, cs: 2 }], ['2,2', null]], 100, 26), []);
    same(cleanMerges([['3,3', { rs: 1, cs: 1 }]], 100, 26), [], '1칸 병합');
  }],
  ['병합: 겹치면 위·왼쪽 것만 (입력 순서와 무관)', () => {
    const a = ['0,0', { rs: 2, cs: 2 }];
    const b = ['1,1', { rs: 2, cs: 2 }];
    const c = ['5,0', { rs: 2, cs: 2 }];
    same(cleanMerges([b, a, c], 100, 26), [a, c]);
    same(cleanMerges([a, c, b], 100, 26), [a, c]);
  }],
  ['시트 Map 감싸개: 읽을 때 거르고 쓰기는 원래 Map에', () => {
    const cells = new Map([['0,0', 'a'], ['0,1', { evil: 1 }]]);
    const v = safeSheetMaps({ cells, styles: new Map(), merges: new Map(), cols: new Map(), extras: new Map() }, 100, 26);
    same([...v.cells.entries()], [['0,0', 'a']]);
    same(v.cells.get('0,1'), undefined);
    v.cells.set('1,0', 'b');
    same(cells.get('1,0'), 'b');
    same(v.cells.size, 3, '크기는 원래 Map');
  }],
  ['도형: 정상 도형은 그대로', () => {
    const rect = { type: 'rect', x: 1, y: 2, w: 3, h: 4, stroke: '#111827', width: 2, fill: '#ffffff', layer: 'base' };
    same(cleanShape(rect), { type: 'rect', stroke: '#111827', x: 1, y: 2, w: 3, h: 4, width: 2, fill: '#ffffff', layer: 'base' });
    same(cleanShape({ type: 'pen', points: [[0, 0, 0.5], [1, 1, 0.7]], stroke: '#000', width: 3 }).points, [[0, 0, 0.5], [1, 1, 0.7]]);
    same(cleanShape({ type: 'image', src: IMG, x: 0, y: 0, w: 10, h: 10 }).src, IMG);
    same(cleanShape({ type: 'arrow', points: [[0, 0], [5, 5]], from: 'a', head: 'both', stroke: '#000', width: 2 }).from, 'a');
  }],
  ['도형: 외부 이미지 주소·형식이 틀린 도형은 null', () => {
    for (const bad of [
      null, 'rect', [], { type: 'evil' },
      { type: 'image', src: 'https://evil.example/x.png', x: 0, y: 0, w: 1, h: 1 },
      { type: 'image', src: 'javascript:alert(1)', x: 0, y: 0, w: 1, h: 1 },
      { type: 'rect', x: 'a', y: 0, w: 1, h: 1 },
      { type: 'rect', x: 0, y: 0, w: -1, h: 1 },
      { type: 'pen', points: 'abc' },
      { type: 'pen', points: [[0, 0], null] },
      { type: 'line', points: [[0, 0]] },
      { type: 'text', x: Infinity, y: 0, text: 'a' },
    ]) same(cleanShape(bad), null, JSON.stringify(bad));
  }],
  ['도형: 이상한 색·굵기·글자 크기는 기본값으로', () => {
    const s = cleanShape({ type: 'rect', x: 0, y: 0, w: 1, h: 1, stroke: 'url(x)', fill: 'red;x', width: 1e9 });
    same([s.stroke, s.fill, s.width], ['#111827', undefined, 2]);
    same(cleanShape({ type: 'text', x: 0, y: 0, text: 42, size: -5 }), { type: 'text', stroke: '#111827', x: 0, y: 0, text: '', size: 20 });
  }],
  ['도형 Map 감싸개: 형식이 틀린 도형은 없는 것으로', () => {
    const m = new Map([['a', { type: 'rect', x: 0, y: 0, w: 1, h: 1 }], ['b', { type: 'evil' }]]);
    const v = safeShapeMap(m);
    same([...v.keys()], ['a']);
    same(v.has('b'), false);
    same(v.get('b'), undefined);
  }],
];

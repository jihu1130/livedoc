// 스프레드시트 데이터 도구 테스트: 정렬, 필터, 조건부 서식, 차트
import {
  compareValues, sortedRows, dataRegion, looksLikeHeader, distinctValues, hiddenRows, matchRule, ruleStyleAt,
  describeRule, shiftRange, chartData, chartSvg, niceScale,
} from '../../main/resources/static/js/sheet/data.js';
import { CellError, retargetRow } from '../../main/resources/static/js/sheet/formula.js';

const same = (actual, expected, what = '') => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what} 기대 ${e}, 실제 ${a}`);
};
/** 2차원 배열 → valueAt */
const grid = (rows) => (r, c) => rows[r]?.[c] ?? null;

export const tests = [
  ['값 비교: 숫자 < 글자 < 참거짓 < 오류 < 빈 칸', () => {
    const vals = [null, new CellError('#DIV/0!'), true, '나', 10, '가', 2];
    same(vals.sort(compareValues).map((v) => (v instanceof CellError ? v.code : v)), [2, 10, '가', '나', true, '#DIV/0!', null]);
    same(compareValues('item2', 'item10') < 0, true, '숫자 섞인 글자는 숫자 크기대로');
  }],
  ['정렬: 오름·내림차순, 같은 값은 원래 순서, 빈 칸은 항상 아래', () => {
    const v = grid([['이름', '점수'], ['가', 30], ['나', null], ['다', 10], ['라', 30]]);
    same(sortedRows(1, 4, 1, false, v), [3, 1, 4, 2]);
    same(sortedRows(1, 4, 1, true, v), [1, 4, 3, 2]);
    same(sortedRows(1, 4, 0, true, v), [4, 3, 2, 1]);
  }],
  ['정렬할 때 같은 행 참조는 새 행으로', () => {
    same(retargetRow('A2*B2+SUM(A2:C2)', 1, 4), 'A5*B5+SUM(A5:C5)');
    same(retargetRow('A1+B2+시트2!A2+"A2"', 1, 4), 'A1+B5+시트2!A2+"A2"');
    same(retargetRow('SUM(A1:A2)', 1, 4), 'SUM(A1:A2)', '여러 행 범위는 그대로');
  }],
  ['데이터 덩어리 찾기', () => {
    const rows = [
      ['a', 'b', null, null],
      [1, 2, null, 'x'],
      [3, null, null, null],
      [null, null, null, null],
      ['z', null, null, null],
    ];
    const has = (r, c) => rows[r]?.[c] != null;
    same(dataRegion(1, 1, has, 5, 4), { r1: 0, c1: 0, r2: 2, c2: 1 });
    same(dataRegion(1, 3, has, 5, 4), { r1: 1, c1: 3, r2: 1, c2: 3 }, '빈 열로 떨어진 칸');
    same(dataRegion(4, 0, has, 5, 4), { r1: 4, c1: 0, r2: 4, c2: 0 });
  }],
  ['제목 줄 알아보기', () => {
    same(looksLikeHeader(['이름', '점수'], ['가', 3]), true);
    same(looksLikeHeader(['가', '나'], ['다', '라']), false);
    same(looksLikeHeader(['가', '나'], ['다', '라'], true), true, '굵으면 제목');
    same(looksLikeHeader(['이름', null], ['가', 3]), false, '빈 칸이 있으면 아님');
  }],
  ['필터: 값 목록과 숨길 행', () => {
    const v = grid([['분류', '금액'], ['식비', 1000], ['교통', 500], ['식비', 2000], [null, 10]]);
    same(distinctValues(1, 4, 0, v), ['교통', '식비', '(빈 칸)']);
    same(distinctValues(1, 4, 1, v), ['10', '500', '1000', '2000']);
    const f = { r1: 0, c1: 0, r2: 4, c2: 1, hide: { 0: ['식비'] } };
    same([...hiddenRows(f, v)], [1, 3]);
    same([...hiddenRows({ ...f, hide: { 0: ['(빈 칸)'], 1: ['500'] } }, v)], [2, 4]);
    same([...hiddenRows({ ...f, hide: {} }, v)], []);
  }],
  ['조건부 서식: 조건 맞추기', () => {
    same(matchRule({ op: 'gt', a: '100' }, 150), true);
    same(matchRule({ op: 'gt', a: '100' }, 100), false);
    same(matchRule({ op: 'gte', a: '100' }, 100), true);
    same(matchRule({ op: 'lt', a: '0' }, -1), true);
    same(matchRule({ op: 'between', a: '10', b: '1' }, 5), true, '거꾸로 써도');
    same(matchRule({ op: 'eq', a: '식비' }, '식비'), true);
    same(matchRule({ op: 'eq', a: '3' }, 3), true);
    same(matchRule({ op: 'ne', a: '식비' }, '교통'), true);
    same(matchRule({ op: 'contains', a: '커피' }, '아침 커피'), true);
    same(matchRule({ op: 'gt', a: '1' }, '글자'), false);
    same(matchRule({ op: 'gt', a: '-5' }, null), false, '빈 칸은 안 맞음');
    same(matchRule({ op: 'error' }, new CellError('#DIV/0!')), true);
  }],
  ['조건부 서식: 범위와 순서', () => {
    const rules = [
      { r1: 0, c1: 0, r2: 9, c2: 0, op: 'gt', a: '100', fill: 'red' },
      { r1: 0, c1: 0, r2: 9, c2: 0, op: 'gt', a: '0', fill: 'green' },
    ];
    same(ruleStyleAt(rules, 1, 0, 500), { fill: 'red' });
    same(ruleStyleAt(rules, 1, 0, 5), { fill: 'green' });
    same(ruleStyleAt(rules, 1, 1, 500), null, '범위 밖');
    same(describeRule({ r1: 1, c1: 1, r2: 9, c2: 1, op: 'gt', a: '100' }), 'B2:B10 > 100');
  }],
  ['범위 옮기기 (행·열 삽입/삭제)', () => {
    const rg = { r1: 2, c1: 1, r2: 5, c2: 3, x: 1 };
    same(shiftRange(rg, 'row', 0, 2), { r1: 4, c1: 1, r2: 7, c2: 3, x: 1 });
    same(shiftRange(rg, 'row', 3, 1), { r1: 2, c1: 1, r2: 6, c2: 3, x: 1 }, '안쪽에 넣으면 늘어남');
    same(shiftRange(rg, 'col', 2, -1), { r1: 2, c1: 1, r2: 5, c2: 2, x: 1 }, '일부를 지우면 줄어듦');
    same(shiftRange(rg, 'row', 2, -4), null, '다 지우면 없어짐');
  }],
  ['차트 데이터: 제목 행과 항목 열', () => {
    const v = grid([['월', '수입', '지출'], ['1월', 100, 80], ['2월', 120, '없음']]);
    same(chartData({ r1: 0, c1: 0, r2: 2, c2: 2 }, v), {
      labels: ['1월', '2월'],
      series: [{ name: '수입', values: [100, 120] }, { name: '지출', values: [80, null] }],
    });
    same(chartData({ r1: 0, c1: 0, r2: 2, c2: 2 }, grid([['항목', '분류', '금액'], ['커피', '식비', 4500], ['버스', '교통', 1500]])),
      { labels: ['커피', '버스'], series: [{ name: '금액', values: [4500, 1500] }] }, '글자 열은 빠짐');
    same(chartData({ r1: 0, c1: 0, r2: 1, c2: 0 }, grid([[5], [7]])), { labels: ['1', '2'], series: [{ name: 'A열', values: [5, 7] }] });
  }],
  ['차트 그리기', () => {
    same(niceScale(3, 87).ticks, [0, 20, 40, 60, 80, 100]);
    same(niceScale(-30, 10).lo, -30);
    const data = { labels: ['가', '나'], series: [{ name: '값', values: [3, 5] }] };
    for (const type of ['bar', 'line', 'pie']) {
      const svg = chartSvg(data, type);
      if (!svg.startsWith('<svg') || svg.includes('NaN')) throw new Error(`${type} 그림이 이상함`);
    }
    same((chartSvg(data, 'bar').match(/<rect[^>]*><title>/g) || []).length, 2, '막대 2개');
    same((chartSvg(data, 'pie').match(/<path/g) || []).length, 2, '조각 2개');
    if (!chartSvg({ labels: [], series: [] }, 'bar').includes('숫자가 있는 칸')) throw new Error('빈 차트 안내');
  }],
];

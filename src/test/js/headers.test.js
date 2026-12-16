// 문서 머리글·바닥글·쪽 번호 테스트
import { normalizeSetup, pageDecor, isEmptySetup, printCss } from '../../main/resources/static/js/doc/headers.js';

const same = (actual, expected, what = '') => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what} 기대 ${e}, 실제 ${a}`);
};
const has = (text, part) => { if (!text.includes(part)) throw new Error(`'${part}'가 없음: ${text}`); };

export const tests = [
  ['설정 정리: 모르는 값은 기본값', () => {
    same(normalizeSetup({}), { header: '', footer: '', pageNumber: 'none', skipFirst: false });
    same(normalizeSetup({ pageNumber: 'top', header: 'x'.repeat(200) }).pageNumber, 'none');
    same(normalizeSetup({ header: 'x'.repeat(200) }).header.length, 120);
  }],
  ['설정 정리: 글자가 아닌 머리글은 예외 없이 빈 글자', () => {
    same(normalizeSetup({ header: { toString: null }, footer: 42 }), { header: '', footer: '42', pageNumber: 'none', skipFirst: false });
  }],
  ['쪽마다 보일 것, 첫 쪽 빼기', () => {
    const s = { header: '보고서', footer: '회사', pageNumber: 'right' };
    same(pageDecor(s, 0), { header: '보고서', footer: '회사', number: '1' });
    same(pageDecor(s, 4).number, '5');
    same(pageDecor({ ...s, skipFirst: true }, 0), { header: '', footer: '', number: '' });
    same(pageDecor({ ...s, skipFirst: true }, 1).number, '2', '쪽 번호는 그대로 2부터');
    same(pageDecor({ header: 'a' }, 0).number, '', '쪽 번호 없음');
    same(isEmptySetup({ skipFirst: true }), true);
    same(isEmptySetup({ pageNumber: 'center' }), false);
  }],
  ['인쇄용 CSS', () => {
    same(printCss({}), '', '비어 있으면 없음');
    const css = printCss({ header: String.raw`그의 "보고서"\끝`, pageNumber: 'center', skipFirst: true });
    has(css, String.raw`@top-left { content: "그의 \"보고서\"\\끝"`);
    has(css, '@bottom-center { content: counter(page)');
    has(css, '@page :first');
    has(printCss({ footer: 'f', pageNumber: 'right' }), '@bottom-right { content: counter(page)');
  }],
];

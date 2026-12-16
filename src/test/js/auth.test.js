// 로그인 후 돌아갈 주소 검사 (외부 사이트로 보내지 않기)
import { safeNext } from '../../main/resources/static/js/auth.js';

const same = (actual, expected, what = '') => {
  if (actual !== expected) throw new Error(`${what} 기대 ${JSON.stringify(expected)}, 실제 ${JSON.stringify(actual)}`);
};

export const tests = [
  ['같은 사이트 경로는 그대로', () => {
    same(safeNext('/'), '/');
    same(safeNext('/doc/abc123?x=1#top'), '/doc/abc123?x=1#top');
    same(safeNext('/login.html?next=%2Fdoc%2Fa'), '/login.html?next=%2Fdoc%2Fa', '인코딩된 값은 경로 안의 글자일 뿐');
  }],
  ['다른 사이트로 해석될 수 있는 주소는 처음 화면으로', () => {
    for (const bad of ['//evil.com', '/\\evil.com', '/\\/evil.com', '\\\\evil.com', '/\t/evil.com', '/\n/evil.com',
      ' /evil', 'https://evil.com', 'javascript:alert(1)', 'evil.com', '', null, undefined]) {
      same(safeNext(bad), '/', JSON.stringify(bad));
    }
  }],
];

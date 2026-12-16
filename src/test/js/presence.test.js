// 다른 사람이 보낸 접속자 정보 검사
import { sanitizeUser } from '../../main/resources/static/js/common/presence.js';

const same = (actual, expected, what = '') => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what} 기대 ${e}, 실제 ${a}`);
};

export const tests = [
  ['정상 값은 그대로', () => {
    const u = { name: '멋진 사자', color: '#e11d48', joinedAt: 5, member: false };
    same(sanitizeUser(u), u);
    same(sanitizeUser({ name: 'a', color: 'hsl(120, 70%, 45%)' }).color, 'hsl(120, 70%, 45%)', '생성한 hsl 색');
    same(sanitizeUser({ name: 'a', color: '#abc', account: 'kim' }).account, 'kim');
  }],
  ['이름: 문자열이 아니면 글자로, 20자까지, 제어 문자 제거, 비면 기본 이름', () => {
    same(sanitizeUser({ name: 12345 }).name, '12345');
    same(sanitizeUser({ name: { toString: null } }).name, '이름 없음', '객체도 예외 없이');
    same(sanitizeUser({ name: 'x'.repeat(50) }).name.length, 20);
    same(sanitizeUser({ name: 'a\u0000b\nc' }).name, 'abc');
    same(sanitizeUser({ name: '   ' }).name, '이름 없음');
  }],
  ['색: 허용 형식이 아니면 기본 색 (url() 등 막기)', () => {
    for (const bad of ['url(https://evil.example/x.png)', 'red; background:url(x)', '#12', 'hsl(1,2,3)', 42, null]) {
      same(sanitizeUser({ name: 'a', color: bad }).color, '#64748b', JSON.stringify(bad));
    }
  }],
  ['user가 객체가 아니면 null, 숫자가 아닌 joinedAt은 0', () => {
    same(sanitizeUser(null), null);
    same(sanitizeUser('x'), null);
    same(sanitizeUser({ name: 'a', joinedAt: 'soon' }).joinedAt, 0);
  }],
];

// 로그인 상태 (첫 화면·문서 화면·로그인 화면 공통)

let mePromise;

/** 로그인한 회원 {username, nickname} 또는 null */
export const getMe = () => {
  mePromise ??= fetch('/api/auth/me')
    .then((res) => (res.ok ? res.json() : { user: null }))
    .then((body) => body.user)
    .catch(() => null);
  return mePromise;
};

export const logout = async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  location.reload();
};

/**
 * 로그인 후 돌아갈 주소(next)를 같은 사이트 안의 경로로만 허용한다. 아니면 '/'.
 * 브라우저는 "/\evil.com"의 \를 /로 바꾸고, 탭·줄바꿈은 지운 뒤 해석해서
 * "//evil.com"(다른 사이트)이 될 수 있으므로 \와 공백·제어 문자는 모두 거절한다.
 */
export const safeNext = (raw) => {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return '/';
  if (/[\\\u0000- \u007f]/.test(raw)) return '/';
  if (raw.startsWith('//')) return '/';
  return raw;
};

/** 로그인 후 지금 페이지로 돌아오는 로그인 화면 주소 */
export const loginUrl = () => `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;

/**
 * 상단 오른쪽 로그인 영역: 로그인 전엔 "로그인" 버튼, 후엔 "별명 · 로그아웃".
 * library: 로그인했을 때 "내 문서함" 링크도 보여줄지
 */
export const renderAuthBox = async (el, { library = false } = {}) => {
  const user = await getMe();
  if (!user) {
    const a = document.createElement('a');
    a.className = 'btn';
    a.href = loginUrl();
    a.textContent = '로그인';
    el.replaceChildren(a);
    return;
  }
  // 별명을 누르면 계정 설정 (비밀번호 바꾸기, 탈퇴)
  const name = document.createElement('a');
  name.className = 'auth-name';
  name.href = '/account.html';
  name.textContent = user.nickname;
  name.title = `아이디: ${user.username} · 계정 설정`;
  const out = document.createElement('button');
  out.className = 'btn';
  out.type = 'button';
  out.textContent = '로그아웃';
  out.addEventListener('click', logout);
  const items = [name, out];
  if (library) {
    const lib = document.createElement('a');
    lib.className = 'btn';
    lib.href = '/docs.html';
    lib.textContent = '내 문서함';
    items.unshift(lib);
  }
  el.replaceChildren(...items);
};

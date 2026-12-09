// 로그인 / 회원가입 화면

const params = new URLSearchParams(location.search);
// 로그인 후 돌아갈 곳: 같은 사이트 안의 경로만 허용 (외부 주소로 보내는 것 방지)
const nextRaw = params.get('next') || '/';
const next = nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : '/';

const form = document.getElementById('auth-form');
const username = document.getElementById('username');
const nickname = document.getElementById('nickname');
const password = document.getElementById('password');
const errorEl = document.getElementById('auth-error');
const submit = document.getElementById('submit');
const heading = document.getElementById('auth-heading');
const switchText = document.getElementById('switch-text');
const switchBtn = document.getElementById('switch-mode');
const passwordHint = document.getElementById('password-hint');

let mode = params.get('mode') === 'signup' ? 'signup' : 'login';

// 로그인 ↔ 회원가입: 같은 양식에서 별명 칸과 문구만 바꾼다. 주소에도 남겨 새로고침해도 유지
const setMode = (m, { focus = false } = {}) => {
  mode = m;
  const signup = mode === 'signup';
  const title = signup ? '회원가입' : '로그인';
  heading.textContent = title;
  switchText.textContent = signup ? '이미 계정이 있나요?' : '아직 계정이 없나요?';
  switchBtn.textContent = signup ? '로그인' : '회원가입';
  form.querySelector('.signup-only').hidden = !signup;
  password.autocomplete = signup ? 'new-password' : 'current-password';
  passwordHint.hidden = !signup; // 규칙은 새로 만들 때만 안내
  submit.textContent = signup ? '가입하고 시작하기' : '로그인';
  document.title = `${title} · LiveDoc`;
  errorEl.textContent = '';
  const url = new URL(location.href);
  if (signup) url.searchParams.set('mode', 'signup'); else url.searchParams.delete('mode');
  history.replaceState(null, '', url);
  if (focus) username.focus();
};
switchBtn.addEventListener('click', () => setMode(mode === 'signup' ? 'login' : 'signup', { focus: true }));
setMode(mode);

// 비밀번호 보기·숨기기
const toggle = document.getElementById('toggle-password');
toggle.addEventListener('click', () => {
  const show = password.type === 'password';
  password.type = show ? 'text' : 'password';
  toggle.textContent = show ? '숨기기' : '보기';
  toggle.setAttribute('aria-pressed', String(show));
  password.focus();
});

// 서버와 같은 규칙으로 미리 확인
const USERNAME = /^[A-Za-z0-9]{3,20}$/;
const PASSWORD = /^[\x21-\x7E]{8,72}$/;

const validate = () => {
  if (!USERNAME.test(username.value.trim())) return '아이디는 영문·숫자 3~20자로 입력하세요.';
  if (mode === 'signup' && !PASSWORD.test(password.value)) return '비밀번호는 영문·숫자·특수문자로 8자 이상 입력하세요.';
  if (!password.value) return '비밀번호를 입력하세요.';
  return '';
};

form.addEventListener('input', () => { errorEl.textContent = ''; });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const problem = validate();
  if (problem) {
    errorEl.textContent = problem;
    return;
  }
  submit.disabled = true;
  try {
    const body = {
      username: username.value.trim(),
      password: password.value,
      rememberMe: document.getElementById('remember-me').checked,
    };
    if (mode === 'signup') body.nickname = nickname.value.trim();
    const res = await fetch(`/api/auth/${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({}));
      errorEl.textContent = error || '요청을 처리하지 못했습니다.';
      return;
    }
    location.href = next;
  } catch {
    errorEl.textContent = '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.';
  } finally {
    submit.disabled = false;
  }
});

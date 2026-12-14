// 계정 설정: 비밀번호 바꾸기, 탈퇴
import { getMe, loginUrl } from './auth.js';

const user = await getMe();
if (!user) location.replace(loginUrl());

document.getElementById('account-who').textContent = `${user.nickname} (아이디: ${user.username})`;
document.getElementById('account-username').value = user.username; // 비밀번호 관리자가 어느 계정인지 알도록

/** 서버에 보내고, 실패하면 서버가 알려준 이유를 돌려준다 (성공하면 null) */
const send = async (method, url, body) => {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return null;
    if (res.status === 401) { location.replace(loginUrl()); return ''; }
    const data = await res.json().catch(() => ({}));
    return data.error || '처리하지 못했습니다. 잠시 뒤 다시 시도하세요.';
  } catch {
    return '서버에 연결하지 못했습니다.';
  }
};

// ---------- 비밀번호 바꾸기 ----------
const pwForm = document.getElementById('password-form');
const current = document.getElementById('current-password');
const next = document.getElementById('new-password');
const next2 = document.getElementById('new-password2');
const pwError = document.getElementById('password-error');
const pwOk = document.getElementById('password-ok');
pwForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  pwError.textContent = '';
  pwOk.textContent = '';
  if (!current.value) { pwError.textContent = '지금 비밀번호를 입력하세요.'; current.focus(); return; }
  if (next.value !== next2.value) { pwError.textContent = '새 비밀번호가 서로 다릅니다.'; next2.focus(); return; }
  const button = pwForm.querySelector('button[type=submit]');
  button.disabled = true;
  const error = await send('PUT', '/api/auth/password', { current: current.value, next: next.value });
  button.disabled = false;
  if (error) { pwError.textContent = error; return; }
  pwForm.reset();
  document.getElementById('account-username').value = user.username;
  pwOk.textContent = '비밀번호를 바꿨습니다. 다른 브라우저·PC의 로그인은 끝났습니다.';
});

// ---------- 탈퇴 ----------
const delForm = document.getElementById('delete-form');
const delPassword = document.getElementById('delete-password');
const delConfirm = document.getElementById('delete-confirm');
const delError = document.getElementById('delete-error');
delForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  delError.textContent = '';
  if (!delConfirm.checked) { delError.textContent = '안내를 확인했다면 체크하세요.'; return; }
  if (!delPassword.value) { delError.textContent = '비밀번호를 입력하세요.'; delPassword.focus(); return; }
  const button = delForm.querySelector('button[type=submit]');
  button.disabled = true;
  const error = await send('DELETE', '/api/auth/me', { password: delPassword.value });
  button.disabled = false;
  if (error) { delError.textContent = error; return; }
  location.replace('/?deleted=1');
});

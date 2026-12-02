import { newRoomId, docUrl, parseRoomId } from './room.js';
import { recentDocs } from './recent.js';

// 예전 주소(/?room=xxx)로 들어오면 새 주소로 이동
const legacy = new URLSearchParams(location.search).get('room');
if (legacy && parseRoomId(legacy)) location.replace(docUrl(legacy));

// ---------- 새 문서 ----------
document.getElementById('create').addEventListener('click', () => {
  location.href = docUrl(newRoomId());
});

// ---------- 코드로 들어가기 ----------
const form = document.getElementById('join-form');
const input = document.getElementById('code');
const errorEl = document.getElementById('join-error');
const submitBtn = form.querySelector('button');

const showError = (msg) => {
  errorEl.textContent = msg;
  input.classList.toggle('invalid', !!msg);
};
input.addEventListener('input', () => showError(''));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const roomId = parseRoomId(input.value);
  if (!roomId) {
    showError('문서 코드는 영문, 숫자, -, _ 로 된 64자 이하입니다.');
    return;
  }
  submitBtn.disabled = true;
  try {
    const res = await fetch(`/api/docs/${roomId}/exists`);
    const { exists } = await res.json();
    if (!exists) {
      showError(`"${roomId}" 문서를 찾을 수 없습니다. 코드를 다시 확인하세요.`);
      return;
    }
    location.href = docUrl(roomId);
  } catch {
    showError('서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.');
  } finally {
    submitBtn.disabled = false;
  }
});

// ---------- 최근 문서 ----------
const recent = recentDocs.list();
if (recent.length) {
  const list = document.getElementById('recent-list');
  list.replaceChildren(...recent.map(({ roomId, title, visitedAt }) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = docUrl(roomId);
    const name = document.createElement('span');
    name.className = 'recent-title';
    name.textContent = title || '제목 없는 문서';
    const meta = document.createElement('span');
    meta.className = 'recent-meta';
    meta.textContent = `${roomId} · ${new Date(visitedAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })}`;
    a.append(name, meta);
    li.append(a);
    return li;
  }));
  document.getElementById('recent-card').hidden = false;
}

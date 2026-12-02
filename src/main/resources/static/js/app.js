import * as Y from 'yjs';
import Quill from 'quill';
import QuillCursors from 'quill-cursors';
import { QuillBinding } from 'y-quill';
import {
  Awareness,
  encodeAwarenessUpdate,
  applyAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';

Quill.register('modules/cursors', QuillCursors);

// ---------- 문서(방) ID ----------
// 주소의 ?room=xxx 로 문서를 구분. 없으면 새 ID를 만들어 주소에 붙임
const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const newRoomId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 10);

const params = new URLSearchParams(location.search);
let roomId = params.get('room');
if (!roomId || !ROOM_ID_PATTERN.test(roomId)) {
  roomId = newRoomId();
  params.set('room', roomId);
  history.replaceState(null, '', `${location.pathname}?${params}`);
}
document.getElementById('room-id').textContent = roomId;
document.title = `LiveDoc · ${roomId}`;

// ---------- 알림 ----------
const toastEl = document.getElementById('toast');
let toastTimer;
const toast = (msg) => {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
};

// ---------- 상단 버튼 ----------
document.getElementById('copy-link').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    toast('링크를 복사했습니다. 같이 편집할 사람에게 보내세요.');
  } catch {
    prompt('이 링크를 복사하세요', location.href);
  }
});

document.getElementById('new-doc').addEventListener('click', () => {
  window.open(`${location.pathname}?room=${newRoomId()}`, '_blank');
});

// ---------- 에디터 ----------
const quill = new Quill('#editor', {
  theme: 'snow',
  placeholder: '여기에 입력하세요...',
  modules: {
    cursors: { transformOnTextChange: true }, // 다른 사람 커서 표시
    toolbar: [
      [{ header: [1, 2, 3, false] }],
      ['bold', 'italic', 'underline', 'strike'],
      [{ color: [] }, { background: [] }],
      [{ list: 'ordered' }, { list: 'bullet' }, { list: 'check' }],
      ['blockquote', 'code-block', 'link'],
      [{ align: [] }],
      ['clean'],
    ],
    history: { userOnly: true }, // 실행 취소는 내 입력만
  },
});

// ---------- Yjs 문서 + 접속자 상태(Awareness) ----------
const doc = new Y.Doc();
const ytext = doc.getText('memo');
const awareness = new Awareness(doc);
// Quill <-> Y.Text 양방향 연결(서식 포함) + 내 커서 위치를 awareness로 공유
new QuillBinding(ytext, quill, awareness);

// ---------- 내 정보 (이름·색) ----------
const COLORS = ['#e11d48', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#c026d3'];
const ANIMALS = ['호랑이', '토끼', '고양이', '여우', '판다', '수달', '펭귄', '다람쥐', '부엉이', '고래'];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const loadMe = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('livedoc-user'));
    if (saved?.name && saved?.color) return saved;
  } catch { /* 저장된 값이 없거나 깨짐 */ }
  return { name: `익명의 ${pick(ANIMALS)}`, color: pick(COLORS) };
};
let me = loadMe();
const saveMe = () => localStorage.setItem('livedoc-user', JSON.stringify(me));
saveMe();
awareness.setLocalStateField('user', me); // y-quill이 user.name / user.color 로 커서를 그림

const initial = (name) => (name.trim()[0] || '?').toUpperCase();
const avatar = (user, title) => {
  const el = document.createElement('span');
  el.className = 'avatar';
  el.style.background = user.color;
  el.textContent = initial(user.name);
  el.title = title ?? user.name;
  return el;
};

const meBtn = document.getElementById('me');
const renderMe = () => {
  const a = meBtn.querySelector('.avatar');
  a.style.background = me.color;
  a.textContent = initial(me.name);
  meBtn.querySelector('.name').textContent = me.name;
};
renderMe();

meBtn.addEventListener('click', () => {
  const name = prompt('표시할 이름을 입력하세요', me.name)?.trim();
  if (!name) return;
  me = { ...me, name: name.slice(0, 20) };
  saveMe();
  renderMe();
  awareness.setLocalStateField('user', me);
});

// ---------- 접속자 목록 ----------
const usersEl = document.getElementById('users');
const MAX_AVATARS = 5;
const renderUsers = () => {
  const others = [...awareness.getStates()]
    .filter(([id, state]) => id !== doc.clientID && state.user)
    .map(([, state]) => state.user);
  usersEl.replaceChildren(...others.slice(0, MAX_AVATARS).map((u) => avatar(u)));
  if (others.length > MAX_AVATARS) {
    const rest = others.slice(MAX_AVATARS);
    const more = avatar({ name: `+${rest.length}`, color: '' }, rest.map((u) => u.name).join(', '));
    more.classList.add('more');
    more.textContent = `+${rest.length}`;
    usersEl.append(more);
  }
  usersEl.title = others.length ? `함께 편집 중: ${others.map((u) => u.name).join(', ')}` : '';
};
awareness.on('change', renderUsers);

// ---------- 연결 상태 표시 ----------
const statusEl = document.getElementById('status');
const setStatus = (state, label) => {
  statusEl.className = `status ${state}`;
  statusEl.querySelector('.label').textContent = label;
};

// ---------- 서버 통신 ----------
// 바이너리 메시지 = [종류 1바이트] + [데이터]
const TYPE_UPDATE = 0;
const TYPE_SNAPSHOT = 1;
const TYPE_AWARENESS = 2;

const wsProtocol = location.protocol === 'https:' ? 'wss' : 'ws';
const ws = new WebSocket(`${wsProtocol}://${location.host}/ws/${roomId}`);
ws.binaryType = 'arraybuffer';

const send = (type, data) => {
  if (ws.readyState !== WebSocket.OPEN) return;
  const msg = new Uint8Array(data.length + 1);
  msg[0] = type;
  msg.set(data, 1);
  ws.send(msg);
};
const sendMyAwareness = () => send(TYPE_AWARENESS, encodeAwarenessUpdate(awareness, [doc.clientID]));

ws.onopen = () => {
  setStatus('online', '연결됨');
  sendMyAwareness(); // 연결 전에 정한 이름·색을 알림
};
ws.onclose = () => {
  setStatus('offline', '연결 끊김');
  // 끊기면 다른 사람 커서·목록은 더 이상 갱신되지 않으므로 지움
  const others = [...awareness.getStates().keys()].filter((id) => id !== doc.clientID);
  removeAwarenessStates(awareness, others, 'remote');
};

ws.onmessage = (e) => {
  if (typeof e.data === 'string') {
    if (e.data === 'snapshot') {
      // 스냅샷 요청: 현재 문서 전체를 하나의 업데이트로 만들어 전송
      send(TYPE_SNAPSHOT, Y.encodeStateAsUpdate(doc));
    } else if (e.data === 'awareness-query') {
      // 새 접속자가 들어옴: 내 상태를 다시 알림
      sendMyAwareness();
    } else if (e.data.startsWith('leave:')) {
      // 누군가 나감: 커서·목록에서 제거
      const id = Number(e.data.slice('leave:'.length));
      if (id !== doc.clientID) removeAwarenessStates(awareness, [id], 'remote');
    }
    return;
  }
  const msg = new Uint8Array(e.data);
  const data = msg.subarray(1);
  if (msg[0] === TYPE_UPDATE) Y.applyUpdate(doc, data, 'remote');
  else if (msg[0] === TYPE_AWARENESS) applyAwarenessUpdate(awareness, data, 'remote');
};

// 내 문서 변경을 서버로 전송 (서버에서 받은 것은 다시 보내지 않음)
doc.on('update', (update, origin) => {
  if (origin !== 'remote') send(TYPE_UPDATE, update);
});

// 내 상태(커서 이동·이름 변경, 주기적 갱신)를 서버로 전송
awareness.on('update', ({ added, updated, removed }, origin) => {
  if (origin !== 'local') return;
  send(TYPE_AWARENESS, encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]));
});

// 창을 닫을 때 내 커서를 다른 사람 화면에서 바로 지움
window.addEventListener('pagehide', () => removeAwarenessStates(awareness, [doc.clientID], 'local'));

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
import { docExists, parseRoomId } from './room.js';
import { recentDocs } from './recent.js';
import { getMe, renderAuthBox } from './auth.js';

Quill.register('modules/cursors', QuillCursors);

/** 없는 문서: 편집 화면 대신 안내를 보여주고 멈춘다 */
const showNotFound = () => {
  document.querySelector('main.page').outerHTML = `
    <main class="not-found">
      <h2>문서를 찾을 수 없습니다</h2>
      <p>주소나 문서 코드를 다시 확인하세요. 새 문서는 처음 화면에서 만들 수 있습니다.</p>
      <a class="btn primary large" href="/">처음 화면으로</a>
    </main>`;
  for (const id of ['users', 'me', 'status', 'copy-link', 'room-id']) document.getElementById(id)?.remove();
};

// ---------- 문서(방) 코드 ----------
// 주소 /doc/{문서 코드} 로 문서를 구분. 만들지 않은 문서는 열 수 없다
const roomId = parseRoomId(location.pathname);
if (!roomId) {
  location.replace('/');
  throw new Error('invalid document code');
}
renderAuthBox(document.getElementById('auth-box'));
if (!(await docExists(roomId).catch(() => true))) { // 확인 실패(서버 끊김 등)면 일단 연결을 시도
  showNotFound();
  throw new Error('document not found');
}
const roomIdEl = document.getElementById('room-id');
roomIdEl.textContent = roomId;

// 첫 화면에서 정한 제목 (?title=...). 저장된 내용을 다 받은 뒤 제목이 비어 있으면 넣는다
const initialTitle = new URLSearchParams(location.search).get('title')?.trim().slice(0, 100) || '';
if (location.search) history.replaceState(null, '', location.pathname);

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

roomIdEl.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(roomId);
    toast(`문서 코드 ${roomId} 를 복사했습니다.`);
  } catch {
    prompt('문서 코드를 복사하세요', roomId);
  }
});

document.getElementById('new-doc').addEventListener('click', () => {
  // 새 탭의 첫 화면이 문서를 만들고 바로 이동한다 (/?new=1)
  // noopener: 새 탭이 이 탭의 최근 문서 기록(sessionStorage)을 물려받지 않도록
  window.open('/?new=1', '_blank', 'noopener');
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

// ---------- 문서 제목 ----------
// 제목도 Y.Text로 저장해서 내용처럼 실시간 동기화·DB 저장된다
const ytitle = doc.getText('title');
const titleInput = document.getElementById('doc-title');

const shownTitle = () => ytitle.toString().trim() || '제목 없는 문서';
const updatePageTitle = () => { document.title = `${shownTitle()} · LiveDoc`; };
updatePageTitle();

// 입력창 → Y.Text: 앞뒤 같은 부분을 뺀 차이만 반영 (동시에 고쳐도 서로 덮어쓰지 않음)
titleInput.addEventListener('input', () => {
  const oldText = ytitle.toString();
  const newText = titleInput.value;
  let start = 0;
  while (start < oldText.length && start < newText.length && oldText[start] === newText[start]) start++;
  let oldEnd = oldText.length;
  let newEnd = newText.length;
  while (oldEnd > start && newEnd > start && oldText[oldEnd - 1] === newText[newEnd - 1]) { oldEnd--; newEnd--; }
  doc.transact(() => {
    if (oldEnd > start) ytitle.delete(start, oldEnd - start);
    if (newEnd > start) ytitle.insert(start, newText.slice(start, newEnd));
  });
});
// 제목 입력 후 Enter → 본문으로
titleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    quill.focus();
  }
});

// Y.Text → 입력창 (다른 사람이 고친 경우). 내 커서 위치는 유지
ytitle.observe((event) => {
  updatePageTitle();
  if (!event.transaction.origin) return; // 내가 입력한 변경은 이미 화면에 있음
  const focused = document.activeElement === titleInput;
  const sel = focused && [titleInput.selectionStart, titleInput.selectionEnd]
    .map((i) => Y.createRelativePositionFromTypeIndex(ytitle, i));
  titleInput.value = ytitle.toString();
  if (sel) {
    const [a, b] = sel.map((r) => Y.createAbsolutePositionFromRelativePosition(r, doc)?.index ?? 0);
    titleInput.setSelectionRange(a, b);
  }
});

// ---------- 최근 문서 기록 (첫 화면에 표시) ----------
// 제목이 없으면 본문 첫 줄. 바뀌면 잠시 뒤 갱신
const recentTitle = () => ytitle.toString().trim() || quill.getText().split('\n')[0].trim().slice(0, 60);
recentDocs.touch(roomId, '');
let recentTimer;
const touchRecent = () => {
  clearTimeout(recentTimer);
  recentTimer = setTimeout(() => recentDocs.touch(roomId, recentTitle()), 1000);
};
quill.on('text-change', touchRecent);
ytitle.observe(touchRecent);

// ---------- 내 정보 (이름·색) ----------
// 들어올 때마다 "형용사 + 동물" 이름과 색을 정하고, 같은 방 사람과 겹치지 않게 한다.
const ADJECTIVES = ['멋진', '조용한', '용감한', '귀여운', '똑똑한', '행복한', '느긋한', '씩씩한', '수줍은', '명랑한',
  '신비한', '재빠른', '다정한', '엉뚱한', '차분한', '상냥한', '당당한', '졸린', '배고픈', '반짝이는'];
const ANIMALS = ['사자', '토끼', '호랑이', '고양이', '여우', '판다', '수달', '펭귄', '다람쥐', '부엉이',
  '고래', '코알라', '기린', '햄스터', '돌고래', '너구리', '강아지', '사슴', '알파카', '고슴도치'];
// 서로 잘 구분되는 색
const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#c026d3',
  '#059669', '#dc2626', '#4f46e5', '#65a30d', '#db2777', '#0d9488', '#9333ea', '#b45309'];

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const unused = (all, used) => {
  const left = all.filter((v) => !used.has(v));
  return left.length ? left : all;
};

/** 다른 접속자들의 user 정보 (clientId 포함) */
const otherUsers = () => [...awareness.getStates()]
  .filter(([id, state]) => id !== doc.clientID && state.user)
  .map(([id, state]) => ({ ...state.user, clientId: id }));

/** 다른 사람이 쓰지 않는 이름·색 고르기 */
const pickIdentity = (others) => {
  const names = new Set(others.map((u) => u.name));
  const colors = new Set(others.map((u) => u.color));
  const usedAdj = new Set(others.map((u) => u.name.split(' ')[0]));
  const usedAnimal = new Set(others.map((u) => u.name.split(' ').slice(1).join(' ')));
  let name;
  for (let i = 0; i < 50; i++) { // 형용사·동물 모두 안 겹치는 조합을 우선
    name = `${pick(unused(ADJECTIVES, usedAdj))} ${pick(unused(ANIMALS, usedAnimal))}`;
    if (!names.has(name)) break;
  }
  let color = pick(unused(COLORS, colors));
  if (colors.has(color)) { // 준비한 색을 다 쓰면 색상환에서 새 색 생성
    color = `hsl(${Math.floor(Math.random() * 360)}, 70%, 45%)`;
  }
  return { name, color };
};

// 로그인했으면 별명을 그대로 쓰고(member), 아니면 "형용사 + 동물" 이름을 쓴다.
// joinedAt: 이름·색이 겹치면 늦게 들어온 사람이 바꾼다 (같으면 clientId가 큰 쪽)
const account = await getMe();
let me = { ...pickIdentity([]), joinedAt: Date.now(), member: !!account };
if (account) me.name = account.nickname;
awareness.setLocalStateField('user', me); // y-quill이 user.name / user.color 로 커서를 그림

// 겹칠 때 누가 양보하나: 회원 이름이 손님보다 우선, 그다음은 먼저 들어온 사람
const outranksMe = (u) => {
  if (!!u.member !== me.member) return !!u.member;
  return u.joinedAt < me.joinedAt || (u.joinedAt === me.joinedAt && u.clientId < doc.clientID);
};

/** 우선순위가 높은 사람과 겹치면 새로 고른다. 회원은 별명을 유지하고 색만 바꾼다 */
const resolveConflicts = () => {
  const others = otherUsers();
  const ranked = others.filter(outranksMe);
  if (me.member) {
    if (!ranked.some((u) => u.color === me.color)) return;
    me = { ...me, color: pickIdentity(others).color };
  } else {
    const animalOf = (name) => name.split(' ').slice(1).join(' ');
    // 동물이 남아 있는 동안은 동물도 안 겹치게 (다 쓰면 이름 전체만 비교)
    const animalsLeft = ANIMALS.some((a) => !others.some((u) => animalOf(u.name) === a));
    const clash = ranked.some((u) => u.name === me.name
      || u.color === me.color
      || (animalsLeft && animalOf(u.name) === animalOf(me.name)));
    if (!clash) return;
    me = { ...me, ...pickIdentity(others) };
  }
  awareness.setLocalStateField('user', me);
  renderMe();
};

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
if (me.member) {
  meBtn.disabled = true;
  meBtn.title = `로그인한 별명 (${account.username})`;
}

meBtn.addEventListener('click', () => {
  if (me.member) return;
  const name = prompt('표시할 이름을 입력하세요', me.name)?.trim();
  if (!name || name === me.name) return;
  if (otherUsers().some((u) => u.name === name)) {
    toast('이미 다른 사람이 쓰고 있는 이름입니다.');
    return;
  }
  me = { ...me, name: name.slice(0, 20) };
  renderMe();
  awareness.setLocalStateField('user', me);
});

// ---------- 접속자 목록 ----------
const usersEl = document.getElementById('users');
const MAX_AVATARS = 5;
const renderUsers = () => {
  const others = otherUsers();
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

// ---------- 입력 중 표시 ----------
// 다른 사람 커서의 이름표·선택 영역은 그 사람이 최근 입력 중일 때만 보여준다 (평소엔 얇은 커서만)
const TYPING_IDLE_MS = 3000;
let typingTimer;
quill.on('text-change', (_delta, _old, source) => {
  if (source !== 'user') return;
  if (!awareness.getLocalState()?.typing) awareness.setLocalStateField('typing', true);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => awareness.setLocalStateField('typing', false), TYPING_IDLE_MS);
});

const renderTyping = () => {
  for (const [id, state] of awareness.getStates()) {
    if (id === doc.clientID) continue;
    // quill-cursors가 만든 커서 요소 (y-quill은 clientId를 커서 id로 사용)
    document.getElementById(`ql-cursor-${id}`)?.classList.toggle('typing', !!state.typing);
  }
};

// ---------- 마우스 포인터 공유 ----------
// 페이지 어디서든 마우스 움직임을 공유한다.
// 위치는 에디터 본문(.ql-editor) 왼쪽 위 기준 px (본문 밖이면 음수도 가능).
// 창 크기·스크롤 위치가 달라도 문서상 같은 자리에 보인다.
const pointerLayer = document.createElement('div');
pointerLayer.className = 'pointer-layer';
document.body.append(pointerLayer);

let pendingPointer = null;
let pointerTimer = null;
const POINTER_INTERVAL_MS = 50; // 너무 자주 보내지 않도록
document.addEventListener('mousemove', (e) => {
  const rect = quill.root.getBoundingClientRect();
  pendingPointer = { x: Math.round(e.clientX - rect.left), y: Math.round(e.clientY - rect.top) };
  if (pointerTimer) return;
  pointerTimer = setTimeout(() => {
    pointerTimer = null;
    awareness.setLocalStateField('pointer', pendingPointer);
  }, POINTER_INTERVAL_MS);
});
// 마우스가 창 밖으로 나가면 숨김
document.documentElement.addEventListener('mouseleave', () => {
  pendingPointer = null;
  clearTimeout(pointerTimer);
  pointerTimer = null;
  awareness.setLocalStateField('pointer', null);
});

const POINTER_SVG = '<svg width="18" height="18" viewBox="0 0 18 18"><path d="M2 1.5 L2 15 L5.8 11.4 L8.4 17 L10.8 16 L8.2 10.4 L13.5 10.4 Z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
const pointerEls = new Map();
const renderPointers = () => {
  // 화면 전체를 덮는 고정 레이어에 그리므로, 지금 본문 위치를 더해 화면 좌표로 바꾼다
  const origin = quill.root.getBoundingClientRect();
  const seen = new Set();
  for (const [id, state] of awareness.getStates()) {
    if (id === doc.clientID || !state.pointer || !state.user) continue;
    seen.add(id);
    let el = pointerEls.get(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'remote-pointer';
      el.innerHTML = `${POINTER_SVG}<span class="label"></span>`;
      pointerLayer.append(el);
      pointerEls.set(id, el);
    }
    el.querySelector('path').setAttribute('fill', state.user.color);
    const label = el.querySelector('.label');
    label.textContent = state.user.name;
    label.style.background = state.user.color;
    el.style.transform = `translate(${origin.left + state.pointer.x}px, ${origin.top + state.pointer.y}px)`;
  }
  for (const [id, el] of pointerEls) {
    if (!seen.has(id)) {
      el.remove();
      pointerEls.delete(id);
    }
  }
};
// 내가 스크롤하거나 창 크기를 바꾸면 본문 위치가 바뀌므로 다시 그림
window.addEventListener('scroll', renderPointers, { passive: true });
window.addEventListener('resize', renderPointers);

awareness.on('change', (_changes, origin) => {
  if (origin !== 'local') resolveConflicts();
  renderUsers();
  renderTyping();
  renderPointers();
});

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
ws.onclose = (e) => {
  if (e.code === 4404) { // 서버: 없는 문서
    showNotFound();
    return;
  }
  setStatus('offline', '연결 끊김');
  // 끊기면 다른 사람 커서·목록은 더 이상 갱신되지 않으므로 지움
  const others = [...awareness.getStates().keys()].filter((id) => id !== doc.clientID);
  removeAwarenessStates(awareness, others, 'remote');
};

ws.onmessage = (e) => {
  if (typeof e.data === 'string') {
    if (e.data === 'synced') {
      // 저장된 내용을 다 받음: 입력창에 제목 표시, 첫 화면에서 정한 제목이 있으면 설정
      titleInput.value = ytitle.toString();
      if (initialTitle && ytitle.length === 0) {
        ytitle.insert(0, initialTitle);
        titleInput.value = initialTitle;
      }
    } else if (e.data === 'snapshot') {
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

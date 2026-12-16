// 접속자 표시 공통 (워드·엑셀): 내 이름·색, 접속자 목록, 마우스 포인터
import { getMe } from '../auth.js';

// 들어올 때마다 "형용사 + 동물" 이름과 색을 정하고, 같은 방 사람과 겹치지 않게 한다.
const ADJECTIVES = ['멋진', '조용한', '용감한', '귀여운', '똑똑한', '행복한', '느긋한', '씩씩한', '수줍은', '명랑한',
  '신비한', '재빠른', '다정한', '엉뚱한', '차분한', '상냥한', '당당한', '졸린', '배고픈', '반짝이는'];
const ANIMALS = ['사자', '토끼', '호랑이', '고양이', '여우', '판다', '수달', '펭귄', '다람쥐', '부엉이',
  '고래', '코알라', '기린', '햄스터', '돌고래', '너구리', '강아지', '사슴', '알파카', '고슴도치'];
// 서로 잘 구분되는 색
const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#c026d3',
  '#059669', '#dc2626', '#4f46e5', '#65a30d', '#db2777', '#0d9488', '#9333ea', '#b45309'];

const NAME_MAX = 20;
const FALLBACK_COLOR = '#64748b';
/** 허용하는 색 형식: #rgb·#rrggbb, 또는 pickIdentity가 만드는 hsl(h, s%, l%) */
const SAFE_COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|hsl\(\d{1,3}, ?\d{1,3}%, ?\d{1,3}%\))$/i;

/**
 * 다른 사람이 보낸 접속자 정보(user)를 안전한 모양으로 고친다.
 * 조작된 클라이언트가 이름에 문자열이 아닌 값을 넣어 목록 갱신을 멈추게 하거나,
 * 색에 url(...)을 넣어 보는 사람의 브라우저가 외부 주소를 부르게 하는 것을 막는다.
 */
export const sanitizeUser = (user) => {
  if (!user || typeof user !== 'object') return null;
  const raw = typeof user.name === 'string' || typeof user.name === 'number' ? String(user.name) : '';
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NAME_MAX) || '이름 없음';
  const color = typeof user.color === 'string' && SAFE_COLOR.test(user.color) ? user.color : FALLBACK_COLOR;
  const clean = { ...user, name, color, member: !!user.member };
  clean.joinedAt = Number.isFinite(user.joinedAt) ? user.joinedAt : 0;
  if (user.account !== undefined) clean.account = typeof user.account === 'string' ? user.account.slice(0, 40) : undefined;
  return clean;
};

/**
 * 원격 접속자 상태가 들어오는 즉시 user를 고친다.
 * Awareness를 만든 직후(커서 표시 연결보다 먼저) 불러야 다른 화면 코드가 고친 값만 본다.
 */
export const guardAwareness = (awareness) => {
  awareness.on('change', ({ added, updated }, origin) => {
    if (origin === 'local') return;
    for (const id of [...added, ...updated]) {
      const state = awareness.getStates().get(id);
      if (state && 'user' in state) state.user = sanitizeUser(state.user);
    }
  });
};

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const unused = (all, used) => {
  const left = all.filter((v) => !used.has(v));
  return left.length ? left : all;
};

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

const initial = (name) => (name.trim()[0] || '?').toUpperCase();
const avatar = (user, title) => {
  const el = document.createElement('span');
  el.className = 'avatar';
  el.style.background = user.color;
  el.textContent = initial(user.name);
  el.title = title ?? user.name;
  return el;
};

const POINTER_SVG = '<svg width="18" height="18" viewBox="0 0 18 18"><path d="M2 1.5 L2 15 L5.8 11.4 L8.4 17 L10.8 16 L8.2 10.4 L13.5 10.4 Z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
const POINTER_INTERVAL_MS = 50; // 너무 자주 보내지 않도록
const MAX_AVATARS = 5;

/**
 * 접속자 표시 시작.
 * origin(): 마우스 위치 기준 요소 (에디터 본문·표). 창 크기·스크롤이 달라도 문서상 같은 자리에 보이도록 이 요소 기준 px로 공유
 * toast: 알림 함수
 * toDoc(clientX, clientY) / toClient(x, y): (선택) 화면 좌표 ↔ 공유 좌표 변환. 확대·이동되는 화면(그림판)에서 origin 대신 쓴다
 * 반환: otherUsers() (다른 접속자 목록), renderPointers() (화면을 옮긴 뒤 다시 그리기)
 */
export const setupPresence = async ({ doc, awareness, origin, toast, toDoc, toClient }) => {
  /** 다른 접속자들의 user 정보 (clientId 포함) */
  const otherUsers = () => [...awareness.getStates()]
    .filter(([id, state]) => id !== doc.clientID && state.user)
    .map(([id, state]) => ({ ...state.user, clientId: id }));

  // 로그인했으면 별명을 그대로 쓰고(member), 아니면 "형용사 + 동물" 이름을 쓴다.
  // joinedAt: 이름·색이 겹치면 늦게 들어온 사람이 바꾼다 (같으면 clientId가 큰 쪽)
  const account = await getMe();
  let me = { ...pickIdentity([]), joinedAt: Date.now(), member: !!account };
  if (account) {
    me.name = account.nickname;
    me.account = account.username; // 같은 계정의 다른 창을 한 사람으로 묶기 위해
  }
  awareness.setLocalStateField('user', me); // y-quill은 user.name / user.color 로 커서를 그림

  // 겹칠 때 누가 양보하나: 회원 이름이 손님보다 우선, 그다음은 먼저 들어온 사람
  const outranksMe = (u) => {
    if (!!u.member !== me.member) return !!u.member;
    return u.joinedAt < me.joinedAt || (u.joinedAt === me.joinedAt && u.clientId < doc.clientID);
  };

  const meBtn = document.getElementById('me');
  const renderMe = () => {
    const a = meBtn.querySelector('.avatar');
    a.style.background = me.color;
    a.textContent = initial(me.name);
    meBtn.querySelector('.name').textContent = me.name;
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

  renderMe();
  if (me.member) {
    meBtn.disabled = true;
    meBtn.title = `로그인한 별명 (${account.username})`;
  }
  meBtn.addEventListener('click', () => {
    if (me.member) return;
    // 다른 사람에게 보일 모양(자른 뒤)으로 중복을 확인한다
    const name = sanitizeUser({ name: prompt('표시할 이름을 입력하세요', me.name) ?? '' }).name;
    if (!name || name === '이름 없음' || name === me.name) return;
    if (otherUsers().some((u) => u.name === name)) {
      toast('이미 다른 사람이 쓰고 있는 이름입니다.');
      return;
    }
    me = { ...me, name };
    renderMe();
    awareness.setLocalStateField('user', me);
  });

  // ---------- 접속자 목록 ----------
  const usersEl = document.getElementById('users');
  const renderUsers = () => {
    // 같은 계정으로 여러 창을 열어도 한 명으로 (내 계정의 다른 창은 빼고)
    const seen = new Set(me.account ? [me.account] : []);
    const others = otherUsers().filter((u) => {
      if (!u.account) return true;
      if (seen.has(u.account)) return false;
      seen.add(u.account);
      return true;
    });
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

  // ---------- 마우스 포인터 공유 ----------
  // 페이지 어디서든 마우스 움직임을 공유한다. 위치는 origin() 요소 왼쪽 위 기준 px (밖이면 음수도 가능)
  const pointerLayer = document.createElement('div');
  pointerLayer.className = 'pointer-layer';
  document.body.append(pointerLayer);

  let pendingPointer = null;
  let pointerTimer = null;
  document.addEventListener('mousemove', (e) => {
    if (toDoc) {
      const p = toDoc(e.clientX, e.clientY);
      pendingPointer = { x: Math.round(p.x), y: Math.round(p.y) };
    } else {
      const rect = origin().getBoundingClientRect();
      pendingPointer = { x: Math.round(e.clientX - rect.left), y: Math.round(e.clientY - rect.top) };
    }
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

  const pointerEls = new Map();
  const renderPointers = () => {
    // 화면 전체를 덮는 고정 레이어에 그리므로, 지금 기준 요소 위치를 더해 화면 좌표로 바꾼다
    const rect = origin().getBoundingClientRect();
    const seen = new Set();
    for (const [id, state] of awareness.getStates()) {
      if (id === doc.clientID || !state.pointer || !state.user) continue;
      if (me.account && state.user.account === me.account) continue; // 내 계정의 다른 창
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
      const at = toClient ? toClient(state.pointer.x, state.pointer.y)
        : { x: rect.left + state.pointer.x, y: rect.top + state.pointer.y };
      el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    }
    for (const [id, el] of pointerEls) {
      if (!seen.has(id)) {
        el.remove();
        pointerEls.delete(id);
      }
    }
  };
  // 내가 스크롤하거나 창 크기를 바꾸면 기준 요소 위치가 바뀌므로 다시 그림 (표 안 스크롤 포함)
  window.addEventListener('scroll', renderPointers, { passive: true, capture: true });
  window.addEventListener('resize', renderPointers);

  awareness.on('change', (_changes, origin) => {
    if (origin !== 'local') resolveConflicts();
    renderUsers();
    renderPointers();
  });

  return { otherUsers, renderPointers };
};

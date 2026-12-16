// 문서 화면 공통 (워드·엑셀): 문서 코드·권한 확인, 상단 버튼, 알림, 제목, 최근 문서 기록
import * as Y from 'yjs';
import { docAccess, parseRoomId } from '../room.js';
import { recentDocs } from '../recent.js';
import { getMe, renderAuthBox, loginUrl } from '../auth.js';

// ---------- 알림 ----------
const toastEl = document.getElementById('toast');
let toastTimer;
export const toast = (msg) => {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
};

// ---------- 편집 화면 대신 안내 (없는 문서, 권한 없음) ----------
const showBlocked = (heading, message, action) => {
  const main = document.createElement('main');
  main.className = 'not-found';
  const h = document.createElement('h2');
  h.textContent = heading;
  const p = document.createElement('p');
  p.textContent = message;
  const a = document.createElement('a');
  a.className = 'btn primary large';
  [a.href, a.textContent] = action;
  main.append(h, p, a);
  document.querySelector('main.page, main.not-found').replaceWith(main);
  document.querySelector('.pointer-layer')?.remove();
  document.querySelector('.share-dialog')?.close();
  document.querySelector('.export')?.remove();
  for (const id of ['users', 'me', 'status', 'copy-link', 'room-id', 'share', 'role-badge', 'versions', 'history']) {
    document.getElementById(id)?.remove();
  }
};
export const showNotFound = () => showBlocked('문서를 찾을 수 없습니다',
  '주소나 문서 코드를 다시 확인하세요. 새 문서는 처음 화면에서 만들 수 있습니다.', ['/', '처음 화면으로']);
export const showNoAccess = async () => {
  if (await getMe()) {
    showBlocked('이 문서를 열 권한이 없습니다',
      '문서 소유자에게 회원 아이디를 알려주고 등록을 요청하세요.', ['/', '처음 화면으로']);
  } else {
    showBlocked('이 문서를 열 권한이 없습니다',
      '등록된 회원만 열 수 있는 문서입니다. 로그인해 보세요.', [loginUrl(), '로그인']);
  }
};

let docType = 'DOC';

/**
 * 소유자가 없는 문서(로그인하지 않고 만든 문서) 안내.
 * 로그인했으면 '내 문서로 가져오기', 아니면 로그인 링크.
 * 가져오면 서버가 WebSocket으로 새 권한(role:OWNER)을 알려주고, 화면은 그걸 따라 바뀐다.
 */
const showClaimBar = (roomId, loggedIn) => {
  const bar = document.createElement('div');
  bar.className = 'notice-bar';
  bar.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = loggedIn
    ? '이 문서는 소유자가 없어 링크가 있으면 누구나 편집할 수 있습니다. 내 문서로 가져오면 공유 설정과 삭제를 할 수 있습니다.'
    : '이 문서는 소유자가 없어 링크가 있으면 누구나 편집할 수 있습니다. 로그인하면 내 문서로 가져올 수 있습니다.';
  const action = document.createElement(loggedIn ? 'button' : 'a');
  action.className = 'btn primary';
  action.textContent = loggedIn ? '내 문서로 가져오기' : '로그인';
  if (loggedIn) {
    action.type = 'button';
    action.addEventListener('click', async () => {
      action.disabled = true;
      const res = await fetch(`/api/docs/${roomId}/claim`, { method: 'POST' }).catch(() => null);
      if (res?.ok) {
        bar.remove();
        return;
      }
      const body = await res?.json().catch(() => null);
      toast(body?.error ?? '가져오지 못했습니다.');
      if (res?.status === 409) bar.remove(); // 그 사이 다른 사람이 가져감
      else action.disabled = false;
    });
  } else {
    action.href = loginUrl();
  }
  const close = document.createElement('button');
  close.className = 'icon-btn';
  close.type = 'button';
  close.textContent = '×';
  close.title = '닫기';
  close.setAttribute('aria-label', '안내 닫기');
  close.addEventListener('click', () => bar.remove());
  bar.append(text, action, close);
  document.querySelector('.topbar').after(bar);
};

/**
 * 문서 화면 시작: 주소에서 문서 코드를 읽고 권한을 확인한 뒤 상단 버튼을 연결한다.
 * 없는 문서·권한 없음이면 안내를 보여주고 예외로 멈춘다.
 * type: 이 화면의 문서 종류 ('DOC' | 'SHEET'), "+ 새 문서"가 같은 종류를 만든다
 */
export const openDocument = async (type) => {
  // 주소 /doc/{문서 코드} 로 문서를 구분. 만들지 않은 문서는 열 수 없다
  const roomId = parseRoomId(location.pathname);
  if (!roomId) {
    location.replace('/');
    throw new Error('invalid document code');
  }
  renderAuthBox(document.getElementById('auth-box'));
  // 확인 실패(서버 끊김 등)면 일단 보기 전용으로 연결을 시도하고, 서버가 알려주는 권한을 따른다
  const access = await docAccess(roomId).catch(() => ({ exists: true, role: 'VIEWER', type }));
  if (!access.exists) {
    if (access.trashed) {
      showBlocked('휴지통에 있는 문서입니다',
        '삭제된 문서라 열 수 없습니다. 문서를 만든 사람이 내 문서함의 휴지통에서 30일 안에 되살릴 수 있습니다.',
        ['/docs.html', '내 문서함으로']);
    } else {
      showNotFound();
    }
    throw new Error('document not found');
  }
  if (!access.role) {
    await showNoAccess();
    throw new Error('forbidden');
  }
  // 다른 종류의 화면이 열렸으면(예: 오래된 캐시) 서버가 맞는 화면을 주도록 새로고침
  if (access.type && access.type !== type) {
    location.reload();
    throw new Error('wrong editor');
  }

  if (access.ownerless) showClaimBar(roomId, !!access.loggedIn);

  const roomIdEl = document.getElementById('room-id');
  roomIdEl.textContent = roomId;
  roomIdEl.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(roomId);
      toast(`문서 코드 ${roomId} 를 복사했습니다.`);
    } catch {
      prompt('문서 코드를 복사하세요', roomId);
    }
  });
  document.getElementById('copy-link').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname);
      toast('링크를 복사했습니다. 같이 편집할 사람에게 보내세요.');
    } catch {
      prompt('이 링크를 복사하세요', location.origin + location.pathname);
    }
  });
  document.getElementById('new-doc').addEventListener('click', () => {
    // 새 탭의 첫 화면이 같은 종류의 문서를 만들고 바로 이동한다 (/?new=DOC|SHEET)
    // noopener: 새 탭이 이 탭의 최근 문서 기록(sessionStorage)을 물려받지 않도록
    window.open(`/?new=${type}`, '_blank', 'noopener');
  });

  // 첫 화면에서 정한 제목 (?title=...). 저장된 내용을 다 받은 뒤 제목이 비어 있으면 넣는다
  const initialTitle = new URLSearchParams(location.search).get('title')?.trim().slice(0, 100) || '';
  if (location.search) history.replaceState(null, '', location.pathname);

  docType = type;
  return { roomId, access, initialTitle };
};

/** 내 권한 상태. set으로 바뀌면 apply()로 화면에 반영 */
export const createRole = (initial, apply) => {
  let role = initial;
  const state = {
    get: () => role,
    canEdit: () => role === 'OWNER' || role === 'EDITOR',
    set(next) {
      if (next === role) return;
      toast(next === 'OWNER' ? '이제 이 문서의 소유자입니다. 공유 버튼으로 권한을 정할 수 있습니다.'
        : next === 'VIEWER' ? '이제 이 문서를 보기만 할 수 있습니다.'
          : role === 'OWNER' ? '소유권을 넘겼습니다. 이제 편집자로 참여합니다.'
            : '이제 이 문서를 편집할 수 있습니다.');
      role = next;
      apply();
    },
  };
  return state;
};

/**
 * 제목 입력창 ↔ Y.Text "title" 연결. 내용처럼 실시간 동기화·DB 저장된다.
 * placeholder: 제목이 비었을 때 탭 제목에 쓸 이름
 */
export const bindTitle = (doc, input, placeholder) => {
  const ytitle = doc.getText('title');
  const shown = () => ytitle.toString().trim() || placeholder;
  const updatePageTitle = () => { document.title = `${shown()} · LiveDoc`; };
  updatePageTitle();

  // 입력창 → Y.Text: 앞뒤 같은 부분을 뺀 차이만 반영 (동시에 고쳐도 서로 덮어쓰지 않음)
  input.addEventListener('input', () => {
    const oldText = ytitle.toString();
    const newText = input.value;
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

  // Y.Text → 입력창 (다른 사람이 고친 경우). 내 커서 위치는 유지
  ytitle.observe((event) => {
    updatePageTitle();
    if (!event.transaction.origin) return; // 내가 입력한 변경은 이미 화면에 있음
    const focused = document.activeElement === input;
    const sel = focused && [input.selectionStart, input.selectionEnd]
      .map((i) => Y.createRelativePositionFromTypeIndex(ytitle, i));
    input.value = ytitle.toString();
    if (sel) {
      const [a, b] = sel.map((r) => Y.createAbsolutePositionFromRelativePosition(r, doc)?.index ?? 0);
      input.setSelectionRange(a, b);
    }
  });
  return ytitle;
};

/** 최근 문서 기록 (첫 화면에 표시). 내용이 바뀌면 notify()를 부르면 잠시 뒤 제목을 갱신 */
export const trackRecent = (roomId, getTitle, canEdit = () => true) => {
  recentDocs.touch(roomId, '', docType);
  let timer;
  let sentTitle;
  const update = () => {
    const title = getTitle();
    recentDocs.touch(roomId, title, docType);
    // 문서함에 보일 제목도 서버에 알림. 바뀌었을 때만, 편집 권한이 있을 때만 (서버도 권한을 확인한다)
    if (title !== sentTitle && canEdit()) {
      sentTitle = title;
      fetch(`/api/docs/${roomId}/title`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      }).catch(() => {});
    }
  };
  // 예전 문서도 문서함에 제목이 보이도록, 열고 나서 한 번 알림
  setTimeout(update, 1500);
  return () => {
    clearTimeout(timer);
    timer = setTimeout(update, 1000);
  };
};

// 내 문서함: 내가 만든 문서 / 공유받은 문서 / 휴지통 목록, 검색·정렬, 링크 복사, 휴지통으로 보내기·되살리기·영구 삭제
import { docUrl, createDoc, DOC_TYPES } from './room.js';
import { getMe, renderAuthBox, loginUrl } from './auth.js';

const PAGE_SIZE = 20;
const ROLE_LABEL = { OWNER: '소유자', EDITOR: '편집 가능', VIEWER: '보기 전용' };

if (!(await getMe())) location.replace(loginUrl());
renderAuthBox(document.getElementById('auth-box'));

const list = document.getElementById('list');
const empty = document.getElementById('empty');
const pager = document.getElementById('pager');
const prevBtn = document.getElementById('prev');
const nextBtn = document.getElementById('next');
const pageInfo = document.getElementById('page-info');
const search = document.getElementById('search');
const sortSel = document.getElementById('sort');
const tabs = [...document.querySelectorAll('[data-filter]')];
const confirmDialog = document.getElementById('confirm');
const toastEl = document.getElementById('toast');

const state = { filter: 'owned', q: '', sort: 'updated', page: 0 };
let loadSeq = 0;

let toastTimer;
const toast = (msg) => {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
};

/** "방금 전", "3분 전", 오래됐으면 날짜 */
const when = (iso) => {
  const t = new Date(iso);
  const sec = (Date.now() - t.getTime()) / 1000;
  if (sec < 60) return '방금 전';
  if (sec < 3600) return `${Math.floor(sec / 60)}분 전`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}시간 전`;
  if (sec < 86400 * 7) return `${Math.floor(sec / 86400)}일 전`;
  return t.toLocaleDateString('ko-KR', { year: '2-digit', month: 'short', day: 'numeric' });
};

const ICONS = {
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
  restore: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v5h5"/></svg>',
};

const iconBtn = (icon, label, className = 'icon-btn') => {
  const b = el('button', className);
  b.innerHTML = ICONS[icon];
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
};

/** 영구 삭제까지 남은 날 */
const daysLeft = (iso) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000));

/** 휴지통의 한 줄: 열 수 없고, 되살리기·영구 삭제만 */
const trashRow = (item) => {
  const kind = DOC_TYPES[item.type] ? item.type : 'DOC';
  const li = el('li', 'library-item trashed');
  const box = el('div', 'library-link');
  const icon = el('span', `type-icon ${kind.toLowerCase()}`, DOC_TYPES[kind].icon);
  icon.title = DOC_TYPES[kind].label;
  const text = el('span', 'library-text');
  const title = el('span', 'library-title', item.title || DOC_TYPES[kind].untitled);
  if (!item.title) title.classList.add('untitled');
  const meta = el('span', 'library-meta');
  const left = daysLeft(item.purgeAt);
  meta.append(el('span', '', `삭제 ${when(item.deletedAt)}`),
    el('span', 'purge-left', left > 0 ? `${left}일 뒤 영구 삭제` : '곧 영구 삭제'));
  meta.lastChild.title = new Date(item.purgeAt).toLocaleString('ko-KR');
  text.append(title, meta);
  box.append(icon, text);

  const actions = el('div', 'library-actions');
  const restore = iconBtn('restore', '되살리기');
  restore.addEventListener('click', () => restoreDoc(item, li));
  const del = iconBtn('trash', '영구 삭제', 'icon-btn danger');
  del.addEventListener('click', () => deleteForever(item, li));
  actions.append(restore, del);
  li.append(box, actions);
  return li;
};

const el = (tag, className, text) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

const row = (item) => {
  const kind = DOC_TYPES[item.type] ? item.type : 'DOC';
  const li = el('li', 'library-item');

  const a = el('a', 'library-link');
  a.href = docUrl(item.roomId);
  const icon = el('span', `type-icon ${kind.toLowerCase()}`, DOC_TYPES[kind].icon);
  icon.title = DOC_TYPES[kind].label;
  const text = el('span', 'library-text');
  const title = el('span', 'library-title', item.title || DOC_TYPES[kind].untitled);
  if (!item.title) title.classList.add('untitled');
  const meta = el('span', 'library-meta');
  meta.append(el('span', 'mono', item.roomId), el('span', '', `수정 ${when(item.updatedAt)}`));
  meta.lastChild.title = new Date(item.updatedAt).toLocaleString('ko-KR');
  text.append(title, meta);
  if (item.snippet) text.append(el('span', 'library-snippet', item.snippet)); // 본문에서 찾은 부분
  a.append(icon, text);
  if (item.role !== 'OWNER') a.append(el('span', `role-chip ${item.role.toLowerCase()}`, ROLE_LABEL[item.role]));

  const actions = el('div', 'library-actions');
  const copy = el('button', 'icon-btn');
  copy.innerHTML = ICONS.link;
  copy.type = 'button';
  copy.title = '링크 복사';
  copy.setAttribute('aria-label', '링크 복사');
  copy.addEventListener('click', async () => {
    const url = location.origin + docUrl(item.roomId);
    try {
      await navigator.clipboard.writeText(url);
      toast('링크를 복사했습니다.');
    } catch {
      prompt('이 링크를 복사하세요', url);
    }
  });
  actions.append(copy);
  if (item.role === 'OWNER') {
    const del = iconBtn('trash', '휴지통으로', 'icon-btn danger');
    del.addEventListener('click', () => remove(item, li));
    actions.append(del);
  }
  li.append(a, actions);
  return li;
};

const emptyText = () => {
  if (state.q) return `"${state.q}"이(가) 제목이나 내용에 들어간 문서가 없습니다.`;
  if (state.filter === 'trash') return '휴지통이 비어 있습니다. 삭제한 문서는 30일 동안 여기에 있다가 영구 삭제됩니다.';
  return state.filter === 'owned'
    ? '아직 만든 문서가 없습니다. 위의 버튼으로 새 문서를 만들어 보세요.'
    : '공유받은 문서가 없습니다. 다른 사람이 공유 설정에서 내 아이디를 등록하면 여기에 보입니다.';
};

const load = async () => {
  const seq = ++loadSeq;
  const trash = state.filter === 'trash';
  const params = new URLSearchParams({ q: state.q, page: state.page, size: PAGE_SIZE });
  if (!trash) { params.set('filter', state.filter); params.set('sort', state.sort); }
  sortSel.hidden = trash; // 휴지통은 지운 순서(새것부터)로만
  prevBtn.disabled = nextBtn.disabled = true;
  try {
    const res = await fetch(trash ? `/api/me/trash?${params}` : `/api/me/docs?${params}`);
    if (res.status === 401) return location.replace(loginUrl());
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (seq !== loadSeq) return; // 그 사이 다른 조건으로 다시 불렀으면 버림
    if (data.items.length === 0 && state.page > 0) {
      state.page = data.totalPages - 1;
      return load();
    }
    list.replaceChildren(...data.items.map(trash ? trashRow : row));
    empty.hidden = data.items.length > 0;
    empty.textContent = emptyText();
    pager.hidden = data.totalPages <= 1;
    pageInfo.textContent = `${data.page + 1} / ${data.totalPages}`;
    prevBtn.disabled = data.page === 0;
    nextBtn.disabled = data.page >= data.totalPages - 1;
  } catch {
    if (seq !== loadSeq) return;
    list.replaceChildren();
    empty.hidden = false;
    empty.textContent = '목록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  }
};

const CONFIRM = {
  trash: {
    heading: '문서를 휴지통으로 보낼까요?',
    body: '문서가 휴지통으로 옮겨지고 아무도 열 수 없게 됩니다. 30일 안에는 휴지통에서 되살릴 수 있습니다.',
    hint: '지금 이 문서를 보고 있는 사람의 화면도 닫힙니다.',
    ok: '휴지통으로',
  },
  forever: {
    heading: '영구 삭제할까요?',
    body: '문서와 그 안의 내용·이미지·버전 기록·공유 설정이 모두 지워집니다. 되돌릴 수 없습니다.',
    hint: '',
    ok: '영구 삭제',
  },
};
const ask = (kind, title) => new Promise((resolve) => {
  const c = CONFIRM[kind];
  document.getElementById('confirm-heading').textContent = c.heading;
  document.getElementById('confirm-title').textContent = `"${title}"`;
  document.getElementById('confirm-body').textContent = c.body;
  const hint = document.getElementById('confirm-hint');
  hint.textContent = c.hint;
  hint.hidden = !c.hint;
  document.getElementById('confirm-ok').textContent = c.ok;
  confirmDialog.returnValue = '';
  confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'ok'), { once: true });
  confirmDialog.showModal();
});

const nameOf = (item) => item.title || DOC_TYPES[item.type]?.untitled || '제목 없는 문서';

/** 요청을 보내고 실패하면 서버가 알려준 이유를 띄운다. 성공하면 true */
const send = async (url, method, fallback) => {
  const res = await fetch(url, { method });
  if (res.ok) return true;
  const body = await res.json().catch(() => ({}));
  toast(body.error || fallback);
  return false;
};

const remove = async (item, li) => {
  if (!(await ask('trash', nameOf(item)))) return;
  if (!(await send(`/api/docs/${item.roomId}`, 'DELETE', '휴지통으로 보내지 못했습니다.'))) return;
  li.remove();
  toast('휴지통으로 옮겼습니다. 30일 안에 되살릴 수 있습니다.');
  load();
};

const restoreDoc = async (item, li) => {
  if (!(await send(`/api/docs/${item.roomId}/restore`, 'POST', '되살리지 못했습니다.'))) return;
  li.remove();
  toast(`"${nameOf(item)}" 문서를 되살렸습니다.`);
  load();
};

const deleteForever = async (item, li) => {
  if (!(await ask('forever', nameOf(item)))) return;
  if (!(await send(`/api/docs/${item.roomId}/permanent`, 'DELETE', '삭제하지 못했습니다.'))) return;
  li.remove();
  toast('영구 삭제했습니다.');
  load();
};

// ---------- 조건 바꾸기 ----------
tabs.forEach((tab) => tab.addEventListener('click', () => {
  if (state.filter === tab.dataset.filter) return;
  state.filter = tab.dataset.filter;
  state.page = 0;
  tabs.forEach((t) => {
    t.classList.toggle('active', t === tab);
    t.setAttribute('aria-selected', String(t === tab));
  });
  load();
}));

let searchTimer;
search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = search.value.trim();
    state.page = 0;
    load();
  }, 250);
});

sortSel.addEventListener('change', () => {
  state.sort = sortSel.value;
  state.page = 0;
  load();
});
prevBtn.addEventListener('click', () => { state.page -= 1; load(); });
nextBtn.addEventListener('click', () => { state.page += 1; load(); });

document.querySelectorAll('[data-new]').forEach((btn) => btn.addEventListener('click', async () => {
  btn.disabled = true;
  try {
    location.href = docUrl(await createDoc(btn.dataset.new));
  } catch {
    btn.disabled = false;
    toast('문서를 만들지 못했습니다.');
  }
}));

load();

// 내 문서함: 내가 만든 문서 / 공유받은 문서 목록, 검색·정렬, 링크 복사, 삭제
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
  const icon = el('span', `type-icon ${kind.toLowerCase()}`, kind === 'SHEET' ? 'X' : 'W');
  icon.title = DOC_TYPES[kind].label;
  const text = el('span', 'library-text');
  const title = el('span', 'library-title', item.title || DOC_TYPES[kind].untitled);
  if (!item.title) title.classList.add('untitled');
  const meta = el('span', 'library-meta');
  meta.append(el('span', 'mono', item.roomId), el('span', '', `수정 ${when(item.updatedAt)}`));
  meta.lastChild.title = new Date(item.updatedAt).toLocaleString('ko-KR');
  text.append(title, meta);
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
    const del = el('button', 'icon-btn danger');
    del.innerHTML = ICONS.trash;
    del.type = 'button';
    del.title = '삭제';
    del.setAttribute('aria-label', '삭제');
    del.addEventListener('click', () => remove(item, li));
    actions.append(del);
  }
  li.append(a, actions);
  return li;
};

const emptyText = () => {
  if (state.q) return `"${state.q}" 제목의 문서가 없습니다.`;
  return state.filter === 'owned'
    ? '아직 만든 문서가 없습니다. 위의 버튼으로 새 문서를 만들어 보세요.'
    : '공유받은 문서가 없습니다. 다른 사람이 공유 설정에서 내 아이디를 등록하면 여기에 보입니다.';
};

const load = async () => {
  const seq = ++loadSeq;
  const params = new URLSearchParams({ filter: state.filter, q: state.q, sort: state.sort, page: state.page, size: PAGE_SIZE });
  prevBtn.disabled = nextBtn.disabled = true;
  try {
    const res = await fetch(`/api/me/docs?${params}`);
    if (res.status === 401) return location.replace(loginUrl());
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (seq !== loadSeq) return; // 그 사이 다른 조건으로 다시 불렀으면 버림
    if (data.items.length === 0 && state.page > 0) {
      state.page = data.totalPages - 1;
      return load();
    }
    list.replaceChildren(...data.items.map(row));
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

const askDelete = (title) => new Promise((resolve) => {
  document.getElementById('confirm-title').textContent = `"${title}"`;
  confirmDialog.returnValue = '';
  confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'ok'), { once: true });
  confirmDialog.showModal();
});

const remove = async (item, li) => {
  const name = item.title || DOC_TYPES[item.type]?.untitled || '제목 없는 문서';
  if (!(await askDelete(name))) return;
  const res = await fetch(`/api/docs/${item.roomId}`, { method: 'DELETE' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    toast(body.error || '삭제하지 못했습니다.');
    return;
  }
  li.remove();
  toast('문서를 삭제했습니다.');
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

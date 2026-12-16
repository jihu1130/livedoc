import { docUrl, createDoc, docExists, parseRoomId, DOC_TYPES } from './room.js';
import { recentDocs } from './recent.js';
import { renderAuthBox } from './auth.js';

renderAuthBox(document.getElementById('auth-box'), { library: true });

const params = new URLSearchParams(location.search);

// 예전 주소(/?room=xxx)로 들어오면 새 주소로 이동
const legacy = params.get('room');
if (legacy && parseRoomId(legacy)) location.replace(docUrl(legacy));

/** 문서를 만들고 이동. 처음 제목은 문서 화면이 받아서 설정한다 */
const createAndOpen = async (title, type) => {
  const roomId = await createDoc(type);
  const query = title ? `?title=${encodeURIComponent(title)}` : '';
  location.replace(docUrl(roomId) + query);
};

// 문서 화면의 "+ 새 문서" 버튼은 새 탭에서 /?new=DOC (또는 SHEET) 를 연다 → 같은 종류로 바로 만들고 이동
const newType = params.get('new');
if (newType) {
  createAndOpen('', DOC_TYPES[newType] ? newType : 'DOC').catch(() => history.replaceState(null, '', '/'));
}

// ---------- 새 문서 ----------
const createForm = document.getElementById('create-form');
const createError = document.getElementById('create-error');
createForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = createForm.querySelector('button');
  btn.disabled = true;
  createError.textContent = '';
  try {
    const type = document.querySelector('input[name="doc-type"]:checked')?.value ?? 'DOC';
    await createAndOpen(document.getElementById('new-title').value.trim(), type);
  } catch {
    createError.textContent = '문서를 만들지 못했습니다. 잠시 후 다시 시도하세요.';
    btn.disabled = false;
  }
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
    if (!(await docExists(roomId))) {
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

// ---------- 최근 문서 (페이지당 5개) ----------
// 로그인했으면 계정에 저장된 목록, 아니면 이 탭의 목록
const PAGE_SIZE = 5;
const card = document.getElementById('recent-card');
const heading = card.querySelector('h2');
const list = document.getElementById('recent-list');
const pager = document.getElementById('pager');
const prevBtn = document.getElementById('prev');
const nextBtn = document.getElementById('next');
const pageInfo = document.getElementById('page-info');
const emptyMsg = document.getElementById('recent-empty');
let page = 0;

const recentItem = ({ roomId, title, type, visitedAt }) => {
  const kind = DOC_TYPES[type] ? type : 'DOC';
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = docUrl(roomId);
  const icon = document.createElement('span');
  icon.className = `type-icon small ${kind.toLowerCase()}`;
  icon.textContent = DOC_TYPES[kind].icon;
  icon.title = DOC_TYPES[kind].label;
  const text = document.createElement('span');
  text.className = 'recent-text';
  const name = document.createElement('span');
  name.className = 'recent-title';
  name.textContent = title || DOC_TYPES[kind].untitled;
  const meta = document.createElement('span');
  meta.className = 'recent-meta';
  meta.textContent = `${roomId} · ${new Date(visitedAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })}`;
  text.append(name, meta);
  a.append(icon, text);
  li.append(a);
  return li;
};

const renderRecent = async () => {
  prevBtn.disabled = nextBtn.disabled = true; // 불러오는 동안 연타 방지
  try {
    const result = await recentDocs.page(page, PAGE_SIZE);
    // 지우거나 해서 마지막 페이지가 줄었으면 앞으로
    // (모두 지워져 totalPages가 0이면 첫 페이지로)
    if (result.items.length === 0 && page > 0) {
      page = Math.max(0, result.totalPages - 1);
      return renderRecent();
    }
    card.hidden = false;
    emptyMsg.hidden = result.items.length > 0;
    heading.textContent = result.source === 'account' ? '내 최근 문서' : '최근 문서';
    list.replaceChildren(...result.items.map(recentItem));
    pager.hidden = result.totalPages <= 1;
    pageInfo.textContent = `${page + 1} / ${Math.max(1, result.totalPages)}`;
    prevBtn.disabled = page === 0;
    nextBtn.disabled = page >= result.totalPages - 1;
  } catch {
    card.hidden = true;
  }
};
prevBtn.addEventListener('click', () => { page -= 1; renderRecent(); });
nextBtn.addEventListener('click', () => { page += 1; renderRecent(); });
renderRecent();

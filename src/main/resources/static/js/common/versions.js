// 버전 기록 공통 (워드·엑셀)
//
// - 저장: 지금 Yjs 문서 전체를 서버에 보낸다. 편집 중 10분마다 자동으로, 또는 '버전 저장'으로.
// - 보기: 버전 내용을 임시 Y.Doc에 불러와 화면별 미리보기(renderPreview)로 보여준다.
// - 되돌리기: 지금 상태를 먼저 버전으로 저장한 뒤, 버전 내용을 지금 문서에 덮어쓰는 편집(restore)을 한다.
//   일반 편집처럼 모든 접속자에게 바로 반영된다.
import * as Y from 'yjs';
import { SAME_ACCOUNT } from './sync.js';

const AUTO_SAVE_MS = 10 * 60 * 1000;
const AUTO_CHECK_MS = 60 * 1000;

const DIALOG_HTML = `
  <div class="share-head">
    <h2>버전 기록</h2>
    <button class="icon-btn version-close" type="button" aria-label="닫기">×</button>
  </div>
  <div class="version-layout">
    <aside class="version-side">
      <form class="version-save member-form" autocomplete="off">
        <input class="version-name" type="text" maxlength="50" placeholder="버전 이름 (선택)" aria-label="버전 이름">
        <button class="btn primary" type="submit">지금 버전 저장</button>
      </form>
      <p class="hint version-hint">편집하는 동안 10분마다 자동으로 저장됩니다.</p>
      <ul class="version-list" aria-label="버전 목록"></ul>
    </aside>
    <section class="version-main">
      <div class="version-bar">
        <div class="version-info"><b>버전을 고르세요</b><small>왼쪽 목록에서 버전을 누르면 그때의 내용을 볼 수 있습니다.</small></div>
        <button class="btn primary version-restore" type="button" hidden>이 버전으로 되돌리기</button>
      </div>
      <div class="version-preview"></div>
    </section>
  </div>`;

const when = (iso) => new Date(iso).toLocaleString('ko-KR', {
  month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit',
});

/**
 * 버전 기록 시작.
 * renderPreview(versionDoc, container): 버전 내용을 container에 그린다
 * restore(versionDoc): 버전 내용을 지금 문서(doc)에 덮어쓴다 (doc.transact 안에서 부름)
 * authorName(): 손님일 때 쓸 이름
 */
export const setupVersions = ({ roomId, doc, canEdit, toast, renderPreview, restore, authorName }) => {
  const button = document.getElementById('versions');
  const dialog = document.createElement('dialog');
  dialog.className = 'share-dialog version-dialog';
  dialog.innerHTML = DIALOG_HTML;
  document.body.append(dialog);
  const listEl = dialog.querySelector('.version-list');
  const saveForm = dialog.querySelector('.version-save');
  const nameInput = dialog.querySelector('.version-name');
  const preview = dialog.querySelector('.version-preview');
  const info = dialog.querySelector('.version-info');
  const restoreBtn = dialog.querySelector('.version-restore');
  dialog.querySelector('.version-close').addEventListener('click', () => dialog.close());

  let selected = null; // { summary, vdoc }

  // ---------- 서버 ----------
  const save = async ({ auto = false, name = '' } = {}) => {
    const params = new URLSearchParams({ auto: String(auto) });
    if (name) params.set('name', name);
    const guest = authorName();
    if (guest) params.set('author', guest);
    const res = await fetch(`/api/docs/${roomId}/versions?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Y.encodeStateAsUpdate(doc),
    });
    if (res.status === 204) return null; // 자동 저장: 최근 버전이 있어 건너뜀
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? '버전을 저장하지 못했습니다.');
    return res.json();
  };

  const loadVersion = async (id) => {
    const res = await fetch(`/api/docs/${roomId}/versions/${id}`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? '버전을 불러오지 못했습니다.');
    const vdoc = new Y.Doc();
    Y.applyUpdate(vdoc, new Uint8Array(await res.arrayBuffer()));
    return vdoc;
  };

  // ---------- 자동 저장: 내가 편집했고 마지막 저장 뒤 10분이 지났으면 ----------
  let dirty = false;
  let lastAuto = Date.now();
  doc.on('update', (_, origin) => {
    // 같은 계정의 다른 창에서 온 변경은 그 창이 저장한다 (두 번 저장하지 않게)
    if (origin !== 'remote' && origin !== SAME_ACCOUNT) dirty = true;
  });
  setInterval(async () => {
    if (!dirty || !canEdit() || Date.now() - lastAuto < AUTO_SAVE_MS) return;
    lastAuto = Date.now();
    dirty = false;
    try {
      await save({ auto: true });
    } catch {
      dirty = true; // 다음에 다시 시도
    }
  }, AUTO_CHECK_MS);

  // ---------- 목록 ----------
  const renderList = (items) => {
    listEl.replaceChildren(...items.map((v) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'version-item';
      b.dataset.id = v.id;
      const title = document.createElement('b');
      title.textContent = when(v.createdAt);
      const meta = document.createElement('small');
      meta.textContent = [v.name ?? (v.auto ? '자동 저장' : null), v.authorName].filter(Boolean).join(' · ') || '저장됨';
      if (v.name) meta.classList.add('named');
      b.append(title, meta);
      b.addEventListener('click', () => select(v, b));
      li.append(b);
      return li;
    }));
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = '아직 저장된 버전이 없습니다.';
      listEl.append(li);
    }
  };

  const refresh = async () => {
    const res = await fetch(`/api/docs/${roomId}/versions`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? '버전 목록을 불러오지 못했습니다.');
    renderList(await res.json());
  };

  const showInfo = (title, sub) => {
    info.replaceChildren(Object.assign(document.createElement('b'), { textContent: title }),
      Object.assign(document.createElement('small'), { textContent: sub }));
  };

  const select = async (summary, itemEl) => {
    listEl.querySelectorAll('.version-item').forEach((el) => el.classList.toggle('active', el === itemEl));
    restoreBtn.hidden = true;
    preview.replaceChildren();
    showInfo(when(summary.createdAt), '불러오는 중...');
    try {
      const vdoc = await loadVersion(summary.id);
      selected = { summary, vdoc };
      preview.replaceChildren();
      renderPreview(vdoc, preview);
      showInfo(when(summary.createdAt),
        [summary.name ?? (summary.auto ? '자동 저장' : '직접 저장'), summary.authorName].filter(Boolean).join(' · '));
      restoreBtn.hidden = !canEdit();
    } catch (err) {
      showInfo(when(summary.createdAt), err.message);
    }
  };

  // ---------- 동작 ----------
  button.addEventListener('click', async () => {
    saveForm.hidden = !canEdit();
    dialog.querySelector('.version-hint').hidden = !canEdit();
    try {
      await refresh();
      dialog.showModal();
      listEl.querySelector('.version-item')?.click();
    } catch (err) {
      toast(err.message);
    }
  });

  saveForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submit = saveForm.querySelector('button');
    submit.disabled = true;
    try {
      await save({ name: nameInput.value.trim() });
      nameInput.value = '';
      dirty = false;
      lastAuto = Date.now();
      toast('지금 상태를 버전으로 저장했습니다.');
      await refresh();
      listEl.querySelector('.version-item')?.click();
    } catch (err) {
      toast(err.message);
    } finally {
      submit.disabled = false;
    }
  });

  restoreBtn.addEventListener('click', async () => {
    if (!selected || !canEdit()) return;
    const label = when(selected.summary.createdAt);
    if (!confirm(`${label} 버전으로 되돌릴까요?\n지금 내용은 버전 기록에 먼저 저장되므로 나중에 다시 되돌릴 수 있습니다.`)) return;
    restoreBtn.disabled = true;
    try {
      await save({ name: '되돌리기 전 자동 저장' });
      doc.transact(() => restore(selected.vdoc), 'restore');
      lastAuto = Date.now();
      dialog.close();
      toast(`${label} 버전으로 되돌렸습니다.`);
    } catch (err) {
      toast(err.message);
    } finally {
      restoreBtn.disabled = false;
    }
  });
};

/** Y.Text를 다른 Y.Text 내용(서식 포함)으로 바꾼다 */
export const replaceText = (target, source) => {
  if (target.length) target.delete(0, target.length);
  const delta = source.toDelta();
  if (delta.length) target.applyDelta(delta);
};

/** Y.Map을 다른 Y.Map 내용으로 바꾼다 (값은 JSON으로 복사) */
export const replaceMap = (target, source) => {
  for (const k of [...target.keys()]) if (!source.has(k)) target.delete(k);
  for (const [k, v] of source.entries()) {
    const value = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
    if (JSON.stringify(target.get(k)) !== JSON.stringify(value)) target.set(k, value);
  }
};

/** Y.Array를 다른 Y.Array 내용으로 바꾼다 (값은 JSON으로 복사) */
export const replaceArray = (target, source) => {
  const next = source.toArray().map((v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v));
  if (JSON.stringify(target.toArray()) === JSON.stringify(next)) return;
  if (target.length) target.delete(0, target.length);
  if (next.length) target.insert(0, next);
};

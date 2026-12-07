// 공유 설정 창 공통 (워드·엑셀, 소유자만)

const DIALOG_HTML = `
  <form method="dialog" class="share-head">
    <h2>공유 설정</h2>
    <button class="icon-btn" type="submit" aria-label="닫기">×</button>
  </form>
  <section>
    <h3>링크가 있는 사람</h3>
    <p class="hint">문서 코드나 링크를 아는 사람이 할 수 있는 일입니다.</p>
    <select class="link-access">
      <option value="EDIT">누구나 편집</option>
      <option value="VIEW">누구나 보기만 (편집은 등록된 회원만)</option>
      <option value="NONE">등록된 회원만 열기</option>
    </select>
  </section>
  <section>
    <h3>회원 등록</h3>
    <form class="member-form">
      <input class="member-username" type="text" placeholder="회원 아이디" autocomplete="off" required>
      <select class="member-role">
        <option value="EDITOR">편집</option>
        <option value="VIEWER">보기</option>
      </select>
      <button class="btn primary" type="submit">추가</button>
    </form>
    <p class="error share-error"></p>
    <ul class="members"></ul>
  </section>
  <section class="transfer">
    <h3>소유권 넘기기</h3>
    <p class="hint">다른 회원을 이 문서의 소유자로 정합니다. 나는 편집자로 남고, 공유 설정·삭제는 새 소유자만 할 수 있습니다.</p>
    <form class="member-form transfer-form">
      <input class="transfer-username" type="text" placeholder="새 소유자 아이디" autocomplete="off" required>
      <button class="btn danger-outline" type="submit">넘기기</button>
    </form>
    <p class="error transfer-error"></p>
  </section>`;

const ROLE_LABEL = { EDITOR: '편집', VIEWER: '보기' };

/** 공유 버튼에 공유 설정 창을 연결 */
export const setupShare = (roomId, shareBtn, toast) => {
  const dialog = document.createElement('dialog');
  dialog.className = 'share-dialog';
  dialog.innerHTML = DIALOG_HTML;
  document.body.append(dialog);
  const linkAccessEl = dialog.querySelector('.link-access');
  const memberForm = dialog.querySelector('.member-form');
  const membersEl = dialog.querySelector('.members');
  const shareError = dialog.querySelector('.share-error');

  /** 공유 API 호출. 실패하면 서버가 준 메시지로 예외 */
  const api = async (path, method = 'GET', body) => {
    const res = await fetch(`/api/docs/${roomId}/sharing${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? '저장하지 못했습니다.');
    return res.status === 204 ? null : res.json();
  };

  const renderMembers = (members) => {
    membersEl.replaceChildren(...members.map((m) => {
      const li = document.createElement('li');
      const who = document.createElement('span');
      who.className = 'member-name';
      who.textContent = m.nickname;
      const id = document.createElement('small');
      id.textContent = m.username;
      who.append(id);

      const select = document.createElement('select');
      select.setAttribute('aria-label', `${m.nickname}의 권한`);
      for (const [value, label] of Object.entries(ROLE_LABEL)) select.add(new Option(label, value, false, value === m.role));
      select.addEventListener('change', () => run(() => api('/members', 'PUT', { username: m.username, role: select.value })));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-btn';
      remove.textContent = '×';
      remove.title = '등록 해제';
      remove.addEventListener('click', () => run(() => api(`/members/${encodeURIComponent(m.username)}`, 'DELETE')));
      li.append(who, select, remove);
      return li;
    }));
    if (!members.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = '등록된 회원이 없습니다.';
      membersEl.append(li);
    }
  };

  const load = async () => {
    const sharing = await api('');
    linkAccessEl.value = sharing.linkAccess;
    renderMembers(sharing.members);
  };

  /** 변경 → 목록 새로고침. 실패하면 메시지 표시 후 서버 상태로 되돌림 */
  const run = async (action) => {
    shareError.textContent = '';
    try {
      await action();
      toast('공유 설정을 저장했습니다.');
    } catch (err) {
      shareError.textContent = err.message;
    }
    await load().catch(() => {});
  };

  shareBtn.addEventListener('click', async () => {
    shareError.textContent = '';
    try {
      await load();
      dialog.showModal();
    } catch (err) {
      toast(err.message);
    }
  });
  const transferForm = dialog.querySelector('.transfer-form');
  const transferError = dialog.querySelector('.transfer-error');
  transferForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    transferError.textContent = '';
    const input = transferForm.querySelector('.transfer-username');
    const username = input.value.trim();
    if (!username) return;
    if (!confirm(`'${username}' 님에게 이 문서의 소유권을 넘길까요?
넘기면 공유 설정과 삭제는 새 소유자만 할 수 있고, 되돌리려면 새 소유자가 다시 넘겨줘야 합니다.`)) return;
    const res = await fetch(`/api/docs/${roomId}/owner`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username }),
    }).catch(() => null);
    if (!res?.ok) {
      transferError.textContent = (await res?.json().catch(() => null))?.error ?? '넘기지 못했습니다.';
      return;
    }
    input.value = '';
    dialog.close();
    // 내 권한이 편집자로 바뀐 것은 서버가 WebSocket으로 알려준다
  });
  linkAccessEl.addEventListener('change', () => run(() => api('/link', 'PUT', { linkAccess: linkAccessEl.value })));
  memberForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = memberForm.querySelector('.member-username');
    const username = input.value.trim();
    if (!username) return;
    run(async () => {
      await api('/members', 'PUT', { username, role: memberForm.querySelector('.member-role').value });
      input.value = '';
    });
  });
};

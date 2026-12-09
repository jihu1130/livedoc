// 사용법 창 (문서·스프레드시트·그림판 공통)
// 목차(왼쪽)와 내용(오른쪽)이 있는 창. 상단 '사용법' 버튼으로 열고, 그 종류를 처음 연 사람에게 한 번 저절로 열린다.

/**
 * button: 여는 버튼, title: 창 제목, lead: 첫 안내 문장, seenKey: 처음 한 번 열었는지 기억할 localStorage 키
 * sections: [[id, 제목, HTML], ...]
 * action: (선택) 목차 아래 버튼 { label, note, run, visible() } — 예: 연습용 시트 만들기
 */
export const setupGuide = ({ button, title, lead, seenKey, sections, action }) => {
  const dialog = document.createElement('dialog');
  dialog.className = 'share-dialog guide-dialog';
  dialog.setAttribute('aria-labelledby', 'guide-title');
  dialog.innerHTML = `
    <div class="guide-head">
      <h2 id="guide-title">${title}</h2>
      <button type="button" class="icon-btn guide-close" aria-label="닫기">×</button>
    </div>
    <p class="guide-lead">${lead}</p>
    <div class="guide-layout">
      <nav class="guide-nav" aria-label="사용법 목차">
        ${sections.map(([id, t]) => `<a href="#guide-${id}" data-to="${id}">${t}</a>`).join('')}
        ${action ? `<button type="button" class="btn primary guide-practice">${action.label}</button>
        <p class="guide-practice-note">${action.note ?? ''}</p>` : ''}
      </nav>
      <div class="guide-body" tabindex="0">
        ${sections.map(([id, t, html]) => `<section id="guide-${id}"><h3>${t}</h3>${html}</section>`).join('')}
      </div>
    </div>`;
  document.body.append(dialog);
  const body = dialog.querySelector('.guide-body');
  const actionBtn = dialog.querySelector('.guide-practice');

  dialog.querySelector('.guide-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // 바깥 누르면 닫기
  dialog.querySelector('.guide-nav').addEventListener('click', (e) => {
    const to = e.target.closest('[data-to]')?.dataset.to;
    if (!to) return;
    e.preventDefault();
    body.querySelector(`#guide-${to}`).scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  actionBtn?.addEventListener('click', () => {
    dialog.close();
    action.run();
  });

  const open = () => {
    if (actionBtn) {
      const show = action.visible?.() ?? true;
      actionBtn.hidden = !show;
      dialog.querySelector('.guide-practice-note').hidden = !show;
    }
    dialog.showModal();
    localStorage.setItem(seenKey, '1');
  };
  button.addEventListener('click', open);
  if (!localStorage.getItem(seenKey)) setTimeout(open, 600);
  return { open };
};

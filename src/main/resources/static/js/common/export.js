// 내보내기 공통: 상단 '내보내기' 메뉴, 파일 내려받기

/** 파일 이름에 쓸 수 없는 문자를 빼고 줄인다 */
export const fileNameOf = (title, ext) => {
  const base = (title || 'LiveDoc').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${base || 'LiveDoc'}.${ext}`;
};

/** Blob을 파일로 내려받기 */
export const downloadBlob = (blob, fileName) => {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/**
 * 상단 '내보내기' 버튼에 메뉴를 연결.
 * items: [{ label, hint, run: async () => {} }]
 */
export const setupExportMenu = (items, toast) => {
  const button = document.getElementById('export');
  const menu = document.getElementById('export-menu');
  let busy = false;

  for (const item of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    const label = document.createElement('b');
    label.textContent = item.label;
    const hint = document.createElement('small');
    hint.textContent = item.hint;
    b.append(label, hint);
    b.addEventListener('click', async () => {
      close();
      if (busy) return;
      busy = true;
      button.disabled = true;
      try {
        await item.run();
      } catch (err) {
        console.error(err);
        toast('내보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
      } finally {
        busy = false;
        button.disabled = false;
      }
    });
    menu.append(b);
  }

  const open = () => {
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('button')?.focus();
  };
  const close = () => {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  button.addEventListener('click', () => (menu.hidden ? open() : close()));
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !e.target.closest('.export')) close();
  });
  menu.addEventListener('keydown', (e) => {
    const list = [...menu.querySelectorAll('button')];
    const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { close(); button.focus(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
  });
};

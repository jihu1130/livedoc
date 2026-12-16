// 문서(워드) 쪽 나누기
//
// - 화면: 내용을 A4 용지(210×297mm) 여러 장에 나눠 보여준다. 줄·문단·이미지가 쪽 아래 여백을 넘으면 다음 쪽으로 밀린다.
// - 쪽 나눔(pagebreak): 문서에 저장되는 블록. 그 뒤의 내용은 항상 다음 쪽 맨 위에서 시작한다.
//
// 쪽 배치는 화면 표시용이라 문서 내용(Yjs)에는 저장하지 않는다.
// 블록에 넣는 여백(margin-top)은 Quill이 편집으로 오해하지 않도록 변경 기록(MutationObserver)을 비운다.

const MM = 96 / 25.4;
const PAGE_H = 297 * MM;
const MARGIN_TOP = 25 * MM;
const MARGIN_BOTTOM = 25 * MM;
const GAP = 28; // 용지 사이 간격(px)
const STEP = PAGE_H + GAP;
const MIN_WIDTH = 860; // 이보다 좁은 화면은 쪽 없이 이어서 보여준다

/** 쪽 나눔 블록 등록 (Quill 생성 전에) */
export const registerPageBreak = (Quill) => {
  const BlockEmbed = Quill.import('blots/block/embed');
  class PageBreak extends BlockEmbed {
    static blotName = 'pagebreak';
    static tagName = 'DIV';
    static className = 'ql-page-break';

    static create() {
      const node = super.create();
      node.setAttribute('contenteditable', 'false');
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = '쪽 나눔';
      node.append(label);
      return node;
    }

    static value() {
      return true;
    }
  }
  Quill.register(PageBreak);
};

/**
 * 쪽 나누기 시작.
 * canEdit(): 편집 권한 (새 쪽 만들기 버튼)
 * decorate(sheet, i): 용지 i(0부터)에 머리글·바닥글 그리기
 */
export const setupPages = (quill, { canEdit, decorate = () => {}, toast = () => {}, separateUndo = () => {} }) => {
  const root = quill.root; // .ql-editor
  const container = quill.container; // .ql-container
  const sheetLayer = document.createElement('div');
  sheetLayer.className = 'sheet-layer';
  container.prepend(sheetLayer);

  const clearMutations = () => quill.scroll.observer?.takeRecords();

  let pageCount = 1;
  let printing = false;
  const layout = () => {
    const paged = !printing && window.innerWidth > MIN_WIDTH;
    document.body.classList.toggle('paged', paged);
    const blocks = [...root.children];
    for (const el of blocks) {
      el.style.marginTop = '';
      if (el.classList.contains('ql-page-break')) el.style.height = '';
    }
    if (!paged) {
      root.style.minHeight = '';
      sheetLayer.replaceChildren();
      clearMutations();
      return;
    }
    let bottom = 0;
    for (const el of blocks) {
      const top = el.offsetTop;
      const page = Math.floor(top / STEP);
      const contentBottom = page * STEP + PAGE_H - MARGIN_BOTTOM;
      const nextTop = (page + 1) * STEP + MARGIN_TOP;
      if (el.classList.contains('ql-page-break')) {
        // 남은 공간을 채워 다음 내용이 다음 쪽 맨 위에서 시작하게
        el.style.height = `${nextTop - top}px`;
      } else if (top + el.offsetHeight > contentBottom && top > page * STEP + MARGIN_TOP + 1
        && el.offsetHeight <= PAGE_H - MARGIN_TOP - MARGIN_BOTTOM) {
        // 아래 여백을 넘으면 다음 쪽으로 (한 쪽보다 큰 블록은 그대로 걸쳐 둔다)
        el.style.marginTop = `${nextTop - top}px`;
      }
      bottom = el.offsetTop + el.offsetHeight;
    }
    pageCount = Math.max(1, Math.floor((bottom + MARGIN_BOTTOM - 1) / STEP) + 1);
    root.style.minHeight = `${pageCount * STEP - GAP}px`;
    clearMutations();
    renderSheets();
    quill.getModule('cursors')?.update();
  };

  const renderSheets = () => {
    while (sheetLayer.children.length < pageCount) {
      const sheet = document.createElement('div');
      sheet.className = 'page-sheet';
      sheet.append(Object.assign(document.createElement('span'), { className: 'page-no' }));
      sheetLayer.append(sheet);
    }
    while (sheetLayer.children.length > pageCount) sheetLayer.lastElementChild.remove();
    [...sheetLayer.children].forEach((sheet, i) => {
      sheet.style.top = `${i * STEP}px`;
      sheet.style.height = `${PAGE_H}px`;
      sheet.querySelector('.page-no').textContent = `${i + 1} / ${pageCount}`;
      decorate(sheet, i);
    });
  };

  // 바뀔 때마다 잠시 모았다가 한 번만 다시 배치
  // (requestAnimationFrame은 가려진 창·백그라운드에서 멈춰서 타이머를 쓴다)
  let timer = 0;
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      layout();
    }, 16);
  };
  // 인쇄(PDF 저장)할 때는 화면용 쪽 배치를 풀고, 쪽 나누기는 브라우저 인쇄(@page A4)에 맡긴다
  window.addEventListener('beforeprint', () => {
    printing = true;
    layout();
  });
  window.addEventListener('afterprint', () => {
    printing = false;
    schedule();
  });

  quill.on('text-change', schedule);
  window.addEventListener('resize', schedule);
  root.addEventListener('load', schedule, true); // 이미지가 늦게 불러와져 높이가 바뀔 때
  document.fonts?.ready.then(schedule);
  document.fonts?.addEventListener?.('loadingdone', schedule);
  schedule();

  // 쪽 나눔 블록은 앞 쪽의 남은 빈 공간을 채우고 있어서, 그 빈 곳을 눌러도 커서가 들어가지 않는다.
  // → 누르면 그 쪽 내용의 끝(쪽 나눔 바로 앞 줄 끝)에 커서를 둔다. 앞에 줄이 없으면 빈 줄을 만든다.
  root.addEventListener('mousedown', (e) => {
    const node = e.target.closest?.('.ql-page-break');
    if (!node || e.button !== 0) return;
    e.preventDefault();
    const blot = quill.constructor.find(node);
    if (!blot) return;
    const at = quill.getIndex(blot);
    if (at === 0) {
      if (!canEdit()) return;
      quill.insertText(0, '\n', 'user');
      quill.setSelection(0, 0, 'user');
    } else {
      quill.setSelection(at - 1, 0, 'user');
    }
  });

  /** 커서 위치에 쪽 나눔을 넣고 다음 쪽으로 커서 이동 */
  const insertPageBreak = (index) => {
    if (!canEdit()) return;
    const at = index ?? quill.getSelection(true).index;
    // 표 칸 안에 쪽 나눔(블록)을 넣으면 표가 쪼개진다
    if (quill.getModule('table')?.getTable({ index: at, length: 0 })?.[0]) {
      toast('표 안에서는 쪽을 나눌 수 없습니다. 표 바깥에 커서를 두세요.');
      return;
    }
    quill.insertEmbed(at, 'pagebreak', true, 'user');
    quill.setSelection(at + 1, 0, 'user');
    setTimeout(() => {
      layout();
      scrollToIndex(at + 1);
    });
  };

  /** 문서 맨 끝에 새 쪽을 만들고 그 쪽으로 이동 */
  const addPageAtEnd = () => {
    if (!canEdit()) return;
    insertPageBreak(quill.getLength() - 1);
  };

  const scrollToIndex = (index) => {
    const bounds = quill.getBounds(index);
    if (!bounds) return;
    const y = root.getBoundingClientRect().top + window.scrollY + bounds.top - 160;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  };

  /** 인쇄 창 열기 (PDF로 저장). 제목을 파일 이름으로 쓰도록 잠시 탭 제목을 바꾼다 */
  const print = (title) => {
    const old = document.title;
    if (title) document.title = title;
    printing = true;
    layout();
    try {
      window.print();
    } finally {
      document.title = old;
      printing = false;
      schedule();
    }
  };

  // ---------- 쪽 오른쪽 클릭 메뉴 (쪽 삭제 등) ----------
  /** 쪽 p(0부터)에 들어 있는 내용의 Quill 범위 { index, length } (그 쪽을 끝내는 쪽 나눔 포함) */
  const pageRange = (p) => {
    const blocks = [...root.children];
    const pageOf = (el) => Math.floor(el.offsetTop / STEP);
    const first = blocks.findIndex((el) => pageOf(el) === p);
    if (first < 0) return null;
    const next = blocks.findIndex((el, i) => i > first && pageOf(el) > p);
    const indexOf = (el) => quill.getIndex(quill.constructor.find(el));
    let start = indexOf(blocks[first]);
    let end = next < 0 ? quill.getLength() - 1 : indexOf(blocks[next]);
    // 마지막 쪽이면 앞 쪽을 끝내던 쪽 나눔도 지워서 빈 쪽이 남지 않게
    if (next < 0 && first > 0 && blocks[first - 1].classList.contains('ql-page-break')) start = indexOf(blocks[first - 1]);
    return { index: start, length: Math.max(0, end - start) };
  };

  const deletePage = (p) => {
    if (!canEdit()) return;
    layout();
    if (pageCount <= 1) {
      toast('쪽이 하나뿐이라 지울 수 없습니다. 내용을 지우려면 Ctrl+A 뒤 Delete를 누르세요.');
      return;
    }
    const rg = pageRange(p);
    if (!rg || !rg.length) return;
    const text = quill.getText(rg.index, rg.length).replace(/\s/g, '');
    const hasEmbed = quill.getContents(rg.index, rg.length).ops.some((op) => typeof op.insert === 'object' && !op.insert.pagebreak);
    if ((text || hasEmbed) && !confirm(`${p + 1}쪽을 지울까요? 이 쪽의 내용도 함께 지워집니다. (Ctrl+Z로 되돌릴 수 있습니다)`)) return;
    separateUndo(); // 쪽 삭제는 앞뒤 입력과 섞이지 않는 실행 취소 한 단계
    quill.deleteText(rg.index, rg.length, 'user');
    separateUndo();
    quill.focus(); // 바로 Ctrl+Z로 되돌릴 수 있게
    quill.setSelection(Math.min(rg.index, quill.getLength() - 1), 0, 'user');
    toast(`${p + 1}쪽을 지웠습니다.`);
  };

  const menu = document.createElement('div');
  menu.className = 'page-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  document.body.append(menu);
  const closeMenu = () => { menu.hidden = true; };
  const openMenu = (p, x, y, index) => {
    const items = [
      [`${p + 1}쪽 삭제`, () => deletePage(p), pageCount <= 1, 'danger'],
      null,
      ['여기서 쪽 나누기', () => insertPageBreak(index)],
      ['맨 끝에 새 쪽', addPageAtEnd],
    ];
    menu.replaceChildren();
    for (const item of items) {
      if (!item) { menu.append(document.createElement('hr')); continue; }
      const [label, run, disabled, cls] = item;
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
      b.setAttribute('role', 'menuitem');
      if (cls) b.className = cls;
      b.disabled = !canEdit() || !!disabled;
      b.addEventListener('click', () => { closeMenu(); run(); });
      menu.append(b);
    }
    const hint = Object.assign(document.createElement('div'), { className: 'page-menu-hint', textContent: 'Shift+오른쪽 클릭: 브라우저 메뉴(복사·붙여넣기)' });
    menu.append(hint);
    menu.hidden = false;
    openedAt = Date.now();
    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
  };
  // 글을 골라 둔 상태나 Shift를 누른 채면 브라우저 기본 메뉴(복사·붙여넣기)
  container.addEventListener('contextmenu', (e) => {
    if (!document.body.classList.contains('paged') || e.shiftKey || !canEdit()) return;
    const sel = quill.getSelection();
    if (sel?.length) return;
    const y = e.clientY - root.getBoundingClientRect().top;
    const p = Math.floor(y / STEP);
    if (y < 0 || p >= pageCount || y - p * STEP > PAGE_H) return; // 용지 사이 틈
    e.preventDefault();
    // 누른 자리에 커서를 두고 메뉴 열기
    const pos = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    const range = pos ? null : document.caretRangeFromPoint?.(e.clientX, e.clientY);
    const node = pos?.offsetNode ?? range?.startContainer;
    const offset = pos?.offset ?? range?.startOffset ?? 0;
    const blot = node && quill.constructor.find(node, true);
    let index = blot && root.contains(node) ? quill.getIndex(blot) + (node.nodeType === 3 ? offset : 0) : null;
    if (index !== null) quill.setSelection(index, 0, 'silent'); // 'silent': 커서 때문에 화면이 움직여 메뉴가 닫히지 않게
    else index = quill.getSelection(true)?.index ?? 0;
    openMenu(p, e.clientX, e.clientY, index);
  });
  document.addEventListener('mousedown', (e) => { if (!menu.contains(e.target)) closeMenu(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  let openedAt = 0;
  window.addEventListener('scroll', () => { if (Date.now() - openedAt > 200) closeMenu(); }, true);
  menu.addEventListener('mousedown', (e) => e.preventDefault());

  return { insertPageBreak, addPageAtEnd, layout: schedule, print, deletePage };
};

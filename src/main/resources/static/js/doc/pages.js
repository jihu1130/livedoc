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
 */
export const setupPages = (quill, { canEdit }) => {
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

  return { insertPageBreak, addPageAtEnd, layout: schedule, print };
};

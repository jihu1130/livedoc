// 문서(워드) 머리글·바닥글·쪽 번호
//
// Yjs: pageSetup (Y.Map) — 함께 편집하는 사람 모두에게 같은 머리글이 보인다
// - header: 머리글 글 (모든 쪽 위 여백, 왼쪽)
// - footer: 바닥글 글 (모든 쪽 아래 여백, 왼쪽)
// - pageNumber: 'none' | 'center' | 'right' — 쪽 번호 위치 (아래 여백)
// - skipFirst: true면 첫 쪽(표지)에는 머리글·바닥글·쪽 번호를 넣지 않는다
//
// 화면(용지 위), 인쇄·PDF(@page 여백 상자), Word 내보내기(docx Header/Footer)에 같은 내용이 나온다.

export const MAX_LEN = 120;
export const PAGE_NUMBER_OPTIONS = [['none', '없음'], ['center', '아래 가운데'], ['right', '아래 오른쪽']];

/** 저장된 값 정리 (모르는 값은 기본값으로) */
/** 글자나 숫자만 글자로 (다른 사람이 넣은 객체 등은 빈 글자. String()은 toString이 없는 객체에서 예외) */
const textOf = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
export const normalizeSetup = (raw = {}) => ({
  header: textOf(raw.header).slice(0, MAX_LEN),
  footer: textOf(raw.footer).slice(0, MAX_LEN),
  pageNumber: PAGE_NUMBER_OPTIONS.some(([v]) => v === raw.pageNumber) ? raw.pageNumber : 'none',
  skipFirst: !!raw.skipFirst,
});

/** 쪽 i(0부터)에 보일 것: { header, footer, number } (없으면 빈 글자) */
export const pageDecor = (setup, i) => {
  const s = normalizeSetup(setup);
  if (s.skipFirst && i === 0) return { header: '', footer: '', number: '' };
  return { header: s.header, footer: s.footer, number: s.pageNumber === 'none' ? '' : String(i + 1) };
};

export const isEmptySetup = (setup) => {
  const s = normalizeSetup(setup);
  return !s.header && !s.footer && s.pageNumber === 'none';
};

/** CSS content 문자열로 (따옴표·역슬래시·줄바꿈 처리) */
const cssString = (text) => `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;

/** 인쇄(PDF 저장)용 @page 여백 상자 CSS */
export const printCss = (setup) => {
  const s = normalizeSetup(setup);
  const boxes = [];
  const box = (where, content) => boxes.push(`@${where} { content: ${content}; font-size: 9pt; color: #6b7280; }`);
  if (s.header) box('top-left', cssString(s.header));
  if (s.footer) box('bottom-left', cssString(s.footer));
  if (s.pageNumber !== 'none') box(s.pageNumber === 'center' ? 'bottom-center' : 'bottom-right', 'counter(page)');
  if (!boxes.length) return '';
  const first = s.skipFirst
    ? `@page :first { ${['top-left', 'bottom-left', 'bottom-center', 'bottom-right'].map((w) => `@${w} { content: none; }`).join(' ')} }`
    : '';
  return `@media print { @page { ${boxes.join(' ')} } ${first} }`;
};

/**
 * 화면·편집 연결.
 * ymap: pageSetup Y.Map, pages: setupPages 결과(layout), button: 툴바 버튼, canEdit(), toast(msg)
 * 반환: decorate(sheet, i) — 용지 하나에 머리글·바닥글을 그린다 (pages.js가 부른다)
 */
export const setupHeaders = ({ ymap, button, canEdit, root }) => {
  const current = () => normalizeSetup(Object.fromEntries(ymap.entries()));
  let relayout = () => {};

  // 인쇄용 CSS
  const printStyle = document.createElement('style');
  document.head.append(printStyle);

  const decorate = (sheet, i) => {
    let head = sheet.querySelector('.page-header');
    if (!head) {
      head = Object.assign(document.createElement('div'), { className: 'page-header' });
      const foot = Object.assign(document.createElement('div'), { className: 'page-footer' });
      foot.append(
        Object.assign(document.createElement('span'), { className: 'pf-text' }),
        Object.assign(document.createElement('span'), { className: 'pf-num' }),
      );
      sheet.append(head, foot);
    }
    const s = current();
    const d = pageDecor(s, i);
    head.textContent = d.header;
    const foot = sheet.querySelector('.page-footer');
    foot.querySelector('.pf-text').textContent = d.footer;
    const num = foot.querySelector('.pf-num');
    num.textContent = d.number;
    num.dataset.pos = s.pageNumber;
    // 쪽 번호·바닥글을 쓰면 화면용 '1 / 3' 표시는 숨긴다
    sheet.classList.toggle('has-footer', !isEmptySetup(s));
  };

  // ---------- 설정 창 ----------
  const dialog = document.createElement('dialog');
  dialog.className = 'hf-dialog';
  dialog.innerHTML = `
    <form method="dialog">
      <h2>머리글·바닥글</h2>
      <p class="hf-help">모든 쪽의 위·아래 여백에 같은 글이 들어갑니다. PDF와 Word로 내보낼 때도 함께 나옵니다.</p>
      <label>머리글 <input name="header" type="text" maxlength="${MAX_LEN}" placeholder="예: 2026년 1분기 보고서"></label>
      <label>바닥글 <input name="footer" type="text" maxlength="${MAX_LEN}" placeholder="예: 회사 이름"></label>
      <label>쪽 번호 <select name="pageNumber">${PAGE_NUMBER_OPTIONS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
      <label class="hf-check"><input name="skipFirst" type="checkbox"> 첫 쪽(표지)에는 넣지 않기</label>
      <div class="hf-actions">
        <button type="button" class="btn hf-clear">모두 지우기</button>
        <span class="spacer"></span>
        <button type="button" class="btn hf-cancel">취소</button>
        <button type="submit" class="btn primary">저장</button>
      </div>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const open = (focus = 'header') => {
    const s = current();
    form.header.value = s.header;
    form.footer.value = s.footer;
    form.pageNumber.value = s.pageNumber;
    form.skipFirst.checked = s.skipFirst;
    const editable = canEdit();
    for (const el of form.elements) if (el.name || el.classList.contains('hf-clear')) el.disabled = !editable;
    form.querySelector('[type=submit]').hidden = !editable;
    dialog.showModal();
    if (editable) form[focus]?.focus();
  };
  form.querySelector('.hf-cancel').addEventListener('click', () => dialog.close());
  form.querySelector('.hf-clear').addEventListener('click', () => {
    form.header.value = '';
    form.footer.value = '';
    form.pageNumber.value = 'none';
    form.skipFirst.checked = false;
  });
  form.addEventListener('submit', () => {
    if (!canEdit()) return;
    const next = normalizeSetup({
      header: form.header.value.trim(),
      footer: form.footer.value.trim(),
      pageNumber: form.pageNumber.value,
      skipFirst: form.skipFirst.checked,
    });
    ymap.doc.transact(() => {
      for (const [k, v] of Object.entries(next)) {
        const empty = v === '' || v === false || v === 'none';
        if (empty) { if (ymap.has(k)) ymap.delete(k); } else if (ymap.get(k) !== v) ymap.set(k, v);
      }
    });
  });
  button?.addEventListener('click', () => open());

  // 용지의 위·아래 여백을 두 번 누르면 바로 고치기 (워드처럼)
  root.addEventListener('dblclick', (e) => {
    if (!document.body.classList.contains('paged')) return;
    const sheet = [...document.querySelectorAll('.page-sheet')].find((el) => {
      const r = el.getBoundingClientRect();
      return e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if (!sheet) return;
    const r = sheet.getBoundingClientRect();
    const margin = (25 * 96) / 25.4;
    if (e.clientY < r.top + margin * 0.8) open('header');
    else if (e.clientY > r.bottom - margin * 0.8) open('footer');
  });

  const refresh = () => {
    printStyle.textContent = printCss(current());
    for (const [i, sheet] of [...document.querySelectorAll('.page-sheet')].entries()) decorate(sheet, i);
    relayout();
  };
  ymap.observe(refresh);
  refresh();

  return {
    decorate,
    current,
    open,
    setRelayout: (fn) => { relayout = fn; },
  };
};

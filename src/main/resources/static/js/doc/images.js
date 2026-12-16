// 문서 안 사진 고치기: 누르면 선택 틀이 생긴다
// - 네 모서리를 끌면 크기 조절 (가로세로 비율 유지). 저장은 이미지의 width 속성
// - 사진을 끌어 글 사이 다른 곳에 놓으면 그 자리로 옮겨진다
// - 위에 뜨는 작은 막대: 왼쪽·가운데·오른쪽 정렬, 원래 크기, 삭제
// 모두 Quill 편집(user)으로 하므로 다른 사람에게 바로 보이고 실행 취소된다.

const MIN_WIDTH = 32;

export const setupImageTools = ({ Quill, quill, canEdit }) => {
  const editorEl = quill.root;
  let img = null; // 선택한 사진

  // ---------- 선택 틀 ----------
  const frame = document.createElement('div');
  frame.className = 'img-frame';
  frame.hidden = true;
  for (const corner of ['nw', 'ne', 'sw', 'se']) {
    const h = document.createElement('span');
    h.className = `img-handle ${corner}`;
    h.dataset.corner = corner;
    frame.append(h);
  }
  const sizeTag = Object.assign(document.createElement('span'), { className: 'img-size' });
  frame.append(sizeTag);

  const bar = document.createElement('div');
  bar.className = 'img-bar';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '사진');
  const BUTTONS = [
    ['left', '왼쪽', '왼쪽으로 붙이기'],
    ['center', '가운데', '가운데에 놓기'],
    ['right', '오른쪽', '오른쪽으로 붙이기'],
    null,
    ['half', '절반', '쪽 너비의 절반으로'],
    ['full', '쪽 너비', '쪽 너비에 꽉 차게'],
    ['natural', '원래 크기', '처음 넣었을 때 크기로'],
    null,
    ['delete', '삭제', '사진 지우기 (Delete)'],
  ];
  for (const b of BUTTONS) {
    if (!b) { bar.append(Object.assign(document.createElement('span'), { className: 'img-bar-sep' })); continue; }
    const [action, label, title] = b;
    const btn = Object.assign(document.createElement('button'), { type: 'button', textContent: label, title });
    btn.dataset.action = action;
    if (action === 'delete') btn.className = 'danger';
    bar.append(btn);
  }
  // 끌어서 옮길 때 놓일 자리 표시
  const caret = document.createElement('div');
  caret.className = 'img-drop-caret';
  caret.hidden = true;
  document.body.append(frame, bar, caret);

  const indexOf = (el) => {
    const blot = Quill.find(el);
    return blot && blot.scroll === quill.scroll ? quill.getIndex(blot) : -1;
  };

  const place = () => {
    if (!img || !img.isConnected) { deselect(); return; }
    const r = img.getBoundingClientRect();
    Object.assign(frame.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    sizeTag.textContent = `${Math.round(r.width)} × ${Math.round(r.height)}`;
    // 막대는 사진 위에, 화면 위로 넘치면 사진 아래에
    const barH = bar.offsetHeight || 34;
    const top = r.top - barH - 8 < 60 ? r.bottom + 8 : r.top - barH - 8;
    bar.style.top = `${top}px`;
    bar.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - bar.offsetWidth - 8))}px`;
    const align = quill.getFormat(indexOf(img), 1).align ?? 'left';
    for (const btn of bar.querySelectorAll('[data-action]')) {
      btn.classList.toggle('on', btn.dataset.action === align);
    }
  };
  const select = (el) => {
    img = el;
    frame.hidden = false;
    bar.hidden = false;
    img.classList.add('img-selected');
    place();
  };
  function deselect() {
    img?.classList.remove('img-selected');
    img = null;
    frame.hidden = true;
    bar.hidden = true;
  }

  // ---------- 고치기 ----------
  const pageWidth = () => {
    const cs = getComputedStyle(editorEl);
    return editorEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  };
  const setWidth = (el, width) => {
    const i = indexOf(el);
    if (i < 0) return;
    const w = width == null ? false : String(Math.round(Math.max(MIN_WIDTH, Math.min(width, pageWidth()))));
    quill.formatText(i, 1, { width: w, height: false }, 'user');
  };
  const run = (action) => {
    if (!img || !canEdit()) return;
    const i = indexOf(img);
    if (i < 0) return;
    if (action === 'delete') {
      quill.deleteText(i, 1, 'user');
      deselect();
      return;
    }
    if (action === 'left' || action === 'center' || action === 'right') {
      quill.formatLine(i, 1, 'align', action === 'left' ? false : action, 'user');
    } else if (action === 'half') setWidth(img, pageWidth() / 2);
    else if (action === 'full') setWidth(img, pageWidth());
    else if (action === 'natural') setWidth(img, null);
    requestAnimationFrame(place);
  };
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action) run(action);
  });

  // ---------- 누르기·끌기 ----------
  editorEl.addEventListener('dragstart', (e) => { if (e.target.tagName === 'IMG') e.preventDefault(); }); // 브라우저 기본 끌기 대신
  /** 화면 좌표 → 문서 위치 */
  const indexAt = (x, y) => {
    let node;
    let offset;
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      node = p?.offsetNode; offset = p?.offset;
    } else {
      const r = document.caretRangeFromPoint?.(x, y);
      node = r?.startContainer; offset = r?.startOffset;
    }
    if (!node || !editorEl.contains(node)) return -1;
    const blot = Quill.find(node, true);
    if (!blot) return -1;
    if (node.nodeType === Node.TEXT_NODE) return quill.getIndex(blot) + offset;
    // 요소 안의 n번째 자식 앞
    const child = node.childNodes[offset];
    const childBlot = child && Quill.find(child, true);
    if (childBlot) return quill.getIndex(childBlot);
    return quill.getIndex(blot) + blot.length() - (blot.length() > 0 && blot.domNode.tagName !== 'IMG' ? 1 : 0);
  };

  let gesture = null;
  editorEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.tagName !== 'IMG' || !canEdit()) return;
    e.preventDefault();
    if (img !== e.target) select(e.target);
    gesture = { kind: 'maybe-move', x: e.clientX, y: e.clientY, id: e.pointerId };
    editorEl.setPointerCapture(e.pointerId);
  });
  frame.addEventListener('pointerdown', (e) => {
    const corner = e.target.dataset?.corner;
    if (!corner || !img || !canEdit()) return;
    e.preventDefault();
    e.stopPropagation();
    const r = img.getBoundingClientRect();
    gesture = { kind: 'resize', corner, x: e.clientX, w0: r.width, ratio: r.height / r.width };
    frame.setPointerCapture(e.pointerId);
  });
  const onMove = (e) => {
    if (!gesture) return;
    if (gesture.kind === 'resize') {
      const dx = (e.clientX - gesture.x) * (gesture.corner.includes('w') ? -1 : 1);
      const w = Math.max(MIN_WIDTH, Math.min(gesture.w0 + dx, pageWidth()));
      gesture.width = w;
      img.style.width = `${w}px`; // 놓기 전까지 내 화면에서만
      place();
      return;
    }
    if (gesture.kind === 'maybe-move' && Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 6) {
      gesture.kind = 'move';
      document.body.classList.add('img-moving');
    }
    if (gesture.kind === 'move') {
      const i = indexAt(e.clientX, e.clientY);
      gesture.to = i;
      if (i < 0) { caret.hidden = true; return; }
      const b = quill.getBounds(i);
      const root = editorEl.getBoundingClientRect();
      Object.assign(caret.style, { left: `${root.left + b.left - 1}px`, top: `${root.top + b.top}px`, height: `${Math.max(b.height, 18)}px` });
      caret.hidden = false;
    }
  };
  const onUp = () => {
    const g = gesture;
    gesture = null;
    caret.hidden = true;
    document.body.classList.remove('img-moving');
    if (!g || !img) return;
    if (g.kind === 'resize') {
      img.style.width = '';
      if (g.width) setWidth(img, g.width);
      requestAnimationFrame(place);
    } else if (g.kind === 'move' && g.to >= 0) {
      const from = indexOf(img);
      if (from < 0 || g.to === from || g.to === from + 1) return;
      const [op] = quill.getContents(from, 1).ops;
      if (!op?.insert?.image) return; // 끄는 동안 다른 사람이 고쳐 그 자리에 사진이 없다
      const attrs = { ...(op.attributes ?? {}) };
      quill.deleteText(from, 1, 'user');
      const to = g.to > from ? g.to - 1 : g.to;
      quill.insertEmbed(to, 'image', op.insert.image, 'user');
      if (Object.keys(attrs).length) quill.formatText(to, 1, attrs, 'user');
      quill.setSelection(to + 1, 0, 'silent');
      // 새로 생긴 사진을 다시 선택
      requestAnimationFrame(() => {
        const [leaf] = quill.getLeaf(to + 1);
        if (leaf?.domNode?.tagName === 'IMG') select(leaf.domNode); else deselect();
      });
    }
  };
  for (const el of [editorEl, frame]) {
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  }

  // 다른 곳을 누르거나, 글을 치거나, Esc면 선택 해제
  document.addEventListener('pointerdown', (e) => {
    if (!img) return;
    if (e.target === img || frame.contains(e.target) || bar.contains(e.target)) return;
    deselect();
  });
  document.addEventListener('keydown', (e) => {
    if (!img) return;
    if (e.key === 'Escape') deselect();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.isComposing) { e.preventDefault(); run('delete'); }
  }, true);
  quill.on('text-change', () => requestAnimationFrame(() => img && place()));
  quill.on('selection-change', (range, _old, source) => { if (range && source === 'user' && !gesture && range.length) deselect(); });
  window.addEventListener('resize', () => img && place());
  document.addEventListener('scroll', () => img && place(), true);

  return { deselect };
};

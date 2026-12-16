// 문서(워드) 편집 화면: Quill 리치 텍스트 + Yjs
import * as Y from 'yjs';
import Quill from 'quill';
import QuillCursors from 'quill-cursors';
import { QuillBinding } from 'y-quill';
import { Awareness } from 'y-protocols/awareness';
import { openDocument, createRole, bindTitle, trackRecent, toast } from './common/shell.js';
import { setupHistory } from './common/history.js';
import { setupSearchText } from './common/search-text.js';
import { setupPresence, guardAwareness } from './common/presence.js';
import { connect, SAME_ACCOUNT } from './common/sync.js';
import { setupShare } from './common/share.js';
import { registerPageBreak, setupPages } from './doc/pages.js';
import { setupImageTools } from './doc/images.js';
import { setupHeaders } from './doc/headers.js';
import { setupDocGuide } from './doc/guide.js';
import { setupExportMenu, downloadBlob, fileNameOf } from './common/export.js';
import { setupVersions, replaceText, replaceMap } from './common/versions.js';
import { copyImageToDoc, IMAGE_URL } from './common/image-copy.js';

Quill.register('modules/cursors', QuillCursors);
registerPageBreak(Quill);

/** 이 서버의 이미지 주소면 경로(/api/images/...), 아니면 null. 붙여넣은 HTML은 전체 주소일 때가 많아 경로로 줄인다 */
function localImagePath(src) {
  if (typeof src !== 'string') return null;
  try {
    const u = new URL(src, location.origin);
    return u.origin === location.origin && IMAGE_URL.test(u.pathname) ? u.pathname : null;
  } catch {
    return null;
  }
}
// 이미지는 이 서버의 주소만 그린다: 다른 사람이 넣은 외부 주소를 문서를 연 모든 사람이 불러오지 않게 (IP 노출).
// data:는 화면에만 (붙여넣을 때 서버에 올려 주소로 바꾼다)
const BaseImage = Quill.import('formats/image');
class SafeImage extends BaseImage {
  static sanitize(url) {
    return localImagePath(url) || (typeof url === 'string' && url.startsWith('data:image/') ? url : '//:0');
  }
}
Quill.register(SafeImage, true);
const Delta = Quill.import('delta');

// 글꼴·글자 크기는 class 대신 style(font-family, font-size)로 저장 → 목록에 없는 값은 버려짐
const FONTS = [
  ['Noto Sans KR', '노토 산스'],
  ['Nanum Gothic', '나눔고딕'],
  ['Nanum Myeongjo', '나눔명조'],
  ['Gowun Batang', '고운바탕'],
  ['Nanum Gothic Coding', '나눔고딕코딩'],
];
const SIZES = ['10px', '12px', '14px', '18px', '24px', '32px'];
const FontStyle = Quill.import('attributors/style/font');
FontStyle.whitelist = FONTS.map(([value]) => value);
Quill.register(FontStyle, true);
const SizeStyle = Quill.import('attributors/style/size');
SizeStyle.whitelist = SIZES;
Quill.register(SizeStyle, true);

// 툴바 목록에 보일 이름 (Quill은 CSS content로 표시)
const pickerCss = [
  ...FONTS.map(([value, label]) => `.ql-picker.ql-font .ql-picker-item[data-value="${value}"]::before,
    .ql-picker.ql-font .ql-picker-label[data-value="${value}"]::before { content: "${label}"; font-family: "${value}"; }`),
  ...SIZES.map((v) => `.ql-picker.ql-size .ql-picker-item[data-value="${v}"]::before,
    .ql-picker.ql-size .ql-picker-label[data-value="${v}"]::before { content: "${parseInt(v, 10)}"; }`),
  // 기본값(값 없음) 이름
  `.ql-picker.ql-font .ql-picker-label:not([data-value])::before,
    .ql-picker.ql-font .ql-picker-item:not([data-value])::before { content: "기본 글꼴"; }`,
  `.ql-picker.ql-size .ql-picker-label:not([data-value])::before,
    .ql-picker.ql-size .ql-picker-item:not([data-value])::before { content: "16"; }`,
  `.ql-picker.ql-header .ql-picker-label:not([data-value])::before,
    .ql-picker.ql-header .ql-picker-item:not([data-value])::before { content: "본문"; }`,
  ...[1, 2, 3].map((n) => `.ql-picker.ql-header .ql-picker-label[data-value="${n}"]::before,
    .ql-picker.ql-header .ql-picker-item[data-value="${n}"]::before { content: "제목 ${n}"; }`),
].join('\n');
document.head.append(Object.assign(document.createElement('style'), { textContent: pickerCss }));

const PAGE_ICON = '<svg viewBox="0 0 18 18"><path class="ql-stroke" d="M4 2.5h10v4.5H4zM4 11h10v4.5H4z"/><path class="ql-stroke" stroke-dasharray="1.5 1.5" d="M2 9h14"/></svg>';
const HF_ICON = '<svg viewBox="0 0 18 18"><rect class="ql-stroke" x="3.5" y="1.5" width="11" height="15" rx="1"/><path class="ql-stroke" d="M5.5 4.5h7M5.5 13.5h7"/><path class="ql-stroke" stroke-dasharray="1 1.5" d="M5.5 7.5h7M5.5 10h7"/></svg>';
const TABLE_ICON = '<svg viewBox="0 0 18 18"><rect class="ql-stroke" x="2.5" y="3" width="13" height="12" rx="1"/><path class="ql-stroke" d="M2.5 7h13M2.5 11h13M7 3v12M11.5 3v12"/></svg>';

const { roomId, access, initialTitle } = await openDocument('DOC');

// ---------- 에디터 ----------
const quill = new Quill('#editor', {
  theme: 'snow',
  placeholder: '여기에 입력하세요...',
  modules: {
    cursors: { transformOnTextChange: true }, // 다른 사람 커서 표시
    table: true,
    toolbar: {
      container: [
        [{ font: [false, ...FONTS.map(([value]) => value)] }, { size: [SIZES[0], SIZES[1], SIZES[2], false, ...SIZES.slice(3)] }],
        [{ header: [1, 2, 3, false] }],
        ['bold', 'italic', 'underline', 'strike', { script: 'sub' }, { script: 'super' }],
        [{ color: [] }, { background: [] }],
        [{ list: 'ordered' }, { list: 'bullet' }, { list: 'check' }, { indent: '-1' }, { indent: '+1' }],
        [{ align: [] }],
        ['blockquote', 'code-block', 'link', 'image', 'table', 'pagebreak', 'headerfooter'],
        ['clean'],
      ],
      handlers: {
        image: () => imageInput.click(),
        table: () => insertTable(),
        pagebreak: () => pages.insertPageBreak(),
        headerfooter: () => headers?.open(),
      },
    },
    history: { userOnly: true }, // 실행 취소는 내 입력만
    keyboard: {
      bindings: {
        // 실행 취소·다시 실행은 아래 Y.UndoManager로 (Quill 기본 기록보다 먼저 잡는다)
        undo: { key: 'z', shortKey: true, handler: () => { undo(); return false; } },
        redo: { key: 'z', shortKey: true, shiftKey: true, handler: () => { redo(); return false; } },
        redoY: { key: 'y', shortKey: true, handler: () => { redo(); return false; } },
        // Ctrl+Enter: 쪽 나눔 (다음 쪽에서 이어 쓰기)
        pageBreak: { key: 'Enter', shortKey: true, handler: () => { pages.insertPageBreak(); return false; } },
      },
    },
  },
});
document.querySelector('.ql-toolbar .ql-table').innerHTML = TABLE_ICON;
document.querySelector('.ql-toolbar .ql-pagebreak').innerHTML = PAGE_ICON;
document.querySelector('.ql-toolbar .ql-headerfooter').innerHTML = HF_ICON;
for (const [sel, title] of [['.ql-font', '글꼴'], ['.ql-size', '글자 크기'], ['.ql-image', '이미지 넣기'], ['.ql-table', '표 넣기 (3×3)'], ['.ql-pagebreak', '쪽 나눔 (Ctrl+Enter)'], ['.ql-headerfooter', '머리글·바닥글·쪽 번호'],
  ['.ql-indent[value="-1"]', '내어쓰기'], ['.ql-indent[value="+1"]', '들여쓰기'], ['.ql-link', '링크']]) {
  document.querySelector(`.ql-toolbar ${sel}`)?.setAttribute('title', title);
}

// ---------- 표 ----------
const tableModule = quill.getModule('table');
const tableTools = document.getElementById('table-tools');
const insertTable = () => {
  if (!role.canEdit()) return;
  // 표 바로 다음 줄에서 이어 쓸 수 있도록 빈 줄 안이 아니면 줄을 바꾼 뒤 넣는다
  const range = quill.getSelection(true);
  if (tableModule.getTable(range)[0]) return toast('표 안에는 표를 넣을 수 없습니다.');
  // 지금 줄에 글이 있으면 그 줄 끝에서 줄을 바꾸고 새 줄에 넣는다 (글이 표 안으로 들어가지 않게)
  const [line] = quill.getLine(range.index);
  let index = range.index;
  if (line && line.length() > 1) {
    index = quill.getIndex(line) + line.length() - 1;
    quill.insertText(index, '\n', 'user');
    index += 1;
  }
  quill.setSelection(index, 0, 'silent');
  tableModule.insertTable(3, 3);
};
// 표 편집 버튼은 서식 툴바 바로 아래에 붙인다 (툴바가 두 줄이 되어도 겹치지 않게 위치 계산)
const qlToolbar = document.querySelector('.ql-toolbar');
qlToolbar.after(tableTools);
const placeTableTools = () => {
  // 51px: 상단 바 높이 (툴바도 그 아래에 붙어 있음)
  tableTools.style.top = `${51 + qlToolbar.offsetHeight + 4}px`;
};
placeTableTools();
window.addEventListener('resize', placeTableTools);
/** 커서가 표 안에 있을 때만 표 편집 버튼을 보인다 */
const updateTableTools = () => {
  const range = quill.getSelection();
  tableTools.hidden = !(range && role.canEdit() && tableModule.getTable(range)[0]);
};
quill.on('editor-change', updateTableTools);
tableTools.addEventListener('mousedown', (e) => e.preventDefault()); // 누를 때 커서 유지
tableTools.addEventListener('click', (e) => {
  const action = e.target.closest('button')?.dataset.table;
  if (!action || !role.canEdit()) return;
  tableModule[action]();
  updateTableTools();
});

// ---------- 이미지 ----------
// 넣은 사진을 누르면 크기·위치·정렬을 고칠 수 있다 (doc/images.js)
const imageTools = setupImageTools({ Quill, quill, canEdit: () => role.canEdit() });
// 파일은 서버에 올리고 문서에는 주소만 넣는다 (툴바 버튼, 붙여넣기, 끌어다 놓기)
const imageInput = document.getElementById('image-file');
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** 지금 커서 자리를 Yjs 상대 위치로 (올리는 동안 다른 사람이 앞을 고쳐도 같은 자리를 가리킨다) */
const markCursor = () => Y.createRelativePositionFromTypeIndex(ytext, quill.getSelection(true).index);
const indexOfMark = (mark) => Y.createAbsolutePositionFromRelativePosition(mark, doc)?.index ?? quill.getLength() - 1;
// 여러 장이면 하나씩 차례로 넣는다 (같은 자리 표시 앞에 차례로 들어가므로 순서가 유지된다)
let uploadQueue = Promise.resolve();
const uploadImage = (file, mark = markCursor()) => {
  if (!role.canEdit()) return uploadQueue;
  if (file.size > MAX_IMAGE_BYTES) { toast('이미지는 5MB까지 넣을 수 있습니다.'); return uploadQueue; }
  toast('이미지를 올리는 중...');
  const upload = fetch(`/api/docs/${roomId}/images`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? '이미지를 올리지 못했습니다.');
    return body.url;
  });
  uploadQueue = uploadQueue.then(() => upload).then((url) => {
    if (!role.canEdit()) return;
    const index = indexOfMark(mark);
    quill.insertEmbed(index, 'image', url, 'user');
    quill.setSelection(index + 1, 0, 'user');
  }).catch((err) => toast(err.message));
  return uploadQueue;
};
/** data: 주소 → 파일 (붙여넣은 HTML 속 이미지) */
const dataUrlFile = async (url) => {
  const blob = await (await fetch(url)).blob();
  return new File([blob], 'pasted', { type: blob.type });
};

// 붙여넣은·끌어다 놓은 HTML의 이미지: 이 서버 주소는 경로로, data:는 빼 두었다가 서버에 올려서 넣고, 외부 주소는 버린다
let pendingDataImages = [];
quill.clipboard.addMatcher('IMG', (node, delta) => {
  const src = node.getAttribute('src');
  const local = localImagePath(src);
  if (local) return new Delta().insert({ image: local }, delta.ops[0]?.attributes);
  if (src?.startsWith('data:image/')) pendingDataImages.push(src);
  return new Delta();
});
const uploadPendingDataImages = () => {
  const list = pendingDataImages;
  pendingDataImages = [];
  if (!list.length || !role.canEdit()) return;
  const mark = markCursor();
  for (const url of list) dataUrlFile(url).then((f) => uploadImage(f, mark)).catch(() => toast('이미지를 넣지 못했습니다.'));
};
quill.root.addEventListener('drop', () => setTimeout(uploadPendingDataImages), false);
imageInput.addEventListener('change', () => {
  const file = imageInput.files[0];
  imageInput.value = '';
  if (file) uploadImage(file);
});
const imageFiles = (dataTransfer) => [...(dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
// capture: Quill이 이미지를 base64로 문서에 직접 넣기 전에 가로챈다
quill.root.addEventListener('paste', (e) => {
  if (!role.canEdit()) return;
  const files = imageFiles(e.clipboardData);
  if (files.length) {
    e.preventDefault();
    e.stopPropagation();
    const mark = markCursor();
    files.forEach((f) => uploadImage(f, mark));
    return;
  }
  const html = e.clipboardData?.getData('text/html');
  if (!html || !/<img/i.test(html)) return; // 이미지 없는 붙여넣기는 Quill에 맡긴다
  // 이미지가 든 HTML: 다른 문서의 이미지를 이 문서로 복사한 주소로 바꾼 뒤 한 번에 넣는다
  // (넣은 뒤에 주소를 바꾸면 실행 취소가 두 단계로 나뉘어, 한 번 되돌리면 원래 문서 주소로 돌아간다)
  e.preventDefault();
  e.stopPropagation();
  const range = quill.getSelection(true);
  if (range.length) quill.deleteText(range.index, range.length, 'user'); // 고른 글자는 바로 바꾼다
  const mark = Y.createRelativePositionFromTypeIndex(ytext, range.index);
  const pasted = quill.clipboard.convert({ html, text: e.clipboardData.getData('text/plain') });
  const srcs = [...new Set(pasted.ops.map((op) => op.insert?.image).filter(Boolean))];
  Promise.all(srcs.map(async (src) => [src, await copyImageToDoc(roomId, src)])).then((pairs) => {
    if (!role.canEdit()) return;
    const map = new Map(pairs);
    const content = new Delta(pasted.ops.map((op) => (op.insert?.image ? { ...op, insert: { image: map.get(op.insert.image) } } : op)));
    const index = indexOfMark(mark);
    quill.updateContents(new Delta().retain(index).concat(content), 'user');
    quill.setSelection(index + content.length(), 0, 'user');
    quill.scrollSelectionIntoView?.();
    uploadPendingDataImages();
  });
}, true);
quill.root.addEventListener('drop', (e) => {
  const files = imageFiles(e.dataTransfer);
  if (!files.length) return;
  e.preventDefault();
  e.stopPropagation();
  const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
  if (pos) {
    const blot = Quill.find(pos.startContainer, true);
    if (blot) quill.setSelection(quill.getIndex(blot) + pos.startOffset, 0, 'user');
  }
  const mark = markCursor();
  files.forEach((f) => uploadImage(f, mark));
}, true);

// 끌어다 놓은 HTML처럼 위 붙여넣기를 거치지 않고 들어온 다른 문서의 이미지는 넣은 뒤에 이 문서로 복사한 주소로 바꾼다.
/** 본문에서 image 값이 from인 것을 to로 바꾼다 (크기 등 다른 속성은 그대로) */
const replaceImageSrc = (from, to) => {
  const change = new Delta();
  let index = 0; // 본문 위치
  let done = 0; // change가 지나온 위치 (바꿔도 길이 1 → 1이라 위치가 밀리지 않음)
  for (const op of quill.getContents().ops) {
    if (op.insert?.image === from) {
      change.retain(index - done).delete(1).insert({ image: to }, op.attributes);
      done = index + 1;
    }
    index += typeof op.insert === 'string' ? op.insert.length : 1;
  }
  if (change.ops.length) quill.updateContents(change, 'api');
};
quill.on('text-change', (delta, _old, source) => {
  if (source !== 'user' || !role.canEdit()) return;
  for (const op of delta.ops) {
    const src = op.insert?.image;
    const path = localImagePath(src);
    if (!path) continue;
    copyImageToDoc(roomId, path).then((url) => { if (url !== src) replaceImageSrc(src, url); });
  }
});

// ---------- 권한 (보기 전용이면 본문·제목을 고칠 수 없음) ----------
const titleInput = document.getElementById('doc-title');
const roleBadge = document.getElementById('role-badge');
const shareBtn = document.getElementById('share');
const applyRole = () => {
  quill.enable(role.canEdit());
  if (!role.canEdit()) imageTools.deselect();
  titleInput.readOnly = !role.canEdit();
  document.body.classList.toggle('read-only', !role.canEdit());
  roleBadge.hidden = role.canEdit();
  shareBtn.hidden = role.get() !== 'OWNER';
  updateTableTools();
  document.getElementById('add-page').hidden = !role.canEdit();
};
const role = createRole(access.role, applyRole);

// ---------- 쪽 (A4 용지 여러 장, 쪽 나눔, 새 쪽) ----------
let undoManager = null; // 실행 취소 (아래에서 만든다)
let headers = null; // 머리글·바닥글 (Yjs 문서를 만든 뒤 연결)
const pages = setupPages(quill, { canEdit: role.canEdit, toast, separateUndo: () => undoManager?.stopCapturing(), decorate: (sheet, i) => headers?.decorate(sheet, i) });
const addPageBtn = document.getElementById('add-page');
addPageBtn.addEventListener('click', () => pages.addPageAtEnd());
applyRole();
setupShare(roomId, shareBtn, toast);

// ---------- Yjs 문서 + 접속자 상태(Awareness) ----------
const doc = new Y.Doc();
const ytext = doc.getText('memo');
const awareness = new Awareness(doc);
guardAwareness(awareness); // 다른 사람의 이름·색 검사 (커서 연결보다 먼저)
// Quill <-> Y.Text 양방향 연결(서식 포함) + 내 커서 위치를 awareness로 공유
const binding = new QuillBinding(ytext, quill, awareness);
const pageSetup = doc.getMap('pageSetup');
headers = setupHeaders({ ymap: pageSetup, canEdit: () => role.canEdit(), root: quill.root });
headers.setRelayout(pages.layout);

// 문서 마지막 줄의 줄 서식(정렬·제목·목록)은 y-quill이 저장하지 않아 새로고침하면 사라진다.
// 마지막 줄에 글이 있고 줄 서식이 붙으면 그 뒤에 빈 줄을 하나 두어, 서식이 '마지막이 아닌 줄'에 남게 한다.
quill.on('text-change', (_d, _o, source) => {
  if (source !== 'user') return;
  setTimeout(() => {
    const len = quill.getLength();
    const [line] = quill.getLine(len - 1);
    if (!line || line.length() <= 1) return; // 빈 마지막 줄
    const formats = line.formats();
    if (!Object.keys(formats).length) return;
    // 내 커서가 마지막 줄에 있을 때만 (다른 줄을 고친 사람까지 함께 빈 줄을 넣어 빈 줄이 겹치지 않게)
    const sel = quill.getSelection();
    if (!sel || quill.getLine(sel.index)[0] !== line) return;
    quill.insertText(len - 1, '\n', formats, 'user');
    if (sel) setTimeout(() => quill.setSelection(sel.index, sel.length, 'silent')); // 커서는 쓰던 자리에
    quill.formatLine(quill.getLength() - 1, 1, Object.fromEntries(Object.keys(formats).map((k) => [k, false])), 'user');
  });
});

// ---------- 실행 취소 ----------
// Quill 기본 기록 대신 Y.UndoManager를 쓴다: 내 입력(binding)과 같은 계정의 다른 창에서 한 입력(SAME_ACCOUNT)을
// 함께 기록해서, 창이 달라도 Ctrl+Z / Ctrl+Y가 이어진다. 다른 사람의 입력은 되돌리지 않는다.
undoManager = new Y.UndoManager(ytext, { trackedOrigins: new Set([binding, SAME_ACCOUNT]) });
function undo() { if (role.canEdit()) undoManager.undo(); }
function redo() { if (role.canEdit()) undoManager.redo(); }
// 브라우저 메뉴의 실행 취소(beforeinput historyUndo)도 같은 곳으로
const history = quill.getModule('history');
history.undo = undo;
history.redo = redo;

// ---------- 문서 제목 ----------
const ytitle = bindTitle(doc, titleInput, '제목 없는 문서');

// ---------- 버전 기록 ----------
setupVersions({
  roomId,
  doc,
  canEdit: () => role.canEdit(),
  toast,
  authorName: () => awareness.getLocalState()?.user?.name,
  renderPreview: (vdoc, container) => {
    const title = document.createElement('h1');
    title.className = 'version-doc-title';
    title.textContent = vdoc.getText('title').toString().trim() || '제목 없는 문서';
    const host = document.createElement('div');
    container.append(title, host);
    const view = new Quill(host, { theme: 'snow', readOnly: true, modules: { toolbar: false, table: true } });
    view.setContents(vdoc.getText('memo').toDelta(), 'silent');
  },
  restore: (vdoc) => {
    replaceText(ytext, vdoc.getText('memo'));
    replaceMap(pageSetup, vdoc.getMap('pageSetup'));
    replaceText(doc.getText('title'), vdoc.getText('title'));
  },
});

// ---------- 내보내기 ----------
const exportTitle = () => ytitle.toString().trim() || '제목 없는 문서';
setupExportMenu([
  { label: 'PDF', hint: '인쇄 창에서 "PDF로 저장"을 고르세요', run: async () => pages.print(exportTitle()) },
  {
    label: 'Word (.docx)',
    hint: '글꼴·서식·표·이미지 포함',
    run: async () => {
      toast('Word 파일을 만드는 중입니다...');
      const { buildDocx } = await import('./doc/docx.js');
      downloadBlob(await buildDocx(quill.getContents(), exportTitle(), headers.current()), fileNameOf(exportTitle(), 'docx'));
    },
  },
], toast);
// 제목 입력 후 Enter → 본문으로
titleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    quill.focus();
  }
});

// ---------- 최근 문서 기록 ----------
// 제목이 없으면 본문 첫 줄. 바뀌면 잠시 뒤 갱신
const touchRecent = trackRecent(roomId,
  () => ytitle.toString().trim() || quill.getText().split('\n')[0].trim().slice(0, 60), () => role.canEdit());
quill.on('text-change', touchRecent);
ytitle.observe(touchRecent);

// ---------- 접속자 (이름·색, 목록, 마우스 포인터) ----------
// 마우스 위치는 에디터 본문(.ql-editor) 기준
await setupPresence({ doc, awareness, origin: () => quill.root, toast });

// ---------- 입력 중 표시 ----------
// 다른 사람 커서의 이름표·선택 영역은 그 사람이 최근 입력 중일 때만 보여준다 (평소엔 얇은 커서만)
const TYPING_IDLE_MS = 3000;
let typingTimer;
quill.on('text-change', (_delta, _old, source) => {
  if (source !== 'user') return;
  if (!awareness.getLocalState()?.typing) awareness.setLocalStateField('typing', true);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => awareness.setLocalStateField('typing', false), TYPING_IDLE_MS);
});
awareness.on('change', () => {
  for (const [id, state] of awareness.getStates()) {
    if (id === doc.clientID) continue;
    // quill-cursors가 만든 커서 요소 (y-quill은 clientId를 커서 id로 사용)
    document.getElementById(`ql-cursor-${id}`)?.classList.toggle('typing', !!state.typing);
  }
});

// ---------- 사용법 ----------
setupDocGuide({ button: document.getElementById('guide') });

// ---------- 서버 연결 ----------
// ---------- 편집 기록 · 내용 검색용 본문 ----------
setupHistory({ roomId, toast });
const sendSearchText = setupSearchText({
  roomId,
  doc,
  canEdit: () => role.canEdit(),
  extract: () => quill.getText(),
});

connect({
  roomId,
  doc,
  awareness,
  canEdit: role.canEdit,
  onRole: role.set,
  onSynced: () => {
    sendSearchText(); // 처음 열 때 한 번 (이전 문서도 검색되게)
    // 저장된 내용을 다 받음: 입력창에 제목 표시, 첫 화면에서 정한 제목이 있으면 설정
    titleInput.value = ytitle.toString();
    if (initialTitle && ytitle.length === 0 && role.canEdit()) {
      ytitle.insert(0, initialTitle);
      titleInput.value = initialTitle;
    }
  },
});

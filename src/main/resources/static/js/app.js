// 문서(워드) 편집 화면: Quill 리치 텍스트 + Yjs
import * as Y from 'yjs';
import Quill from 'quill';
import QuillCursors from 'quill-cursors';
import { QuillBinding } from 'y-quill';
import { Awareness } from 'y-protocols/awareness';
import { openDocument, createRole, bindTitle, trackRecent, toast } from './common/shell.js';
import { setupPresence } from './common/presence.js';
import { connect } from './common/sync.js';
import { setupShare } from './common/share.js';

Quill.register('modules/cursors', QuillCursors);

const { roomId, access, initialTitle } = await openDocument('DOC');

// ---------- 에디터 ----------
const quill = new Quill('#editor', {
  theme: 'snow',
  placeholder: '여기에 입력하세요...',
  modules: {
    cursors: { transformOnTextChange: true }, // 다른 사람 커서 표시
    toolbar: [
      [{ header: [1, 2, 3, false] }],
      ['bold', 'italic', 'underline', 'strike'],
      [{ color: [] }, { background: [] }],
      [{ list: 'ordered' }, { list: 'bullet' }, { list: 'check' }],
      ['blockquote', 'code-block', 'link'],
      [{ align: [] }],
      ['clean'],
    ],
    history: { userOnly: true }, // 실행 취소는 내 입력만
  },
});

// ---------- 권한 (보기 전용이면 본문·제목을 고칠 수 없음) ----------
const titleInput = document.getElementById('doc-title');
const roleBadge = document.getElementById('role-badge');
const shareBtn = document.getElementById('share');
const applyRole = () => {
  quill.enable(role.canEdit());
  titleInput.readOnly = !role.canEdit();
  document.body.classList.toggle('read-only', !role.canEdit());
  roleBadge.hidden = role.canEdit();
  shareBtn.hidden = role.get() !== 'OWNER';
};
const role = createRole(access.role, applyRole);
applyRole();
setupShare(roomId, shareBtn, toast);

// ---------- Yjs 문서 + 접속자 상태(Awareness) ----------
const doc = new Y.Doc();
const ytext = doc.getText('memo');
const awareness = new Awareness(doc);
// Quill <-> Y.Text 양방향 연결(서식 포함) + 내 커서 위치를 awareness로 공유
new QuillBinding(ytext, quill, awareness);

// ---------- 문서 제목 ----------
const ytitle = bindTitle(doc, titleInput, '제목 없는 문서');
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
  () => ytitle.toString().trim() || quill.getText().split('\n')[0].trim().slice(0, 60));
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

// ---------- 서버 연결 ----------
connect({
  roomId,
  doc,
  awareness,
  canEdit: role.canEdit,
  onRole: role.set,
  onSynced: () => {
    // 저장된 내용을 다 받음: 입력창에 제목 표시, 첫 화면에서 정한 제목이 있으면 설정
    titleInput.value = ytitle.toString();
    if (initialTitle && ytitle.length === 0 && role.canEdit()) {
      ytitle.insert(0, initialTitle);
      titleInput.value = initialTitle;
    }
  },
});

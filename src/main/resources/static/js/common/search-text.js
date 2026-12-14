// 내용 검색용 본문 알리기 (문서·스프레드시트·그림판 공통).
// 서버는 Yjs 문서 내용을 해석하지 않으므로, 편집할 수 있는 사람의 브라우저가 본문 글자만 뽑아 알려준다.
// 내 문서함 검색이 제목과 함께 이 글자를 찾는다.
//
// - 내용이 바뀌면 잠시(QUIET_MS) 조용해진 뒤 보낸다. 계속 고치고 있어도 MAX_WAIT_MS마다 한 번은 보낸다.
// - 지난번에 보낸 것과 같으면 보내지 않는다. 창을 닫을 때 남은 것을 보낸다.
// - 처음 열었을 때도 한 번 보낸다 (이 기능 이전에 만든 문서도 한 번 열면 찾을 수 있게).

const QUIET_MS = 3000;
const MAX_WAIT_MS = 30_000;
/** 서버도 이만큼만 저장한다 */
export const MAX_SEARCH_TEXT = 100_000;

/** 공백 정리: 줄바꿈·탭·여러 칸을 한 칸으로 */
export const normalizeText = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_SEARCH_TEXT);

/**
 * roomId: 문서 코드, doc: Y.Doc, canEdit(): 편집 권한, extract(): 지금 본문 글자
 * 돌려주는 함수: 지금 바로 보내기 (처음 연결이 끝났을 때 부른다)
 */
export const setupSearchText = ({ roomId, doc, canEdit, extract }) => {
  let lastSent = null;
  let timer = null;
  let firstChangeAt = 0;

  const send = (keepalive = false) => {
    clearTimeout(timer);
    timer = null;
    firstChangeAt = 0;
    if (!canEdit()) return;
    let text;
    try {
      text = normalizeText(extract());
    } catch {
      return; // 화면이 아직 준비되지 않음
    }
    if (text === lastSent) return;
    lastSent = text;
    fetch(`/api/docs/${roomId}/text`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      keepalive: keepalive && text.length < 60_000, // keepalive 요청은 64KB까지
    }).catch(() => { lastSent = null; }); // 실패하면 다음에 다시
  };

  doc.on('update', () => {
    if (!canEdit()) return;
    const now = Date.now();
    if (!firstChangeAt) firstChangeAt = now;
    clearTimeout(timer);
    // 계속 고치고 있어도 MAX_WAIT_MS가 지나면 보낸다
    const wait = Math.min(QUIET_MS, Math.max(0, firstChangeAt + MAX_WAIT_MS - now));
    timer = setTimeout(send, wait);
  });
  window.addEventListener('pagehide', () => { if (timer) send(true); });
  return () => send();
};

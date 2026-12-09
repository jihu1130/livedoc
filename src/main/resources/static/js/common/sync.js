// 서버 연결 공통 (워드·엑셀): Yjs 문서 변경·접속자 상태를 WebSocket으로 주고받는다
import * as Y from 'yjs';
import { encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { showNotFound, showNoAccess } from './shell.js';

// 바이너리 메시지 = [종류 1바이트] + [데이터]
const TYPE_UPDATE = 0;
const TYPE_SNAPSHOT = 1;
const TYPE_AWARENESS = 2;
const TYPE_OWN_UPDATE = 3; // 같은 계정의 다른 창에서 온 변경

/**
 * 같은 계정의 다른 창에서 온 변경의 transaction origin.
 * 실행 취소(UndoManager)의 trackedOrigins에 넣으면 창끼리 되돌리기가 이어진다.
 */
export const SAME_ACCOUNT = 'same-account';

/**
 * 연결 시작.
 * onSynced(): 저장된 내용을 모두 받음
 * onRole(role): 서버가 알려준 내 권한 (접속 직후, 공유 설정이 바뀔 때)
 * canEdit(): false면 내 문서 변경을 보내지 않음 (서버도 보기 권한의 변경은 무시)
 */
export const connect = ({ roomId, doc, awareness, onSynced, onRole, canEdit }) => {
  const statusEl = document.getElementById('status');
  const setStatus = (state, label) => {
    statusEl.className = `status ${state}`;
    statusEl.querySelector('.label').textContent = label;
  };

  const wsProtocol = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${wsProtocol}://${location.host}/ws/${roomId}`);
  ws.binaryType = 'arraybuffer';

  const send = (type, data) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const msg = new Uint8Array(data.length + 1);
    msg[0] = type;
    msg.set(data, 1);
    ws.send(msg);
  };
  const sendMyAwareness = () => send(TYPE_AWARENESS, encodeAwarenessUpdate(awareness, [doc.clientID]));

  ws.onopen = () => {
    setStatus('online', '연결됨');
    sendMyAwareness(); // 연결 전에 정한 이름·색을 알림
  };
  ws.onclose = (e) => {
    if (e.code === 4404) { // 서버: 없는 문서
      showNotFound();
      return;
    }
    if (e.code === 4403) { // 서버: 권한 없음 (소유자가 공유 설정을 바꾼 경우 포함)
      showNoAccess();
      return;
    }
    setStatus('offline', '연결 끊김');
    // 끊기면 다른 사람 커서·목록은 더 이상 갱신되지 않으므로 지움
    const others = [...awareness.getStates().keys()].filter((id) => id !== doc.clientID);
    removeAwarenessStates(awareness, others, 'remote');
  };

  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      if (e.data === 'synced') {
        onSynced?.();
      } else if (e.data === 'snapshot') {
        // 스냅샷 요청: 현재 문서 전체를 하나의 업데이트로 만들어 전송
        send(TYPE_SNAPSHOT, Y.encodeStateAsUpdate(doc));
      } else if (e.data === 'awareness-query') {
        // 새 접속자가 들어옴: 내 상태를 다시 알림
        sendMyAwareness();
      } else if (e.data.startsWith('role:')) {
        onRole?.(e.data.slice('role:'.length));
      } else if (e.data.startsWith('leave:')) {
        // 누군가 나감: 커서·목록에서 제거
        const id = Number(e.data.slice('leave:'.length));
        if (id !== doc.clientID) removeAwarenessStates(awareness, [id], 'remote');
      }
      return;
    }
    const msg = new Uint8Array(e.data);
    const data = msg.subarray(1);
    if (msg[0] === TYPE_UPDATE) Y.applyUpdate(doc, data, 'remote');
    else if (msg[0] === TYPE_OWN_UPDATE) Y.applyUpdate(doc, data, SAME_ACCOUNT);
    else if (msg[0] === TYPE_AWARENESS) applyAwarenessUpdate(awareness, data, 'remote');
  };

  // 내 문서 변경을 서버로 전송 (서버에서 받은 것은 다시 보내지 않음)
  doc.on('update', (update, origin) => {
    if (origin !== 'remote' && origin !== SAME_ACCOUNT && canEdit()) send(TYPE_UPDATE, update);
  });

  // 내 상태(커서 이동·이름 변경, 주기적 갱신)를 서버로 전송
  awareness.on('update', ({ added, updated, removed }, origin) => {
    if (origin !== 'local') return;
    send(TYPE_AWARENESS, encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]));
  });

  // 창을 닫을 때 내 커서를 다른 사람 화면에서 바로 지움
  window.addEventListener('pagehide', () => removeAwarenessStates(awareness, [doc.clientID], 'local'));
};

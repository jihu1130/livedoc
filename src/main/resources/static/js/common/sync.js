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

/** 끊겼을 때 다시 연결을 시도하는 간격: 1초부터 두 배씩, 최대 30초 */
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30_000;

/**
 * 연결 시작.
 * onSynced(): 저장된 내용을 모두 받음
 * onRole(role): 서버가 알려준 내 권한 (접속 직후, 공유 설정이 바뀔 때)
 * canEdit(): false면 내 문서 변경을 보내지 않음 (서버도 보기 권한의 변경은 무시)
 */
export const connect = ({ roomId, doc, awareness, onSynced, onRole, canEdit }) => {
  const statusEl = document.getElementById('status');
  const setStatus = (state, label) => {
    if (!statusEl?.isConnected) return; // 안내 화면(없는 문서 등)으로 바뀐 뒤
    statusEl.className = `status ${state}`;
    statusEl.querySelector('.label').textContent = label;
  };

  const wsProtocol = location.protocol === 'https:' ? 'wss' : 'ws';
  let ws = null;
  let stopped = false; // 없는 문서·권한 없음: 다시 연결하지 않음
  let everSynced = false;
  let retryMs = RETRY_MIN_MS;
  let retryTimer = null;
  /** 서버에 보내지 못한 내 변경이 있음 (끊긴 동안 편집). 다시 연결되면 문서 전체를 보내 합친다 */
  let unsent = false;

  const send = (type, data) => {
    if (ws?.readyState !== WebSocket.OPEN) return false;
    const msg = new Uint8Array(data.length + 1);
    msg[0] = type;
    msg.set(data, 1);
    ws.send(msg);
    return true;
  };
  const sendMyAwareness = () => send(TYPE_AWARENESS, encodeAwarenessUpdate(awareness, [doc.clientID]));

  const scheduleReconnect = () => {
    if (stopped || retryTimer) return;
    setStatus('offline', unsent ? '연결 끊김 · 저장 안 된 변경 있음' : '연결 끊김 · 다시 연결하는 중');
    retryTimer = setTimeout(() => {
      retryTimer = null;
      open();
    }, retryMs);
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
  };

  const open = () => {
    const socket = new WebSocket(`${wsProtocol}://${location.host}/ws/${roomId}`);
    socket.binaryType = 'arraybuffer';
    ws = socket;

    socket.onopen = () => {
      setStatus('connecting', '불러오는 중');
      sendMyAwareness(); // 연결 전에 정한 이름·색을 알림
    };
    socket.onclose = (e) => {
      if (ws !== socket) return;
      if (e.code === 4404) { // 서버: 없는 문서
        stopped = true;
        showNotFound();
        return;
      }
      if (e.code === 4403) { // 서버: 권한 없음 (소유자가 공유 설정을 바꾼 경우 포함)
        stopped = true;
        showNoAccess();
        return;
      }
      // 끊기면 다른 사람 커서·목록은 더 이상 갱신되지 않으므로 지움 (다시 연결되면 다시 받는다)
      const others = [...awareness.getStates().keys()].filter((id) => id !== doc.clientID);
      removeAwarenessStates(awareness, others, 'remote');
      scheduleReconnect();
    };
    socket.onmessage = (e) => onMessage(e);
  };

  /** 저장된 내용을 다 받음. 다시 연결된 경우 끊긴 동안의 내 변경을 합친다 */
  const handleSynced = () => {
    retryMs = RETRY_MIN_MS;
    setStatus('online', '연결됨');
    if (everSynced) {
      // 끊기기 직전에 보낸 변경이 서버에 닿았는지 알 수 없으므로, 다시 연결될 때마다 문서 전체를 보낸다.
      // Yjs는 이미 있는 내용을 다시 받아도 중복되지 않는다
      if (canEdit() && send(TYPE_UPDATE, Y.encodeStateAsUpdate(doc))) unsent = false;
      sendMyAwareness();
      return;
    }
    everSynced = true;
    onSynced?.();
  };

  const onMessage = (e) => {
    if (typeof e.data === 'string') {
      if (e.data === 'synced') {
        handleSynced();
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

  // 내 문서 변경을 서버로 전송 (서버에서 받은 것은 다시 보내지 않음).
  // 연결이 없으면 기억해 두었다가 다시 연결될 때 보낸다
  doc.on('update', (update, origin) => {
    if (origin === 'remote' || origin === SAME_ACCOUNT || !canEdit()) return;
    if (!send(TYPE_UPDATE, update) && !unsent) {
      unsent = true;
      if (retryTimer) setStatus('offline', '연결 끊김 · 저장 안 된 변경 있음');
    }
  });

  // 네트워크가 돌아오면 기다리지 않고 바로 다시 연결
  window.addEventListener('online', () => {
    if (!retryTimer) return;
    clearTimeout(retryTimer);
    retryTimer = null;
    retryMs = RETRY_MIN_MS;
    open();
  });

  // 서버에 보내지 못한 변경이 있으면 창을 닫기 전에 묻는다
  window.addEventListener('beforeunload', (e) => {
    if (!unsent || stopped) return;
    e.preventDefault();
    e.returnValue = '';
  });

  open();

  // 내 상태(커서 이동·이름 변경, 주기적 갱신)를 서버로 전송
  awareness.on('update', ({ added, updated, removed }, origin) => {
    if (origin !== 'local') return;
    send(TYPE_AWARENESS, encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]));
  });

  // 창을 닫을 때 내 커서를 다른 사람 화면에서 바로 지움
  window.addEventListener('pagehide', () => removeAwarenessStates(awareness, [doc.clientID], 'local'));
};

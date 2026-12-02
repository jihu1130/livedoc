import * as Y from 'https://esm.sh/yjs@13';

const doc = new Y.Doc();
const ytext = doc.getText('memo');
const editor = document.getElementById('editor');
const status = document.getElementById('status');

// 1) WebSocket 연결
const ws = new WebSocket(`ws://${location.host}/ws`);
ws.binaryType = 'arraybuffer';
ws.onopen = () => status.textContent = '연결됨';
ws.onclose = () => status.textContent = '연결 끊김';
ws.onmessage = (e) => Y.applyUpdate(doc, new Uint8Array(e.data), 'remote');

// 2) 내 변경사항을 서버로 전송
doc.on('update', (update, origin) => {
  if (origin !== 'remote' && ws.readyState === WebSocket.OPEN) ws.send(update);
});

// 3) textarea 입력 -> Y.Text (앞/뒤 공통 부분을 뺀 차이만 반영)
editor.addEventListener('input', () => {
  const oldText = ytext.toString();
  const newText = editor.value;
  let start = 0;
  while (start < oldText.length && start < newText.length && oldText[start] === newText[start]) start++;
  let oldEnd = oldText.length, newEnd = newText.length;
  while (oldEnd > start && newEnd > start && oldText[oldEnd - 1] === newText[newEnd - 1]) { oldEnd--; newEnd--; }
  doc.transact(() => {
    if (oldEnd > start) ytext.delete(start, oldEnd - start);
    if (newEnd > start) ytext.insert(start, newText.slice(start, newEnd));
  });
});

// 4) 원격 변경 -> textarea (커서 위치 유지)
ytext.observe((event) => {
  if (event.transaction.origin !== 'remote') return;
  editor.value = ytext.toString();
});
// 커서 보존: 원격 업데이트 직전 위치를 상대 위치로 저장
doc.on('beforeTransaction', (tr) => {
  if (tr.origin !== 'remote') return;
  tr.meta.set('sel', [
    Y.createRelativePositionFromTypeIndex(ytext, editor.selectionStart),
    Y.createRelativePositionFromTypeIndex(ytext, editor.selectionEnd),
  ]);
});
doc.on('afterTransaction', (tr) => {
  const sel = tr.meta.get('sel');
  if (!sel || document.activeElement !== editor) return;
  const [a, b] = sel.map(r => Y.createAbsolutePositionFromRelativePosition(r, doc)?.index ?? 0);
  editor.setSelectionRange(a, b);
});

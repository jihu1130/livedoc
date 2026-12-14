// 편집 기록 창 (문서·스프레드시트·그림판 공통): 누가 언제 이 문서를 고쳤는지.
// 서버가 편집을 중계하면서 남긴 기록을 보여준다 (10분 넘게 쉬면 새 줄). 무엇을 고쳤는지는 버전 기록에서 본다.

const PAGE_SIZE = 30;

const DIALOG_HTML = `
  <div class="share-head">
    <h2>편집 기록</h2>
    <button class="icon-btn history-close" type="button" aria-label="닫기">×</button>
  </div>
  <p class="hint">누가 언제 이 문서를 고쳤는지 보여 줍니다. 10분 넘게 쉬었다가 다시 고치면 새 줄로 나뉩니다. 무엇을 바꿨는지는 '버전 기록'에서 볼 수 있습니다.</p>
  <ul class="history-list" aria-label="편집 기록"></ul>
  <button class="btn history-more" type="button" hidden>더 보기</button>`;

const dateFmt = new Intl.DateTimeFormat('ko-KR', { month: 'short', day: 'numeric', weekday: 'short' });
const timeFmt = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });

/** "12월 14일 (일) 오후 3:02 ~ 오후 3:40" (날이 다르면 끝에도 날짜) */
const span = (from, to) => {
  const a = new Date(from);
  const b = new Date(to);
  const start = `${dateFmt.format(a)} ${timeFmt.format(a)}`;
  if (b - a < 60_000) return start;
  const sameDay = a.toDateString() === b.toDateString();
  return `${start} ~ ${sameDay ? '' : `${dateFmt.format(b)} `}${timeFmt.format(b)}`;
};

export const setupHistory = ({ roomId, toast }) => {
  const button = document.getElementById('history');
  if (!button) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'share-dialog history-dialog';
  dialog.innerHTML = DIALOG_HTML;
  document.body.append(dialog);
  const list = dialog.querySelector('.history-list');
  const more = dialog.querySelector('.history-more');
  dialog.querySelector('.history-close').addEventListener('click', () => dialog.close());
  let page = 0;

  const row = (e) => {
    const li = document.createElement('li');
    const who = document.createElement('b');
    who.textContent = e.name;
    if (e.me) {
      const me = document.createElement('span');
      me.className = 'history-me';
      me.textContent = '나';
      who.append(me);
    }
    const when = document.createElement('span');
    when.className = 'history-when';
    when.textContent = span(e.startedAt, e.endedAt);
    const count = document.createElement('small');
    count.textContent = `편집 ${e.edits.toLocaleString('ko-KR')}번`;
    li.append(who, when, count);
    return li;
  };

  const load = async (append) => {
    more.disabled = true;
    try {
      const res = await fetch(`/api/docs/${roomId}/history?page=${page}&size=${PAGE_SIZE}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      const rows = data.items.map(row);
      if (append) list.append(...rows); else list.replaceChildren(...rows);
      if (!append && !rows.length) {
        const li = document.createElement('li');
        li.className = 'empty';
        li.textContent = '아직 편집 기록이 없습니다. 이 기능을 넣은 뒤의 편집부터 남습니다.';
        list.append(li);
      }
      more.hidden = data.page >= data.totalPages - 1;
    } catch {
      toast('편집 기록을 불러오지 못했습니다.');
    } finally {
      more.disabled = false;
    }
  };

  button.addEventListener('click', () => {
    page = 0;
    list.replaceChildren();
    dialog.showModal();
    load(false);
  });
  more.addEventListener('click', () => { page += 1; load(true); });
};

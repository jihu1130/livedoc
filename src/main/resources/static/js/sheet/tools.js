// 스프레드시트 데이터 도구 화면: 정렬·필터, 조건부 서식, 차트
//
// 시트마다 extras (Y.Map)에 저장해 함께 편집하는 사람 모두에게 같이 보인다.
// - filter: { r1(제목 행), c1, r2, c2, hide: { 열: [숨길 값 글자] } }
// - rules:  [{ r1, c1, r2, c2, op, a, b, fill, color }]  (위에 있는 규칙이 먼저)
// - charts: [{ id, r1, c1, r2, c2, type: 'bar'|'line'|'pie', title, x, y, w, h }]
import {
  sortedRows, dataRegion, looksLikeHeader, distinctValues, hiddenRows, RULE_OPS, describeRule, shiftRange,
  chartData, chartSvg,
} from './data.js';
import { colName, cellName, retargetRow } from './formula.js';

export const RULE_COLORS = [
  ['빨강', '#fee2e2', '#b91c1c'],
  ['초록', '#dcfce7', '#15803d'],
  ['노랑', '#fef9c3', '#a16207'],
  ['파랑', '#dbeafe', '#1d4ed8'],
];
const CHART_TYPES = [['bar', '막대'], ['line', '꺾은선'], ['pie', '원']];

/**
 * ctx: {
 *   ROWS, COLS, key, maps() → { cells, styles, merges, extras }, values() → 지금 시트의 계산 값,
 *   writeCells(fn), range(), active(), setSelection(r1, c1, r2, c2), canEdit(),
 *   boxOf(range), wrap, rowEls(r) → <tr>, menu, dialog, openPop(el, x, y), closePops(), toast(msg), focusGrid()
 * }
 */
export const setupSheetTools = (ctx) => {
  const { ROWS, COLS, key } = ctx;
  const layer = Object.assign(document.createElement('div'), { className: 'sheet-overlay' });
  ctx.wrap.append(layer);
  const filterBox = Object.assign(document.createElement('div'), { className: 'filter-box' });
  const filterBtns = document.createElement('div');
  const chartLayer = document.createElement('div');
  layer.append(filterBox, filterBtns, chartLayer);

  const extras = () => ctx.maps().extras;
  const valueAt = (r, c) => ctx.values().get(key(r, c)) ?? null;
  const rawAt = (r, c) => ctx.maps().cells.get(key(r, c)) ?? '';
  const has = (r, c) => rawAt(r, c) !== '';
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const setExtra = (name, v) => ctx.writeCells(() => {
    if (v === null || (Array.isArray(v) && !v.length)) extras().delete(name);
    else extras().set(name, v);
  });

  /** 고른 범위, 한 칸만 골랐으면 그 칸을 둘러싼 데이터 덩어리 */
  const targetRange = () => {
    const rg = ctx.range();
    if (rg.r1 !== rg.r2 || rg.c1 !== rg.c2) return rg;
    const { r, c } = ctx.active();
    return has(r, c) ? dataRegion(r, c, has, ROWS, COLS) : rg;
  };

  /** 필터 아래로 데이터가 이어지면 필터 범위도 늘려서 본다 */
  const currentFilter = () => {
    const f = extras().get('filter');
    if (!f) return null;
    let r2 = f.r2;
    const rowHas = (r) => { for (let c = f.c1; c <= f.c2; c++) if (has(r, c)) return true; return false; };
    while (r2 + 1 < ROWS && rowHas(r2 + 1)) r2++;
    return { ...f, r2 };
  };

  // ---------- 정렬 ----------
  /**
   * 범위 rg의 행을 열 col 기준으로 정렬. header: 첫 행은 제목(움직이지 않음).
   * 셀 내용·서식이 행째로 옮겨지고, 같은 행을 가리키던 수식(=A2*B2)은 새 행을 가리킨다.
   */
  const sortRange = (rg, col, desc, header) => {
    if (!ctx.canEdit()) return;
    const { cells, styles, merges } = ctx.maps();
    for (const [k, m] of merges.entries()) {
      const [mr, mc] = k.split(',').map(Number);
      if (mr <= rg.r2 && mr + m.rs - 1 >= rg.r1 && mc <= rg.c2 && mc + m.cs - 1 >= rg.c1) {
        ctx.toast('병합된 셀이 있으면 정렬할 수 없습니다. 병합을 먼저 해제하세요.');
        return;
      }
    }
    const r1 = rg.r1 + (header ? 1 : 0);
    if (r1 >= rg.r2) {
      ctx.toast('정렬할 행이 두 줄 이상 필요합니다.');
      return;
    }
    const order = sortedRows(r1, rg.r2, col, desc, valueAt);
    const before = [];
    for (let r = r1; r <= rg.r2; r++) {
      const row = [];
      for (let c = rg.c1; c <= rg.c2; c++) row.push([cells.get(key(r, c)), styles.get(key(r, c))]);
      before.push(row);
    }
    ctx.writeCells(() => {
      order.forEach((from, i) => {
        const to = r1 + i;
        before[from - r1].forEach(([raw, st], j) => {
          const k = key(to, rg.c1 + j);
          const next = raw?.startsWith('=') ? retargetRow(raw, from, to) : raw;
          if (next === undefined || next === '') { if (cells.has(k)) cells.delete(k); } else if (cells.get(k) !== next) cells.set(k, next);
          if (st === undefined) { if (styles.has(k)) styles.delete(k); } else if (JSON.stringify(styles.get(k)) !== JSON.stringify(st)) styles.set(k, st);
        });
      });
    });
    ctx.toast(`${colName(col)}열 기준 ${desc ? '내림차순(큰 것부터)' : '오름차순(작은 것부터)'}으로 정렬했습니다.`);
  };

  /** 툴바의 정렬: 고른 범위(또는 데이터 덩어리)를 지금 칸의 열로 */
  const sortSelection = (desc) => {
    const f = currentFilter();
    const { r, c } = ctx.active();
    if (f && r >= f.r1 && r <= f.r2 && c >= f.c1 && c <= f.c2) {
      sortRange(f, c, desc, true);
      return;
    }
    const rg = targetRange();
    const row = (rr) => Array.from({ length: rg.c2 - rg.c1 + 1 }, (_, j) => valueAt(rr, rg.c1 + j));
    const bold = !!ctx.maps().styles.get(key(rg.r1, rg.c1))?.bold;
    const header = looksLikeHeader(row(rg.r1), rg.r1 < rg.r2 ? row(rg.r1 + 1) : [], bold);
    ctx.setSelection(rg.r1, rg.c1, rg.r2, rg.c2);
    sortRange(rg, Math.min(Math.max(c, rg.c1), rg.c2), desc, header);
  };

  // ---------- 필터 ----------
  const toggleFilter = () => {
    if (!ctx.canEdit()) return;
    if (extras().get('filter')) {
      setExtra('filter', null);
      ctx.toast('필터를 껐습니다. 숨었던 행이 모두 보입니다.');
      return;
    }
    const rg = targetRange();
    if (rg.r1 === rg.r2) {
      ctx.toast('제목 행과 데이터가 있는 표 안의 칸을 고른 뒤 필터를 켜세요.');
      return;
    }
    setExtra('filter', { r1: rg.r1, c1: rg.c1, r2: rg.r2, c2: rg.c2, hide: {} });
    ctx.toast('제목 칸의 ▾ 단추를 눌러 볼 값만 고르세요.');
  };

  const openFilterDialog = (c, x, y) => {
    const f = currentFilter();
    if (!f) return;
    const hidden = new Set(f.hide?.[c] ?? []);
    const labels = distinctValues(f.r1 + 1, f.r2, c, valueAt);
    const d = ctx.dialog;
    d.replaceChildren();
    d.className = 'sheet-pop sheet-dialog filter-dialog';
    const title = Object.assign(document.createElement('div'), { className: 'dlg-title', textContent: `${String(valueAt(f.r1, c) ?? '') || colName(c)} (${colName(c)}열)` });
    const sorts = Object.assign(document.createElement('div'), { className: 'dlg-row' });
    for (const [label, desc] of [['↑ 오름차순', false], ['↓ 내림차순', true]]) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: label });
      b.disabled = !ctx.canEdit();
      b.addEventListener('click', () => { ctx.closePops(); sortRange(f, c, desc, true); ctx.focusGrid(); });
      sorts.append(b);
    }
    const all = document.createElement('label');
    all.className = 'dlg-check all';
    const allBox = Object.assign(document.createElement('input'), { type: 'checkbox' });
    all.append(allBox, ' 모두 선택');
    const list = Object.assign(document.createElement('div'), { className: 'dlg-list' });
    const boxes = labels.map((label) => {
      const row = document.createElement('label');
      row.className = 'dlg-check';
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !hidden.has(label) });
      box.value = label;
      row.append(box, ` ${label}`);
      list.append(row);
      return box;
    });
    const syncAll = () => {
      const n = boxes.filter((b) => b.checked).length;
      allBox.checked = n === boxes.length;
      allBox.indeterminate = n > 0 && n < boxes.length;
    };
    syncAll();
    list.addEventListener('change', syncAll);
    allBox.addEventListener('change', () => { for (const b of boxes) b.checked = allBox.checked; syncAll(); });
    const actions = Object.assign(document.createElement('div'), { className: 'dlg-actions' });
    const ok = Object.assign(document.createElement('button'), { type: 'button', className: 'btn primary', textContent: '확인' });
    const cancel = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: '취소' });
    ok.disabled = !ctx.canEdit();
    ok.addEventListener('click', () => {
      const hide = boxes.filter((b) => !b.checked).map((b) => b.value);
      if (hide.length === boxes.length) {
        ctx.toast('적어도 값 하나는 보이게 골라 주세요.');
        return;
      }
      const now = clone(extras().get('filter'));
      if (!now) return;
      now.hide = { ...(now.hide ?? {}), [c]: hide };
      if (!hide.length) delete now.hide[c];
      setExtra('filter', now);
      ctx.closePops();
      ctx.focusGrid();
    });
    cancel.addEventListener('click', () => { ctx.closePops(); ctx.focusGrid(); });
    actions.append(cancel, ok);
    d.append(title, sorts, all, list, actions);
    ctx.openPop(d, x, y);
  };

  // ---------- 조건부 서식 ----------
  const openRulesDialog = (x, y) => {
    const d = ctx.dialog;
    const draw = () => {
      d.replaceChildren();
      d.className = 'sheet-pop sheet-dialog rules-dialog';
      const rg = ctx.range();
      const where = `${cellName(rg.r1, rg.c1)}${rg.r1 === rg.r2 && rg.c1 === rg.c2 ? '' : `:${cellName(rg.r2, rg.c2)}`}`;
      const title = Object.assign(document.createElement('div'), { className: 'dlg-title', textContent: '조건부 서식' });
      const help = Object.assign(document.createElement('p'), { className: 'dlg-help', textContent: `값이 조건에 맞으면 칸에 색을 칠합니다. 고른 범위: ${where}` });
      const form = Object.assign(document.createElement('div'), { className: 'dlg-form' });
      const op = document.createElement('select');
      for (const [v, [name]] of Object.entries(RULE_OPS)) op.append(new Option(`값이 … ${name}`, v));
      const a = Object.assign(document.createElement('input'), { type: 'text', placeholder: '값 (예: 100)' });
      const b = Object.assign(document.createElement('input'), { type: 'text', placeholder: '끝 값' });
      const colors = Object.assign(document.createElement('div'), { className: 'dlg-row rule-colors' });
      let pick = RULE_COLORS[0];
      const colorBtns = RULE_COLORS.map((c) => {
        const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'rule-color', textContent: c[0] });
        btn.style.background = c[1];
        btn.style.color = c[2];
        btn.addEventListener('click', () => { pick = c; for (const x2 of colorBtns) x2.classList.toggle('on', x2 === btn); });
        colors.append(btn);
        return btn;
      });
      colorBtns[0].classList.add('on');
      const syncInputs = () => {
        const n = RULE_OPS[op.value][1];
        a.hidden = n < 1;
        b.hidden = n < 2;
        a.placeholder = op.value === 'contains' ? '글자 (예: 커피)' : (n === 2 ? '시작 값' : '값 (예: 100)');
      };
      op.addEventListener('change', syncInputs);
      syncInputs();
      const add = Object.assign(document.createElement('button'), { type: 'button', className: 'btn primary', textContent: '규칙 추가' });
      add.disabled = !ctx.canEdit();
      add.addEventListener('click', () => {
        const n = RULE_OPS[op.value][1];
        if ((n >= 1 && a.value.trim() === '') || (n === 2 && b.value.trim() === '')) {
          ctx.toast('비교할 값을 적어 주세요.');
          (a.value.trim() === '' ? a : b).focus();
          return;
        }
        const rule = { r1: rg.r1, c1: rg.c1, r2: rg.r2, c2: rg.c2, op: op.value, fill: pick[1], color: pick[2] };
        if (n >= 1) rule.a = a.value.trim();
        if (n === 2) rule.b = b.value.trim();
        setExtra('rules', [...(extras().get('rules') ?? []), rule]);
        draw();
      });
      form.append(op, a, b);
      d.append(title, help, form, colors, add);
      const rules = extras().get('rules') ?? [];
      if (rules.length) {
        const list = Object.assign(document.createElement('div'), { className: 'dlg-rules' });
        list.append(Object.assign(document.createElement('div'), { className: 'dlg-sub', textContent: '이 시트의 규칙 (위에 있는 것이 먼저)' }));
        rules.forEach((rule, i) => {
          const row = Object.assign(document.createElement('div'), { className: 'dlg-rule' });
          const sw = Object.assign(document.createElement('span'), { className: 'rule-swatch', textContent: '가' });
          sw.style.background = rule.fill;
          sw.style.color = rule.color;
          const text = Object.assign(document.createElement('span'), { textContent: describeRule(rule) });
          const del = Object.assign(document.createElement('button'), { type: 'button', className: 'rule-del', textContent: '×', title: '규칙 삭제' });
          del.disabled = !ctx.canEdit();
          del.addEventListener('click', () => {
            setExtra('rules', rules.filter((_, j) => j !== i));
            draw();
          });
          row.append(sw, text, del);
          list.append(row);
        });
        d.append(list);
      }
    };
    draw();
    ctx.openPop(d, x, y);
  };

  // ---------- 차트 ----------
  const updateChart = (id, patch) => {
    const charts = clone(extras().get('charts') ?? []);
    const i = charts.findIndex((ch) => ch.id === id);
    if (i < 0) return;
    if (patch === null) charts.splice(i, 1);
    else charts[i] = { ...charts[i], ...patch };
    setExtra('charts', charts);
  };
  const insertChart = () => {
    if (!ctx.canEdit()) return;
    const rg = targetRange();
    const data = chartData(rg, valueAt);
    if (!data.series.some((s) => s.values.some((v) => v !== null))) {
      ctx.toast('숫자가 들어 있는 칸들을 고른 뒤 차트를 넣으세요. (첫 열은 항목 이름, 첫 행은 제목이면 좋습니다)');
      return;
    }
    const box = ctx.boxOf(rg);
    const chart = {
      id: Math.random().toString(36).slice(2, 10),
      r1: rg.r1, c1: rg.c1, r2: rg.r2, c2: rg.c2,
      type: 'bar',
      title: data.series.length === 1 ? data.series[0].name : '',
      x: box.left + box.width + 24, y: box.top, w: 440, h: 300,
    };
    setExtra('charts', [...(extras().get('charts') ?? []), chart]);
    ctx.toast('차트를 넣었습니다. 끌어서 옮기고, 오른쪽 아래 모서리로 크기를 바꿉니다.');
  };

  let dragging = null; // 옮기거나 크기를 바꾸는 중인 차트 id
  const renderCharts = () => {
    const charts = extras().get('charts') ?? [];
    for (const el of [...chartLayer.children]) if (!charts.some((ch) => ch.id === el.dataset.id)) el.remove();
    for (const ch of charts) {
      if (ch.id === dragging) continue;
      let el = chartLayer.querySelector(`[data-id="${ch.id}"]`);
      if (!el) {
        el = document.createElement('div');
        el.className = 'sheet-chart';
        el.dataset.id = ch.id;
        el.innerHTML = `<div class="chart-bar"><input class="chart-title" type="text" maxlength="60" placeholder="차트 제목">
          <select class="chart-type" title="차트 종류">${CHART_TYPES.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
          <button type="button" class="chart-del" title="차트 삭제" aria-label="차트 삭제">×</button></div>
          <div class="chart-range"></div><div class="chart-body"></div><div class="chart-resize" title="크기 바꾸기"></div>`;
        chartLayer.append(el);
      }
      el.style.left = `${ch.x}px`;
      el.style.top = `${ch.y}px`;
      el.style.width = `${ch.w}px`;
      el.style.height = `${ch.h}px`;
      const titleEl = el.querySelector('.chart-title');
      if (document.activeElement !== titleEl) titleEl.value = ch.title ?? '';
      titleEl.readOnly = !ctx.canEdit();
      const typeEl = el.querySelector('.chart-type');
      typeEl.value = ch.type;
      typeEl.disabled = !ctx.canEdit();
      el.querySelector('.chart-del').hidden = !ctx.canEdit();
      el.querySelector('.chart-range').textContent = `${cellName(ch.r1, ch.c1)}:${cellName(ch.r2, ch.c2)}`;
      const svg = chartSvg(chartData(ch, valueAt), ch.type, Math.max(160, ch.w - 2), Math.max(100, ch.h - 52));
      const body = el.querySelector('.chart-body');
      if (body.dataset.svg !== svg) {
        body.innerHTML = svg;
        body.dataset.svg = svg;
      }
    }
  };
  chartLayer.addEventListener('change', (e) => {
    const el = e.target.closest('.sheet-chart');
    if (!el) return;
    if (e.target.matches('.chart-type')) updateChart(el.dataset.id, { type: e.target.value });
    if (e.target.matches('.chart-title')) updateChart(el.dataset.id, { title: e.target.value.trim() });
  });
  chartLayer.addEventListener('keydown', (e) => {
    if (e.target.matches('.chart-title') && e.key === 'Enter' && !e.isComposing) { e.target.blur(); ctx.focusGrid(); }
    e.stopPropagation();
  });
  chartLayer.addEventListener('click', (e) => {
    const del = e.target.closest('.chart-del');
    if (del) updateChart(del.closest('.sheet-chart').dataset.id, null);
  });
  chartLayer.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.sheet-chart');
    if (!el || !ctx.canEdit()) return;
    const resize = e.target.closest('.chart-resize');
    if (!resize && e.target.closest('input, select, button')) return; // 제목·종류·삭제는 그대로 누르기
    e.preventDefault();
    const id = el.dataset.id;
    const start = { x: e.clientX, y: e.clientY, left: el.offsetLeft, top: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    dragging = id;
    el.classList.add('moving');
    const move = (ev) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (resize) {
        el.style.width = `${Math.max(220, start.w + dx)}px`;
        el.style.height = `${Math.max(160, start.h + dy)}px`;
      } else {
        el.style.left = `${Math.max(0, start.left + dx)}px`;
        el.style.top = `${Math.max(0, start.top + dy)}px`;
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      dragging = null;
      el.classList.remove('moving');
      updateChart(id, resize
        ? { w: el.offsetWidth, h: el.offsetHeight }
        : { x: el.offsetLeft, y: el.offsetTop });
      renderCharts();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });

  // ---------- 화면 그리기 ----------
  let shownHidden = new Set();
  const render = () => {
    const f = currentFilter();
    const hide = hiddenRows(f, valueAt);
    const changed = hide.size !== shownHidden.size || [...hide].some((r) => !shownHidden.has(r));
    for (const r of new Set([...shownHidden, ...hide])) ctx.rowEls(r).hidden = hide.has(r);
    shownHidden = hide;
    if (changed) ctx.relayout(); // 행이 숨거나 나타나면 선택 테두리 위치도 바뀐다
    filterBox.hidden = !f;
    filterBtns.replaceChildren();
    if (f) {
      ctx.placeBox(filterBox, ctx.boxOf(f));
      for (let c = f.c1; c <= f.c2; c++) {
        const box = ctx.boxOf({ r1: f.r1, c1: c, r2: f.r1, c2: c });
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'filter-btn', textContent: '▾' });
        if (f.hide?.[c]?.length) {
          b.classList.add('on');
          b.title = `${colName(c)}열: ${f.hide[c].length}개 값 숨김`;
        } else b.title = `${colName(c)}열 정렬·필터`;
        b.dataset.c = c;
        b.style.left = `${box.left + box.width - 20}px`;
        b.style.top = `${box.top + (box.height - 18) / 2}px`;
        filterBtns.append(b);
      }
    }
    renderCharts();
  };
  filterBtns.addEventListener('mousedown', (e) => e.preventDefault());
  filterBtns.addEventListener('click', (e) => {
    const b = e.target.closest('.filter-btn');
    if (!b) return;
    const rect = b.getBoundingClientRect();
    openFilterDialog(Number(b.dataset.c), rect.left, rect.bottom + 4);
  });

  /** 행·열 삽입/삭제 때 필터·규칙·차트 범위도 함께 옮기기 (writeCells 안에서) */
  const shiftExtras = (axis, at, count) => {
    const m = extras();
    const f = m.get('filter');
    if (f) {
      const nf = shiftRange(f, axis, at, count);
      if (!nf || nf.r1 >= nf.r2) m.delete('filter');
      else {
        if (axis === 'col') {
          const hide = {};
          for (const [c, list] of Object.entries(nf.hide ?? {})) {
            const p = shiftRange({ c1: Number(c), c2: Number(c) }, 'col', at, count);
            if (p) hide[p.c1] = list;
          }
          nf.hide = hide;
        }
        if (JSON.stringify(nf) !== JSON.stringify(f)) m.set('filter', nf);
      }
    }
    for (const name of ['rules', 'charts']) {
      const list = m.get(name);
      if (!list) continue;
      const next = list.map((x) => shiftRange(x, axis, at, count)).filter(Boolean);
      if (JSON.stringify(next) === JSON.stringify(list)) continue;
      if (next.length) m.set(name, next);
      else m.delete(name);
    }
  };

  /** 툴바 '정렬·필터' 메뉴 */
  const openDataMenu = (x, y) => {
    const on = !!extras().get('filter');
    const items = [
      ['↑ 오름차순 정렬 (작은 것부터, 가나다순)', () => sortSelection(false)],
      ['↓ 내림차순 정렬 (큰 것부터)', () => sortSelection(true)],
      null,
      [on ? '필터 끄기' : '필터 켜기', toggleFilter],
    ];
    ctx.menu.replaceChildren();
    for (const item of items) {
      if (!item) { ctx.menu.append(document.createElement('hr')); continue; }
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: item[0] });
      b.setAttribute('role', 'menuitem');
      b.disabled = !ctx.canEdit();
      b.addEventListener('click', () => { ctx.closePops(); item[1](); ctx.focusGrid(); });
      ctx.menu.append(b);
    }
    ctx.openPop(ctx.menu, x, y);
  };

  return { render, shiftExtras, openDataMenu, openRulesDialog, insertChart, sortSelection, toggleFilter };
};

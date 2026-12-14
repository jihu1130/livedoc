// 그림판 레이어 창: 추가·순서·숨기기·잠그기·이름·삭제, 고른 도형 옮기기.
// 숨기기·잠그기·이름·순서는 문서(layers, layerOrder)에 저장되어 모두에게 같게 보인다. "지금 레이어"만 창마다 다르다.
import { BASE_LAYER } from './layer-model.js';

const ICON_EYE = '<svg viewBox="0 0 16 16"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 16 16"><path d="M2 2l12 12M6.4 3.8A6.6 6.6 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.9 2.4M4.2 5.1A11 11 0 0 0 1.5 8S3.9 12.5 8 12.5a6.4 6.4 0 0 0 3-.8"/></svg>';
const ICON_LOCK = '<svg viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
const ICON_UNLOCK = '<svg viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/></svg>';

/**
 * 돌려주는 것: render() (레이어 창 다시 그리기), activeLayerUsable() (지금 레이어에 그릴 수 있는지, 아니면 알림)
 * getActive/setActive: 지금 레이어 (draw.js가 새 도형에 쓴다)
 */
export const setupLayersPanel = ({
  layers, layerOrder, shapes, edit, newId, toast, deleteShapes, selected,
  layerIds, layerInfo, layerOf, orderedIds, canEdit, getActive, setActive,
}) => {
  /** 지금 레이어에 그릴 수 있는지 (숨기거나 잠갔으면 알려 주고 false) */
  const activeLayerUsable = () => {
    const info = layerInfo(getActive());
    if (info.hidden || info.locked) {
      toast(`'${info.name}' 레이어가 ${info.hidden ? '숨겨져' : '잠겨'} 있어 그릴 수 없습니다.`);
      return false;
    }
    return true;
  };
  /** 레이어를 처음 고칠 때 기본 레이어를 문서에 실제로 만든다 (edit 안에서 부른다) */
  const ensureLayers = () => {
    if (layers.size) return;
    layers.set(BASE_LAYER, { name: '레이어 1' });
    layerOrder.push([BASE_LAYER]);
  };
  const setLayerOrder = (ids) => {
    layerOrder.delete(0, layerOrder.length);
    layerOrder.insert(0, ids);
  };
  const patchLayer = (id, patch) => edit(() => {
    ensureLayers();
    layers.set(id, { ...layerInfo(id), ...patch });
  });
  const addLayer = () => {
    const ids = layerIds();
    const used = new Set(ids.map((id) => layerInfo(id).name));
    let n = ids.length + 1;
    while (used.has(`레이어 ${n}`)) n++;
    const id = newId();
    edit(() => {
      ensureLayers();
      layers.set(id, { name: `레이어 ${n}` });
      // 지금 레이어 바로 위에
      const cur = layerIds().filter((l) => l !== id);
      cur.splice(cur.indexOf(getActive()) + 1, 0, id);
      setLayerOrder(cur);
    });
    setActive(id);
    render();
  };
  const deleteLayer = (id) => {
    const ids = layerIds();
    if (ids.length <= 1) { toast('마지막 레이어는 지울 수 없습니다.'); return; }
    const inside = orderedIds().filter((sid) => layerOf(shapes.get(sid)) === id);
    const { name } = layerInfo(id);
    if (inside.length && !confirm(`'${name}' 레이어와 그 안의 도형 ${inside.length}개를 지울까요?`)) return;
    edit(() => {
      ensureLayers();
      deleteShapes(inside);
      layers.delete(id);
      setLayerOrder(ids.filter((l) => l !== id));
    });
    if (getActive() === id) {
      // 지운 레이어 바로 아래 레이어로 (맨 아래였으면 새 맨 아래)
      const rest = ids.filter((l) => l !== id);
      setActive(rest[Math.max(0, ids.indexOf(id) - 1)]);
    }
    render();
  };
  /** 레이어를 한 칸 위(+1)·아래(-1)로 */
  const moveLayer = (id, dir) => {
    const ids = layerIds();
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    edit(() => { ensureLayers(); setLayerOrder(ids); });
  };
  /** 고른 도형을 레이어로 옮긴다 */
  const moveSelectionTo = (id) => {
    if (!selected.size) { toast('옮길 도형을 먼저 고르세요.'); return; }
    edit(() => {
      ensureLayers();
      for (const sid of selected) {
        const s = shapes.get(sid);
        if (s) shapes.set(sid, { ...s, layer: id });
      }
    });
    setActive(id);
    render();
  };

  let renamingLayer = null; // 이름을 고치는 중인 레이어 id
  const render = () => {
    const list = document.getElementById('layer-list');
    if (!list) return;
    const ids = layerIds();
    if (!ids.includes(getActive())) setActive(ids[ids.length - 1]);
    const editable = canEdit();
    const counts = new Map(ids.map((id) => [id, 0]));
    for (const s of shapes.values()) { const l = layerOf(s); counts.set(l, counts.get(l) + 1); }
    const rows = [...ids].reverse().map((id) => {
      const info = layerInfo(id);
      const li = document.createElement('li');
      li.dataset.layer = id;
      li.className = [id === getActive() && 'on', info.hidden && 'hidden-layer'].filter(Boolean).join(' ');
      li.innerHTML = `
        <button type="button" class="layer-eye" data-act="hide" title="${info.hidden ? '보이기' : '숨기기'}" aria-pressed="${!!info.hidden}">${info.hidden ? ICON_EYE_OFF : ICON_EYE}</button>
        <button type="button" class="layer-lock" data-act="lock" title="${info.locked ? '잠금 풀기' : '잠그기'}" aria-pressed="${!!info.locked}">${info.locked ? ICON_LOCK : ICON_UNLOCK}</button>
        <span class="layer-name"></span><small class="layer-count"></small>`;
      li.querySelector('.layer-count').textContent = counts.get(id);
      const name = li.querySelector('.layer-name');
      if (renamingLayer === id && editable) {
        const input = Object.assign(document.createElement('input'), { value: info.name, maxLength: 40, className: 'layer-rename' });
        name.replaceWith(input);
        setTimeout(() => { input.focus(); input.select(); }, 0);
      } else {
        name.textContent = info.name;
        name.title = editable ? '두 번 눌러 이름 바꾸기' : '';
      }
      for (const b of li.querySelectorAll('[data-act]')) b.disabled = !editable;
      return li;
    });
    list.replaceChildren(...rows);
    const i = ids.indexOf(getActive());
    document.getElementById('layer-up').disabled = !editable || i === ids.length - 1;
    document.getElementById('layer-down').disabled = !editable || i === 0;
    document.getElementById('layer-delete').disabled = !editable || ids.length <= 1;
    document.getElementById('layer-move-sel').disabled = !editable || !selected.size;
    document.getElementById('layer-add').disabled = !editable;
  };
  {
    const panel = document.getElementById('draw-layers');
    const list = document.getElementById('layer-list');
    const toggle = document.getElementById('layers-toggle');
    toggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      toggle.classList.toggle('on', !panel.hidden);
      render();
    });
    const finishRename = (input, save) => {
      const id = renamingLayer;
      renamingLayer = null;
      const name = input.value.trim();
      if (save && name && name !== layerInfo(id).name) patchLayer(id, { name });
      render();
    };
    list.addEventListener('click', (e) => {
      const li = e.target.closest('li[data-layer]');
      if (!li || e.target.closest('.layer-rename')) return;
      const id = li.dataset.layer;
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'hide') patchLayer(id, { hidden: !layerInfo(id).hidden });
      else if (act === 'lock') patchLayer(id, { locked: !layerInfo(id).locked });
      setActive(id);
      render();
    });
    list.addEventListener('dblclick', (e) => {
      const li = e.target.closest('li[data-layer]');
      if (!li || e.target.closest('[data-act]') || !canEdit()) return;
      renamingLayer = li.dataset.layer;
      render();
    });
    list.addEventListener('keydown', (e) => {
      if (!e.target.classList.contains('layer-rename')) return;
      e.stopPropagation();
      if (e.key === 'Enter' && !e.isComposing) finishRename(e.target, true);
      if (e.key === 'Escape') finishRename(e.target, false);
    });
    list.addEventListener('focusout', (e) => {
      if (e.target.classList.contains('layer-rename') && renamingLayer) finishRename(e.target, true);
    });
    document.getElementById('layer-add').addEventListener('click', () => { if (canEdit()) addLayer(); });
    document.getElementById('layer-delete').addEventListener('click', () => { if (canEdit()) deleteLayer(getActive()); });
    document.getElementById('layer-up').addEventListener('click', () => { if (canEdit()) moveLayer(getActive(), 1); });
    document.getElementById('layer-down').addEventListener('click', () => { if (canEdit()) moveLayer(getActive(), -1); });
    document.getElementById('layer-move-sel').addEventListener('click', () => { if (canEdit()) moveSelectionTo(getActive()); });
  }

  return { render, activeLayerUsable };
};

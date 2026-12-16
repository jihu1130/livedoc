// 그림판 SVG 만들기: 내보내기(PNG·SVG)와 버전 미리보기에 쓴다.
import { SVG_NS, svgEl, strokePad } from './shapes.js';
import { safeShapeMap } from './validate.js';
import { layerIdsOf, layerInfoOf, layerOfShape, sortByLayer, idsInOrder } from './layer-model.js';

/**
 * 도형 목록으로 독립된 SVG 문서를 만든다. 크기는 그림에 맞춤.
 * draw(s, lookup): 도형 하나의 SVG 요소, list.lookup(없으면 opts.lookup): 화살표가 붙은 도형 찾기
 */
export const buildSvgOf = (list, draw, { background = '#ffffff', lookup: fallback } = {}) => {
  const lookup = list.lookup ?? fallback;
  // 경계 상자는 화면 밖 임시 SVG에 그려서 잰다
  const probe = svgEl('svg', { width: 0, height: 0, style: 'position:absolute;left:-9999px;top:0' });
  const g = svgEl('g');
  probe.append(g);
  document.body.append(probe);
  let box = null;
  for (const s of list) {
    const el = draw(s, lookup);
    g.append(el);
    const b = el.getBBox();
    const pad = strokePad(s);
    const cur = [b.x - pad, b.y - pad, b.x + b.width + pad, b.y + b.height + pad];
    box = box ? [Math.min(box[0], cur[0]), Math.min(box[1], cur[1]), Math.max(box[2], cur[2]), Math.max(box[3], cur[3])] : cur;
  }
  probe.remove();
  const margin = 20;
  const [x1, y1, x2, y2] = box ?? [0, 0, 400, 300];
  const w = Math.ceil(x2 - x1 + margin * 2);
  const h = Math.ceil(y2 - y1 + margin * 2);
  const svg = svgEl('svg', { xmlns: SVG_NS, width: w, height: h, viewBox: `${x1 - margin} ${y1 - margin} ${w} ${h}` });
  if (background) svg.append(svgEl('rect', { x: x1 - margin, y: y1 - margin, width: w, height: h, fill: background }));
  for (const s of list) svg.append(draw(s, lookup));
  return { svg, width: w, height: h };
};
/** 그 문서의 도형 목록 (레이어 순서대로, 숨긴 레이어는 뺌). 화살표는 숨긴 도형에도 붙은 자리를 그대로 쓴다 */
export const shapeList = (src) => {
  const ymap = safeShapeMap(src.getMap('shapes'));
  const lmap = src.getMap('layers');
  const lids = layerIdsOf(lmap, src.getArray('layerOrder'));
  const ids = sortByLayer(idsInOrder(ymap, src.getArray('order')), (id) => ymap.get(id), lids)
    .filter((id) => !layerInfoOf(lmap, layerOfShape(ymap.get(id), lids)).hidden);
  const list = ids.map((id) => ymap.get(id));
  list.lookup = (id) => ymap.get(id);
  return list;
};

/** 내보낼 SVG 안 이미지 주소를 data: URL로 바꾼다 (PNG 변환·SVG 파일 단독으로도 보이게) */
export const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = reject;
  r.readAsDataURL(blob);
});
export const inlineImages = async (svg) => {
  const cache = new Map();
  await Promise.all([...svg.querySelectorAll('image')].map(async (el) => {
    const src = el.getAttribute('href');
    if (!src || src.startsWith('data:')) return;
    if (!cache.has(src)) {
      cache.set(src, fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject())).then(blobToDataUrl).catch(() => null));
    }
    const data = await cache.get(src);
    if (data) el.setAttribute('href', data); else el.remove();
  }));
  return svg;
};
export const svgText = (svg) => `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}`;

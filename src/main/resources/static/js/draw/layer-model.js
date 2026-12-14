// 그림판 레이어 규칙 (화면과 무관한 순수 함수). 지금 문서와 버전 미리보기 문서 모두에 쓰도록 Yjs 타입을 받는다.
// 데이터 구조는 draw.js 맨 위 설명 참고.
export const BASE_LAYER = 'base';
/** 레이어 id 목록 (아래 → 위). 순서 목록에 없는 레이어는 위에 붙인다. 하나도 없으면 기본 레이어 하나 */
export const layerIdsOf = (lmap, larr) => {
  const seen = new Set();
  const ids = [];
  for (const id of larr.toArray()) if (lmap.has(id) && !seen.has(id)) { seen.add(id); ids.push(id); }
  for (const id of lmap.keys()) if (!seen.has(id)) ids.push(id);
  return ids.length ? ids : [BASE_LAYER];
};
export const layerInfoOf = (lmap, id) => lmap.get(id) ?? { name: '레이어 1' };
/** 도형이 속한 레이어. layer가 없으면(레이어 이전 그림) 기본 레이어, 그것도 지워졌으면 맨 아래 */
export const layerOfShape = (s, lids) => {
  if (s?.layer && lids.includes(s.layer)) return s.layer;
  return lids.includes(BASE_LAYER) ? BASE_LAYER : lids[0];
};
/** 도형 id를 레이어 순서로 (같은 레이어 안에서는 원래 순서 유지) */
export const sortByLayer = (ids, get, lids) => {
  const rank = new Map(lids.map((l, i) => [l, i]));
  const r = (id) => rank.get(layerOfShape(get(id), lids));
  return ids.map((id, i) => [id, i]).sort((a, b) => r(a[0]) - r(b[0]) || a[1] - b[1]).map(([id]) => id);
};
/** ymap·yarr 순서대로 도형 id (순서 목록에 없는 도형도 뒤에 붙인다: 동시에 편집한 경우 대비) */
export const idsInOrder = (ymap, yarr) => {
  const seen = new Set();
  const ids = [];
  for (const id of yarr.toArray()) if (ymap.has(id) && !seen.has(id)) { seen.add(id); ids.push(id); }
  for (const id of ymap.keys()) if (!seen.has(id)) ids.push(id);
  return ids;
};

// 최근 문서
// - 로그인했으면 계정(서버)에 저장 → 어느 브라우저에서 로그인해도 같은 목록
// - 로그인 안 했으면 이 탭에만 저장 (sessionStorage: 탭마다 따로, 탭을 닫으면 사라짐)
import { getMe } from './auth.js';

const KEY = 'livedoc-recent';
const MAX = 50;

const readTab = () => {
  try {
    const list = JSON.parse(sessionStorage.getItem(KEY));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

const touchTab = (roomId, title, type) => {
  const old = readTab();
  const prevTitle = old.find((d) => d.roomId === roomId)?.title || '';
  const list = old.filter((d) => d.roomId !== roomId);
  list.unshift({ roomId, title: title || prevTitle, type, visitedAt: Date.now() });
  sessionStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
};

// 같은 제목을 계속 보내지 않도록 마지막으로 보낸 제목을 기억
const lastSent = new Map();
const touchAccount = async (roomId, title) => {
  if (lastSent.has(roomId) && lastSent.get(roomId) === title) return;
  lastSent.set(roomId, title);
  await fetch('/api/me/recent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId, title: title || null }), // null: 서버에 있는 제목 유지
  });
};

export const recentDocs = {
  /** 문서 방문 기록 (같은 문서는 맨 위로). title이 비어 있으면 이전 제목 유지. type: DOC / SHEET */
  async touch(roomId, title, type) {
    try {
      if (await getMe()) await touchAccount(roomId, title);
      else touchTab(roomId, title, type);
    } catch {
      /* 기록 실패는 편집에 영향 없음 */
    }
  },

  /** 한 페이지 조회: { items: [{roomId, title, type, visitedAt}], page, totalPages, source } */
  async page(page, size) {
    if (await getMe()) {
      const res = await fetch(`/api/me/recent?page=${page}&size=${size}`);
      if (!res.ok) throw new Error('최근 문서를 불러오지 못했습니다.');
      const body = await res.json();
      return { ...body, source: 'account' };
    }
    const all = readTab();
    const totalPages = Math.max(1, Math.ceil(all.length / size));
    return { items: all.slice(page * size, (page + 1) * size), page, totalPages, source: 'tab' };
  },
};

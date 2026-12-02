// 이 탭에서 열어본 문서 목록 (sessionStorage: 탭마다 따로, 탭을 닫으면 사라짐)
const KEY = 'livedoc-recent';
const MAX = 8;

const read = () => {
  try {
    const list = JSON.parse(sessionStorage.getItem(KEY));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

export const recentDocs = {
  list: read,
  /** 방문 기록 (같은 문서는 맨 위로) */
  touch(roomId, title) {
    const list = read().filter((d) => d.roomId !== roomId);
    list.unshift({ roomId, title, visitedAt: Date.now() });
    sessionStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  },
};

// 문서(방) 코드 관련 공통 함수 (첫 화면과 에디터에서 같이 사용)

export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** 문서 주소 */
export const docUrl = (roomId) => `/doc/${roomId}`;

/** 문서 종류: DOC 문서(워드), SHEET 스프레드시트(엑셀), DRAW 그림판. icon: 목록에 보일 글자 */
export const DOC_TYPES = {
  DOC: { label: '문서', untitled: '제목 없는 문서', icon: 'W' },
  SHEET: { label: '스프레드시트', untitled: '제목 없는 스프레드시트', icon: 'X' },
  DRAW: { label: '그림판', untitled: '제목 없는 그림', icon: 'D' },
};

/** 서버에 새 문서를 만들고 코드를 받는다 */
export const createDoc = async (type = 'DOC') => {
  const res = await fetch('/api/docs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type }),
  });
  if (!res.ok) throw new Error('문서를 만들지 못했습니다.');
  return (await res.json()).roomId;
};

/** 있는 문서인지 서버에 확인 */
export const docExists = async (roomId) => {
  const res = await fetch(`/api/docs/${roomId}/exists`);
  if (!res.ok) throw new Error('확인하지 못했습니다.');
  return (await res.json()).exists;
};

/** 이 문서에 대한 내 권한: { exists, role: 'OWNER'|'EDITOR'|'VIEWER'|null, loggedIn } */
export const docAccess = async (roomId) => {
  const res = await fetch(`/api/docs/${roomId}/access`);
  if (!res.ok) throw new Error('확인하지 못했습니다.');
  return res.json();
};

/**
 * 입력값에서 문서 코드 추출. 코드만 넣어도, 공유받은 링크 전체를 붙여넣어도 된다.
 * 예) "a1b2c3d4e5", "http://localhost:8888/doc/a1b2c3d4e5", "...?room=a1b2c3d4e5"
 */
export const parseRoomId = (input) => {
  const text = input.trim();
  const fromPath = text.match(/\/doc\/([A-Za-z0-9_-]{1,64})/);
  const fromQuery = text.match(/[?&]room=([A-Za-z0-9_-]{1,64})/);
  const code = fromPath?.[1] ?? fromQuery?.[1] ?? text;
  return ROOM_ID_PATTERN.test(code) ? code : null;
};

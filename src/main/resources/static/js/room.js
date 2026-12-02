// 문서(방) 코드 관련 공통 함수 (첫 화면과 에디터에서 같이 사용)

export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** 새 문서 코드: 10자리 영문·숫자 */
export const newRoomId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 10);

/** 문서 주소 */
export const docUrl = (roomId) => `/doc/${roomId}`;

/**
 * 입력값에서 문서 코드 추출. 코드만 넣어도, 공유받은 링크 전체를 붙여넣어도 된다.
 * 예) "a1b2c3d4e5", "http://localhost:8081/doc/a1b2c3d4e5", "...?room=a1b2c3d4e5"
 */
export const parseRoomId = (input) => {
  const text = input.trim();
  const fromPath = text.match(/\/doc\/([A-Za-z0-9_-]{1,64})/);
  const fromQuery = text.match(/[?&]room=([A-Za-z0-9_-]{1,64})/);
  const code = fromPath?.[1] ?? fromQuery?.[1] ?? text;
  return ROOM_ID_PATTERN.test(code) ? code : null;
};

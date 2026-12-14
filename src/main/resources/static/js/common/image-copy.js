// 다른 문서에서 복사해 붙여넣은 이미지를 지금 문서로 복사한다.
// 이미지 주소는 원래 문서에 속해 있어서, 그 문서를 볼 권한이 없는 사람에게는 보이지 않기 때문.
// 서버는 이미 이 문서의 이미지면 같은 주소를 돌려준다. 실패하면(원본을 볼 권한 없음 등) 원래 주소를 그대로 쓴다.

export const IMAGE_URL = /^\/api\/images\/[0-9a-f]{32}$/;

const cache = new Map(); // `${roomId} ${url}` → Promise<새 주소> (같은 이미지를 여러 번 붙여도 한 번만 복사)

/** url 이미지를 roomId 문서의 이미지로. 돌려주는 값: 이 문서에서 쓸 주소 */
export const copyImageToDoc = (roomId, url) => {
  if (!IMAGE_URL.test(url ?? '')) return Promise.resolve(url);
  const key = `${roomId} ${url}`;
  if (!cache.has(key)) {
    const p = fetch(`/api/docs/${roomId}/images/copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body) => (IMAGE_URL.test(body.url ?? '') ? body.url : url))
      .then((copied) => {
        cache.set(`${roomId} ${copied}`, Promise.resolve(copied)); // 복사본을 다시 붙여도 그대로
        return copied;
      })
      .catch(() => {
        cache.delete(key); // 다음에 다시 시도
        return url;
      });
    cache.set(key, p);
  }
  return cache.get(key);
};

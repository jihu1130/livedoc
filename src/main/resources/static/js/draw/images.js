// 그림판 이미지 넣기: 툴바 버튼, 붙여넣기, 끌어다 놓기.
// 파일은 서버에 올리고(문서와 같은 이미지 저장소) 그림에는 주소만 넣는다.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_SIDE = 480; // 처음 넣을 때 긴 쪽 최대 길이 (화면 픽셀)

/** 돌려주는 것: insertImages(files, 그림 좌표), imageFiles(DataTransfer), viewCenter() (붙여넣기에서 씀) */
export const setupImageInsert = ({
  roomId, canvas, wrap, toWorld, toast, round, addShape, select, setTool, commitText, activeLayerUsable, canEdit, zoom,
}) => {
  const imageFiles = (dt) => [...(dt?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  const viewCenter = () => {
    const r = canvas.getBoundingClientRect();
    return toWorld(r.left + r.width / 2, r.top + r.height / 2);
  };
  const naturalSize = (url) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 200, h: img.naturalHeight || 150 });
    img.onerror = () => resolve({ w: 200, h: 150 });
    img.src = url;
  });
  const uploadImage = async (file) => {
    if (file.size > MAX_IMAGE_BYTES) throw new Error('이미지는 5MB까지 넣을 수 있습니다.');
    const res = await fetch(`/api/docs/${roomId}/images`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? '이미지를 올리지 못했습니다.');
    return body.url;
  };
  /** 이미지들을 at(그림 좌표) 가운데에 넣고 고른다. 여러 장이면 조금씩 비켜서 */
  const insertImages = async (files, at) => {
    if (!canEdit() || !files.length || !activeLayerUsable()) return;
    commitText();
    toast(files.length > 1 ? `이미지 ${files.length}장을 올리는 중...` : '이미지를 올리는 중...');
    const ids = [];
    for (const [i, file] of files.entries()) {
      try {
        const src = await uploadImage(file);
        const nat = await naturalSize(src);
        // 지금 확대 비율에서 화면에 MAX_IMAGE_SIDE 픽셀 이하로 보이게
        const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(nat.w, nat.h)) / zoom();
        const w = round(nat.w * k);
        const h = round(nat.h * k);
        // 올리는 동안 권한이 바뀌었거나 지금 레이어가 잠기거나 숨겨졌으면 넣지 않는다
        if (!canEdit()) return;
        if (!activeLayerUsable()) { toast('지금 레이어가 잠겨 있거나 숨겨져 있어 이미지를 넣지 못했습니다.'); break; }
        ids.push(addShape({ type: 'image', src, x: round(at.x - w / 2 + i * 20), y: round(at.y - h / 2 + i * 20), w, h }));
      } catch (err) {
        toast(err.message);
      }
    }
    if (ids.length) { setTool('select'); select(ids); }
  };
  const imageInput = document.getElementById('image-file');
  document.getElementById('insert-image').addEventListener('click', () => { if (canEdit()) imageInput.click(); });
  imageInput.addEventListener('change', () => {
    const files = imageFiles(imageInput);
    imageInput.value = '';
    insertImages(files, viewCenter());
  });
  wrap.addEventListener('dragover', (e) => {
    if (!canEdit() || ![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  wrap.addEventListener('drop', (e) => {
    const files = imageFiles(e.dataTransfer);
    if (!files.length) return;
    e.preventDefault();
    insertImages(files, toWorld(e.clientX, e.clientY));
  });

  return { insertImages, imageFiles, viewCenter };
};

package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocImage;
import io.github.jihu1130.livedoc.doc.domain.DocRole;
import io.github.jihu1130.livedoc.doc.repository.DocImageRepository;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;
import java.util.UUID;

/** 문서 이미지 저장·조회. 올리기는 편집 권한, 보기는 그 문서를 열 수 있는 사람만 */
@Service
public class ImageService {

    public static final int MAX_BYTES = 5 * 1024 * 1024;
    /** 문서마다 저장할 수 있는 이미지 수 (반복 요청으로 저장 공간을 채우지 못하게) */
    static final int MAX_PER_DOC = 500;
    /** 허용 형식 (SVG는 스크립트를 담을 수 있어 제외) */
    private static final Map<String, String> TYPES = Map.of(
            "image/png", "png", "image/jpeg", "jpeg", "image/gif", "gif", "image/webp", "webp");

    private final DocImageRepository images;
    private final DocAccessService accessService;

    public ImageService(DocImageRepository images, DocAccessService accessService) {
        this.images = images;
        this.accessService = accessService;
    }

    @Transactional
    public String upload(String roomId, Long userId, String contentType, byte[] data) {
        DocRole role = accessService.roleOf(roomId, userId)
                .orElseThrow(() -> new AccessException(403, "이 문서를 열 권한이 없습니다."));
        if (!role.canEdit()) throw new AccessException(403, "보기 권한으로는 이미지를 넣을 수 없습니다.");
        String type = contentType == null ? "" : contentType.split(";")[0].trim().toLowerCase();
        if (!TYPES.containsKey(type) || !matchesSignature(type, data)) {
            throw new AccessException(400, "PNG, JPG, GIF, WEBP 이미지만 넣을 수 있습니다.");
        }
        if (data.length > MAX_BYTES) throw new AccessException(400, "이미지는 5MB까지 넣을 수 있습니다.");
        checkRoomLimit(roomId);
        String id = UUID.randomUUID().toString().replace("-", "");
        images.save(new DocImage(id, roomId, type, data));
        return id;
    }

    /**
     * 이미지를 roomId 문서로 복사하고 새 id를 돌려준다. 이미 그 문서의 이미지면 그대로.
     * roomId는 편집 권한, 원본은 볼 권한이 있어야 한다 (볼 수 없는 이미지를 복사로 꺼내 갈 수 없게)
     */
    @Transactional
    public String copyTo(String roomId, String sourceId, Long userId) {
        DocRole role = accessService.roleOf(roomId, userId)
                .orElseThrow(() -> new AccessException(403, "이 문서를 열 권한이 없습니다."));
        if (!role.canEdit()) throw new AccessException(403, "보기 권한으로는 이미지를 넣을 수 없습니다.");
        DocImage source = get(sourceId, userId);
        if (source.getRoomId().equals(roomId)) return sourceId;
        checkRoomLimit(roomId);
        String id = UUID.randomUUID().toString().replace("-", "");
        images.save(new DocImage(id, roomId, source.getContentType(), source.getData()));
        return id;
    }

    @Transactional(readOnly = true)
    public DocImage get(String id, Long userId) {
        DocImage image = images.findById(id).orElseThrow(() -> new AccessException(404, "이미지를 찾을 수 없습니다."));
        if (accessService.roleOf(image.getRoomId(), userId).isEmpty()) {
            throw new AccessException(403, "이 문서를 열 권한이 없습니다.");
        }
        return image;
    }

    private void checkRoomLimit(String roomId) {
        if (images.countByRoomId(roomId) >= MAX_PER_DOC) {
            throw new AccessException(400, "한 문서에는 이미지를 " + MAX_PER_DOC + "개까지 넣을 수 있습니다.");
        }
    }

    /** 내용의 앞부분이 실제로 그 형식인지 확인 (확장자·헤더만 믿지 않음) */
    private static boolean matchesSignature(String type, byte[] d) {
        return switch (type) {
            case "image/png" -> startsWith(d, 0x89, 'P', 'N', 'G');
            case "image/jpeg" -> startsWith(d, 0xFF, 0xD8, 0xFF);
            case "image/gif" -> startsWith(d, 'G', 'I', 'F', '8');
            case "image/webp" -> startsWith(d, 'R', 'I', 'F', 'F') && d.length > 12
                    && d[8] == 'W' && d[9] == 'E' && d[10] == 'B' && d[11] == 'P';
            default -> false;
        };
    }

    private static boolean startsWith(byte[] d, int... prefix) {
        if (d.length < prefix.length) return false;
        for (int i = 0; i < prefix.length; i++) if ((d[i] & 0xFF) != prefix[i]) return false;
        return true;
    }
}

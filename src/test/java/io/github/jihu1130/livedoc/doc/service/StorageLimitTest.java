package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocImage;
import io.github.jihu1130.livedoc.doc.domain.DocType;
import io.github.jihu1130.livedoc.doc.domain.DocVersion;
import io.github.jihu1130.livedoc.doc.repository.DocImageRepository;
import io.github.jihu1130.livedoc.doc.repository.DocVersionRepository;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 문서마다 저장 공간 제한: 직접 저장한 버전 수, 이미지 수 */
@SpringBootTest
class StorageLimitTest {

    @Autowired DocService docs;
    @Autowired VersionService versionService;
    @Autowired ImageService imageService;
    @Autowired DocVersionRepository versions;
    @Autowired DocImageRepository images;

    static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0, 0};

    @Test
    void 직접_저장한_버전은_정해진_수까지만() {
        String room = docs.create(null, DocType.DOC); // 손님 문서: 누구나 편집
        // 한도 바로 아래까지 채운다 (저장소에 바로 넣어 빠르게)
        for (int i = 0; i < VersionService.MAX_MANUAL - 1; i++) {
            versions.save(new DocVersion(room, new byte[]{1}, "v" + i, false, null));
        }
        assertNotNull(versionService.create(room, null, new byte[]{1}, "마지막", false, null));
        AccessException e = assertThrows(AccessException.class,
                () -> versionService.create(room, null, new byte[]{1}, "넘침", false, null));
        assertEquals(400, e.getStatus());
        // 자동 저장은 수가 정해져 있어(오래된 것은 지워짐) 이 한도로 막지 않는다
        // (방금 저장한 버전이 있어 '너무 잦음'으로 건너뛰어 null이지만 오류는 아니다)
        org.junit.jupiter.api.Assertions.assertDoesNotThrow(
                () -> versionService.create(room, null, new byte[]{1}, null, true, null));
    }

    @Test
    void 이미지는_문서마다_정해진_수까지만() {
        String room = docs.create(null, DocType.DOC);
        for (int i = 0; i < ImageService.MAX_PER_DOC - 1; i++) {
            images.save(new DocImage(UUID.randomUUID().toString().replace("-", ""), room, "image/png", PNG));
        }
        String last = imageService.upload(room, null, "image/png", PNG);
        AccessException e = assertThrows(AccessException.class,
                () -> imageService.upload(room, null, "image/png", PNG));
        assertEquals(400, e.getStatus());
        assertTrue(e.getMessage().contains(String.valueOf(ImageService.MAX_PER_DOC)));

        // 다른 문서에서 이 문서로 복사해 넣는 것도 막는다
        String other = docs.create(null, DocType.DOC);
        String src = imageService.upload(other, null, "image/png", PNG);
        assertThrows(AccessException.class, () -> imageService.copyTo(room, src, null));
        assertNotNull(last);
    }
}

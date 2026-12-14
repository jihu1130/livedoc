package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocImage;
import io.github.jihu1130.livedoc.doc.domain.DocUpdate;
import io.github.jihu1130.livedoc.doc.domain.DocVersion;
import io.github.jihu1130.livedoc.doc.repository.DocImageRepository;
import io.github.jihu1130.livedoc.doc.repository.DocUpdateRepository;
import io.github.jihu1130.livedoc.doc.repository.DocVersionRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 쓰지 않는 이미지 정리: 어느 문서의 기록·버전에도 주소가 없고 오래된 이미지만 지운다 */
@SpringBootTest
class ImageCleanupTest {

    @Autowired DocImageRepository images;
    @Autowired DocUpdateRepository updates;
    @Autowired DocVersionRepository versions;
    @Autowired TransactionTemplate tx;

    static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G'};

    String saveImage(String room) {
        String id = UUID.randomUUID().toString().replace("-", "");
        images.save(new DocImage(id, room, "image/png", PNG));
        return id;
    }

    /** Yjs 기록처럼 앞뒤에 다른 바이트가 붙은 내용 안에 주소를 넣는다 */
    static byte[] yjsLike(String... imageIds) {
        var out = new ByteArrayOutputStream();
        out.writeBytes(new byte[]{1, 2, (byte) 0xA7, 0, 0x77});
        for (String id : imageIds) {
            out.writeBytes("{\"type\":\"image\",\"src\":\"/api/images/".getBytes(StandardCharsets.UTF_8));
            out.writeBytes(id.getBytes(StandardCharsets.UTF_8));
            out.writeBytes(new byte[]{'"', '}', (byte) 0xC3, (byte) 0xA9, 0});
        }
        return out.toByteArray();
    }

    ImageCleanupService cleaner(Duration grace) {
        return new ImageCleanupService(images, updates, versions, tx, grace);
    }

    @Test
    void 기록이나_버전_어디에도_없는_이미지만_지운다() throws Exception {
        String room = "cleanup-" + UUID.randomUUID().toString().substring(0, 8);
        String other = room + "-other";
        String inContent = saveImage(room);
        String inVersion = saveImage(room);
        String inOtherDoc = saveImage(room); // 다른 문서에 복사해 붙인 이미지
        String unused = saveImage(room);
        updates.save(new DocUpdate(room, yjsLike(inContent)));
        versions.save(new DocVersion(room, yjsLike(inVersion), "v1", false, "테스트"));
        updates.save(new DocUpdate(other, yjsLike(inOtherDoc)));
        Thread.sleep(20);

        // 아직 7일이 지나지 않았으면 아무것도 지우지 않는다
        cleaner(Duration.ofDays(7)).cleanup();
        assertTrue(images.existsById(unused));

        cleaner(Duration.ZERO).cleanup();
        assertTrue(images.existsById(inContent));
        assertTrue(images.existsById(inVersion));
        assertTrue(images.existsById(inOtherDoc));
        assertFalse(images.existsById(unused));
    }

    @Test
    void 바이트_안에서_이미지_주소를_찾는다() {
        String a = "0123456789abcdef0123456789abcdef";
        String b = "fedcba9876543210fedcba9876543210";
        assertEquals(List.of(a), ImageCleanupService.idsIn(yjsLike(a)));
        assertEquals(2, ImageCleanupService.idsIn(yjsLike(a, b, a)).size());
        // 32자리가 아니거나 대문자면 주소가 아니다
        assertEquals(List.of(), ImageCleanupService.idsIn("/api/images/ABC".getBytes(StandardCharsets.UTF_8)));
    }
}

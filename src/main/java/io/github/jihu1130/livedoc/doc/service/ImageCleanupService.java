package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocUpdate;
import io.github.jihu1130.livedoc.doc.domain.DocVersion;
import io.github.jihu1130.livedoc.doc.repository.DocImageRepository;
import io.github.jihu1130.livedoc.doc.repository.DocUpdateRepository;
import io.github.jihu1130.livedoc.doc.repository.DocVersionRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 어디에서도 쓰지 않는 이미지 정리.
 *
 * <p>이미지는 문서 내용(Yjs)에 주소 /api/images/{id}로만 들어간다. Yjs는 글자를 UTF-8 그대로 저장하므로
 * 저장된 기록(doc_update)과 버전(doc_version)의 바이트에서 주소를 찾으면 쓰이는지 알 수 있다.
 *
 * <p>지우는 조건 (둘 다):
 * <ul>
 *   <li>어느 문서의 기록·버전에도 id가 없다. 다른 문서에 복사해 붙인 이미지도 있으므로 모든 문서를 본다.
 *       버전에 남은 이미지는 되돌리기에 필요하므로 지우지 않는다.</li>
 *   <li>올린 지 grace(기본 7일)가 지났다. 지운 뒤 실행 취소할 수 있는 열린 창, 아직 정리(스냅샷)되지 않은 기록을 위한 여유.</li>
 * </ul>
 * 지운 내용은 클라이언트가 스냅샷을 만들 때(기록 100건마다) 기록에서 빠지므로, 그 전까지는 지워지지 않는다(안전한 쪽).
 */
@Service
public class ImageCleanupService {

    private static final Logger log = LoggerFactory.getLogger(ImageCleanupService.class);
    private static final Pattern IMAGE_URL = Pattern.compile("/api/images/([0-9a-f]{32})");
    private static final int PAGE = 50;

    private final DocImageRepository images;
    private final DocUpdateRepository updates;
    private final DocVersionRepository versions;
    private final TransactionTemplate tx;
    private final Duration grace;

    public ImageCleanupService(DocImageRepository images, DocUpdateRepository updates, DocVersionRepository versions,
                               TransactionTemplate tx,
                               @Value("${livedoc.images.cleanup-grace:7d}") Duration grace) {
        this.images = images;
        this.updates = updates;
        this.versions = versions;
        this.tx = tx;
        this.grace = grace;
    }

    /**
     * 서버를 켤 때도 한 번 (가끔 켜는 서버는 새벽에 꺼져 있어 매일 정리가 돌지 않으므로).
     * 기록이 많으면 오래 걸릴 수 있어 켜기를 기다리게 하지 않고 따로 돌린다.
     */
    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void cleanupOnStartup() {
        if (!cleanupOnStartup) return;
        Thread t = new Thread(this::scheduledCleanup, "image-cleanup");
        t.setDaemon(true);
        t.start();
    }

    @Value("${livedoc.images.cleanup-on-startup:true}")
    private boolean cleanupOnStartup;

    /** 매일 새벽 4시 30분 */
    @Scheduled(cron = "${livedoc.images.cleanup-cron:0 30 4 * * *}")
    public void scheduledCleanup() {
        try {
            int n = cleanup();
            log.info("이미지 정리: 쓰지 않는 이미지 {}개를 지웠습니다.", n);
        } catch (RuntimeException e) {
            log.warn("이미지 정리 실패", e);
        }
    }

    /** 쓰지 않는 이미지를 지우고 지운 개수를 돌려준다 */
    public int cleanup() {
        // 후보를 먼저 정한다: 이 뒤에 올라온 이미지는 후보가 아니므로, 찾는 도중에 새로 넣어도 안전하다
        Set<String> candidates = new HashSet<>(images.findIdsCreatedBefore(LocalDateTime.now().minus(grace)));
        if (candidates.isEmpty()) return 0;
        Set<String> used = new HashSet<>();
        scan(updates, DocUpdate::getData, used);
        scan(versions, DocVersion::getData, used);
        candidates.removeAll(used);
        if (candidates.isEmpty()) return 0;
        tx.executeWithoutResult(s -> images.deleteAllByIdInBatch(candidates));
        return candidates.size();
    }

    /** 저장소의 모든 행을 조금씩 읽으며 이미지 주소를 모은다 (큰 내용을 한꺼번에 메모리에 올리지 않게) */
    private <T> void scan(JpaRepository<T, Long> repo, Function<T, byte[]> data, Set<String> used) {
        for (int page = 0; ; page++) {
            int p = page;
            Page<T> rows = tx.execute(s -> {
                Page<T> r = repo.findAll(PageRequest.of(p, PAGE, Sort.by("id")));
                // 트랜잭션 안에서 내용을 읽어 둔다 (지연 로딩 대비)
                r.forEach(row -> collect(data.apply(row), used));
                return r;
            });
            if (rows == null || !rows.hasNext()) return;
        }
    }

    static void collect(byte[] bytes, Set<String> used) {
        if (bytes == null) return;
        // ISO-8859-1은 바이트를 글자 하나씩 그대로 옮긴다 (주소는 ASCII라 UTF-8과 같음)
        Matcher m = IMAGE_URL.matcher(new String(bytes, StandardCharsets.ISO_8859_1));
        while (m.find()) used.add(m.group(1));
    }

    /** 테스트용: 이 바이트에서 찾은 이미지 id */
    static List<String> idsIn(byte[] bytes) {
        Set<String> s = new HashSet<>();
        collect(bytes, s);
        return List.copyOf(s);
    }
}

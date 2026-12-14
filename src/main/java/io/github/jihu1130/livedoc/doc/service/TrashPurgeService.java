package io.github.jihu1130.livedoc.doc.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * 휴지통 비우기: 휴지통에 들어간 지 livedoc.trash.keep(기본 30일)이 지난 문서를 내용·이미지·버전까지 영구 삭제한다.
 * 매일 새벽 4시, 그리고 서버를 켤 때 한 번 (가끔 켜는 서버는 새벽에 꺼져 있으므로).
 */
@Service
public class TrashPurgeService {

    private static final Logger log = LoggerFactory.getLogger(TrashPurgeService.class);

    private final DocLibraryService library;
    private final boolean onStartup;

    public TrashPurgeService(DocLibraryService library,
                             @Value("${livedoc.trash.purge-on-startup:true}") boolean onStartup) {
        this.library = library;
        this.onStartup = onStartup;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void purgeOnStartup() {
        if (!onStartup) return;
        Thread t = new Thread(this::purge, "trash-purge");
        t.setDaemon(true);
        t.start();
    }

    @Scheduled(cron = "${livedoc.trash.purge-cron:0 0 4 * * *}")
    public void purge() {
        try {
            int n = library.purgeExpired();
            log.info("휴지통 비우기: 기간이 지난 문서 {}개를 영구 삭제했습니다.", n);
        } catch (RuntimeException e) {
            log.warn("휴지통 비우기 실패", e);
        }
    }
}

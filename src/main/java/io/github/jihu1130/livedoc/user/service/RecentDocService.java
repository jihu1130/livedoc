package io.github.jihu1130.livedoc.user.service;

import io.github.jihu1130.livedoc.doc.service.DocService;
import io.github.jihu1130.livedoc.user.domain.RecentDoc;
import io.github.jihu1130.livedoc.user.repository.RecentDocRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RecentDocService {

    private static final int TITLE_MAX = 100;

    private final RecentDocRepository repository;
    private final DocService docService;

    public RecentDocService(RecentDocRepository repository, DocService docService) {
        this.repository = repository;
        this.docService = docService;
    }

    /** 문서 방문 기록. 없는 문서는 기록하지 않는다. title이 null이면 기존 제목 유지 */
    @Transactional
    public void touch(Long userId, String roomId, String title) {
        if (!docService.exists(roomId)) return;
        if (title != null) {
            title = title.strip();
            if (title.length() > TITLE_MAX) title = title.substring(0, TITLE_MAX);
        }
        RecentDoc recent = repository.findByUserIdAndRoomId(userId, roomId)
                .orElseGet(() -> new RecentDoc(userId, roomId));
        recent.visit(title);
        repository.save(recent);
    }

    @Transactional(readOnly = true)
    public Page<RecentDoc> list(Long userId, int page, int size) {
        return repository.findByUserIdOrderByVisitedAtDesc(userId, PageRequest.of(page, size));
    }
}

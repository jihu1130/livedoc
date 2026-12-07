package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocMember;
import io.github.jihu1130.livedoc.doc.domain.DocRole;
import io.github.jihu1130.livedoc.doc.domain.Document;
import io.github.jihu1130.livedoc.doc.repository.DocImageRepository;
import io.github.jihu1130.livedoc.doc.repository.DocMemberRepository;
import io.github.jihu1130.livedoc.doc.repository.DocUpdateRepository;
import io.github.jihu1130.livedoc.doc.repository.DocVersionRepository;
import io.github.jihu1130.livedoc.doc.repository.DocumentRepository;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import io.github.jihu1130.livedoc.user.repository.RecentDocRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** 내 문서함: 내가 만든 문서·공유받은 문서 목록, 제목 기록, 문서 삭제 */
@Service
public class DocLibraryService {

    private static final int TITLE_MAX = 100;

    public enum Filter { OWNED, SHARED }

    public enum SortBy {
        UPDATED(Sort.by(Sort.Direction.DESC, "updatedAt")),
        CREATED(Sort.by(Sort.Direction.DESC, "createdAt")),
        TITLE(Sort.by(Sort.Order.asc("title").nullsLast()));

        final Sort sort;

        SortBy(Sort sort) {
            this.sort = sort.and(Sort.by("roomId"));
        }
    }

    public record Item(String roomId, String type, String title, DocRole role,
                       LocalDateTime createdAt, LocalDateTime updatedAt) {}

    public record Result(List<Item> items, int page, int totalPages, long total) {}

    private final DocumentRepository documents;
    private final DocMemberRepository members;
    private final DocUpdateRepository updates;
    private final DocImageRepository images;
    private final RecentDocRepository recents;
    private final DocVersionRepository versions;
    private final DocAccessService access;

    public DocLibraryService(DocumentRepository documents, DocMemberRepository members, DocUpdateRepository updates,
                             DocImageRepository images, RecentDocRepository recents, DocVersionRepository versions,
                             DocAccessService access) {
        this.documents = documents;
        this.members = members;
        this.updates = updates;
        this.images = images;
        this.recents = recents;
        this.versions = versions;
        this.access = access;
    }

    @Transactional(readOnly = true)
    public Result list(Long userId, Filter filter, String query, SortBy sortBy, int page, int size) {
        String q = "%" + (query == null ? "" : query.strip().toLowerCase()
                .replace("\\", "").replace("%", "").replace("_", "")) + "%";
        PageRequest pageable = PageRequest.of(page, size, sortBy.sort);
        Page<Document> result = filter == Filter.OWNED
                ? documents.findOwned(userId, q, pageable)
                : documents.findShared(userId, q, pageable);

        Map<String, DocRole> memberRoles = filter == Filter.SHARED
                ? members.findAllByUserIdAndRoomIdIn(userId, result.getContent().stream().map(Document::getRoomId).toList())
                        .stream().collect(Collectors.toMap(DocMember::getRoomId, DocMember::getRole))
                : Map.of();
        List<Item> items = result.getContent().stream().map(d -> new Item(
                d.getRoomId(),
                d.getType().name(),
                d.getTitle() == null ? "" : d.getTitle(),
                filter == Filter.OWNED ? DocRole.OWNER : memberRoles.getOrDefault(d.getRoomId(), DocRole.VIEWER),
                d.getCreatedAt(),
                d.getUpdatedAt())).toList();
        return new Result(items, result.getNumber(), Math.max(result.getTotalPages(), 1), result.getTotalElements());
    }

    /** 편집할 수 있는 사람이 본 제목을 기록 (문서함 표시용). 편집 권한이 없으면 무시 */
    @Transactional
    public void recordTitle(String roomId, Long userId, String title) {
        if (title == null) return;
        if (access.roleOf(roomId, userId).filter(DocRole::canEdit).isEmpty()) return;
        String t = title.strip();
        if (t.length() > TITLE_MAX) t = t.substring(0, TITLE_MAX);
        String value = t.isEmpty() ? null : t;
        documents.findById(roomId).ifPresent(d -> d.setTitle(value));
    }

    /** 문서와 그 내용·이미지·회원 등록·최근 기록을 모두 지운다 (소유자만) */
    @Transactional
    public void delete(String roomId, Long userId) {
        Document doc = documents.findById(roomId)
                .orElseThrow(() -> new AccessException(404, "문서를 찾을 수 없습니다."));
        if (userId == null || !userId.equals(doc.getOwnerId())) {
            throw new AccessException(403, "문서를 만든 사람만 삭제할 수 있습니다.");
        }
        updates.deleteAllInRoom(roomId);
        images.deleteAllInRoom(roomId);
        members.deleteAllInRoom(roomId);
        recents.deleteAllInRoom(roomId);
        versions.deleteAllInRoom(roomId);
        documents.delete(doc);
    }
}

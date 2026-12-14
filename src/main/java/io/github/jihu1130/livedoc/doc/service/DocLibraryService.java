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

    /** snippet: 검색어가 제목이 아니라 본문에서 찾아졌을 때 그 앞뒤 글자 (아니면 null) */
    public record Item(String roomId, String type, String title, DocRole role,
                       LocalDateTime createdAt, LocalDateTime updatedAt, String snippet) {}

    static final int SEARCH_TEXT_MAX = 100_000;
    private static final int SNIPPET_SIDE = 40;

    public record Result(List<Item> items, int page, int totalPages, long total) {}

    private final DocumentRepository documents;
    private final DocMemberRepository members;
    private final DocUpdateRepository updates;
    private final DocImageRepository images;
    private final RecentDocRepository recents;
    private final DocVersionRepository versions;
    private final DocAccessService access;
    private final io.github.jihu1130.livedoc.doc.repository.DocEditRepository docEdits;

    public DocLibraryService(DocumentRepository documents, DocMemberRepository members, DocUpdateRepository updates,
                             DocImageRepository images, RecentDocRepository recents, DocVersionRepository versions,
                             DocAccessService access, io.github.jihu1130.livedoc.doc.repository.DocEditRepository docEdits) {
        this.docEdits = docEdits;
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
        String q = likePattern(query);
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
                d.getUpdatedAt(),
                snippet(d, query))).toList();
        return new Result(items, result.getNumber(), Math.max(result.getTotalPages(), 1), result.getTotalElements());
    }

    /** 검색어가 제목에 없고 본문에 있으면 그 앞뒤 글자 ("…앞 글자 검색어 뒤 글자…") */
    static String snippet(Document d, String query) {
        String q = query == null ? "" : query.strip().toLowerCase();
        String text = d.getSearchText();
        if (q.isEmpty() || text == null) return null;
        if (d.getTitle() != null && d.getTitle().toLowerCase().contains(q)) return null;
        int at = text.toLowerCase().indexOf(q);
        if (at < 0) return null;
        int from = Math.max(0, at - SNIPPET_SIDE);
        int to = Math.min(text.length(), at + q.length() + SNIPPET_SIDE);
        return (from > 0 ? "…" : "") + text.substring(from, to) + (to < text.length() ? "…" : "");
    }

    /** 편집할 수 있는 사람이 알려준 본문 글자를 기록 (내용 검색용). 편집 권한이 없으면 무시 */
    @Transactional
    public void recordSearchText(String roomId, Long userId, String text) {
        if (text == null) return;
        if (access.roleOf(roomId, userId).filter(DocRole::canEdit).isEmpty()) return;
        String t = text.replaceAll("\\s+", " ").strip();
        if (t.length() > SEARCH_TEXT_MAX) t = t.substring(0, SEARCH_TEXT_MAX);
        String value = t.isEmpty() ? null : t;
        documents.findById(roomId).ifPresent(doc -> doc.setSearchText(value));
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

    // ---------- 휴지통 ----------

    /** 휴지통에서 영구 삭제되기까지 */
    @org.springframework.beans.factory.annotation.Value("${livedoc.trash.keep:30d}")
    private java.time.Duration trashKeep = java.time.Duration.ofDays(30);

    /** 휴지통 목록의 한 줄 (purgeAt: 영구 삭제될 시각) */
    public record TrashItem(String roomId, String type, String title, LocalDateTime deletedAt, LocalDateTime purgeAt) {}

    public record TrashResult(List<TrashItem> items, int page, int totalPages, long total) {}

    /** 문서를 휴지통으로 (소유자만). 내용은 그대로 두고 아무도 열 수 없게 한다 */
    @Transactional
    public void moveToTrash(String roomId, Long userId) {
        Document doc = ownDocument(roomId, userId, "문서를 만든 사람만 삭제할 수 있습니다.");
        if (doc.isTrashed()) throw new AccessException(404, "문서를 찾을 수 없습니다.");
        doc.moveToTrash();
    }

    /** 휴지통의 문서를 되살린다 (소유자만) */
    @Transactional
    public void restore(String roomId, Long userId) {
        Document doc = ownDocument(roomId, userId, "문서를 만든 사람만 되살릴 수 있습니다.");
        if (!doc.isTrashed()) throw new AccessException(409, "휴지통에 있는 문서가 아닙니다.");
        doc.restore();
    }

    /** 휴지통의 문서를 바로 영구 삭제 (소유자만, 휴지통에 있는 것만) */
    @Transactional
    public void deleteForever(String roomId, Long userId) {
        Document doc = ownDocument(roomId, userId, "문서를 만든 사람만 삭제할 수 있습니다.");
        if (!doc.isTrashed()) throw new AccessException(409, "먼저 휴지통으로 보내야 영구 삭제할 수 있습니다.");
        purge(doc);
    }

    @Transactional(readOnly = true)
    public TrashResult trash(Long userId, String query, int page, int size) {
        Page<Document> result = documents.findTrashed(userId, likePattern(query),
                PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "deletedAt").and(Sort.by("roomId"))));
        List<TrashItem> items = result.getContent().stream().map(d -> new TrashItem(
                d.getRoomId(), d.getType().name(), d.getTitle() == null ? "" : d.getTitle(),
                d.getDeletedAt(), d.getDeletedAt().plus(trashKeep))).toList();
        return new TrashResult(items, result.getNumber(), Math.max(result.getTotalPages(), 1), result.getTotalElements());
    }

    /** 휴지통에 들어간 지 설정한 기간(livedoc.trash.keep, 기본 30일)이 지난 문서를 영구 삭제하고 개수를 돌려준다 */
    @Transactional
    public int purgeExpired() {
        return purgeExpired(trashKeep);
    }

    /** 휴지통에 들어간 지 keep이 지난 문서를 영구 삭제하고 개수를 돌려준다 */
    @Transactional
    public int purgeExpired(java.time.Duration keep) {
        List<String> ids = documents.findIdsTrashedBefore(LocalDateTime.now().minus(keep));
        documents.findAllById(ids).forEach(this::purge);
        return ids.size();
    }

    private Document ownDocument(String roomId, Long userId, String forbidden) {
        Document doc = documents.findById(roomId)
                .orElseThrow(() -> new AccessException(404, "문서를 찾을 수 없습니다."));
        if (userId == null || !userId.equals(doc.getOwnerId())) throw new AccessException(403, forbidden);
        return doc;
    }

    private static String likePattern(String query) {
        return "%" + (query == null ? "" : query.strip().toLowerCase()
                .replace("\\", "").replace("%", "").replace("_", "")) + "%";
    }

    /** 문서와 그 내용·이미지·회원 등록·최근 기록·버전을 모두 지운다 */
    private void purge(Document doc) {
        String roomId = doc.getRoomId();
        updates.deleteAllInRoom(roomId);
        images.deleteAllInRoom(roomId);
        members.deleteAllInRoom(roomId);
        recents.deleteAllInRoom(roomId);
        versions.deleteAllInRoom(roomId);
        docEdits.deleteAllInRoom(roomId);
        documents.delete(doc);
    }
}

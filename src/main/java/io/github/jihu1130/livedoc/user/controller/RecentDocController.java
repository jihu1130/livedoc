package io.github.jihu1130.livedoc.user.controller;

import io.github.jihu1130.livedoc.doc.domain.DocType;
import io.github.jihu1130.livedoc.doc.service.DocService;
import io.github.jihu1130.livedoc.user.domain.RecentDoc;
import io.github.jihu1130.livedoc.user.service.RecentDocService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.data.domain.Page;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.regex.Pattern;

/** 로그인한 회원의 최근 문서 (계정에 저장) */
@RestController
@RequestMapping("/api/me/recent")
public class RecentDocController {

    private static final Pattern ROOM_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final int MAX_PAGE_SIZE = 20;

    private final RecentDocService recentDocService;
    private final DocService docService;

    public RecentDocController(RecentDocService recentDocService, DocService docService) {
        this.recentDocService = recentDocService;
        this.docService = docService;
    }

    record TouchRequest(String roomId, String title) {}

    @PostMapping
    public ResponseEntity<Void> touch(@RequestBody TouchRequest req, HttpServletRequest http) {
        Long userId = AuthController.currentUserId(http);
        if (userId == null) return ResponseEntity.status(401).build();
        if (req.roomId() == null || !ROOM_ID.matcher(req.roomId()).matches()) return ResponseEntity.badRequest().build();
        recentDocService.touch(userId, req.roomId(), req.title());
        return ResponseEntity.noContent().build();
    }

    /** 최근 문서 한 페이지 (최근에 연 순서) */
    @GetMapping
    public ResponseEntity<Map<String, Object>> list(@RequestParam(defaultValue = "0") int page,
                                                    @RequestParam(defaultValue = "5") int size,
                                                    HttpServletRequest http) {
        Long userId = AuthController.currentUserId(http);
        if (userId == null) return ResponseEntity.status(401).build();
        size = Math.clamp(size, 1, MAX_PAGE_SIZE);
        Page<RecentDoc> result = recentDocService.list(userId, Math.max(page, 0), size);
        Map<String, DocType> types = docService.typesOf(result.getContent().stream().map(RecentDoc::getRoomId).toList());
        return ResponseEntity.ok(Map.of(
                "items", result.getContent().stream().map(r -> Map.of(
                        "roomId", r.getRoomId(),
                        "type", types.getOrDefault(r.getRoomId(), DocType.DOC).name(),
                        "title", r.getTitle() == null ? "" : r.getTitle(),
                        "visitedAt", r.getVisitedAt().toString())).toList(),
                "page", result.getNumber(),
                "totalPages", Math.max(result.getTotalPages(), 1)));
    }
}

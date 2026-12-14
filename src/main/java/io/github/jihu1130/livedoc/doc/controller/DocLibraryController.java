package io.github.jihu1130.livedoc.doc.controller;

import io.github.jihu1130.livedoc.doc.service.DocLibraryService;
import io.github.jihu1130.livedoc.doc.service.DocLibraryService.Filter;
import io.github.jihu1130.livedoc.doc.service.DocLibraryService.Result;
import io.github.jihu1130.livedoc.doc.service.DocLibraryService.SortBy;
import io.github.jihu1130.livedoc.user.controller.AuthController;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 내 문서함 목록 (로그인 필요) */
@RestController
public class DocLibraryController {

    private static final int MAX_PAGE_SIZE = 50;

    private final DocLibraryService library;

    public DocLibraryController(DocLibraryService library) {
        this.library = library;
    }

    /**
     * filter: owned(내가 만든 문서) / shared(공유받은 문서), q: 제목 검색,
     * sort: updated(최근 수정) / created(만든 날짜) / title(제목)
     */
    @GetMapping("/api/me/docs")
    public ResponseEntity<Result> list(@RequestParam(defaultValue = "owned") String filter,
                                       @RequestParam(defaultValue = "") String q,
                                       @RequestParam(defaultValue = "updated") String sort,
                                       @RequestParam(defaultValue = "0") int page,
                                       @RequestParam(defaultValue = "20") int size,
                                       HttpServletRequest http) {
        Long userId = AuthController.currentUserId(http);
        if (userId == null) return ResponseEntity.status(401).build();
        Filter f;
        SortBy s;
        try {
            f = Filter.valueOf(filter.toUpperCase());
            s = SortBy.valueOf(sort.toUpperCase());
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().build();
        }
        if (q.length() > 100) q = q.substring(0, 100);
        return ResponseEntity.ok(library.list(userId, f, q, s, Math.max(page, 0), Math.clamp(size, 1, MAX_PAGE_SIZE)));
    }

    /** 내 휴지통 (휴지통에 넣은 순서, 새것부터). q: 제목 검색 */
    @GetMapping("/api/me/trash")
    public ResponseEntity<DocLibraryService.TrashResult> trash(@RequestParam(defaultValue = "") String q,
                                                               @RequestParam(defaultValue = "0") int page,
                                                               @RequestParam(defaultValue = "20") int size,
                                                               HttpServletRequest http) {
        Long userId = AuthController.currentUserId(http);
        if (userId == null) return ResponseEntity.status(401).build();
        if (q.length() > 100) q = q.substring(0, 100);
        return ResponseEntity.ok(library.trash(userId, q, Math.max(page, 0), Math.clamp(size, 1, MAX_PAGE_SIZE)));
    }
}

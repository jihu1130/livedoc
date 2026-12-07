package io.github.jihu1130.livedoc.doc.controller;

import io.github.jihu1130.livedoc.doc.repository.DocVersionSummary;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import io.github.jihu1130.livedoc.doc.service.VersionService;
import io.github.jihu1130.livedoc.user.controller.AuthController;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/** 문서 버전 기록 */
@RestController
@RequestMapping("/api/docs/{roomId:[A-Za-z0-9_-]{1,64}}/versions")
public class VersionController {

    private final VersionService versions;

    public VersionController(VersionService versions) {
        this.versions = versions;
    }

    /**
     * 버전 저장. 본문: Yjs 문서 전체(application/octet-stream).
     * auto=true면 자동 저장(최근 버전이 있으면 건너뛰고 204), name: 버전 이름, author: 손님 이름
     */
    @PostMapping
    public ResponseEntity<DocVersionSummary> create(@PathVariable String roomId,
                                          @RequestParam(defaultValue = "false") boolean auto,
                                          @RequestParam(required = false) String name,
                                          @RequestParam(required = false) String author,
                                          HttpServletRequest http) throws IOException {
        if (http.getContentLengthLong() > VersionService.MAX_BYTES) {
            throw new AccessException(400, "문서가 너무 커서 버전으로 저장할 수 없습니다.");
        }
        byte[] data = http.getInputStream().readNBytes(VersionService.MAX_BYTES + 1);
        DocVersionSummary saved = versions.create(roomId, AuthController.currentUserId(http), data, name, auto, author);
        return saved == null ? ResponseEntity.noContent().build() : ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @GetMapping
    public List<DocVersionSummary> list(@PathVariable String roomId, HttpServletRequest http) {
        return versions.list(roomId, AuthController.currentUserId(http));
    }

    @GetMapping("/{versionId}")
    public ResponseEntity<byte[]> data(@PathVariable String roomId, @PathVariable Long versionId, HttpServletRequest http) {
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .cacheControl(CacheControl.noStore())
                .body(versions.data(roomId, versionId, AuthController.currentUserId(http)));
    }

    @ExceptionHandler(AccessException.class)
    public ResponseEntity<Map<String, String>> handleError(AccessException e) {
        return ResponseEntity.status(e.getStatus()).body(Map.of("error", e.getMessage()));
    }
}

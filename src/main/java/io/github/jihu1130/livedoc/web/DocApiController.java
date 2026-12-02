package io.github.jihu1130.livedoc.web;

import io.github.jihu1130.livedoc.doc.DocService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
public class DocApiController {

    private final DocService docService;

    public DocApiController(DocService docService) {
        this.docService = docService;
    }

    /** 새 문서 만들기. 로그인했으면 만든 사람으로 기록 */
    @PostMapping("/api/docs")
    public ResponseEntity<Map<String, String>> create(HttpServletRequest http) {
        Long ownerId = AuthController.currentUserId(http);
        String roomId = docService.create(ownerId);
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("roomId", roomId));
    }

    /** 있는 문서인지 확인 (코드로 들어가기, 문서 화면 진입 시) */
    @GetMapping("/api/docs/{roomId:[A-Za-z0-9_-]{1,64}}/exists")
    public Map<String, Boolean> exists(@PathVariable String roomId) {
        return Map.of("exists", docService.exists(roomId));
    }
}

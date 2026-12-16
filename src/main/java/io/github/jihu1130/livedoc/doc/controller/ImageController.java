package io.github.jihu1130.livedoc.doc.controller;

import io.github.jihu1130.livedoc.doc.domain.DocImage;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import io.github.jihu1130.livedoc.doc.service.ImageService;
import io.github.jihu1130.livedoc.user.controller.AuthController;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 문서 이미지 올리기·보기 */
@RestController
public class ImageController {

    private static final Pattern IMAGE_URL = Pattern.compile("^/api/images/([0-9a-f]{32})$");

    private final ImageService imageService;

    public ImageController(ImageService imageService) {
        this.imageService = imageService;
    }

    /** 이미지 파일 내용을 그대로 본문으로 보낸다 (Content-Type: image/png 등). 응답: {"url": "/api/images/{id}"} */
    @PostMapping("/api/docs/{roomId:[A-Za-z0-9_-]{1,64}}/images")
    public ResponseEntity<Map<String, String>> upload(@PathVariable String roomId,
                                                      @RequestHeader(HttpHeaders.CONTENT_TYPE) String contentType,
                                                      HttpServletRequest http) throws java.io.IOException {
        if (http.getContentLengthLong() > ImageService.MAX_BYTES) {
            throw new AccessException(400, "이미지는 5MB까지 넣을 수 있습니다.");
        }
        byte[] data = http.getInputStream().readNBytes(ImageService.MAX_BYTES + 1);
        String id = imageService.upload(roomId, AuthController.currentUserId(http), contentType, data);
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("url", "/api/images/" + id));
    }

    /**
     * 다른 문서의 이미지를 이 문서로 복사한다 (다른 문서에서 복사해 붙여넣을 때).
     * 본문: {"url": "/api/images/{id}"}. 응답: {"url": 이 문서의 이미지 주소}. 이미 이 문서의 이미지면 같은 주소
     */
    @PostMapping("/api/docs/{roomId:[A-Za-z0-9_-]{1,64}}/images/copy")
    public Map<String, String> copy(@PathVariable String roomId, @RequestBody Map<String, String> body, HttpServletRequest http) {
        String url = body == null ? null : body.get("url");
        Matcher m = url == null ? null : IMAGE_URL.matcher(url);
        if (m == null || !m.matches()) throw new AccessException(400, "이미지 주소가 올바르지 않습니다.");
        String id = imageService.copyTo(roomId, m.group(1), AuthController.currentUserId(http));
        return Map.of("url", "/api/images/" + id);
    }

    @GetMapping("/api/images/{id:[0-9a-f]{32}}")
    public ResponseEntity<byte[]> get(@PathVariable String id, HttpServletRequest http) {
        DocImage image = imageService.get(id, AuthController.currentUserId(http));
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(image.getContentType()))
                // 이미지는 바뀌지 않으므로 브라우저 캐시 (권한이 있는 사람 브라우저에만)
                .cacheControl(CacheControl.maxAge(java.time.Duration.ofDays(7)).cachePrivate())
                .header("X-Content-Type-Options", "nosniff")
                .body(image.getData());
    }

    @ExceptionHandler(AccessException.class)
    public ResponseEntity<Map<String, String>> handleError(AccessException e) {
        return ResponseEntity.status(e.getStatus()).body(Map.of("error", e.getMessage()));
    }
}

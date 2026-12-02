package io.github.jihu1130.livedoc.web;

import io.github.jihu1130.livedoc.doc.DocService;
import io.github.jihu1130.livedoc.websocket.YjsRelayHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
public class DocApiController {

    private final DocService docService;
    private final YjsRelayHandler relayHandler;

    public DocApiController(DocService docService, YjsRelayHandler relayHandler) {
        this.docService = docService;
        this.relayHandler = relayHandler;
    }

    /** 코드로 들어가기 전에 있는 문서인지 확인: 저장된 기록이 있거나 지금 누가 편집 중이면 존재 */
    @GetMapping("/api/docs/{roomId:[A-Za-z0-9_-]{1,64}}/exists")
    public Map<String, Boolean> exists(@PathVariable String roomId) {
        boolean exists = docService.exists(roomId) || relayHandler.isActive(roomId);
        return Map.of("exists", exists);
    }
}

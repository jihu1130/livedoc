package io.github.jihu1130.livedoc.doc.controller;

import io.github.jihu1130.livedoc.doc.domain.DocRole;
import io.github.jihu1130.livedoc.doc.domain.DocType;
import io.github.jihu1130.livedoc.doc.domain.LinkAccess;
import io.github.jihu1130.livedoc.doc.service.DocAccessService;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.Member;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.Sharing;
import io.github.jihu1130.livedoc.doc.service.DocService;
import io.github.jihu1130.livedoc.doc.service.DocLibraryService;
import io.github.jihu1130.livedoc.user.controller.AuthController;
import io.github.jihu1130.livedoc.websocket.YjsRelayHandler;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.Map;

@RestController
public class DocApiController {

    private static final String ROOM = "{roomId:[A-Za-z0-9_-]{1,64}}";

    private final DocService docService;
    private final DocAccessService accessService;
    private final DocLibraryService library;
    private final YjsRelayHandler relay;
    private final io.github.jihu1130.livedoc.doc.service.EditHistoryService history;
    private final io.github.jihu1130.livedoc.doc.service.DocCreateLimit createLimit;

    public DocApiController(DocService docService, DocAccessService accessService, DocLibraryService library,
                            YjsRelayHandler relay, io.github.jihu1130.livedoc.doc.service.EditHistoryService history,
                            io.github.jihu1130.livedoc.doc.service.DocCreateLimit createLimit) {
        this.history = history;
        this.createLimit = createLimit;
        this.docService = docService;
        this.accessService = accessService;
        this.library = library;
        this.relay = relay;
    }

    record CreateRequest(DocType type) {}

    /** 새 문서 만들기 (종류: DOC 워드 / SHEET 엑셀, 생략하면 DOC). 로그인했으면 만든 사람(소유자)으로 기록 */
    @PostMapping("/api/docs")
    public ResponseEntity<Map<String, String>> create(@RequestBody(required = false) CreateRequest req,
                                                      HttpServletRequest http) {
        Long ownerId = AuthController.currentUserId(http);
        createLimit.acquire(http.getRemoteAddr());
        String roomId = docService.create(ownerId, req == null ? null : req.type());
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("roomId", roomId));
    }

    /** 있는 문서인지 확인 (코드로 들어가기) */
    @GetMapping("/api/docs/" + ROOM + "/exists")
    public Map<String, Boolean> exists(@PathVariable String roomId) {
        return Map.of("exists", docService.exists(roomId));
    }

    /**
     * 문서 화면 진입 시 내 권한 확인.
     * role: OWNER / EDITOR / VIEWER, 열 수 없으면 null. 없는 문서면 exists=false. type: DOC / SHEET
     */
    @GetMapping("/api/docs/" + ROOM + "/access")
    public Map<String, Object> access(@PathVariable String roomId, HttpServletRequest http) {
        Long userId = AuthController.currentUserId(http);
        Map<String, Object> body = new HashMap<>();
        body.put("exists", docService.exists(roomId));
        body.put("trashed", docService.isTrashed(roomId)); // 휴지통에 있으면 exists=false, trashed=true
        body.put("role", accessService.roleOf(roomId, userId).map(Enum::name).orElse(null));
        body.put("loggedIn", userId != null);
        body.put("type", docService.typeOf(roomId).map(Enum::name).orElse(null));
        body.put("ownerless", accessService.isOwnerless(roomId));
        return body;
    }

    record TitleRequest(String title) {}

    /** 문서 화면이 지금 제목을 알려준다 (편집 권한이 있을 때만 기록, 문서함 표시·검색용) */
    @PutMapping("/api/docs/" + ROOM + "/title")
    public ResponseEntity<Void> title(@PathVariable String roomId, @RequestBody TitleRequest req, HttpServletRequest http) {
        library.recordTitle(roomId, AuthController.currentUserId(http), req.title());
        return ResponseEntity.noContent().build();
    }

    record TextRequest(String text) {}

    /** 내용 검색용 본문 글자 알리기 (편집 권한이 있을 때만 기록). 서버는 Yjs 내용을 해석하지 않으므로 브라우저가 뽑아 보낸다 */
    @PutMapping("/api/docs/" + ROOM + "/text")
    public ResponseEntity<Void> text(@PathVariable String roomId, @RequestBody TextRequest req, HttpServletRequest http) {
        library.recordSearchText(roomId, AuthController.currentUserId(http), req.text());
        return ResponseEntity.noContent().build();
    }

    /** 문서를 휴지통으로 (소유자만). 접속 중인 사람들은 연결이 끊긴다. 30일 안에 되살릴 수 있다 */
    @DeleteMapping("/api/docs/" + ROOM)
    public ResponseEntity<Void> delete(@PathVariable String roomId, HttpServletRequest http) {
        library.moveToTrash(roomId, AuthController.currentUserId(http));
        relay.closeRoom(roomId);
        return ResponseEntity.noContent().build();
    }

    /** 휴지통의 문서 되살리기 (소유자만) */
    @PostMapping("/api/docs/" + ROOM + "/restore")
    public ResponseEntity<Void> restore(@PathVariable String roomId, HttpServletRequest http) {
        library.restore(roomId, AuthController.currentUserId(http));
        return ResponseEntity.noContent().build();
    }

    /** 휴지통의 문서를 영구 삭제 (소유자만, 되돌릴 수 없음) */
    @DeleteMapping("/api/docs/" + ROOM + "/permanent")
    public ResponseEntity<Void> deleteForever(@PathVariable String roomId, HttpServletRequest http) {
        library.deleteForever(roomId, AuthController.currentUserId(http));
        return ResponseEntity.noContent().build();
    }

    /** 편집 기록: 누가 언제 고쳤는지 (최근 것부터, 그 문서를 열 수 있는 사람만) */
    @GetMapping("/api/docs/" + ROOM + "/history")
    public io.github.jihu1130.livedoc.doc.service.EditHistoryService.Result history(@PathVariable String roomId,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "30") int size, HttpServletRequest http) {
        Long userId = AuthController.currentUserId(http);
        // 손님은 브라우저 구분 값으로 "나"를 알아본다 (중계 서버의 사람 구분과 같은 방식)
        String me = userId != null ? "u:" + userId
                : io.github.jihu1130.livedoc.config.BrowserIdFilter.fromCookie(http) instanceof String b ? "b:" + b : null;
        return history.list(roomId, userId, me, Math.max(page, 0), Math.clamp(size, 1, 100));
    }

    // ---------- 소유권 ----------

    /** 소유자가 없는 문서를 내 문서로 가져오기 (로그인 필요) */
    @PostMapping("/api/docs/" + ROOM + "/claim")
    public ResponseEntity<Void> claim(@PathVariable String roomId, HttpServletRequest http) {
        accessService.claim(roomId, AuthController.currentUserId(http));
        relay.refreshPermissions(roomId);
        return ResponseEntity.noContent().build();
    }

    record OwnerRequest(String username) {}

    /** 소유권 넘기기 (소유자만). 이전 소유자는 편집자로 남는다 */
    @PutMapping("/api/docs/" + ROOM + "/owner")
    public Member transferOwner(@PathVariable String roomId, @RequestBody OwnerRequest req, HttpServletRequest http) {
        Member owner = accessService.transferOwner(roomId, AuthController.currentUserId(http), req.username());
        relay.refreshPermissions(roomId);
        return owner;
    }

    // ---------- 공유 설정 (소유자만) ----------

    @GetMapping("/api/docs/" + ROOM + "/sharing")
    public Sharing sharing(@PathVariable String roomId, HttpServletRequest http) {
        return accessService.sharing(roomId, AuthController.currentUserId(http));
    }

    record LinkRequest(LinkAccess linkAccess) {}

    @PutMapping("/api/docs/" + ROOM + "/sharing/link")
    public ResponseEntity<Void> setLink(@PathVariable String roomId, @RequestBody LinkRequest req, HttpServletRequest http) {
        accessService.setLinkAccess(roomId, AuthController.currentUserId(http), req.linkAccess());
        relay.refreshPermissions(roomId);
        return ResponseEntity.noContent().build();
    }

    record MemberRequest(String username, DocRole role) {}

    @PutMapping("/api/docs/" + ROOM + "/sharing/members")
    public Member putMember(@PathVariable String roomId, @RequestBody MemberRequest req, HttpServletRequest http) {
        Member member = accessService.putMember(roomId, AuthController.currentUserId(http), req.username(), req.role());
        relay.refreshPermissions(roomId);
        return member;
    }

    @DeleteMapping("/api/docs/" + ROOM + "/sharing/members/{username}")
    public ResponseEntity<Void> removeMember(@PathVariable String roomId, @PathVariable String username,
                                             HttpServletRequest http) {
        accessService.removeMember(roomId, AuthController.currentUserId(http), username);
        relay.refreshPermissions(roomId);
        return ResponseEntity.noContent().build();
    }

    @ExceptionHandler(AccessException.class)
    public ResponseEntity<Map<String, String>> handleAccessError(AccessException e) {
        return ResponseEntity.status(e.getStatus()).body(Map.of("error", e.getMessage()));
    }
}

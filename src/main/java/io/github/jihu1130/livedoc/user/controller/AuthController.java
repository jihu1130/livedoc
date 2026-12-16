package io.github.jihu1130.livedoc.user.controller;

import io.github.jihu1130.livedoc.config.SessionConfig;
import io.github.jihu1130.livedoc.user.domain.User;
import io.github.jihu1130.livedoc.user.service.UserService;
import io.github.jihu1130.livedoc.user.service.UserService.AuthException;
import io.github.jihu1130.livedoc.user.service.AccountService;
import io.github.jihu1130.livedoc.user.service.LoginThrottle;
import io.github.jihu1130.livedoc.user.service.LoginThrottle.TooManyAttemptsException;
import io.github.jihu1130.livedoc.websocket.YjsRelayHandler;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.util.HashMap;
import java.util.Map;

/** 세션 기반 로그인. 로그인하면 세션에 회원 id를 저장한다. */
@RestController
@RequestMapping("/api/auth")
public class AuthController {

    static final String SESSION_USER_ID = "userId";

    private final UserService userService;
    private final AccountService accountService;
    private final LoginThrottle throttle;
    private final FindByIndexNameSessionRepository<? extends Session> sessions;
    private final YjsRelayHandler relay;

    public AuthController(UserService userService, AccountService accountService, LoginThrottle throttle,
                          FindByIndexNameSessionRepository<? extends Session> sessions, YjsRelayHandler relay) {
        this.userService = userService;
        this.accountService = accountService;
        this.throttle = throttle;
        this.sessions = sessions;
        this.relay = relay;
    }

    /** "로그인 상태 유지"일 때 세션 유효 시간 */
    private static final Duration REMEMBER_DURATION = Duration.ofDays(14);

    record SignupRequest(String username, String nickname, String password, Boolean rememberMe) {}

    record LoginRequest(String username, String password, Boolean rememberMe) {}

    record PasswordRequest(String current, String next) {}

    record DeleteRequest(String password) {}

    @PostMapping("/signup")
    public ResponseEntity<?> signup(@RequestBody SignupRequest req, HttpServletRequest http) {
        User user = userService.signup(req.username(), req.nickname(), req.password());
        startSession(http, user, Boolean.TRUE.equals(req.rememberMe()));
        return ResponseEntity.status(HttpStatus.CREATED).body(userJson(user));
    }

    @PostMapping("/login")
    public Map<String, Object> login(@RequestBody LoginRequest req, HttpServletRequest http) {
        // 여러 번 틀리면 잠시 막는다 (없는 아이디도 똑같이 센다)
        String key = req.username() == null ? "" : req.username().trim().toLowerCase();
        throttle.check(key, http.getRemoteAddr());
        User user;
        try {
            user = userService.login(req.username(), req.password());
        } catch (AuthException e) {
            throttle.fail(key, http.getRemoteAddr());
            throw e;
        }
        throttle.succeed(key);
        startSession(http, user, Boolean.TRUE.equals(req.rememberMe()));
        return userJson(user);
    }

    /** 비밀번호 바꾸기 (지금 비밀번호 필요). 이 창은 그대로, 같은 계정의 다른 로그인은 모두 끝낸다 */
    @PutMapping("/password")
    public ResponseEntity<Void> changePassword(@RequestBody PasswordRequest req, HttpServletRequest http) {
        Long userId = requireLogin(http);
        checkPassword(userId, req.current(), http);
        userService.changePassword(userId, req.current(), req.next());
        String keep = http.getSession(false).getId();
        endOtherSessions(userId, keep);
        relay.closeUserConnections(userId, keep); // 끝낸 로그인에서 열어 둔 문서 창도 끊는다
        return ResponseEntity.noContent().build();
    }

    /** 탈퇴 (비밀번호 필요). 내가 만든 문서는 휴지통으로 가고, 모든 로그인이 끝난다 */
    @DeleteMapping("/me")
    public ResponseEntity<Void> deleteAccount(@RequestBody DeleteRequest req, HttpServletRequest http) {
        Long userId = requireLogin(http);
        checkPassword(userId, req.password(), http);
        for (String roomId : accountService.deleteAccount(userId)) relay.closeRoom(roomId);
        endOtherSessions(userId, null);
        HttpSession session = http.getSession(false);
        if (session != null) session.invalidate();
        // 다른 사람 문서에 열어 둔 창도 끊는다 (다시 접속하면 손님 권한으로 계산된다)
        relay.closeUserConnections(userId, null);
        return ResponseEntity.noContent().build();
    }

    private static Long requireLogin(HttpServletRequest http) {
        Long userId = currentUserId(http);
        if (userId == null) throw new LoginRequiredException();
        return userId;
    }

    /** 계정 설정에서 지금 비밀번호 확인 (로그인과 같은 횟수 제한) */
    private void checkPassword(Long userId, String password, HttpServletRequest http) {
        String key = "account:" + userId;
        throttle.check(key, http.getRemoteAddr());
        if (!userService.passwordMatches(userId, password)) {
            throttle.fail(key, http.getRemoteAddr());
            throw new AuthException("지금 비밀번호가 틀렸습니다.");
        }
        throttle.succeed(key);
    }

    /** 이 회원의 로그인 세션을 keepId만 빼고 모두 끝낸다 (로그인할 때 세션에 회원 표시를 붙여 둔다) */
    private void endOtherSessions(Long userId, String keepId) {
        for (String id : sessions.findByPrincipalName(principal(userId)).keySet()) {
            if (!id.equals(keepId)) sessions.deleteById(id);
        }
    }

    private static String principal(Long userId) {
        return "user:" + userId;
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(HttpServletRequest http) {
        HttpSession session = http.getSession(false);
        if (session != null) session.invalidate();
        return ResponseEntity.noContent().build();
    }

    /** 지금 로그인한 회원. 로그인 안 했으면 {"user": null} */
    @GetMapping("/me")
    public Map<String, Object> me(HttpServletRequest http) {
        Long userId = currentUserId(http);
        Map<String, Object> body = new HashMap<>();
        body.put("user", userService.findById(userId).map(AuthController::userJson).orElse(null));
        return body;
    }

    /** 세션에 저장된 로그인 회원 id (로그인 안 했으면 null) */
    public static Long currentUserId(HttpServletRequest http) {
        HttpSession session = http.getSession(false);
        return session == null ? null : (Long) session.getAttribute(SESSION_USER_ID);
    }

    @ExceptionHandler(AuthException.class)
    public ResponseEntity<Map<String, String>> handleAuthError(AuthException e) {
        return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
    }

    /** 같은 아이디로 동시에 가입해 DB의 중복 금지에 걸린 경우 */
    @ExceptionHandler(org.springframework.dao.DataIntegrityViolationException.class)
    public ResponseEntity<Map<String, String>> handleDuplicate() {
        return ResponseEntity.badRequest().body(Map.of("error", "이미 사용 중인 아이디입니다."));
    }

    @ExceptionHandler(TooManyAttemptsException.class)
    public ResponseEntity<Map<String, String>> handleTooMany(TooManyAttemptsException e) {
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).body(Map.of("error", e.getMessage()));
    }

    static class LoginRequiredException extends RuntimeException {}

    @ExceptionHandler(LoginRequiredException.class)
    public ResponseEntity<Map<String, String>> handleLoginRequired() {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "로그인이 필요합니다."));
    }

    /**
     * 로그인 성공 시 세션 id를 새로 발급 (세션 고정 공격 방지).
     * rememberMe면 14일 동안 유지하고 브라우저를 닫아도 남는 쿠키를 준다. 아니면 기본(2시간, 브라우저를 닫으면 끝).
     */
    private static void startSession(HttpServletRequest http, User user, boolean rememberMe) {
        HttpSession old = http.getSession(false);
        if (old != null) old.invalidate();
        HttpSession session = http.getSession(true);
        session.setAttribute(SESSION_USER_ID, user.getId());
        // 비밀번호를 바꾸거나 탈퇴할 때 이 회원의 다른 로그인을 찾아 끝낼 수 있도록
        session.setAttribute(FindByIndexNameSessionRepository.PRINCIPAL_NAME_INDEX_NAME, principal(user.getId()));
        if (rememberMe) {
            session.setMaxInactiveInterval((int) REMEMBER_DURATION.toSeconds());
            http.setAttribute(SessionConfig.REMEMBER_ME, true);
        }
    }

    private static Map<String, Object> userJson(User user) {
        return Map.of("username", user.getUsername(), "nickname", user.getNickname());
    }
}

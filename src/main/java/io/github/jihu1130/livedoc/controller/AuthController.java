package io.github.jihu1130.livedoc.controller;

import io.github.jihu1130.livedoc.domain.User;
import io.github.jihu1130.livedoc.service.UserService;
import io.github.jihu1130.livedoc.service.UserService.AuthException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.Map;

/** 세션 기반 로그인. 로그인하면 세션에 회원 id를 저장한다. */
@RestController
@RequestMapping("/api/auth")
public class AuthController {

    static final String SESSION_USER_ID = "userId";

    private final UserService userService;

    public AuthController(UserService userService) {
        this.userService = userService;
    }

    record SignupRequest(String username, String nickname, String password) {}

    record LoginRequest(String username, String password) {}

    @PostMapping("/signup")
    public ResponseEntity<?> signup(@RequestBody SignupRequest req, HttpServletRequest http) {
        User user = userService.signup(req.username(), req.nickname(), req.password());
        startSession(http, user);
        return ResponseEntity.status(HttpStatus.CREATED).body(userJson(user));
    }

    @PostMapping("/login")
    public Map<String, Object> login(@RequestBody LoginRequest req, HttpServletRequest http) {
        User user = userService.login(req.username(), req.password());
        startSession(http, user);
        return userJson(user);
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

    /** 로그인 성공 시 세션 id를 새로 발급 (세션 고정 공격 방지) */
    private static void startSession(HttpServletRequest http, User user) {
        HttpSession old = http.getSession(false);
        if (old != null) old.invalidate();
        http.getSession(true).setAttribute(SESSION_USER_ID, user.getId());
    }

    private static Map<String, Object> userJson(User user) {
        return Map.of("username", user.getUsername(), "nickname", user.getNickname());
    }
}

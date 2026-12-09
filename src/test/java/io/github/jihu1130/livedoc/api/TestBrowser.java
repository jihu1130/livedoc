package io.github.jihu1130.livedoc.api;

import java.io.IOException;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 테스트용 '브라우저' 하나: 자기 쿠키(로그인 세션·브라우저 구분 쿠키)를 가지고 서버 API를 부른다.
 * 서로 다른 TestBrowser는 서로 다른 사람(또는 다른 브라우저)이다.
 */
class TestBrowser {

    record Response(int status, String body) {
        /** 응답 JSON에서 문자열 값 하나 꺼내기 (테스트용 간단한 방법) */
        String field(String name) {
            Matcher m = Pattern.compile("\"" + name + "\"\\s*:\\s*(\"((?:[^\"\\\\]|\\\\.)*)\"|null|true|false|-?[0-9.]+)").matcher(body);
            if (!m.find()) return null;
            return m.group(2) != null ? m.group(2) : ("null".equals(m.group(1)) ? null : m.group(1));
        }
    }

    final String base;
    final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
    final HttpClient http;

    TestBrowser(int port) {
        this.base = "http://localhost:" + port;
        this.http = HttpClient.newBuilder().cookieHandler(cookies).build();
    }

    Response send(String method, String path, String json) {
        try {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(base + path));
            if (json != null) b.header("Content-Type", "application/json");
            b.method(method, json == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(json));
            HttpResponse<String> res = http.send(b.build(), HttpResponse.BodyHandlers.ofString());
            return new Response(res.statusCode(), res.body());
        } catch (IOException | InterruptedException e) {
            throw new RuntimeException(e);
        }
    }

    Response get(String path) { return send("GET", path, null); }
    Response post(String path, String json) { return send("POST", path, json); }
    Response put(String path, String json) { return send("PUT", path, json); }
    Response delete(String path) { return send("DELETE", path, null); }

    Response sendBytes(String path, String contentType, byte[] data) {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(base + path))
                    .header("Content-Type", contentType)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(data)).build();
            HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
            return new Response(res.statusCode(), res.body());
        } catch (IOException | InterruptedException e) {
            throw new RuntimeException(e);
        }
    }

    /** 새 회원으로 가입(가입하면 바로 로그인)하고 아이디를 돌려준다 */
    String signup() {
        String username = "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        Response res = post("/api/auth/signup",
                "{\"username\":\"" + username + "\",\"nickname\":\"" + username + "\",\"password\":\"password123\"}");
        if (res.status() >= 300) throw new IllegalStateException("가입 실패: " + res);
        return username;
    }

    /** 새 문서를 만들고 코드를 돌려준다 */
    String createDoc(String type) {
        Response res = post("/api/docs", "{\"type\":\"" + type + "\"}");
        if (res.status() != 201) throw new IllegalStateException("문서 만들기 실패: " + res);
        return res.field("roomId");
    }

    /** 이 문서에서 내 권한 (OWNER / EDITOR / VIEWER, 열 수 없으면 null) */
    String roleIn(String roomId) {
        return get("/api/docs/" + roomId + "/access").field("role");
    }

    /** 문서 페이지를 한 번 열어 브라우저 구분 쿠키를 받는다 (로그인하지 않은 창끼리 같은 사람인지 판단용) */
    void visit(String roomId) {
        get("/doc/" + roomId);
    }

    CompletableFuture<WebSocket> openSocket(String roomId, WebSocket.Listener listener) {
        return http.newWebSocketBuilder()
                .buildAsync(URI.create(base.replace("http", "ws") + "/ws/" + roomId), listener);
    }
}

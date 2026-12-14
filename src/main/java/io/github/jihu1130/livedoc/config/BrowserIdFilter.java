package io.github.jihu1130.livedoc.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.regex.Pattern;

/**
 * 브라우저 구분 쿠키. 로그인하지 않아도 같은 브라우저의 창(탭)끼리 같은 사람으로 알아보는 데 쓴다.
 * (WebSocket 중계에서 같은 사람의 다른 창에는 변경을 OWN_UPDATE로 보내 실행 취소를 잇는다)
 * <p>
 * 편집 화면을 여는 요청에서 쿠키가 없으면 무작위 값을 만들어 준다. 스크립트에서 읽지 못하고(HttpOnly),
 * 값을 알아야만 같은 브라우저로 인정되므로 다른 사람이 흉내 낼 수 없다. 개인 정보는 담지 않는다.
 */
@Component
public class BrowserIdFilter extends OncePerRequestFilter {

    public static final String COOKIE_NAME = "LIVEDOC_BROWSER";
    /** 요청 속성: 이번 요청의 브라우저 구분 값 (처음 받은 요청이면 방금 만든 값) */
    public static final String ATTR = BrowserIdFilter.class.getName() + ".ID";
    private static final Pattern VALID = Pattern.compile("[0-9a-f]{32}");
    private static final long MAX_AGE_SECONDS = 365L * 24 * 60 * 60;
    private static final SecureRandom RANDOM = new SecureRandom();

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String id = fromCookie(request);
        if (id == null) {
            byte[] bytes = new byte[16];
            RANDOM.nextBytes(bytes);
            id = HexFormat.of().formatHex(bytes);
            response.addHeader("Set-Cookie", ResponseCookie.from(COOKIE_NAME, id)
                    .path("/").httpOnly(true).sameSite("Lax").maxAge(MAX_AGE_SECONDS)
                    .secure(request.isSecure()).build().toString());
        }
        request.setAttribute(ATTR, id);
        chain.doFilter(request, response);
    }

    /** 문서 화면과 WebSocket 연결에서만 (정적 파일·API에는 붙이지 않음) */
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        return !(path.startsWith("/doc/") || path.startsWith("/ws/"));
    }

    /** 요청의 브라우저 구분 쿠키 값 (없거나 형식이 틀리면 null). 필터가 붙지 않는 API에서도 쓴다 */
    public static String fromCookie(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) return null;
        for (Cookie c : cookies) {
            if (COOKIE_NAME.equals(c.getName()) && VALID.matcher(c.getValue()).matches()) return c.getValue();
        }
        return null;
    }
}

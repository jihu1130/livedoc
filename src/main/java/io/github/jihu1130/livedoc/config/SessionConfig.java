package io.github.jihu1130.livedoc.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.session.web.http.CookieSerializer;
import org.springframework.session.web.http.DefaultCookieSerializer;

/**
 * 로그인 세션 쿠키 설정. 세션 자체는 Spring Session이 DB에 저장한다.
 * <p>
 * - 보통 로그인: 브라우저를 닫으면 사라지는 쿠키
 * - "로그인 상태 유지": 요청에 REMEMBER_ME 속성을 붙이면 쿠키 만료를 세션 유효 시간(14일)에 맞춘다
 */
@Configuration
public class SessionConfig {

    /** 이 요청 속성이 true면 쿠키를 브라우저를 닫아도 남도록 만든다 */
    public static final String REMEMBER_ME = SessionConfig.class.getName() + ".REMEMBER_ME";

    @Bean
    public CookieSerializer cookieSerializer() {
        DefaultCookieSerializer serializer = new DefaultCookieSerializer();
        serializer.setCookieName("LIVEDOC_SESSION");
        serializer.setUseHttpOnlyCookie(true); // 스크립트에서 읽지 못하게
        serializer.setSameSite("Lax");         // 다른 사이트에서 보낸 요청에는 쿠키를 붙이지 않음
        serializer.setRememberMeRequestAttribute(REMEMBER_ME);
        return serializer;
    }
}

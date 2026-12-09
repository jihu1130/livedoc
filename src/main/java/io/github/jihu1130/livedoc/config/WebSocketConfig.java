package io.github.jihu1130.livedoc.config;

import io.github.jihu1130.livedoc.websocket.YjsRelayHandler;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;

import java.util.Map;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.support.HttpSessionHandshakeInterceptor;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final YjsRelayHandler yjsRelayHandler;

    public WebSocketConfig(YjsRelayHandler yjsRelayHandler) {
        this.yjsRelayHandler = yjsRelayHandler;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        // 로그인 세션의 회원 id(userId)를 WebSocket 세션 속성으로 복사 → 문서 권한 확인에 사용.
        // 세션 쿠키로 로그인 여부를 판단하므로 다른 사이트가 연결하지 못하도록 같은 출처만 허용
        registry.addHandler(yjsRelayHandler, "/ws/*")
                .addInterceptors(new HttpSessionHandshakeInterceptor(), new BrowserIdInterceptor());
    }

    /** BrowserIdFilter가 정한 브라우저 구분 값을 WebSocket 세션 속성(browserId)으로 복사 */
    static class BrowserIdInterceptor implements HandshakeInterceptor {
        @Override
        public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                       WebSocketHandler wsHandler, Map<String, Object> attributes) {
            if (request instanceof ServletServerHttpRequest servlet
                    && servlet.getServletRequest().getAttribute(BrowserIdFilter.ATTR) instanceof String id) {
                attributes.put("browserId", id);
            }
            return true;
        }

        @Override
        public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                   WebSocketHandler wsHandler, Exception exception) {
        }
    }
}

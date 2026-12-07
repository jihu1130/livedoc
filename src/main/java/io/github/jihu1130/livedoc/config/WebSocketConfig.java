package io.github.jihu1130.livedoc.config;

import io.github.jihu1130.livedoc.websocket.YjsRelayHandler;
import org.springframework.context.annotation.Configuration;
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
                .addInterceptors(new HttpSessionHandshakeInterceptor());
    }
}

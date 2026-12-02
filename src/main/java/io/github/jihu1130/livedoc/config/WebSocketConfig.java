package io.github.jihu1130.livedoc.config;

import io.github.jihu1130.livedoc.websocket.YjsRelayHandler;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final YjsRelayHandler yjsRelayHandler;

    public WebSocketConfig(YjsRelayHandler yjsRelayHandler) {
        this.yjsRelayHandler = yjsRelayHandler;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(yjsRelayHandler, "/ws/*").setAllowedOrigins("*");
    }
}

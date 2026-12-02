package io.github.jihu1130.livedoc.websocket;

import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.BinaryWebSocketHandler;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 가장 단순한 Yjs 중계 서버.
 * - 클라이언트가 보낸 Yjs 업데이트(바이너리)를 다른 모든 클라이언트에 그대로 전달
 * - 지금까지의 업데이트를 메모리에 쌓아두었다가 새로 접속한 클라이언트에 재전송
 *   (Yjs 업데이트는 중복 적용해도 안전하므로 병합은 클라이언트가 처리)
 */
public class YjsRelayHandler extends BinaryWebSocketHandler {

    private final Set<WebSocketSession> sessions = ConcurrentHashMap.newKeySet();
    private final List<byte[]> history = new ArrayList<>();

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        synchronized (this) {
            for (byte[] update : history) {
                session.sendMessage(new BinaryMessage(update));
            }
            sessions.add(session);
        }
    }

    @Override
    protected void handleBinaryMessage(WebSocketSession sender, BinaryMessage message) throws IOException {
        ByteBuffer buf = message.getPayload();
        byte[] update = new byte[buf.remaining()];
        buf.get(update);
        synchronized (this) {
            history.add(update);
            for (WebSocketSession s : sessions) {
                if (s != sender && s.isOpen()) {
                    s.sendMessage(new BinaryMessage(update));
                }
            }
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        sessions.remove(session);
    }
}

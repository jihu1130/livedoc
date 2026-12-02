package io.github.jihu1130.livedoc.websocket;

import io.github.jihu1130.livedoc.doc.DocUpdate;
import io.github.jihu1130.livedoc.doc.DocUpdateRepository;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.BinaryWebSocketHandler;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Yjs 중계 서버.
 * - 클라이언트가 보낸 Yjs 업데이트(바이너리)를 DB에 저장하고 다른 모든 클라이언트에 전달
 * - 새로 접속한 클라이언트에는 DB에 저장된 업데이트를 순서대로 보내 현재 문서를 복원
 *   (Yjs 업데이트는 중복 적용해도 안전하므로 병합은 클라이언트가 처리)
 */
@Component
public class YjsRelayHandler extends BinaryWebSocketHandler {

    private final DocUpdateRepository repository;
    private final Set<WebSocketSession> sessions = ConcurrentHashMap.newKeySet();

    public YjsRelayHandler(DocUpdateRepository repository) {
        this.repository = repository;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        synchronized (this) {
            for (DocUpdate update : repository.findAllByOrderByIdAsc()) {
                session.sendMessage(new BinaryMessage(update.getData()));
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
            repository.save(new DocUpdate(update));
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

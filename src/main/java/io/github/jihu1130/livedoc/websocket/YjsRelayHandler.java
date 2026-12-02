package io.github.jihu1130.livedoc.websocket;

import io.github.jihu1130.livedoc.doc.DocService;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.BinaryWebSocketHandler;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Yjs 중계 서버.
 * <p>
 * 클라이언트 → 서버 (바이너리, 첫 바이트가 종류)
 * - 0 + update   : 일반 변경. DB에 저장하고 다른 클라이언트에 전달
 * - 1 + snapshot : 스냅샷. 요청 시점까지의 기록을 지우고 스냅샷 1건으로 교체
 * <p>
 * 서버 → 클라이언트
 * - 바이너리     : Yjs 업데이트 그대로
 * - 텍스트 "snapshot" : 스냅샷을 만들어 보내달라는 요청
 * <p>
 * 기록이 SNAPSHOT_THRESHOLD 건 이상 쌓이면 방금 변경을 보낸 클라이언트에 스냅샷을 요청한다.
 * (서버는 Yjs 데이터를 해석하지 못하므로 병합은 브라우저가 담당)
 */
@Component
public class YjsRelayHandler extends BinaryWebSocketHandler {

    private static final int SNAPSHOT_THRESHOLD = 100;
    private static final byte TYPE_UPDATE = 0;
    private static final byte TYPE_SNAPSHOT = 1;

    private final DocService docService;
    private final Set<WebSocketSession> sessions = ConcurrentHashMap.newKeySet();

    /** 스냅샷을 요청한 클라이언트와, 요청 시점의 마지막 기록 id (스냅샷이 포함하는 범위) */
    private WebSocketSession snapshotRequestedFrom;
    private Long snapshotCoversUpTo;

    public YjsRelayHandler(DocService docService) {
        this.docService = docService;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        synchronized (this) {
            for (byte[] update : docService.loadAll()) {
                session.sendMessage(new BinaryMessage(update));
            }
            sessions.add(session);
        }
    }

    @Override
    protected void handleBinaryMessage(WebSocketSession sender, BinaryMessage message) throws IOException {
        ByteBuffer buf = message.getPayload();
        if (!buf.hasRemaining()) return;
        byte type = buf.get();
        byte[] data = new byte[buf.remaining()];
        buf.get(data);

        synchronized (this) {
            if (type == TYPE_UPDATE) {
                handleUpdate(sender, data);
            } else if (type == TYPE_SNAPSHOT) {
                handleSnapshot(sender, data);
            }
        }
    }

    private void handleUpdate(WebSocketSession sender, byte[] update) throws IOException {
        Long id = docService.save(update);
        for (WebSocketSession s : sessions) {
            if (s != sender && s.isOpen()) {
                s.sendMessage(new BinaryMessage(update));
            }
        }
        // 기록이 많이 쌓였고 진행 중인 요청이 없으면 스냅샷 요청.
        // 이 클라이언트는 id 이하의 기록을 모두 받은 상태이므로 스냅샷이 그 범위를 포함한다.
        if (snapshotRequestedFrom == null && docService.count() >= SNAPSHOT_THRESHOLD) {
            snapshotRequestedFrom = sender;
            snapshotCoversUpTo = id;
            sender.sendMessage(new TextMessage("snapshot"));
        }
    }

    private void handleSnapshot(WebSocketSession sender, byte[] snapshot) {
        if (sender != snapshotRequestedFrom) return; // 요청하지 않은 스냅샷은 무시
        docService.replaceWithSnapshot(snapshotCoversUpTo, snapshot);
        clearSnapshotRequest();
    }

    private void clearSnapshotRequest() {
        snapshotRequestedFrom = null;
        snapshotCoversUpTo = null;
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        synchronized (this) {
            sessions.remove(session);
            // 스냅샷을 보내기 전에 나간 경우, 다음 변경 때 다른 클라이언트에 다시 요청
            if (session == snapshotRequestedFrom) clearSnapshotRequest();
        }
    }
}

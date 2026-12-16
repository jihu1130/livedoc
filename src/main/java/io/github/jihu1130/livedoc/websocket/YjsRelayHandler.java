package io.github.jihu1130.livedoc.websocket;

import io.github.jihu1130.livedoc.doc.domain.DocRole;
import io.github.jihu1130.livedoc.doc.service.DocAccessService;
import io.github.jihu1130.livedoc.doc.service.DocService;
import io.github.jihu1130.livedoc.doc.service.EditHistoryService;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.adapter.NativeWebSocketSession;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.BinaryWebSocketHandler;

import java.io.IOException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Yjs 중계 서버. 접속 주소 /ws/{roomId} 로 문서(방)를 구분한다.
 * <p>
 * 바이너리 메시지는 양방향 모두 [종류 1바이트] + [데이터]
 * - 0 UPDATE    : 문서 변경. DB에 저장하고 같은 방의 다른 접속자에게 전달
 * - 1 SNAPSHOT  : (브라우저 → 서버) 스냅샷. 요청 시점까지의 기록을 지우고 스냅샷 1건으로 교체
 * - 2 AWARENESS : 커서 위치·이름 같은 접속자 상태. 저장하지 않고 같은 방에 전달만
 * - 3 OWN_UPDATE: (서버 → 브라우저) 같은 사람(같은 계정, 로그인 안 했으면 같은 브라우저)의 다른 창에서 온 문서 변경. 받는 창은 이것도 실행 취소 대상에 넣는다
 * <p>
 * 서버 → 브라우저 텍스트 메시지
 * - "snapshot"        : 스냅샷을 만들어 보내달라는 요청
 * - "awareness-query" : 새 접속자가 들어왔으니 내 상태를 다시 보내달라는 요청
 * - "synced"          : 저장된 내용을 모두 보냈다는 알림
 * - "leave:{clientId}": 해당 접속자가 나갔으니 커서·목록에서 지우라는 알림
 * - "role:{권한}"      : 내 권한 (접속 직후, 그리고 소유자가 공유 설정을 바꿨을 때)
 * <p>
 * 보기 전용(VIEWER) 접속자가 보낸 문서 변경·스냅샷은 무시한다. 접속자 상태(커서·이름)는 중계한다.
 * <p>
 * 방의 기록이 SNAPSHOT_THRESHOLD 건 이상 쌓이면 방금 변경을 보낸 접속자에게 스냅샷을 요청한다.
 * (서버는 Yjs 데이터를 해석하지 못하므로 병합은 브라우저가 담당)
 */
@Component
public class YjsRelayHandler extends BinaryWebSocketHandler {

    private static final int SNAPSHOT_THRESHOLD = 100;
    /** 문서 수정 시각은 이 간격에 한 번만 기록 */
    private static final long UPDATED_AT_INTERVAL_MS = 60_000;
    private static final byte TYPE_UPDATE = 0;
    private static final byte TYPE_SNAPSHOT = 1;
    private static final byte TYPE_AWARENESS = 2;
    private static final byte TYPE_OWN_UPDATE = 3;
    private static final Pattern ROOM_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final String ROOM_ATTR = "room";
    private static final String CLIENT_ID_ATTR = "yjsClientId";
    private static final String ROLE_ATTR = "docRole";
    /** HttpSessionHandshakeInterceptor가 로그인 세션에서 복사해 둔 회원 id */
    private static final String USER_ID_ATTR = "userId";
    /** WebSocketConfig가 브라우저 구분 쿠키에서 복사해 둔 값 (로그인하지 않은 창끼리 같은 사람인지 판단) */
    private static final String BROWSER_ID_ATTR = "browserId";
    /** 없는 문서로 접속했을 때의 종료 코드 (4000번대는 애플리케이션 정의용) */
    private static final CloseStatus DOC_NOT_FOUND = new CloseStatus(4404, "document not found");
    /** 이 문서를 열 권한이 없을 때의 종료 코드 */
    private static final CloseStatus FORBIDDEN = new CloseStatus(4403, "forbidden");

    /** Tomcat이 한 번 보내기에 기다리는 시간(ms)을 정하는 세션 속성 */
    private static final String TOMCAT_SEND_TIMEOUT = "org.apache.tomcat.websocket.BLOCKING_SEND_TIMEOUT";
    private static final Long SEND_TIMEOUT_MS = 5_000L;
    /** 받는 메시지(문서 변경) 한 개의 최대 크기 */
    static final int MAX_MESSAGE_BYTES = 2 * 1024 * 1024;

    private final DocService docService;
    private final DocAccessService accessService;
    private final EditHistoryService history;
    private final Map<String, Room> rooms = new ConcurrentHashMap<>();

    public YjsRelayHandler(DocService docService, DocAccessService accessService, EditHistoryService history) {
        this.history = history;
        this.docService = docService;
        this.accessService = accessService;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        String roomId = roomIdFrom(session.getUri());
        if (roomId == null) {
            session.close(CloseStatus.BAD_DATA.withReason("invalid room id"));
            return;
        }
        if (!docService.exists(roomId)) {
            // 만들지 않은 문서는 주소만으로 생기지 않도록 거부
            session.close(DOC_NOT_FOUND);
            return;
        }
        Optional<DocRole> role = accessService.roleOf(roomId, userIdOf(session));
        if (role.isEmpty()) {
            session.close(FORBIDDEN);
            return;
        }
        limitSendTime(session);
        // 받는 메시지 최대 크기. Tomcat 기본값(8KB)이면 큰 붙여넣기나, 다시 연결할 때 보내는 문서 전체가 넘쳐
        // 연결이 끊기고(1009) 다시 연결해도 또 넘쳐 계속 끊긴다
        session.setBinaryMessageSizeLimit(MAX_MESSAGE_BYTES);
        session.getAttributes().put(ROLE_ATTR, role.get());
        session.sendMessage(new TextMessage("role:" + role.get()));

        while (true) {
            Room room = rooms.computeIfAbsent(roomId, Room::new);
            synchronized (room) {
                // 방을 받은 뒤 잠금을 얻기 전에 마지막 사람이 나가 방이 정리됐으면 새 방을 다시 구한다
                if (room.closed) continue;
                // 그 사이에 문서가 삭제(closeRoom)됐다면 들어가지 않는다
                if (!docService.exists(roomId)) {
                    session.close(DOC_NOT_FOUND);
                    return;
                }
                join(room, session);
                return;
            }
        }
    }

    /**
     * 한 번 보내기에 기다리는 최대 시간을 줄인다 (Tomcat 기본 20초).
     * 전송은 방 잠금 안에서 하므로, 네트워크가 막힌 접속자 하나가 방 전체를 오래 멈추지 않게
     * 이 시간이 지나면 전송이 실패하고 sendSafely가 그 연결만 닫는다.
     */
    private static void limitSendTime(WebSocketSession session) {
        if (session instanceof NativeWebSocketSession nativeSession
                && nativeSession.getNativeSession(jakarta.websocket.Session.class) instanceof jakarta.websocket.Session ws) {
            ws.getUserProperties().put(TOMCAT_SEND_TIMEOUT, SEND_TIMEOUT_MS);
        }
    }

    /** room 잠금 안에서 호출: 저장된 내용을 보내고 방에 넣는다 */
    private void join(Room room, WebSocketSession session) throws IOException {
        session.getAttributes().put(ROOM_ATTR, room);
        for (byte[] update : docService.loadAll(room.id)) {
            session.sendMessage(withType(TYPE_UPDATE, update));
        }
        // 저장된 내용을 다 보냈음을 알림 (브라우저는 이후에 처음 제목 설정 등을 한다)
        session.sendMessage(new TextMessage("synced"));
        room.sessions.add(session);
        // 기존 접속자들에게 자기 상태(이름·커서)를 다시 보내달라고 요청 → 새 접속자가 목록을 바로 받음
        broadcast(room, session, new TextMessage("awareness-query"));
    }

    @Override
    protected void handleBinaryMessage(WebSocketSession sender, BinaryMessage message) throws IOException {
        Room room = (Room) sender.getAttributes().get(ROOM_ATTR);
        ByteBuffer buf = message.getPayload();
        if (room == null || !buf.hasRemaining()) return;
        byte type = buf.get();
        byte[] data = new byte[buf.remaining()];
        buf.get(data);

        synchronized (room) {
            switch (type) {
                case TYPE_UPDATE -> { if (canEdit(sender)) handleUpdate(room, sender, data); }
                case TYPE_SNAPSHOT -> { if (canEdit(sender)) handleSnapshot(room, sender, data); }
                case TYPE_AWARENESS -> handleAwareness(room, sender, data);
                default -> { /* 알 수 없는 종류는 무시 */ }
            }
        }
    }

    private void handleUpdate(Room room, WebSocketSession sender, byte[] update) throws IOException {
        Long id = docService.save(room.id, update);
        history.recordEdit(room.id, userIdOf(sender), personOf(sender)); // 누가 언제 편집했는지 (편집 기록)
        long now = System.currentTimeMillis();
        if (now - room.updatedSavedAt > UPDATED_AT_INTERVAL_MS) {
            room.updatedSavedAt = now;
            docService.markUpdated(room.id);
        }
        // 같은 사람의 다른 창에는 OWN_UPDATE로 보내 창끼리 실행 취소가 이어지게 한다
        String senderPerson = personOf(sender);
        BinaryMessage forOthers = withType(TYPE_UPDATE, update);
        BinaryMessage forSamePerson = senderPerson == null ? forOthers : withType(TYPE_OWN_UPDATE, update);
        // 복사본으로 돈다: 전송 실패로 연결을 닫으면 그 자리에서 room.sessions가 바뀔 수 있다
        for (WebSocketSession s : List.copyOf(room.sessions)) {
            if (s != sender && s.isOpen()) {
                sendSafely(s, senderPerson != null && senderPerson.equals(personOf(s)) ? forSamePerson : forOthers);
            }
        }

        // 기록이 많이 쌓였고 진행 중인 요청이 없으면 스냅샷 요청.
        // 이 접속자는 id 이하의 기록을 모두 받은 상태이므로 스냅샷이 그 범위를 포함한다.
        // 기록 수는 방에 기억해 두고 변경마다 1씩 늘린다 (글자마다 DB에 개수를 묻지 않도록).
        // 처음과 문턱에 닿았을 때만 DB 개수로 맞춘다 (버전 되돌리기 등 다른 곳에서 바뀐 경우 대비)
        room.updateCount = room.updateCount < 0 ? docService.count(room.id) : room.updateCount + 1;
        if (room.snapshotRequestedFrom == null && room.updateCount >= SNAPSHOT_THRESHOLD
                && (room.updateCount = docService.count(room.id)) >= SNAPSHOT_THRESHOLD) {
            room.snapshotRequestedFrom = sender;
            room.snapshotCoversUpTo = id;
            sendSafely(sender, new TextMessage("snapshot"));
        }
    }

    private void handleSnapshot(Room room, WebSocketSession sender, byte[] snapshot) {
        if (sender != room.snapshotRequestedFrom) return; // 요청하지 않은 스냅샷은 무시
        docService.replaceWithSnapshot(room.id, room.snapshotCoversUpTo, snapshot);
        room.clearSnapshotRequest();
        room.updateCount = -1; // 다음 변경 때 DB에서 다시 센다
    }

    private void handleAwareness(Room room, WebSocketSession sender, byte[] update) throws IOException {
        // 나갈 때 다른 사람 화면에서 지울 수 있도록 이 연결의 Yjs clientId를 기억
        Long clientId = firstAwarenessClientId(update);
        if (clientId != null) sender.getAttributes().putIfAbsent(CLIENT_ID_ATTR, clientId);
        broadcast(room, sender, withType(TYPE_AWARENESS, update));
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) throws IOException {
        Room room = (Room) session.getAttributes().get(ROOM_ATTR);
        if (room == null) return;
        synchronized (room) {
            room.sessions.remove(session);
            // 스냅샷을 보내기 전에 나간 경우, 다음 변경 때 다른 접속자에게 다시 요청
            if (session == room.snapshotRequestedFrom) room.clearSnapshotRequest();
            // 창을 그냥 닫거나 연결이 끊겨도 남은 사람 화면에서 커서·이름이 바로 사라지도록 알림
            Object clientId = session.getAttributes().get(CLIENT_ID_ATTR);
            if (clientId != null) broadcast(room, null, new TextMessage("leave:" + clientId));
            // 마지막 사람이 나가면 방을 정리한다 (열었던 문서마다 방이 계속 쌓이지 않게)
            if (room.sessions.isEmpty() && !room.closed) {
                room.closed = true;
                rooms.remove(room.id, room);
            }
        }
    }

    /** 지금 메모리에 열려 있는 방 수 (테스트·점검용) */
    public int openRoomCount() {
        return rooms.size();
    }

    /**
     * 공유 설정이 바뀐 뒤 접속 중인 사람들의 권한을 다시 계산한다.
     * 권한이 바뀌면 "role:{권한}"을 보내고, 더 이상 열 수 없으면 연결을 끊는다.
     */
    public void refreshPermissions(String roomId) {
        Room room = rooms.get(roomId);
        if (room == null) return;
        List<WebSocketSession> sessions;
        synchronized (room) {
            sessions = List.copyOf(room.sessions);
        }
        for (WebSocketSession s : sessions) {
            Optional<DocRole> role = accessService.roleOf(roomId, userIdOf(s));
            try {
                synchronized (room) {
                    if (role.isEmpty()) {
                        s.close(FORBIDDEN);
                    } else if (s.getAttributes().put(ROLE_ATTR, role.get()) != role.get() && s.isOpen()) {
                        s.sendMessage(new TextMessage("role:" + role.get()));
                    }
                }
            } catch (IOException ignored) {
                // 이미 끊긴 연결은 afterConnectionClosed에서 정리됨
            }
        }
    }

    /** 문서가 삭제됐을 때 접속 중인 사람들의 연결을 끊는다 (브라우저는 '없는 문서' 화면을 보여준다) */
    public void closeRoom(String roomId) {
        Room room = rooms.remove(roomId);
        if (room == null) return;
        List<WebSocketSession> sessions;
        synchronized (room) {
            room.closed = true;
            sessions = List.copyOf(room.sessions);
        }
        for (WebSocketSession s : sessions) {
            try {
                s.close(DOC_NOT_FOUND);
            } catch (IOException ignored) {
                // 이미 끊긴 연결
            }
        }
    }

    /**
     * 이 회원의 실시간 연결을 끊는다 (비밀번호 변경·탈퇴). keepHttpSessionId 로그인 세션에서 연 창은 남긴다.
     * 연결은 로그인 정보를 접속할 때 한 번만 읽으므로, 끊어야 다시 접속하며 지금 로그인 상태로 권한을 다시 받는다.
     */
    public void closeUserConnections(Long userId, String keepHttpSessionId) {
        if (userId == null) return;
        List<WebSocketSession> targets = new java.util.ArrayList<>();
        for (Room room : rooms.values()) {
            synchronized (room) {
                for (WebSocketSession s : room.sessions) {
                    Object httpId = s.getAttributes().get(org.springframework.web.socket.server.support
                            .HttpSessionHandshakeInterceptor.HTTP_SESSION_ID_ATTR_NAME);
                    if (userId.equals(userIdOf(s)) && (keepHttpSessionId == null || !keepHttpSessionId.equals(httpId))) {
                        targets.add(s);
                    }
                }
            }
        }
        for (WebSocketSession s : targets) {
            try {
                s.close(CloseStatus.SERVICE_RESTARTED); // 브라우저는 다시 접속한다
            } catch (IOException ignored) {
                // 이미 끊긴 연결
            }
        }
    }

    private static boolean canEdit(WebSocketSession session) {
        DocRole role = (DocRole) session.getAttributes().get(ROLE_ATTR);
        return role != null && role.canEdit();
    }

    private static Long userIdOf(WebSocketSession session) {
        return session.getAttributes().get(USER_ID_ATTR) instanceof Long id ? id : null;
    }

    /**
     * 같은 사람인지 비교하는 값. 로그인했으면 회원(어느 브라우저든), 아니면 브라우저(BrowserIdFilter 쿠키).
     * 둘 다 없으면 null (아무와도 같지 않음)
     */
    private static String personOf(WebSocketSession session) {
        Long userId = userIdOf(session);
        if (userId != null) return "u:" + userId;
        return session.getAttributes().get(BROWSER_ID_ATTR) instanceof String id ? "b:" + id : null;
    }

    /** 같은 방에서 except를 뺀 모든 접속자에게 전송 */
    private static void broadcast(Room room, WebSocketSession except, WebSocketMessage<?> message) {
        for (WebSocketSession s : List.copyOf(room.sessions)) { // 복사본: 전송 실패로 닫히면 목록이 바뀔 수 있다
            if (s != except && s.isOpen()) {
                sendSafely(s, message);
            }
        }
    }

    /**
     * 한 접속자에게 전송. 실패하면 그 연결만 닫고 넘어간다.
     * (예외를 던지면 나머지 접속자가 이 메시지를 못 받아 화면이 어긋나고, 보낸 사람의 연결까지 끊긴다.
     * 닫힌 연결은 afterConnectionClosed에서 방에서 빠지고, 다시 접속하면 저장된 내용을 처음부터 받는다)
     */
    private static void sendSafely(WebSocketSession s, WebSocketMessage<?> message) {
        try {
            s.sendMessage(message);
        } catch (IOException | RuntimeException e) {
            try {
                s.close(CloseStatus.SESSION_NOT_RELIABLE);
            } catch (IOException | RuntimeException ignored) {
                // 이미 끊긴 연결
            }
        }
    }

    private static BinaryMessage withType(byte type, byte[] data) {
        byte[] msg = new byte[data.length + 1];
        msg[0] = type;
        System.arraycopy(data, 0, msg, 1, data.length);
        return new BinaryMessage(msg);
    }

    /**
     * Awareness 업데이트의 첫 번째 clientId 추출.
     * 형식(y-protocols): varUint(개수), [varUint(clientId), varUint(clock), varString(state)] ...
     * 브라우저는 자기 상태만 보내므로 첫 번째가 곧 그 접속자의 clientId.
     */
    static Long firstAwarenessClientId(byte[] update) {
        int[] pos = {0};
        Long count = readVarUint(update, pos);
        if (count == null || count < 1) return null;
        return readVarUint(update, pos);
    }

    /** lib0 varUint: 7비트씩, 최상위 비트가 1이면 다음 바이트가 이어짐 */
    private static Long readVarUint(byte[] buf, int[] pos) {
        long num = 0;
        int shift = 0;
        while (pos[0] < buf.length && shift < 63) {
            int b = buf[pos[0]++] & 0xFF;
            num |= (long) (b & 0x7F) << shift;
            if ((b & 0x80) == 0) return num;
            shift += 7;
        }
        return null;
    }

    /** /ws/{roomId} 에서 roomId 추출. 형식이 맞지 않으면 null */
    private static String roomIdFrom(URI uri) {
        if (uri == null) return null;
        String path = uri.getPath();
        String id = path.substring(path.lastIndexOf('/') + 1);
        return ROOM_ID.matcher(id).matches() ? id : null;
    }
}

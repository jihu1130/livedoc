package io.github.jihu1130.livedoc.websocket;

import io.github.jihu1130.livedoc.doc.domain.DocRole;
import io.github.jihu1130.livedoc.doc.service.DocAccessService;
import io.github.jihu1130.livedoc.doc.service.DocService;
import io.github.jihu1130.livedoc.doc.service.EditHistoryService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.net.URI;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/** 중계 서버 단위 테스트: 전송 실패 처리, 빈 방 정리 */
class YjsRelayHandlerTest {

    static final String ROOM = "room123";

    DocService docService;
    YjsRelayHandler handler;

    @BeforeEach
    void setUp() {
        docService = mock(DocService.class);
        DocAccessService access = mock(DocAccessService.class);
        when(docService.exists(anyString())).thenReturn(true);
        when(docService.loadAll(anyString())).thenReturn(List.of());
        when(docService.save(anyString(), any())).thenReturn(1L);
        when(access.roleOf(anyString(), any())).thenReturn(Optional.of(DocRole.EDITOR));
        handler = new YjsRelayHandler(docService, access, mock(EditHistoryService.class));
    }

    /** 열린 연결 흉내. close()하면 실제 서버처럼 afterConnectionClosed를 부른다 */
    WebSocketSession session() throws IOException {
        WebSocketSession s = mock(WebSocketSession.class);
        Map<String, Object> attrs = new HashMap<>();
        boolean[] open = {true};
        when(s.getAttributes()).thenReturn(attrs);
        when(s.getUri()).thenReturn(URI.create("ws://localhost/ws/" + ROOM));
        when(s.isOpen()).thenAnswer(i -> open[0]);
        doAnswer(i -> {
            if (open[0]) {
                open[0] = false;
                handler.afterConnectionClosed(s, i.getArgument(0));
            }
            return null;
        }).when(s).close(any(CloseStatus.class));
        return s;
    }

    static BinaryMessage update(byte... data) {
        byte[] msg = new byte[data.length + 1];
        System.arraycopy(data, 0, msg, 1, data.length);
        return new BinaryMessage(msg); // 첫 바이트 0 = UPDATE
    }

    @Test
    void 한_접속자에게_보내기가_실패해도_나머지는_받고_보낸_사람은_끊기지_않는다() throws Exception {
        WebSocketSession sender = session();
        WebSocketSession broken = session();
        WebSocketSession healthy1 = session();
        WebSocketSession healthy2 = session();
        for (WebSocketSession s : List.of(sender, broken, healthy1, healthy2)) handler.afterConnectionEstablished(s);
        // 접속 이후부터 고장: 문서 변경을 보내려 하면 실패
        doThrow(new IOException("broken pipe")).when(broken).sendMessage(any(BinaryMessage.class));

        assertDoesNotThrow(() -> handler.handleBinaryMessage(sender, update((byte) 5)));

        verify(healthy1).sendMessage(any(BinaryMessage.class));
        verify(healthy2).sendMessage(any(BinaryMessage.class));
        verify(broken).close(CloseStatus.SESSION_NOT_RELIABLE); // 고장 난 연결만 닫힘
        verify(sender, never()).close(any(CloseStatus.class));

        // 닫힌 연결은 방에서 빠져 다음 변경부터는 보내지 않는다
        clearInvocations(broken);
        handler.handleBinaryMessage(sender, update((byte) 6));
        verify(broken, never()).sendMessage(any(WebSocketMessage.class));
    }

    @Test
    void 마지막_사람이_나가면_방을_정리하고_다시_들어오면_새_방에서_동작한다() throws Exception {
        WebSocketSession a = session();
        WebSocketSession b = session();
        handler.afterConnectionEstablished(a);
        handler.afterConnectionEstablished(b);
        assertEquals(1, handler.openRoomCount());

        a.close(CloseStatus.NORMAL);
        assertEquals(1, handler.openRoomCount()); // 아직 b가 있음
        b.close(CloseStatus.NORMAL);
        assertEquals(0, handler.openRoomCount());

        WebSocketSession c = session();
        WebSocketSession d = session();
        handler.afterConnectionEstablished(c);
        handler.afterConnectionEstablished(d);
        assertEquals(1, handler.openRoomCount());
        handler.handleBinaryMessage(c, update((byte) 1));
        verify(d).sendMessage(any(BinaryMessage.class));
    }

    @Test
    void 기록_수는_변경마다_DB에_묻지_않고_문턱에서만_확인해_스냅샷을_요청한다() throws Exception {
        when(docService.count(ROOM)).thenReturn(95L);
        WebSocketSession a = session();
        handler.afterConnectionEstablished(a);

        for (int i = 0; i < 4; i++) handler.handleBinaryMessage(a, update((byte) i)); // 95 → 98 (+첫 조회)
        verify(docService, times(1)).count(ROOM);
        verify(a, never()).sendMessage(new org.springframework.web.socket.TextMessage("snapshot"));

        when(docService.count(ROOM)).thenReturn(100L);
        for (int i = 0; i < 2; i++) handler.handleBinaryMessage(a, update((byte) i)); // 99, 100 → 문턱에서 DB 확인
        verify(docService, times(2)).count(ROOM);
        verify(a).sendMessage(new org.springframework.web.socket.TextMessage("snapshot"));

        // 스냅샷을 기다리는 동안에는 더 묻지 않는다
        handler.handleBinaryMessage(a, update((byte) 9));
        verify(docService, times(2)).count(ROOM);
    }

    @Test
    void 삭제된_문서의_방에는_들어가지_않는다() throws Exception {
        WebSocketSession a = session();
        handler.afterConnectionEstablished(a);
        when(docService.exists(ROOM)).thenReturn(false); // 휴지통으로
        handler.closeRoom(ROOM);

        WebSocketSession late = session();
        handler.afterConnectionEstablished(late);
        verify(late).close(argThat(st -> st.getCode() == 4404));
        assertEquals(0, handler.openRoomCount());
    }
}

package io.github.jihu1130.livedoc.api;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.io.ByteArrayOutputStream;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 실시간 중계(WebSocket /ws/{문서}): 편집 내용이 누구에게 어떤 종류로 가는지.
 * - 같은 사람(같은 회원, 또는 로그인 안 한 같은 브라우저)의 다른 창 → 3(OWN_UPDATE): 창끼리 실행 취소가 이어진다
 * - 다른 사람 → 0(UPDATE)
 * - 보기 전용의 편집은 버린다
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class RelayTest {

    static final byte UPDATE = 0;
    static final byte OWN_UPDATE = 3;

    @LocalServerPort
    int port;

    final List<Client> opened = new ArrayList<>();

    @AfterEach
    void closeAll() {
        for (Client c : opened) c.socket.abort();
    }

    /** 받은 메시지: 글자("synced", "role:EDITOR" …) 또는 바이너리(첫 바이트가 종류) */
    record Message(String text, byte[] binary) {}

    /** 창 하나 = WebSocket 연결 하나 */
    class Client implements WebSocket.Listener {
        final LinkedBlockingQueue<Message> inbox = new LinkedBlockingQueue<>();
        final CompletableFuture<Integer> closed = new CompletableFuture<>();
        final ByteArrayOutputStream partial = new ByteArrayOutputStream();
        final StringBuilder partialText = new StringBuilder();
        WebSocket socket;

        @Override
        public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
            partialText.append(data);
            if (last) {
                inbox.add(new Message(partialText.toString(), null));
                partialText.setLength(0);
            }
            ws.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onBinary(WebSocket ws, ByteBuffer data, boolean last) {
            byte[] chunk = new byte[data.remaining()];
            data.get(chunk);
            partial.writeBytes(chunk);
            if (last) {
                inbox.add(new Message(null, partial.toByteArray()));
                partial.reset();
            }
            ws.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket ws, int statusCode, String reason) {
            closed.complete(statusCode);
            return null;
        }

        /** 다음 바이너리 메시지 (글자 메시지는 건너뜀). 시간 안에 없으면 null */
        byte[] nextBinary(long millis) throws InterruptedException {
            long until = System.currentTimeMillis() + millis;
            while (true) {
                long left = until - System.currentTimeMillis();
                if (left <= 0) return null;
                Message m = inbox.poll(left, TimeUnit.MILLISECONDS);
                if (m == null) return null;
                if (m.binary() != null) return m.binary();
            }
        }

        /** "synced"(저장된 내용을 다 받음)까지 기다리고, 그 전에 받은 바이너리를 돌려준다 */
        List<byte[]> awaitSynced() throws InterruptedException {
            List<byte[]> stored = new ArrayList<>();
            while (true) {
                Message m = inbox.poll(5, TimeUnit.SECONDS);
                assertNotNull(m, "synced를 받지 못했습니다");
                if ("synced".equals(m.text())) return stored;
                if (m.binary() != null) stored.add(m.binary());
            }
        }

        void sendUpdate(byte[] payload) {
            byte[] msg = new byte[payload.length + 1];
            msg[0] = UPDATE;
            System.arraycopy(payload, 0, msg, 1, payload.length);
            socket.sendBinary(ByteBuffer.wrap(msg), true).join();
        }
    }

    Client connect(TestBrowser browser, String room) throws Exception {
        Client c = new Client();
        c.socket = browser.openSocket(room, c).get(5, TimeUnit.SECONDS);
        opened.add(c);
        return c;
    }

    Client connectSynced(TestBrowser browser, String room) throws Exception {
        Client c = connect(browser, room);
        c.awaitSynced();
        return c;
    }

    static byte typeOf(byte[] msg) {
        return msg[0];
    }

    static byte[] payloadOf(byte[] msg) {
        return Arrays.copyOfRange(msg, 1, msg.length);
    }

    @Test
    void 로그인하지_않은_같은_브라우저의_창은_OWN_UPDATE_다른_브라우저는_UPDATE() throws Exception {
        TestBrowser mine = new TestBrowser(port);
        String room = mine.createDoc("DOC");
        mine.visit(room); // 브라우저 구분 쿠키 받기
        TestBrowser other = new TestBrowser(port);
        other.visit(room);

        Client window1 = connectSynced(mine, room);
        Client window2 = connectSynced(mine, room);
        Client stranger = connectSynced(other, room);

        byte[] edit = {1, 2, 3, 4};
        window1.sendUpdate(edit);

        byte[] toMine = window2.nextBinary(3000);
        assertNotNull(toMine);
        assertEquals(OWN_UPDATE, typeOf(toMine));
        assertArrayEquals(edit, payloadOf(toMine));

        byte[] toOther = stranger.nextBinary(3000);
        assertNotNull(toOther);
        assertEquals(UPDATE, typeOf(toOther));
        assertArrayEquals(edit, payloadOf(toOther));

        // 보낸 창에는 되돌아오지 않는다
        assertNull(window1.nextBinary(300));
    }

    @Test
    void 같은_회원이면_다른_브라우저에서도_OWN_UPDATE() throws Exception {
        TestBrowser pc = new TestBrowser(port);
        String name = pc.signup();
        String room = pc.createDoc("SHEET");
        TestBrowser phone = new TestBrowser(port);
        phone.post("/api/auth/login", "{\"username\":\"" + name + "\",\"password\":\"password123\"}");

        Client a = connectSynced(pc, room);
        Client b = connectSynced(phone, room);
        a.sendUpdate(new byte[]{9, 9});

        byte[] got = b.nextBinary(3000);
        assertNotNull(got);
        assertEquals(OWN_UPDATE, typeOf(got));
    }

    @Test
    void 편집은_저장되어_나중에_들어온_창도_받는다() throws Exception {
        TestBrowser writer = new TestBrowser(port);
        String room = writer.createDoc("DOC");
        Client w = connectSynced(writer, room);
        w.sendUpdate(new byte[]{7, 7, 7});
        w.sendUpdate(new byte[]{8});
        Thread.sleep(200);

        List<byte[]> stored = connect(new TestBrowser(port), room).awaitSynced();
        assertEquals(2, stored.size());
        assertArrayEquals(new byte[]{7, 7, 7}, payloadOf(stored.get(0)));
        assertArrayEquals(new byte[]{8}, payloadOf(stored.get(1)));
    }

    @Test
    void 보기_전용의_편집은_버린다() throws Exception {
        TestBrowser owner = new TestBrowser(port);
        owner.signup();
        String room = owner.createDoc("DOC");
        owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"VIEW\"}");

        Client ownerWindow = connectSynced(owner, room);
        TestBrowser viewerBrowser = new TestBrowser(port);
        Client viewer = connect(viewerBrowser, room);
        assertEquals("role:VIEWER", viewer.inbox.poll(5, TimeUnit.SECONDS).text());
        viewer.awaitSynced();

        viewer.sendUpdate(new byte[]{6, 6});
        assertNull(ownerWindow.nextBinary(500));
        assertEquals(0, connect(new TestBrowser(port), room).awaitSynced().size()); // 저장도 안 됨
    }

    @Test
    void 없는_문서나_권한이_없는_문서는_연결을_끊는다() throws Exception {
        TestBrowser b = new TestBrowser(port);
        Client none = connect(b, "nosuchdoc123");
        assertEquals(4404, none.closed.get(5, TimeUnit.SECONDS));

        TestBrowser owner = new TestBrowser(port);
        owner.signup();
        String room = owner.createDoc("DOC");
        owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}");
        Client stranger = connect(new TestBrowser(port), room);
        assertEquals(4403, stranger.closed.get(5, TimeUnit.SECONDS));
    }

    @Test
    void 편집_기록은_사람마다_묶어_남고_보는_사람의_것은_나로_표시된다() throws Exception {
        TestBrowser alice = new TestBrowser(port);
        alice.signup();
        String room = alice.createDoc("DOC"); // 기본 링크 권한: 누구나 편집
        alice.visit(room);
        TestBrowser guest = new TestBrowser(port);
        guest.visit(room);

        Client a = connectSynced(alice, room);
        Client g = connectSynced(guest, room);
        for (int i = 0; i < 3; i++) a.sendUpdate(new byte[]{1, (byte) i});
        g.sendUpdate(new byte[]{2});
        // 모든 편집이 중계될 때까지: alice의 3번은 손님에게, 손님의 1번은 alice에게 도착
        for (int i = 0; i < 3; i++) assertNotNull(g.nextBinary(3000));
        assertNotNull(a.nextBinary(3000));

        String forAlice = alice.get("/api/docs/" + room + "/history").body();
        // 두 사람, 각 한 줄. alice는 회원 별명, 손님은 "손님 xxxx", 편집 수
        assertEquals(2, count(forAlice, "\"startedAt\""), forAlice);
        assertTrue(forAlice.contains("\"edits\":3"), forAlice);
        assertTrue(forAlice.contains("\"name\":\"손님 "), forAlice);
        assertEquals(1, count(forAlice, "\"me\":true"), forAlice);
        // 손님에게는 손님 줄이 "나"
        String forGuest = guest.get("/api/docs/" + room + "/history").body();
        assertTrue(forGuest.matches("(?s).*\"name\":\"손님 [0-9a-f]{4}\",\"member\":false,\"me\":true.*"), forGuest);

        // 문서를 열 수 없는 사람은 볼 수 없다
        alice.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}");
        assertEquals(403, new TestBrowser(port).get("/api/docs/" + room + "/history").status());
    }

    @Test
    void 비밀번호를_바꾸면_다른_로그인에서_연_문서_창은_끊기고_이_창은_남는다() throws Exception {
        TestBrowser here = new TestBrowser(port);
        String name = here.signup();
        String room = here.createDoc("DOC");
        TestBrowser elsewhere = new TestBrowser(port);
        elsewhere.post("/api/auth/login", "{\"username\":\"" + name + "\",\"password\":\"password123\"}");

        Client mine = connectSynced(here, room);
        Client theirs = connectSynced(elsewhere, room);
        assertEquals(204, here.put("/api/auth/password",
                "{\"current\":\"password123\",\"next\":\"newpass456\"}").status());

        assertEquals(1012, theirs.closed.get(5, TimeUnit.SECONDS)); // 다시 접속하라는 종료
        Thread.sleep(300);
        assertTrue(!mine.closed.isDone(), "이 창은 끊기면 안 됩니다");
    }

    @Test
    void 탈퇴하면_다른_사람_문서에_열어_둔_창이_끊기고_다시_접속하면_권한이_없다() throws Exception {
        TestBrowser bob = new TestBrowser(port);
        bob.signup();
        String room = bob.createDoc("DOC");
        bob.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}");
        TestBrowser alice = new TestBrowser(port);
        String aliceName = alice.signup();
        bob.put("/api/docs/" + room + "/sharing/members", "{\"username\":\"" + aliceName + "\",\"role\":\"EDITOR\"}");

        Client aliceWindow = connectSynced(alice, room);
        assertEquals(204, alice.send("DELETE", "/api/auth/me", "{\"password\":\"password123\"}").status());
        assertEquals(1012, aliceWindow.closed.get(5, TimeUnit.SECONDS));

        // 같은 브라우저로 다시 접속하면 (로그아웃 상태) 권한 없음
        assertEquals(4403, connect(alice, room).closed.get(5, TimeUnit.SECONDS));
    }

    static int count(String s, String part) {
        int n = 0;
        for (int i = s.indexOf(part); i >= 0; i = s.indexOf(part, i + 1)) n++;
        return n;
    }
}

package io.github.jihu1130.livedoc.api;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.util.Base64;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 문서 권한: 누가 문서를 열고, 고치고, 공유 설정을 바꿀 수 있는지.
 * 실제 서버를 띄우고(메모리 DB) 여러 '브라우저'로 API를 불러 확인한다.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class DocAccessApiTest {

    @LocalServerPort
    int port;

    TestBrowser browser() {
        return new TestBrowser(port);
    }

    /** 1×1 PNG */
    static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    @Test
    void 손님이_만든_문서는_누구나_편집하고_처음_가져간_회원이_소유자가_된다() {
        TestBrowser guest = browser();
        String room = guest.createDoc("DOC");
        assertEquals("EDITOR", guest.roleIn(room));
        assertEquals("true", guest.get("/api/docs/" + room + "/access").field("ownerless"));

        TestBrowser alice = browser();
        alice.signup();
        TestBrowser bob = browser();
        bob.signup();
        assertEquals("EDITOR", alice.roleIn(room));

        // 로그인하지 않으면 가져올 수 없다
        assertEquals(401, guest.post("/api/docs/" + room + "/claim", null).status());
        assertEquals(204, alice.post("/api/docs/" + room + "/claim", null).status());
        assertEquals("OWNER", alice.roleIn(room));
        // 이미 소유자가 있으면 다른 사람은 못 가져간다
        assertEquals(409, bob.post("/api/docs/" + room + "/claim", null).status());
        // 가져가도 링크 권한(누구나 편집)은 그대로
        assertEquals("EDITOR", bob.roleIn(room));
        assertEquals("EDITOR", guest.roleIn(room));
    }

    @Test
    void 링크_권한에_따라_다른_사람의_권한이_정해진다() {
        TestBrowser owner = browser();
        owner.signup();
        String room = owner.createDoc("SHEET");
        assertEquals("OWNER", owner.roleIn(room));
        assertEquals("SHEET", owner.get("/api/docs/" + room + "/access").field("type"));

        TestBrowser stranger = browser();
        stranger.signup();
        TestBrowser guest = browser();
        assertEquals("EDITOR", stranger.roleIn(room)); // 기본: 링크가 있으면 누구나 편집

        assertEquals(204, owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"VIEW\"}").status());
        assertEquals("VIEWER", stranger.roleIn(room));
        assertEquals("VIEWER", guest.roleIn(room));

        assertEquals(204, owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}").status());
        assertNull(stranger.roleIn(room));
        assertNull(guest.roleIn(room));
        assertEquals("OWNER", owner.roleIn(room));
    }

    @Test
    void 등록한_회원은_링크_권한보다_강한_권한을_받는다() {
        TestBrowser owner = browser();
        owner.signup();
        String room = owner.createDoc("DOC");
        owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}");

        TestBrowser member = browser();
        String memberName = member.signup();
        assertNull(member.roleIn(room));

        assertEquals(200, owner.put("/api/docs/" + room + "/sharing/members",
                "{\"username\":\"" + memberName + "\",\"role\":\"VIEWER\"}").status());
        assertEquals("VIEWER", member.roleIn(room));
        owner.put("/api/docs/" + room + "/sharing/members", "{\"username\":\"" + memberName + "\",\"role\":\"EDITOR\"}");
        assertEquals("EDITOR", member.roleIn(room));

        // 링크가 '누구나 편집'이면 보기 전용으로 등록해도 편집할 수 있다 (더 강한 쪽)
        owner.put("/api/docs/" + room + "/sharing/members", "{\"username\":\"" + memberName + "\",\"role\":\"VIEWER\"}");
        owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"EDIT\"}");
        assertEquals("EDITOR", member.roleIn(room));

        assertEquals(204, owner.delete("/api/docs/" + room + "/sharing/members/" + memberName).status());
        owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}");
        assertNull(member.roleIn(room));

        // 없는 아이디는 등록할 수 없다
        assertEquals(400, owner.put("/api/docs/" + room + "/sharing/members",
                "{\"username\":\"nobody999\",\"role\":\"EDITOR\"}").status());
    }

    @Test
    void 공유_설정은_소유자만_바꿀_수_있다() {
        TestBrowser owner = browser();
        owner.signup();
        String room = owner.createDoc("DOC");
        TestBrowser editor = browser();
        editor.signup();
        TestBrowser guest = browser();

        assertEquals(403, editor.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}").status());
        assertEquals(401, guest.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}").status());
        assertEquals(403, editor.get("/api/docs/" + room + "/sharing").status());
        assertEquals(403, editor.delete("/api/docs/" + room).status());
        assertEquals("EDITOR", editor.roleIn(room)); // 바뀌지 않음
    }

    @Test
    void 소유권을_넘기면_이전_소유자는_편집자로_남는다() {
        TestBrowser alice = browser();
        alice.signup();
        String room = alice.createDoc("DRAW");
        TestBrowser bob = browser();
        String bobName = bob.signup();
        alice.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}");

        assertEquals(200, alice.put("/api/docs/" + room + "/owner", "{\"username\":\"" + bobName + "\"}").status());
        assertEquals("OWNER", bob.roleIn(room));
        assertEquals("EDITOR", alice.roleIn(room));
        // 이제 alice는 공유 설정을 못 바꾼다
        assertEquals(403, alice.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"EDIT\"}").status());
    }

    @Test
    void 소유자가_지운_문서는_없는_문서가_된다() {
        TestBrowser owner = browser();
        owner.signup();
        String room = owner.createDoc("DOC");
        assertEquals("true", owner.get("/api/docs/" + room + "/exists").field("exists"));
        assertEquals(204, owner.delete("/api/docs/" + room).status());
        assertEquals("false", owner.get("/api/docs/" + room + "/exists").field("exists"));
        assertNull(owner.roleIn(room));
    }

    @Test
    void 내_문서함은_제목과_본문으로_찾고_본문에서_찾으면_앞뒤_글자를_보여준다() {
        TestBrowser owner = browser();
        owner.signup();
        String meeting = owner.createDoc("DOC");
        owner.put("/api/docs/" + meeting + "/title", "{\"title\":\"주간 회의\"}");
        owner.put("/api/docs/" + meeting + "/text",
                "{\"text\":\"첫째 줄\\n\\n  참석자: 김철수, 이영희.  다음 회의에서 예산안을 확정한다.\"}");
        String plan = owner.createDoc("SHEET");
        owner.put("/api/docs/" + plan + "/title", "{\"title\":\"예산 계획\"}");

        // 본문에서 찾음 → 앞뒤 글자 (공백 정리)
        String byBody = owner.get("/api/me/docs?q=" + enc("이영희")).body();
        assertTrue(byBody.contains(meeting) && !byBody.contains(plan), byBody);
        assertTrue(byBody.contains("\"snippet\":\"첫째 줄 참석자: 김철수, 이영희. 다음 회의에서 예산안을 확정한다.\""), byBody);
        // 제목에서 찾으면 snippet 없음, 제목·본문 모두 찾음
        String both = owner.get("/api/me/docs?q=" + enc("예산")).body();
        assertTrue(both.contains(meeting) && both.contains(plan), both);
        assertTrue(both.contains("\"snippet\":null"), both);

        // 보기 권한으로는 본문을 바꿀 수 없다 (무시)
        owner.put("/api/docs/" + meeting + "/sharing/link", "{\"linkAccess\":\"VIEW\"}");
        TestBrowser viewer = browser();
        viewer.put("/api/docs/" + meeting + "/text", "{\"text\":\"가짜 내용\"}");
        assertFalse(owner.get("/api/me/docs?q=" + enc("가짜")).body().contains(meeting));
        // %나 _는 그대로의 글자로 찾지 않고 무시 (모든 문서가 걸리지 않게)
        assertTrue(owner.get("/api/me/docs?q=" + enc("이영희%")).body().contains(meeting));
    }

    static String enc(String s) {
        return java.net.URLEncoder.encode(s, java.nio.charset.StandardCharsets.UTF_8);
    }

    @org.springframework.beans.factory.annotation.Autowired
    io.github.jihu1130.livedoc.doc.service.DocLibraryService library;

    @Test
    void 지운_문서는_휴지통에서_되살리거나_영구_삭제한다() {
        TestBrowser owner = browser();
        owner.signup();
        String room = owner.createDoc("DOC");
        owner.put("/api/docs/" + room + "/title", "{\"title\":\"휴지통 시험\"}");
        String image = owner.sendBytes("/api/docs/" + room + "/images", "image/png", PNG).field("url");
        TestBrowser editor = browser(); // 링크로 들어온 편집자 (기본 링크 권한: 편집)
        editor.signup();
        assertEquals("EDITOR", editor.roleIn(room));

        // 휴지통으로: 아무도 열 수 없고, 이미지도 안 보이며, 문서함 대신 휴지통에 보인다
        assertEquals(204, owner.delete("/api/docs/" + room).status());
        assertNull(editor.roleIn(room));
        assertEquals("true", owner.get("/api/docs/" + room + "/access").field("trashed"));
        assertEquals(403, owner.get(image).status());
        assertFalse(owner.get("/api/me/docs").body().contains(room));
        assertTrue(owner.get("/api/me/trash").body().contains(room));
        assertFalse(editor.get("/api/me/trash").body().contains(room)); // 남의 휴지통엔 없음
        assertEquals(404, owner.delete("/api/docs/" + room).status()); // 이미 휴지통
        assertEquals(404, owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}").status());

        // 되살리기는 소유자만, 되살리면 예전처럼 열린다
        assertEquals(403, editor.post("/api/docs/" + room + "/restore", "{}").status());
        assertEquals(204, owner.post("/api/docs/" + room + "/restore", "{}").status());
        assertEquals("EDITOR", editor.roleIn(room));
        assertEquals(200, owner.get(image).status());
        assertTrue(owner.get("/api/me/docs").body().contains("휴지통 시험"));
        assertEquals(409, owner.post("/api/docs/" + room + "/restore", "{}").status()); // 휴지통이 아님

        // 영구 삭제는 휴지통에 있을 때만
        assertEquals(409, owner.delete("/api/docs/" + room + "/permanent").status());
        owner.delete("/api/docs/" + room);
        assertEquals(403, editor.delete("/api/docs/" + room + "/permanent").status());
        assertEquals(204, owner.delete("/api/docs/" + room + "/permanent").status());
        assertFalse(owner.get("/api/me/trash").body().contains(room));
        assertEquals(404, owner.post("/api/docs/" + room + "/restore", "{}").status());
        assertEquals("false", owner.get("/api/docs/" + room + "/access").field("trashed"));
    }

    @Test
    void 휴지통_기간이_지난_문서는_영구_삭제된다() {
        TestBrowser owner = browser();
        owner.signup();
        String old = owner.createDoc("DRAW");
        String fresh = owner.createDoc("DRAW");
        String kept = owner.createDoc("DRAW"); // 휴지통이 아닌 문서
        owner.delete("/api/docs/" + old);
        owner.delete("/api/docs/" + fresh);

        // 30일 기준이면 방금 지운 문서는 남는다
        library.purgeExpired(java.time.Duration.ofDays(30));
        assertTrue(owner.get("/api/me/trash").body().contains(old));

        // 기간을 0으로 하면 휴지통의 문서만 영구 삭제
        library.purgeExpired(java.time.Duration.ZERO);
        String trash = owner.get("/api/me/trash").body();
        assertFalse(trash.contains(old) || trash.contains(fresh), trash);
        assertEquals(404, owner.post("/api/docs/" + old + "/restore", "{}").status());
        assertEquals("OWNER", owner.roleIn(kept));
    }

    @Test
    void 이미지는_편집_권한이_있어야_올리고_문서를_열_수_있어야_본다() {
        TestBrowser owner = browser();
        owner.signup();
        String room = owner.createDoc("DOC");
        owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"VIEW\"}");

        TestBrowser.Response up = owner.sendBytes("/api/docs/" + room + "/images", "image/png", PNG);
        assertEquals(201, up.status());
        String url = up.field("url");

        TestBrowser viewer = browser();
        assertEquals(403, viewer.sendBytes("/api/docs/" + room + "/images", "image/png", PNG).status());
        assertEquals(200, viewer.get(url).status()); // 볼 수는 있다
        // 이미지가 아닌 파일은 거절
        assertEquals(400, owner.sendBytes("/api/docs/" + room + "/images", "text/html", "<b>x</b>".getBytes()).status());

        owner.put("/api/docs/" + room + "/sharing/link", "{\"linkAccess\":\"NONE\"}");
        assertEquals(403, viewer.get(url).status());
    }

    @Test
    void 다른_문서의_이미지는_볼_수_있을_때만_복사되고_복사본은_이_문서_권한을_따른다() {
        TestBrowser alice = browser();
        alice.signup();
        String roomA = alice.createDoc("DRAW");
        alice.put("/api/docs/" + roomA + "/sharing/link", "{\"linkAccess\":\"NONE\"}");
        String original = alice.sendBytes("/api/docs/" + roomA + "/images", "image/png", PNG).field("url");

        TestBrowser bob = browser();
        bob.signup();
        String roomB = bob.createDoc("DRAW");
        bob.put("/api/docs/" + roomB + "/sharing/link", "{\"linkAccess\":\"VIEW\"}");
        String body = "{\"url\":\"" + original + "\"}";

        // 볼 수 없는 이미지는 복사로도 꺼내 갈 수 없다
        assertEquals(403, bob.post("/api/docs/" + roomB + "/images/copy", body).status());

        // A를 볼 수 있게 되면 복사된다 (새 주소)
        alice.put("/api/docs/" + roomA + "/sharing/link", "{\"linkAccess\":\"VIEW\"}");
        TestBrowser.Response copied = bob.post("/api/docs/" + roomB + "/images/copy", body);
        assertEquals(200, copied.status());
        String copy = copied.field("url");
        assertTrue(copy.matches("/api/images/[0-9a-f]{32}") && !copy.equals(original), copy);

        // A를 다시 닫아도 복사본은 B 문서 권한을 따른다: B를 열 수 있는 사람은 보인다
        alice.put("/api/docs/" + roomA + "/sharing/link", "{\"linkAccess\":\"NONE\"}");
        TestBrowser carol = browser();
        assertEquals(403, carol.get(original).status());
        assertEquals(200, carol.get(copy).status());

        // 이미 이 문서의 이미지면 같은 주소, 보기 권한으로는 복사 불가, 이상한 주소는 거절
        assertEquals(copy, bob.post("/api/docs/" + roomB + "/images/copy", "{\"url\":\"" + copy + "\"}").field("url"));
        assertEquals(403, carol.post("/api/docs/" + roomB + "/images/copy", "{\"url\":\"" + copy + "\"}").status());
        assertEquals(400, bob.post("/api/docs/" + roomB + "/images/copy", "{\"url\":\"https://evil.example/x.png\"}").status());
    }

    @Test
    void 가입_규칙과_로그인() {
        TestBrowser b = browser();
        assertEquals(400, b.post("/api/auth/signup", "{\"username\":\"ab\",\"password\":\"password123\"}").status());
        assertEquals(400, b.post("/api/auth/signup", "{\"username\":\"validname\",\"password\":\"short\"}").status());
        String name = b.signup();
        // 같은 아이디로 다시 가입, 틀린 비밀번호로 로그인 → 4xx
        assertClientError(b.post("/api/auth/signup", "{\"username\":\"" + name + "\",\"password\":\"password123\"}").status());

        TestBrowser other = browser();
        assertClientError(other.post("/api/auth/login", "{\"username\":\"" + name + "\",\"password\":\"wrongpass1\"}").status());
        assertEquals(200, other.post("/api/auth/login", "{\"username\":\"" + name + "\",\"password\":\"password123\"}").status());
        assertEquals(name, other.get("/api/auth/me").field("username"));
    }

    static void assertClientError(int status) {
        assertTrue(status >= 400 && status < 500, "4xx가 아니라 " + status);
    }
}

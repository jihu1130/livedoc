package io.github.jihu1130.livedoc.api;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 계정 보안: 로그인 시도 제한, 비밀번호 바꾸기, 탈퇴.
 * 실제 서버에 여러 '브라우저'로 접속해 확인한다.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class AccountApiTest {

    static final String PASSWORD = "password123"; // TestBrowser.signup()의 비밀번호

    @LocalServerPort
    int port;

    TestBrowser browser() {
        return new TestBrowser(port);
    }

    static String login(String username, String password) {
        return "{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}";
    }

    String usernameOf(TestBrowser b) {
        return b.get("/api/auth/me").body();
    }

    @Test
    void 비밀번호를_5번_틀리면_맞는_비밀번호도_잠시_막힌다() {
        TestBrowser owner = browser();
        String name = owner.signup();
        TestBrowser attacker = browser();
        for (int i = 0; i < 5; i++) {
            assertEquals(400, attacker.post("/api/auth/login", login(name, "wrong-pass-" + i)).status());
        }
        // 이제 맞는 비밀번호여도 429 (얼마나 기다려야 하는지 안내)
        TestBrowser.Response blocked = attacker.post("/api/auth/login", login(name, PASSWORD));
        assertEquals(429, blocked.status());
        assertTrue(blocked.field("error").contains("분 뒤"), blocked.body());

        // 다른 아이디는 막히지 않는다
        TestBrowser other = browser();
        String otherName = other.signup();
        assertEquals(200, browser().post("/api/auth/login", login(otherName, PASSWORD)).status());

        // 없는 아이디도 똑같이 센다 (아이디가 있는지 알려주지 않음)
        for (int i = 0; i < 5; i++) attacker.post("/api/auth/login", login("nobody" + otherName, "wrong-pass"));
        assertEquals(429, attacker.post("/api/auth/login", login("nobody" + otherName, "wrong-pass")).status());
    }

    @Test
    void 대소문자만_다른_아이디로는_가입할_수_없다() {
        String name = browser().signup(); // 소문자 u + 16진수
        TestBrowser.Response res = browser().post("/api/auth/signup",
                "{\"username\":\"" + name.toUpperCase() + "\",\"password\":\"" + PASSWORD + "\"}");
        assertEquals(400, res.status());
        assertTrue(res.field("error").contains("이미 사용 중"), res.body());
    }

    @Test
    void 문서는_한_IP에서_정해진_수까지만_만들_수_있다() {
        io.github.jihu1130.livedoc.doc.service.DocCreateLimit limit =
                new io.github.jihu1130.livedoc.doc.service.DocCreateLimit(3);
        for (int i = 0; i < 3; i++) limit.acquire("10.0.0.1");
        io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException e = org.junit.jupiter.api.Assertions.assertThrows(
                io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException.class, () -> limit.acquire("10.0.0.1"));
        assertEquals(429, e.getStatus());
        limit.acquire("10.0.0.2"); // 다른 IP는 따로 센다
    }

    @Test
    void 비밀번호를_바꾸면_다른_로그인은_끝나고_이_창은_그대로다() {
        TestBrowser here = browser();
        String name = here.signup();
        TestBrowser elsewhere = browser(); // 다른 PC
        assertEquals(200, elsewhere.post("/api/auth/login", login(name, PASSWORD)).status());
        assertTrue(usernameOf(elsewhere).contains(name));

        // 지금 비밀번호가 틀리거나 새 비밀번호가 규칙에 안 맞으면 거절
        assertEquals(400, here.put("/api/auth/password", "{\"current\":\"wrongpass1\",\"next\":\"newpass456\"}").status());
        assertEquals(400, here.put("/api/auth/password", "{\"current\":\"" + PASSWORD + "\",\"next\":\"short\"}").status());
        assertEquals(400, here.put("/api/auth/password", "{\"current\":\"" + PASSWORD + "\",\"next\":\"" + PASSWORD + "\"}").status());
        // 로그인 안 하면 401
        assertEquals(401, browser().put("/api/auth/password", "{\"current\":\"a\",\"next\":\"b\"}").status());

        assertEquals(204, here.put("/api/auth/password", "{\"current\":\"" + PASSWORD + "\",\"next\":\"newpass456\"}").status());
        assertTrue(usernameOf(here).contains(name)); // 이 창은 로그인 유지
        assertTrue(usernameOf(elsewhere).contains("\"user\":null"), usernameOf(elsewhere)); // 다른 곳은 로그아웃
        assertEquals(400, browser().post("/api/auth/login", login(name, PASSWORD)).status());
        assertEquals(200, browser().post("/api/auth/login", login(name, "newpass456")).status());
    }

    @Test
    void 탈퇴하면_내_문서는_휴지통으로_가고_공유_등록과_로그인이_사라진다() {
        TestBrowser alice = browser();
        String aliceName = alice.signup();
        String mine = alice.createDoc("DOC");
        alice.put("/api/docs/" + mine + "/sharing/link", "{\"linkAccess\":\"NONE\"}");

        TestBrowser bob = browser();
        bob.signup();
        String bobs = bob.createDoc("DOC");
        bob.put("/api/docs/" + bobs + "/sharing/link", "{\"linkAccess\":\"NONE\"}");
        bob.put("/api/docs/" + bobs + "/sharing/members", "{\"username\":\"" + aliceName + "\",\"role\":\"EDITOR\"}");
        assertEquals("EDITOR", alice.roleIn(bobs));

        TestBrowser aliceElsewhere = browser();
        aliceElsewhere.post("/api/auth/login", login(aliceName, PASSWORD));

        // 비밀번호가 틀리면 거절
        assertEquals(400, alice.send("DELETE", "/api/auth/me", "{\"password\":\"wrongpass1\"}").status());
        assertEquals("OWNER", alice.roleIn(mine));

        assertEquals(204, alice.send("DELETE", "/api/auth/me", "{\"password\":\"" + PASSWORD + "\"}").status());
        assertTrue(usernameOf(alice).contains("\"user\":null"));
        assertTrue(usernameOf(aliceElsewhere).contains("\"user\":null"));
        assertEquals(400, browser().post("/api/auth/login", login(aliceName, PASSWORD)).status());

        // alice가 만든 문서는 휴지통 (아무도 못 엶), bob의 공유 설정에서 alice가 빠짐
        assertEquals("true", bob.get("/api/docs/" + mine + "/access").field("trashed"));
        assertNull(bob.roleIn(mine));
        assertTrue(!bob.get("/api/docs/" + bobs + "/sharing").body().contains(aliceName));

        // 같은 아이디로 다시 가입해도 예전 문서와 이어지지 않는다
        TestBrowser again = browser();
        assertEquals(201, again.post("/api/auth/signup", "{\"username\":\"" + aliceName + "\",\"password\":\"" + PASSWORD + "\"}").status());
        assertTrue(!again.get("/api/me/trash").body().contains(mine));
        assertNull(again.roleIn(bobs));
    }
}

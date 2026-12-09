package io.github.jihu1130.livedoc.ui;

import com.microsoft.playwright.Browser;
import com.microsoft.playwright.BrowserContext;
import com.microsoft.playwright.BrowserType;
import com.microsoft.playwright.Locator;
import com.microsoft.playwright.Page;
import com.microsoft.playwright.Playwright;
import com.microsoft.playwright.PlaywrightException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.microsoft.playwright.assertions.PlaywrightAssertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

/**
 * 화면 테스트: 실제 브라우저로 페이지를 열고 사람처럼 누르고 입력해서 확인한다.
 * 컴퓨터에 설치된 Edge나 Chrome을 화면 없이(headless) 띄운다. 둘 다 없으면 이 테스트는 건너뛴다.
 * 페이지가 Yjs·Quill을 인터넷(esm.sh)에서 불러오므로 인터넷 연결이 필요하다.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class UiTest {

    static Playwright playwright;
    static Browser browser;

    @LocalServerPort
    int port;

    final List<BrowserContext> contexts = new ArrayList<>();

    @BeforeAll
    static void launch() {
        playwright = Playwright.create();
        for (String channel : List.of("msedge", "chrome")) {
            try {
                browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setChannel(channel).setHeadless(true));
                return;
            } catch (PlaywrightException e) {
                // 다음 브라우저로
            }
        }
        Assumptions.abort("Edge나 Chrome이 설치되어 있지 않아 화면 테스트를 건너뜁니다.");
    }

    @AfterAll
    static void close() {
        if (browser != null) browser.close();
        if (playwright != null) playwright.close();
    }

    @AfterEach
    void closeContexts() {
        contexts.forEach(BrowserContext::close);
    }

    /** 새 브라우저 창 (쿠키가 따로인 다른 사람) */
    Page newPage() {
        BrowserContext ctx = browser.newContext(new Browser.NewContextOptions().setViewportSize(1280, 900));
        // 사용법 창이 저절로 뜨지 않게 (처음 여는 사람에게만 뜬다)
        ctx.addInitScript("for (const t of ['sheet', 'doc', 'draw']) localStorage.setItem(`livedoc.${t}GuideSeen`, '1')");
        ctx.setDefaultTimeout(15_000);
        contexts.add(ctx);
        return ctx.newPage();
    }

    /** API로 새 문서를 만들고 코드를 돌려준다 */
    String createDoc(String type) throws Exception {
        HttpResponse<String> res = HttpClient.newHttpClient().send(
                HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/docs"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{\"type\":\"" + type + "\"}")).build(),
                HttpResponse.BodyHandlers.ofString());
        Matcher m = Pattern.compile("\"roomId\"\\s*:\\s*\"([^\"]+)\"").matcher(res.body());
        if (!m.find()) throw new IllegalStateException(res.body());
        return m.group(1);
    }

    /** 문서를 열고 서버와 연결될 때까지 기다린다 */
    Page open(String room) {
        Page page = newPage();
        // 글꼴 등 인터넷 자원이 늦게 와도 기다리지 않고, 서버 연결만 기다린다
        page.navigate("http://localhost:" + port + "/doc/" + room,
                new Page.NavigateOptions().setWaitUntil(com.microsoft.playwright.options.WaitUntilState.DOMCONTENTLOADED).setTimeout(60_000));
        assertThat(page.locator("#status")).containsText("연결됨", new com.microsoft.playwright.assertions.LocatorAssertions.ContainsTextOptions().setTimeout(60_000));
        return page;
    }

    // ---------- 스프레드시트 ----------
    Locator cell(Page page, int r, int c) {
        return page.locator("#grid td[data-r='" + r + "'][data-c='" + c + "']");
    }

    void type(Page page, int r, int c, String text) {
        cell(page, r, c).click();
        page.keyboard().type(text);
        page.keyboard().press("Enter");
    }

    void menu(Page page, String buttonId, String item) {
        page.locator("#" + buttonId).click();
        page.locator("#sheet-menu button", new Page.LocatorOptions().setHasText(item)).click();
    }

    @Test
    void 스프레드시트_수식_정렬_필터_조건부서식_차트() throws Exception {
        Page page = open(createDoc("SHEET"));
        type(page, 0, 0, "항목");
        type(page, 0, 1, "금액");
        type(page, 1, 0, "커피");
        type(page, 1, 1, "4500");
        type(page, 2, 0, "택시");
        type(page, 2, 1, "12000");
        type(page, 3, 0, "점심");
        type(page, 3, 1, "9000");
        type(page, 0, 3, "=SUM(B2:B4)");
        assertThat(cell(page, 0, 3)).hasText("25500");

        // 금액 큰 순서로: 제목 줄은 그대로
        cell(page, 1, 1).click();
        menu(page, "data-menu", "내림차순");
        assertThat(cell(page, 0, 0)).hasText("항목");
        assertThat(cell(page, 1, 0)).hasText("택시");
        assertThat(cell(page, 3, 0)).hasText("커피");

        // 조건부 서식: 9000 이상이면 색
        cell(page, 1, 1).click();
        cell(page, 3, 1).click(new Locator.ClickOptions().setModifiers(List.of(com.microsoft.playwright.options.KeyboardModifier.SHIFT)));
        page.locator("#cond").click();
        page.locator("#sheet-dialog select").selectOption("gte");
        page.locator("#sheet-dialog input").first().fill("9000");
        page.locator("#sheet-dialog button", new Page.LocatorOptions().setHasText("규칙 추가")).click();
        page.keyboard().press("Escape");
        assertNotEquals("", cell(page, 1, 1).evaluate("td => td.style.background"));
        assertNotEquals("", cell(page, 2, 1).evaluate("td => td.style.background"));
        assertEquals("", cell(page, 3, 1).evaluate("td => td.style.background"));

        // 필터: 택시 숨기기
        cell(page, 0, 0).click();
        menu(page, "data-menu", "필터 켜기");
        page.locator(".filter-btn[data-c='0']").click();
        page.locator("#sheet-dialog label", new Page.LocatorOptions().setHasText("택시")).locator("input").uncheck();
        page.locator("#sheet-dialog button", new Page.LocatorOptions().setHasText("확인")).click();
        assertThat(page.locator("#grid tbody tr").nth(1)).isHidden();
        assertThat(page.locator("#grid tbody tr").nth(2)).isVisible();
        menu(page, "data-menu", "필터 끄기");
        assertThat(page.locator("#grid tbody tr").nth(1)).isVisible();

        // 차트: 막대 3개
        cell(page, 0, 0).click();
        page.locator("#chart").click();
        assertThat(page.locator(".sheet-chart")).isVisible();
        assertThat(page.locator(".sheet-chart .chart-body rect title")).hasCount(3);
    }

    @Test
    void 시트를_추가하고_다른_시트를_참조한다() throws Exception {
        Page page = open(createDoc("SHEET"));
        type(page, 0, 0, "7");
        page.locator("#add-sheet").click();
        assertThat(page.locator(".sheet-tab")).hasCount(2);
        type(page, 0, 0, "=시트1!A1*6");
        assertThat(cell(page, 0, 0)).hasText("42");
        page.locator(".sheet-tab", new Page.LocatorOptions().setHasText("시트1")).click();
        type(page, 0, 0, "10");
        page.locator(".sheet-tab", new Page.LocatorOptions().setHasText("시트2")).click();
        assertThat(cell(page, 0, 0)).hasText("60");
    }

    @Test
    void 두_사람이_동시에_편집하면_서로_보인다() throws Exception {
        String room = createDoc("SHEET");
        Page alice = open(room);
        Page bob = open(room);
        type(alice, 2, 2, "앨리스가 씀");
        assertThat(cell(bob, 2, 2)).hasText("앨리스가 씀");
        type(bob, 3, 2, "=C3&\"!\"");
        assertThat(cell(alice, 3, 2)).hasText("앨리스가 씀!");
        // 각자의 실행 취소는 자기 것만
        bob.keyboard().press("Control+z");
        assertThat(cell(alice, 3, 2)).hasText("");
        assertThat(cell(alice, 2, 2)).hasText("앨리스가 씀");
    }

    // ---------- 문서(워드) ----------
    @Test
    void 문서_머리글_바닥글과_쪽_나눔() throws Exception {
        Page page = open(createDoc("DOC"));
        page.locator(".ql-editor").click();
        page.keyboard().type("첫째 쪽");
        page.keyboard().press("Control+Enter");
        page.keyboard().type("둘째 쪽");
        assertThat(page.locator(".page-sheet")).hasCount(2);

        page.locator(".ql-toolbar .ql-headerfooter").click();
        page.locator(".hf-dialog input[name=header]").fill("회의록");
        page.locator(".hf-dialog input[name=footer]").fill("우리 팀");
        page.locator(".hf-dialog select[name=pageNumber]").selectOption("right");
        page.locator(".hf-dialog button[type=submit]").click();
        assertThat(page.locator(".page-sheet").nth(1).locator(".page-header")).hasText("회의록");
        assertThat(page.locator(".page-sheet").nth(1).locator(".pf-text")).hasText("우리 팀");
        assertThat(page.locator(".page-sheet").nth(1).locator(".pf-num")).hasText("2");

        // 다른 사람 화면에도 같은 머리글
        Page other = open(page.url().replaceAll(".*/doc/", ""));
        assertThat(other.locator(".page-sheet").first().locator(".page-header")).hasText("회의록");
        assertThat(other.locator(".ql-editor")).containsText("둘째 쪽");
    }

    /** 쪽 i(0부터)의 위쪽이 화면에 오게 스크롤하고 그 쪽 안을 오른쪽 클릭 */
    void rightClickPage(Page page, int i) {
        Locator sheet = page.locator(".page-sheet").nth(i);
        sheet.evaluate("el => el.scrollIntoView({ block: 'start' })");
        var box = sheet.boundingBox();
        page.mouse().click(box.x + box.width / 2, Math.max(box.y, 100) + 250, new com.microsoft.playwright.Mouse.ClickOptions()
                .setButton(com.microsoft.playwright.options.MouseButton.RIGHT));
    }

    @Test
    void 문서_오른쪽_클릭으로_쪽_삭제() throws Exception {
        Page page = open(createDoc("DOC"));
        page.locator(".ql-editor").click();
        page.keyboard().type("첫째 쪽");
        page.keyboard().press("Control+Enter");
        page.keyboard().type("둘째 쪽");
        page.keyboard().press("Control+Enter");
        page.keyboard().type("셋째 쪽");
        assertThat(page.locator(".page-sheet")).hasCount(3);
        page.onDialog(d -> d.accept()); // '지울까요?' 확인

        // 가운데 쪽을 오른쪽 클릭해서 삭제
        rightClickPage(page, 1);
        page.locator(".page-menu button", new Page.LocatorOptions().setHasText("2쪽 삭제")).click();
        assertThat(page.locator(".page-sheet")).hasCount(2);
        assertThat(page.locator(".ql-editor")).not().containsText("둘째 쪽");
        assertThat(page.locator(".ql-editor")).containsText("셋째 쪽");

        // 마지막 쪽 삭제: 빈 쪽이 남지 않는다
        rightClickPage(page, 1);
        page.locator(".page-menu button", new Page.LocatorOptions().setHasText("2쪽 삭제")).click();
        assertThat(page.locator(".page-sheet")).hasCount(1);
        assertThat(page.locator(".ql-editor")).hasText("첫째 쪽");

        // 되돌리기
        page.keyboard().press("Control+z");
        assertThat(page.locator(".ql-editor")).containsText("셋째 쪽");
        assertThat(page.locator(".page-sheet")).hasCount(2);
    }

    @Test
    void 사용법_창은_처음_한_번_저절로_열리고_버튼으로_다시_연다() throws Exception {
        for (String type : List.of("DOC", "SHEET", "DRAW")) {
            BrowserContext ctx = browser.newContext(new Browser.NewContextOptions().setViewportSize(1280, 900));
            ctx.setDefaultTimeout(15_000);
            contexts.add(ctx);
            Page page = ctx.newPage();
            String url = "http://localhost:" + port + "/doc/" + createDoc(type);
            page.navigate(url, new Page.NavigateOptions().setWaitUntil(com.microsoft.playwright.options.WaitUntilState.DOMCONTENTLOADED).setTimeout(60_000));
            Locator dialog = page.locator(".guide-dialog");
            assertThat(dialog).isVisible(new com.microsoft.playwright.assertions.LocatorAssertions.IsVisibleOptions().setTimeout(60_000));
            assertThat(dialog.locator("h2")).containsText("사용법");
            // 목차를 누르면 그 항목으로
            Locator lastLink = dialog.locator(".guide-nav a").last();
            String target = lastLink.getAttribute("data-to");
            lastLink.click();
            assertThat(dialog.locator("#guide-" + target)).isInViewport();
            dialog.locator(".guide-close").click();
            assertThat(dialog).isHidden();

            // 다시 열어도 저절로 뜨지 않고, 버튼으로는 열린다
            page.reload(new Page.ReloadOptions().setWaitUntil(com.microsoft.playwright.options.WaitUntilState.DOMCONTENTLOADED));
            assertThat(page.locator("#status")).containsText("연결됨", new com.microsoft.playwright.assertions.LocatorAssertions.ContainsTextOptions().setTimeout(60_000));
            page.waitForTimeout(1000);
            assertThat(page.locator(".guide-dialog")).isHidden();
            page.locator("#guide").click();
            assertThat(page.locator(".guide-dialog")).isVisible();
        }
    }

    // ---------- 그림판 ----------
    @Test
    void 그림판_사각형_그리고_실행_취소() throws Exception {
        Page page = open(createDoc("DRAW"));
        page.locator("[data-tool=rect]").click();
        var box = page.locator("#canvas").boundingBox();
        page.mouse().move(box.x + 200, box.y + 150);
        page.mouse().down();
        page.mouse().move(box.x + 320, box.y + 240, new com.microsoft.playwright.Mouse.MoveOptions().setSteps(5));
        page.mouse().up();
        assertThat(page.locator("#shapes > *")).hasCount(1);
        page.keyboard().press("Control+z");
        assertThat(page.locator("#shapes > *")).hasCount(0);
    }
}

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

    @org.springframework.beans.factory.annotation.Autowired io.github.jihu1130.livedoc.doc.repository.DocImageRepository imageRepo;
    @org.springframework.beans.factory.annotation.Autowired io.github.jihu1130.livedoc.doc.repository.DocUpdateRepository updateRepo;
    @org.springframework.beans.factory.annotation.Autowired io.github.jihu1130.livedoc.doc.repository.DocVersionRepository versionRepo;
    @org.springframework.beans.factory.annotation.Autowired org.springframework.transaction.support.TransactionTemplate tx;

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

    /** 캔버스 위 (x, y)에서 (x2, y2)까지 마우스로 끈다 (캔버스 왼쪽 위 기준) */
    void dragOnCanvas(Page page, double x, double y, double x2, double y2) {
        var box = page.locator("#canvas").boundingBox();
        page.mouse().move(box.x + x, box.y + y);
        page.mouse().down();
        page.mouse().move(box.x + x2, box.y + y2, new com.microsoft.playwright.Mouse.MoveOptions().setSteps(5));
        page.mouse().up();
    }

    /** 그려진 도형의 보이는 요소 태그를 겹치는 순서대로 (뒤 → 앞) */
    @SuppressWarnings("unchecked")
    List<String> shapeTags(Page page) {
        return (List<String>) page.evaluate("[...document.querySelectorAll('#shapes > g')].map(g => g.firstChild.tagName)");
    }

    /** 가로 300 × 세로 200, 파란 바탕 PNG */
    static byte[] bluePng() throws Exception {
        var img = new java.awt.image.BufferedImage(300, 200, java.awt.image.BufferedImage.TYPE_INT_RGB);
        var g = img.createGraphics();
        g.setColor(new java.awt.Color(0x3b, 0x82, 0xf6));
        g.fillRect(0, 0, 300, 200);
        g.dispose();
        var out = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(img, "png", out);
        return out.toByteArray();
    }

    @Test
    void 그림판_이미지_넣기_다른_사람에게_보이고_PNG에_들어간다() throws Exception {
        String room = createDoc("DRAW");
        Page a = open(room);
        Page b = open(room);
        a.locator("#image-file").setInputFiles(new com.microsoft.playwright.options.FilePayload("blue.png", "image/png", bluePng()));

        Locator image = a.locator("#shapes image");
        assertThat(image).hasCount(1);
        assertThat(image).hasAttribute("href", Pattern.compile("^/api/images/[0-9a-f]{32}$"));
        // 원래 비율(3:2) 그대로, 넣은 뒤 바로 선택됨
        double w = Double.parseDouble(image.getAttribute("width"));
        double h = Double.parseDouble(image.getAttribute("height"));
        assertEquals(1.5, w / h, 0.01);
        assertThat(a.locator("#selection [data-handle]")).hasCount(4);

        // 다른 사람 화면에도 같은 이미지
        assertThat(b.locator("#shapes image")).hasAttribute("href", image.getAttribute("href"));

        // 실제 Yjs 기록에서 주소를 찾으므로, 이미지 정리를 바로 돌려도 이 이미지는 남는다
        String imageId = image.getAttribute("href").substring("/api/images/".length());
        Thread.sleep(20);
        new io.github.jihu1130.livedoc.doc.service.ImageCleanupService(imageRepo, updateRepo, versionRepo, tx, java.time.Duration.ZERO).cleanup();
        assertEquals(true, imageRepo.existsById(imageId));

        // 모서리를 끌어 줄여도 비율 유지
        var handle = a.locator("#selection [data-handle=se]").boundingBox();
        a.mouse().move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        a.mouse().down();
        a.mouse().move(handle.x - 100, handle.y - 20, new com.microsoft.playwright.Mouse.MoveOptions().setSteps(5));
        a.mouse().up();
        double w2 = Double.parseDouble(image.getAttribute("width"));
        assertNotEquals(w, w2);
        assertEquals(1.5, w2 / Double.parseDouble(image.getAttribute("height")), 0.01);

        // PNG로 내보내면 이미지가 파일 안에 들어 있다 (가운데가 파란색)
        // 브라우저 다운로드 대신 페이지 안에서 내려받을 파일을 가로챈다
        // (Playwright 1.49 드라이버가 다운로드가 있는 창을 닫을 때 멈추는 문제를 피함)
        a.evaluate("HTMLAnchorElement.prototype.click = function () { window.__download = this.href; }");
        a.locator("#export").click();
        a.locator("#export-menu button", new Page.LocatorOptions().setHasText("PNG")).click();
        a.waitForFunction("() => window.__download");
        String base64 = (String) a.evaluate("""
                async () => {
                  const blob = await (await fetch(window.__download)).blob();
                  const bytes = new Uint8Array(await blob.arrayBuffer());
                  let s = '';
                  for (const b of bytes) s += String.fromCharCode(b);
                  return btoa(s);
                }""");
        var png = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(java.util.Base64.getDecoder().decode(base64)));
        var center = new java.awt.Color(png.getRGB(png.getWidth() / 2, png.getHeight() / 2));
        assertEquals(List.of(0x3b, 0x82, 0xf6), List.of(center.getRed(), center.getGreen(), center.getBlue()));
    }

    /** 붙여넣기 이벤트를 보낸다 (type: text/plain, text/html …) */
    void paste(Page page, String selector, String type, String data) {
        page.evaluate("([sel, type, data]) => { const dt = new DataTransfer(); dt.setData(type, data);"
                + " const el = sel ? document.querySelector(sel) : document;"
                + " el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }",
                List.of(selector == null ? "" : selector, type, data));
    }

    @Test
    void 다른_문서에서_붙여넣은_이미지는_이_문서로_복사된다() throws Exception {
        // 원본: 그림판 A에 이미지
        Page a = open(createDoc("DRAW"));
        a.locator("#image-file").setInputFiles(new com.microsoft.playwright.options.FilePayload("blue.png", "image/png", bluePng()));
        assertThat(a.locator("#shapes image")).hasCount(1);
        String original = a.locator("#shapes image").getAttribute("href");

        // 그림판 B에 그림판 복사 형식으로 붙여넣기 → 새 주소
        Page b = open(createDoc("DRAW"));
        paste(b, null, "text/plain", "livedoc-draw:[{\"id\":\"x\",\"s\":{\"type\":\"image\",\"src\":\"" + original
                + "\",\"x\":10,\"y\":10,\"w\":30,\"h\":20}}]");
        Locator pasted = b.locator("#shapes image");
        assertThat(pasted).hasCount(1);
        assertThat(pasted).hasAttribute("href", Pattern.compile("^/api/images/[0-9a-f]{32}$"));
        assertNotEquals(original, pasted.getAttribute("href"));

        // 워드 문서 C에 HTML로 붙여넣기 (전체 주소) → 이 문서 이미지 경로로 바뀜
        Page c = open(createDoc("DOC"));
        c.locator(".ql-editor").click();
        paste(c, ".ql-editor", "text/html", "<p>사진</p><img src=\"http://localhost:" + port + original + "\">");
        Locator docImg = c.locator(".ql-editor img");
        assertThat(docImg).hasCount(1);
        assertThat(docImg).hasAttribute("src", Pattern.compile("^/api/images/[0-9a-f]{32}$"));
        assertNotEquals(original, docImg.getAttribute("src"));
    }

    @Test
    void 그림판_겹치는_순서_바꾸기() throws Exception {
        Page page = open(createDoc("DRAW"));
        page.locator("[data-tool=rect]").click();
        dragOnCanvas(page, 200, 150, 320, 240);
        page.locator("[data-tool=ellipse]").click();
        dragOnCanvas(page, 260, 190, 380, 280);
        assertEquals(List.of("rect", "ellipse"), shapeTags(page));

        // 사각형을 골라(왼쪽 테두리) 맨 앞으로
        page.locator("[data-tool=select]").click();
        var box = page.locator("#canvas").boundingBox();
        page.mouse().click(box.x + 200, box.y + 170);
        assertThat(page.locator("#to-front")).isEnabled();
        page.keyboard().press("Control+Shift+BracketRight");
        assertEquals(List.of("ellipse", "rect"), shapeTags(page));

        // 한 칸 뒤로, 실행 취소, 버튼으로 맨 뒤로
        page.keyboard().press("Control+BracketLeft");
        assertEquals(List.of("rect", "ellipse"), shapeTags(page));
        page.keyboard().press("Control+z");
        assertEquals(List.of("ellipse", "rect"), shapeTags(page));
        page.locator("#to-back").click();
        assertEquals(List.of("rect", "ellipse"), shapeTags(page));

        // 아무것도 고르지 않으면 버튼이 꺼진다
        page.keyboard().press("Escape");
        assertThat(page.locator("#to-front")).isDisabled();
    }

    @Test
    void 그림판_펜_필압() throws Exception {
        Page page = open(createDoc("DRAW"));
        page.locator("#draw-toolbar [data-tool=pen]").click();
        var box = page.locator("#canvas").boundingBox();
        // 스타일러스 입력은 브라우저 개발자 도구 프로토콜로 보낸다 (누르는 세기 force: 약 → 강 → 약)
        var cdp = page.context().newCDPSession(page);
        java.util.function.BiConsumer<String, double[]> pen = (type, p) -> {
            var args = new com.google.gson.JsonObject();
            args.addProperty("type", type);
            args.addProperty("x", box.x + p[0]);
            args.addProperty("y", box.y + p[1]);
            args.addProperty("button", "left");
            args.addProperty("buttons", type.equals("mouseReleased") ? 0 : 1);
            args.addProperty("clickCount", 1);
            args.addProperty("pointerType", "pen");
            args.addProperty("force", p[2]);
            cdp.send("Input.dispatchMouseEvent", args);
        };
        pen.accept("mousePressed", new double[]{100, 150, 0.1});
        for (int i = 1; i < 30; i++) {
            pen.accept("mouseMoved", new double[]{100 + i * 10, 150 + Math.sin(i / 3.0) * 30, 0.05 + 0.95 * Math.sin(i / 30.0 * Math.PI)});
        }
        pen.accept("mouseReleased", new double[]{400, 150, 0.1});

        // 필압 선은 조각마다 굵기가 다르다
        Locator stroke = page.locator("#shapes > g").first().locator("> g > path");
        assertThat(stroke.first()).isAttached();
        @SuppressWarnings("unchecked")
        List<Number> widths = (List<Number>) page.evaluate(
                "[...document.querySelectorAll('#shapes > g > g > path')].map(p => Number(p.getAttribute('stroke-width')))");
        double min = widths.stream().mapToDouble(Number::doubleValue).min().orElseThrow();
        double max = widths.stream().mapToDouble(Number::doubleValue).max().orElseThrow();
        assertEquals(true, max > min * 2, "굵기 " + widths);

        // 마우스로 그린 선은 굵기가 일정한 path 하나
        dragOnCanvas(page, 100, 300, 400, 320);
        assertEquals(List.of("g", "path"), shapeTags(page));
    }

    /** 레이어 창의 한 줄 (이름으로) */
    Locator layerRow(Page page, String name) {
        return page.locator("#layer-list li", new Page.LocatorOptions().setHas(
                page.locator(".layer-name", new Page.LocatorOptions().setHasText(Pattern.compile("^" + name + "$")))));
    }

    @Test
    void 그림판_레이어_추가_순서_숨기기_잠그기_삭제() throws Exception {
        String room = createDoc("DRAW");
        Page a = open(room);
        Page b = open(room);
        // 레이어 1에 사각형
        a.locator("[data-tool=rect]").click();
        dragOnCanvas(a, 200, 150, 320, 240);
        a.locator("#layers-toggle").click();
        assertThat(a.locator("#layer-list li")).hasCount(1);

        // 레이어 2를 만들고 원을 그리면 레이어 2에 들어가 위에 그려진다
        a.locator("#layer-add").click();
        assertThat(a.locator("#layer-list li").first()).containsText("레이어 2");
        a.locator("[data-tool=ellipse]").click();
        dragOnCanvas(a, 260, 190, 380, 280);
        assertThat(layerRow(a, "레이어 2").locator(".layer-count")).hasText("1");
        assertEquals(List.of("rect", "ellipse"), shapeTags(a));

        // 레이어 2를 아래로 내리면 원이 뒤로 (다른 사람 화면도)
        a.locator("#layer-down").click();
        assertEquals(List.of("ellipse", "rect"), shapeTags(a));
        b.waitForFunction("() => [...document.querySelectorAll('#shapes > g')].map(g => g.firstChild.tagName).join() === 'ellipse,rect'");

        // 레이어 1 숨기기: 사각형이 안 보이고, 지금 레이어가 숨겨져 있으면 그릴 수 없다
        layerRow(a, "레이어 1").locator("[data-act=hide]").click();
        assertEquals(List.of("ellipse"), shapeTags(a));
        a.locator("[data-tool=rect]").click();
        dragOnCanvas(a, 450, 150, 520, 220);
        assertThat(a.locator("#toast")).containsText("숨겨져");
        assertEquals(List.of("ellipse"), shapeTags(a));
        layerRow(a, "레이어 1").locator("[data-act=hide]").click();

        // 레이어 2 잠그기: 전체 선택에 잡히지 않는다
        layerRow(a, "레이어 2").locator("[data-act=lock]").click();
        a.locator("[data-tool=select]").click();
        a.keyboard().press("Control+a");
        assertThat(a.locator("#selection .sel-box")).hasCount(1);
        layerRow(a, "레이어 2").locator("[data-act=lock]").click();

        // 레이어 2 삭제(안의 원도 함께), 실행 취소로 되살리기
        a.onceDialog(d -> d.accept());
        layerRow(a, "레이어 2").click();
        a.locator("#layer-delete").click();
        assertThat(a.locator("#layer-list li")).hasCount(1);
        assertEquals(List.of("rect"), shapeTags(a));
        a.keyboard().press("Escape");
        a.keyboard().press("Control+z");
        assertThat(a.locator("#layer-list li")).hasCount(2);
        assertEquals(List.of("ellipse", "rect"), shapeTags(a));
    }
}

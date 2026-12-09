package io.github.jihu1130.livedoc.doc.controller;

import io.github.jihu1130.livedoc.doc.domain.DocType;
import io.github.jihu1130.livedoc.doc.service.DocService;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

/**
 * /doc/{문서 코드} 주소로 들어오면 문서 종류에 맞는 편집 화면을 보여준다.
 * 워드는 doc.html, 엑셀은 sheet.html, 그림판은 draw.html (없는 문서는 doc.html이 "찾을 수 없음"을 표시).
 * 문서 코드는 화면의 JS가 주소에서 읽는다.
 */
@Controller
public class DocPageController {

    private final DocService docService;

    public DocPageController(DocService docService) {
        this.docService = docService;
    }

    @GetMapping("/doc/{roomId:[A-Za-z0-9_-]{1,64}}")
    public String doc(@PathVariable String roomId) {
        return switch (docService.typeOf(roomId).orElse(DocType.DOC)) {
            case SHEET -> "forward:/sheet.html";
            case DRAW -> "forward:/draw.html";
            case DOC -> "forward:/doc.html";
        };
    }
}

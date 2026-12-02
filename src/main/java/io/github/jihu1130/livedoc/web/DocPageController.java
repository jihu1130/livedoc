package io.github.jihu1130.livedoc.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** /doc/{문서 코드} 주소로 들어오면 에디터 화면(doc.html)을 보여준다. 문서 코드는 화면의 JS가 주소에서 읽는다. */
@Controller
public class DocPageController {

    @GetMapping("/doc/{roomId:[A-Za-z0-9_-]{1,64}}")
    public String doc() {
        return "forward:/doc.html";
    }
}

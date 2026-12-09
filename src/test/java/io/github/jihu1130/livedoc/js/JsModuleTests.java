package io.github.jihu1130.livedoc.js;

import org.graalvm.polyglot.Context;
import org.graalvm.polyglot.PolyglotException;
import org.graalvm.polyglot.Source;
import org.graalvm.polyglot.Value;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.fail;

/**
 * 브라우저 JS 테스트(src/test/js/*.test.js)를 Node 없이 GraalJS로 돌린다.
 * 각 파일은 {@code export const tests = [[이름, 함수], ...]}를 내보내고, 항목 하나가 JUnit 테스트 하나가 된다.
 */
class JsModuleTests {

    private static Context context;

    @BeforeAll
    static void start() {
        context = Context.newBuilder("js")
                .allowIO(true) // 다른 JS 파일 import
                .option("js.esm-eval-returns-exports", "true")
                .option("engine.WarnInterpreterOnly", "false")
                .build();
    }

    @AfterAll
    static void stop() {
        context.close();
    }

    @TestFactory
    Stream<DynamicTest> jsTests() throws IOException {
        File[] files = new File("src/test/js").listFiles((dir, name) -> name.endsWith(".test.js"));
        if (files == null || files.length == 0) fail("src/test/js에 테스트 파일이 없습니다.");
        List<DynamicTest> all = new ArrayList<>();
        for (File file : files) {
            Source source = Source.newBuilder("js", file).mimeType("application/javascript+module").build();
            Value tests = context.eval(source).getMember("tests");
            for (long i = 0; i < tests.getArraySize(); i++) {
                Value entry = tests.getArrayElement(i);
                String name = file.getName().replace(".test.js", "") + " › " + entry.getArrayElement(0).asString();
                Value fn = entry.getArrayElement(1);
                all.add(DynamicTest.dynamicTest(name, () -> {
                    try {
                        fn.executeVoid();
                    } catch (PolyglotException e) {
                        fail(e.getMessage());
                    }
                }));
            }
        }
        return all.stream();
    }
}

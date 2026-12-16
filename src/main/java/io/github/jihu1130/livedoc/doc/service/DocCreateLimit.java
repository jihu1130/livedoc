package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 문서 만들기 횟수 제한: 한 IP에서 WINDOW(10분) 안에 perIp(기본 30)개를 넘게 만들면 잠시 막는다.
 * (로그인하지 않아도 만들 수 있으므로, 반복 요청으로 저장 공간을 채우지 못하게). 서버를 다시 켜면 기록은 사라진다.
 */
@Component
public class DocCreateLimit {

    static final Duration WINDOW = Duration.ofMinutes(10);

    private final int perIp;
    private final Map<String, Deque<Long>> created = new ConcurrentHashMap<>();

    public DocCreateLimit(@Value("${livedoc.docs.max-creates-per-ip:30}") int perIp) {
        this.perIp = perIp;
    }

    /** 이번 만들기를 기록한다. 이미 한도를 넘었으면 기록하지 않고 429 예외 */
    public void acquire(String ip) {
        long now = System.currentTimeMillis();
        boolean[] allowed = {true};
        created.compute(ip == null ? "" : ip, (k, q) -> {
            if (q == null) q = new ArrayDeque<>();
            prune(q, now);
            if (q.size() >= perIp) allowed[0] = false;
            else q.addLast(now);
            return q;
        });
        if (!allowed[0]) throw new AccessException(429, "문서를 너무 많이 만들었습니다. 잠시 뒤에 다시 시도하세요.");
    }

    private static void prune(Deque<Long> q, long now) {
        while (!q.isEmpty() && q.peekFirst() < now - WINDOW.toMillis()) q.pollFirst();
    }

    /** 오래된 기록 정리 (메모리가 계속 늘지 않게) */
    @Scheduled(fixedDelay = 10 * 60_000)
    public void cleanup() {
        long now = System.currentTimeMillis();
        for (String k : created.keySet()) {
            created.computeIfPresent(k, (x, q) -> {
                prune(q, now);
                return q.isEmpty() ? null : q;
            });
        }
    }
}

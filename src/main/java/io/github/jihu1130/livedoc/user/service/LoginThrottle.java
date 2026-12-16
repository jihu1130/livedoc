package io.github.jihu1130.livedoc.user.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 비밀번호 대입 공격 막기: 비밀번호를 여러 번 틀리면 잠시 막는다.
 *
 * <ul>
 *   <li>아이디마다: WINDOW(15분) 안에 perKey(기본 5)번 틀리면, 마지막으로 틀린 때부터 WINDOW 동안 막는다</li>
 *   <li>IP마다: WINDOW 안에 perIp(기본 30)번 틀리면 막는다 (여러 아이디를 돌아가며 시도하는 경우)</li>
 * </ul>
 * 막힌 동안은 맞는 비밀번호여도 거절한다(맞는지 알려주지 않기 위해). 성공하면 그 아이디의 기록은 지운다.
 * 없는 아이디도 똑같이 센다(아이디가 있는지 알려주지 않기 위해). 서버를 다시 켜면 기록은 사라진다.
 */
@Component
public class LoginThrottle {

    static final Duration WINDOW = Duration.ofMinutes(15);

    private final int perKey;
    private final int perIp;
    /** "user:아이디" 또는 "ip:주소" → 틀린 시각들 */
    private final Map<String, Deque<Long>> failures = new ConcurrentHashMap<>();

    public LoginThrottle(@Value("${livedoc.login.max-failures:5}") int perKey,
                         @Value("${livedoc.login.max-failures-per-ip:30}") int perIp) {
        this.perKey = perKey;
        this.perIp = perIp;
    }

    /** 막혀 있으면 사용자에게 보여줄 예외 */
    public void check(String key, String ip) {
        long now = System.currentTimeMillis();
        long wait = Math.max(waitMillis("user:" + key, perKey, now), waitMillis("ip:" + ip, perIp, now));
        if (wait > 0) {
            long minutes = Math.max(1, (wait + 59_999) / 60_000);
            throw new TooManyAttemptsException(
                    "비밀번호를 여러 번 틀려 잠시 막혔습니다. " + minutes + "분 뒤에 다시 시도하세요.");
        }
    }

    public void fail(String key, String ip) {
        long now = System.currentTimeMillis();
        record("user:" + key, now);
        record("ip:" + ip, now);
    }

    public void succeed(String key) {
        failures.remove("user:" + key);
    }

    private void record(String k, long now) {
        // compute 안에서 더한다: cleanup이 같은 칸을 지우는 순간과 겹쳐 지워진 목록에 기록되는 일이 없게
        failures.compute(k, (x, q) -> {
            if (q == null) q = new ArrayDeque<>();
            synchronized (q) {
                q.addLast(now);
                prune(q, now);
            }
            return q;
        });
    }

    /** 막혀 있으면 남은 시간(ms), 아니면 0 */
    private long waitMillis(String k, int limit, long now) {
        Deque<Long> q = failures.get(k);
        if (q == null) return 0;
        synchronized (q) {
            prune(q, now);
            if (q.size() < limit) return 0;
            return q.peekLast() + WINDOW.toMillis() - now;
        }
    }

    private static void prune(Deque<Long> q, long now) {
        while (!q.isEmpty() && q.peekFirst() < now - WINDOW.toMillis()) q.pollFirst();
    }

    /** 오래된 기록 정리 (메모리가 계속 늘지 않게) */
    @Scheduled(fixedDelay = 10 * 60_000)
    public void cleanup() {
        long now = System.currentTimeMillis();
        for (String k : failures.keySet()) {
            failures.computeIfPresent(k, (x, q) -> {
                synchronized (q) {
                    prune(q, now);
                    return q.isEmpty() ? null : q;
                }
            });
        }
    }

    /** 너무 많이 틀림 (HTTP 429) */
    public static class TooManyAttemptsException extends RuntimeException {
        public TooManyAttemptsException(String message) {
            super(message);
        }
    }
}

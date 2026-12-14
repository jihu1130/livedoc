package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocEdit;
import io.github.jihu1130.livedoc.doc.repository.DocEditRepository;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import io.github.jihu1130.livedoc.user.domain.User;
import io.github.jihu1130.livedoc.user.repository.UserRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 편집 기록: 누가 언제 문서를 고쳤는지.
 *
 * <p>편집(Yjs 업데이트)은 글자 하나마다 올 정도로 잦으므로 DB에 매번 쓰지 않는다.
 * 사람·문서마다 지금 이어지는 구간을 메모리에 두고, 새 구간이 시작될 때 한 건 만들고
 * 끝 시각·편집 수는 SAVE_EVERY마다(그리고 1분마다 한꺼번에) 저장한다. 10분(GAP) 넘게 쉬면 새 구간.
 * 서버가 갑자기 꺼지면 마지막 30초 정도의 편집 수·끝 시각이 빠질 수 있다.
 */
@Service
public class EditHistoryService {

    static final Duration GAP = Duration.ofMinutes(10);
    private static final long SAVE_EVERY_MS = 30_000;

    public record Entry(String name, boolean member, boolean me, LocalDateTime startedAt, LocalDateTime endedAt, int edits) {}

    public record Result(List<Entry> items, int page, int totalPages, long total) {}

    /** 지금 이어지는 구간 */
    private static final class Active {
        final Long id;
        final String roomId;
        long lastAt;
        int edits;
        long savedAt;
        int savedEdits;

        Active(Long id, String roomId, long now) {
            this.id = id;
            this.roomId = roomId;
            this.lastAt = now;
            this.edits = 1;
            this.savedAt = now;
            this.savedEdits = 1;
        }

        boolean dirty() { return edits != savedEdits; }
    }

    private final DocEditRepository edits;
    private final UserRepository users;
    private final DocAccessService access;
    private final TransactionTemplate tx;
    /** "문서 id 사람" → 지금 구간 */
    private final Map<String, Active> active = new ConcurrentHashMap<>();

    public EditHistoryService(DocEditRepository edits, UserRepository users, DocAccessService access, TransactionTemplate tx) {
        this.edits = edits;
        this.users = users;
        this.access = access;
        this.tx = tx;
    }

    /** 편집 한 번을 기록 (중계 서버가 편집을 받을 때). person: 회원 "u:id", 손님 "b:브라우저 값" */
    public synchronized void recordEdit(String roomId, Long userId, String person) {
        String who = person == null ? "anon" : person;
        String key = roomId + " " + who;
        long now = System.currentTimeMillis();
        Active a = active.get(key);
        if (a == null || now - a.lastAt > GAP.toMillis()) {
            if (a != null) save(a);
            DocEdit saved = tx.execute(s -> edits.save(new DocEdit(roomId, userId, who, at(now))));
            active.put(key, new Active(Objects.requireNonNull(saved).getId(), roomId, now));
            return;
        }
        a.lastAt = now;
        a.edits++;
        if (now - a.savedAt > SAVE_EVERY_MS) save(a);
    }

    /** 1분마다: 저장 안 된 것을 저장하고, 끝난 구간은 메모리에서 뺀다 */
    @Scheduled(fixedDelay = 60_000)
    public synchronized void flush() {
        long now = System.currentTimeMillis();
        active.values().removeIf(a -> {
            if (a.dirty()) save(a);
            return now - a.lastAt > GAP.toMillis();
        });
    }

    /** 한 문서의 저장 안 된 기록을 저장 (목록을 보기 전에) */
    private synchronized void flushRoom(String roomId) {
        active.values().stream().filter(a -> a.roomId.equals(roomId) && a.dirty()).forEach(this::save);
    }

    /** 문서를 지울 때 메모리의 구간도 버린다 */
    public synchronized void forgetRoom(String roomId) {
        active.values().removeIf(a -> a.roomId.equals(roomId));
    }

    private void save(Active a) {
        int n = a.edits;
        long last = a.lastAt;
        tx.executeWithoutResult(s -> edits.updateProgress(a.id, at(last), n));
        a.savedEdits = n;
        a.savedAt = System.currentTimeMillis();
    }

    /** 편집 기록 (그 문서를 열 수 있는 사람만). viewerPerson: 보는 사람 ("나" 표시용) */
    public Result list(String roomId, Long viewerId, String viewerPerson, int page, int size) {
        if (access.roleOf(roomId, viewerId).isEmpty()) throw new AccessException(403, "이 문서를 열 권한이 없습니다.");
        flushRoom(roomId);
        Page<DocEdit> result = tx.execute(s -> edits.findByRoomIdOrderByEndedAtDescIdDesc(roomId, PageRequest.of(page, size)));
        Map<Long, String> names = users.findAllById(result.getContent().stream()
                        .map(DocEdit::getUserId).filter(Objects::nonNull).distinct().toList())
                .stream().collect(Collectors.toMap(User::getId, User::getNickname));
        Function<DocEdit, String> nameOf = e -> e.getUserId() != null
                ? names.getOrDefault(e.getUserId(), "탈퇴한 회원")
                : "손님 " + shortTag(e.getPerson());
        List<Entry> items = result.getContent().stream().map(e -> new Entry(
                nameOf.apply(e), e.getUserId() != null, e.getPerson().equals(viewerPerson),
                e.getStartedAt(), e.getEndedAt(), e.getEdits())).toList();
        return new Result(items, result.getNumber(), Math.max(result.getTotalPages(), 1), result.getTotalElements());
    }

    /** 손님을 서로 구분하는 짧은 표시 (브라우저 값을 그대로 보이지 않도록 해시 앞 4자리) */
    static String shortTag(String person) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(person.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(h, 0, 2);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static LocalDateTime at(long epochMs) {
        return LocalDateTime.ofInstant(java.time.Instant.ofEpochMilli(epochMs), java.time.ZoneId.systemDefault());
    }
}

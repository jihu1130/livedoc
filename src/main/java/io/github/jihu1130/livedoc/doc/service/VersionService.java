package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocRole;
import io.github.jihu1130.livedoc.doc.domain.DocVersion;
import io.github.jihu1130.livedoc.doc.repository.DocVersionRepository;
import io.github.jihu1130.livedoc.doc.repository.DocVersionSummary;
import io.github.jihu1130.livedoc.doc.service.DocAccessService.AccessException;
import io.github.jihu1130.livedoc.user.domain.User;
import io.github.jihu1130.livedoc.user.repository.UserRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;

/** 문서 버전 기록: 저장, 목록, 내용 */
@Service
public class VersionService {

    public static final int MAX_BYTES = 10 * 1024 * 1024;
    /** 자동 저장 간격: 이보다 최근에 버전이 있으면 자동 저장은 건너뛴다 (여러 사람이 편집해도 한 번만) */
    private static final Duration AUTO_INTERVAL = Duration.ofMinutes(9);
    /** 문서마다 남길 자동 저장 수 (직접 저장한 버전은 지우지 않음) */
    private static final int MAX_AUTO = 50;
    private static final int LIST_LIMIT = 200;
    /** 문서마다 직접 저장할 수 있는 버전 수 */
    static final int MAX_MANUAL = 100;

    private final DocVersionRepository versions;
    private final DocAccessService access;
    private final UserRepository users;

    public VersionService(DocVersionRepository versions, DocAccessService access, UserRepository users) {
        this.versions = versions;
        this.access = access;
        this.users = users;
    }

    /** 버전 저장 (편집 권한 필요). 자동 저장이 너무 잦으면 저장하지 않고 null */
    @Transactional
    public DocVersionSummary create(String roomId, Long userId, byte[] data, String name, boolean auto, String guestName) {
        DocRole role = access.roleOf(roomId, userId)
                .orElseThrow(() -> new AccessException(403, "이 문서를 열 권한이 없습니다."));
        if (!role.canEdit()) throw new AccessException(403, "편집 권한이 있어야 버전을 저장할 수 있습니다.");
        if (data.length == 0) throw new AccessException(400, "내용이 없습니다.");
        if (data.length > MAX_BYTES) throw new AccessException(400, "문서가 너무 커서 버전으로 저장할 수 없습니다.");
        if (auto && versions.findLatestCreatedAt(roomId)
                .filter(t -> t.isAfter(LocalDateTime.now().minus(AUTO_INTERVAL))).isPresent()) {
            return null;
        }
        // 직접 저장은 지워지지 않으므로 수를 제한한다 (반복 요청으로 저장 공간을 채우지 못하게)
        if (!auto && versions.countByRoomIdAndAutoFalse(roomId) >= MAX_MANUAL) {
            throw new AccessException(400, "직접 저장한 버전이 " + MAX_MANUAL + "개를 넘어 더 저장할 수 없습니다.");
        }
        String author = userId == null
                ? clip(guestName, 30)
                : users.findById(userId).map(User::getNickname).orElse(null);
        DocVersion v = versions.save(new DocVersion(roomId, data, auto ? null : clip(name, 50), auto, author));
        if (auto) pruneAuto(roomId);
        return new DocVersionSummary(v.getId(), auto ? null : clip(name, 50), auto, author, v.getCreatedAt(), data.length);
    }

    /** 버전 목록 (새것부터, 문서를 열 수 있는 사람) */
    @Transactional(readOnly = true)
    public List<DocVersionSummary> list(String roomId, Long userId) {
        checkCanOpen(roomId, userId);
        return versions.findSummaries(roomId, PageRequest.of(0, LIST_LIMIT));
    }

    /** 버전 내용 (Yjs 업데이트) */
    @Transactional(readOnly = true)
    public byte[] data(String roomId, Long versionId, Long userId) {
        checkCanOpen(roomId, userId);
        return versions.findByIdAndRoomId(versionId, roomId)
                .orElseThrow(() -> new AccessException(404, "버전을 찾을 수 없습니다."))
                .getData();
    }

    private void checkCanOpen(String roomId, Long userId) {
        if (access.roleOf(roomId, userId).isEmpty()) throw new AccessException(403, "이 문서를 열 권한이 없습니다.");
    }

    private void pruneAuto(String roomId) {
        List<Long> ids = versions.findAutoIds(roomId);
        if (ids.size() > MAX_AUTO) versions.deleteAllById(ids.subList(MAX_AUTO, ids.size()));
    }

    private static String clip(String s, int max) {
        if (s == null) return null;
        s = s.strip();
        if (s.isEmpty()) return null;
        return s.length() > max ? s.substring(0, max) : s;
    }
}

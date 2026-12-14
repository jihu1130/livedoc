package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocType;
import io.github.jihu1130.livedoc.doc.domain.DocUpdate;
import io.github.jihu1130.livedoc.doc.domain.Document;
import io.github.jihu1130.livedoc.doc.repository.DocUpdateRepository;
import io.github.jihu1130.livedoc.doc.repository.DocumentRepository;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
public class DocService {

    private final DocUpdateRepository updates;
    private final DocumentRepository documents;

    public DocService(DocUpdateRepository updates, DocumentRepository documents) {
        this.updates = updates;
        this.documents = documents;
    }

    /** 새 문서 만들기. 겹치지 않는 10자리 코드를 서버에서 만든다 */
    @Transactional
    public String create(Long ownerId, DocType type) {
        String roomId;
        do {
            roomId = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        } while (documents.existsById(roomId));
        documents.save(new Document(roomId, ownerId, type == null ? DocType.DOC : type));
        return roomId;
    }

    @Transactional(readOnly = true)
    public Optional<DocType> typeOf(String roomId) {
        return documents.findById(roomId).map(Document::getType);
    }

    /** 여러 문서의 종류 (최근 문서 목록용). 없는 문서는 빠진다 */
    @Transactional(readOnly = true)
    public Map<String, DocType> typesOf(Collection<String> roomIds) {
        return documents.findAllById(roomIds).stream()
                .collect(Collectors.toMap(Document::getRoomId, Document::getType));
    }

    @Transactional(readOnly = true)
    public boolean exists(String roomId) {
        return documents.existsByRoomIdAndDeletedAtIsNull(roomId); // 휴지통의 문서는 없는 것으로
    }

    @Transactional(readOnly = true)
    public boolean isTrashed(String roomId) {
        return documents.findById(roomId).map(Document::isTrashed).orElse(false);
    }

    /**
     * 문서 목록이 생기기 전에 저장된 기록(방)도 문서로 등록.
     * 서버 시작 시 한 번 실행되며, 이미 등록된 방은 건너뛴다.
     */
    @EventListener(ApplicationReadyEvent.class)
    @Transactional
    public void registerLegacyRooms() {
        for (String roomId : updates.findAllRoomIds()) {
            if (!documents.existsById(roomId)) documents.save(new Document(roomId, null, DocType.DOC));
        }
        documents.fillMissingUpdatedAt();
    }

    /** 마지막 수정 시각 갱신 (중계 서버가 1분에 한 번 정도 부른다) */
    @Transactional
    public void markUpdated(String roomId) {
        documents.touchUpdated(roomId);
    }

    @Transactional(readOnly = true)
    public List<byte[]> loadAll(String roomId) {
        return updates.findAllByRoomIdOrderByIdAsc(roomId).stream().map(DocUpdate::getData).toList();
    }

    /** 업데이트 1건 저장 후 id 반환 */
    @Transactional
    public Long save(String roomId, byte[] data) {
        return updates.save(new DocUpdate(roomId, data)).getId();
    }

    @Transactional(readOnly = true)
    public long count(String roomId) {
        return updates.countByRoomId(roomId);
    }

    /**
     * 스냅샷으로 교체: 방에서 maxId 이하 기록을 지우고 스냅샷 1건을 저장.
     * maxId 이후에 들어온 기록은 그대로 두므로 유실되지 않음
     * (스냅샷과 겹치더라도 Yjs는 중복 적용에 안전).
     */
    @Transactional
    public void replaceWithSnapshot(String roomId, Long maxId, byte[] snapshot) {
        updates.deleteUpTo(roomId, maxId);
        updates.save(new DocUpdate(roomId, snapshot));
    }
}

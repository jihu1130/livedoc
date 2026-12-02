package io.github.jihu1130.livedoc.doc;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
public class DocService {

    private final DocUpdateRepository repository;

    public DocService(DocUpdateRepository repository) {
        this.repository = repository;
    }

    @Transactional(readOnly = true)
    public List<byte[]> loadAll(String roomId) {
        return repository.findAllByRoomIdOrderByIdAsc(roomId).stream().map(DocUpdate::getData).toList();
    }

    /** 업데이트 1건 저장 후 id 반환 */
    @Transactional
    public Long save(String roomId, byte[] data) {
        return repository.save(new DocUpdate(roomId, data)).getId();
    }

    /** 저장된 기록이 하나라도 있으면 존재하는 문서 */
    @Transactional(readOnly = true)
    public boolean exists(String roomId) {
        return repository.existsByRoomId(roomId);
    }

    @Transactional(readOnly = true)
    public long count(String roomId) {
        return repository.countByRoomId(roomId);
    }

    /**
     * 스냅샷으로 교체: 방에서 maxId 이하 기록을 지우고 스냅샷 1건을 저장.
     * maxId 이후에 들어온 기록은 그대로 두므로 유실되지 않음
     * (스냅샷과 겹치더라도 Yjs는 중복 적용에 안전).
     */
    @Transactional
    public void replaceWithSnapshot(String roomId, Long maxId, byte[] snapshot) {
        repository.deleteUpTo(roomId, maxId);
        repository.save(new DocUpdate(roomId, snapshot));
    }
}

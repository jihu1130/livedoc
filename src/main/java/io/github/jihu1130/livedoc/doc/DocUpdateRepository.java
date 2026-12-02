package io.github.jihu1130.livedoc.doc;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface DocUpdateRepository extends JpaRepository<DocUpdate, Long> {

    /** 방의 모든 업데이트를 저장된 순서대로 조회 */
    List<DocUpdate> findAllByRoomIdOrderByIdAsc(String roomId);

    long countByRoomId(String roomId);

    boolean existsByRoomId(String roomId);

    /** 방에서 id가 maxId 이하인 업데이트 삭제 (스냅샷에 포함된 기록 정리) */
    @Modifying
    @Query("delete from DocUpdate u where u.roomId = :roomId and u.id <= :maxId")
    int deleteUpTo(@Param("roomId") String roomId, @Param("maxId") Long maxId);
}

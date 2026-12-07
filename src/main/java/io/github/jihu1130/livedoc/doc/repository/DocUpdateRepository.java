package io.github.jihu1130.livedoc.doc.repository;

import io.github.jihu1130.livedoc.doc.domain.DocUpdate;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface DocUpdateRepository extends JpaRepository<DocUpdate, Long> {

    /** 방의 모든 업데이트를 저장된 순서대로 조회 */
    List<DocUpdate> findAllByRoomIdOrderByIdAsc(String roomId);

    long countByRoomId(String roomId);

    /** 기록이 있는 모든 방 ID (문서 목록이 생기기 전 데이터 이전용) */
    @Query("select distinct u.roomId from DocUpdate u")
    List<String> findAllRoomIds();

    /** 방에서 id가 maxId 이하인 업데이트 삭제 (스냅샷에 포함된 기록 정리) */
    @Modifying
    @Query("delete from DocUpdate u where u.roomId = :roomId and u.id <= :maxId")
    int deleteUpTo(@Param("roomId") String roomId, @Param("maxId") Long maxId);

    @Modifying
    @Query("delete from DocUpdate x where x.roomId = :roomId")
    int deleteAllInRoom(@Param("roomId") String roomId);
}

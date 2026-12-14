package io.github.jihu1130.livedoc.doc.repository;

import io.github.jihu1130.livedoc.doc.domain.DocEdit;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;

public interface DocEditRepository extends JpaRepository<DocEdit, Long> {

    /** 문서의 편집 기록 (최근에 끝난 것부터) */
    Page<DocEdit> findByRoomIdOrderByEndedAtDescIdDesc(String roomId, Pageable pageable);

    /** 진행 중인 기록의 끝 시각·편집 수 갱신 */
    @Modifying
    @Query("update DocEdit e set e.endedAt = :endedAt, e.edits = :edits where e.id = :id")
    int updateProgress(@Param("id") Long id, @Param("endedAt") LocalDateTime endedAt, @Param("edits") int edits);

    @Modifying
    @Query("delete from DocEdit e where e.roomId = :roomId")
    int deleteAllInRoom(@Param("roomId") String roomId);
}

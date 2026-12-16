package io.github.jihu1130.livedoc.doc.repository;

import io.github.jihu1130.livedoc.doc.domain.DocVersion;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

public interface DocVersionRepository extends JpaRepository<DocVersion, Long> {

    /** 목록용 (내용 data는 빼고) */
    @Query("select new io.github.jihu1130.livedoc.doc.repository.DocVersionSummary("
            + "v.id, v.name, v.auto, v.authorName, v.createdAt, v.size) "
            + "from DocVersion v where v.roomId = :roomId order by v.id desc")
    List<DocVersionSummary> findSummaries(@Param("roomId") String roomId, Pageable pageable);

    @Query("select max(v.createdAt) from DocVersion v where v.roomId = :roomId")
    Optional<LocalDateTime> findLatestCreatedAt(@Param("roomId") String roomId);

    Optional<DocVersion> findByIdAndRoomId(Long id, String roomId);

    /** 자동 저장 id (새것부터) */
    @Query("select v.id from DocVersion v where v.roomId = :roomId and v.auto = true order by v.id desc")
    List<Long> findAutoIds(@Param("roomId") String roomId);

    /** 직접 저장한 버전 수 */
    long countByRoomIdAndAutoFalse(String roomId);

    @Modifying
    @Query("delete from DocVersion v where v.roomId = :roomId")
    int deleteAllInRoom(@Param("roomId") String roomId);
}

package io.github.jihu1130.livedoc.user.repository;

import org.springframework.data.repository.query.Param;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Modifying;
import io.github.jihu1130.livedoc.user.domain.RecentDoc;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface RecentDocRepository extends JpaRepository<RecentDoc, Long> {

    Optional<RecentDoc> findByUserIdAndRoomId(Long userId, String roomId);

    Page<RecentDoc> findByUserIdOrderByVisitedAtDesc(Long userId, Pageable pageable);

    @Modifying
    @Query("delete from RecentDoc r where r.roomId = :roomId")
    int deleteAllInRoom(@Param("roomId") String roomId);
}

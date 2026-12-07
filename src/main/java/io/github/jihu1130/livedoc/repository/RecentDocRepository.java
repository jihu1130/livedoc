package io.github.jihu1130.livedoc.repository;

import io.github.jihu1130.livedoc.domain.RecentDoc;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface RecentDocRepository extends JpaRepository<RecentDoc, Long> {

    Optional<RecentDoc> findByUserIdAndRoomId(Long userId, String roomId);

    Page<RecentDoc> findByUserIdOrderByVisitedAtDesc(Long userId, Pageable pageable);
}

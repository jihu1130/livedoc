package io.github.jihu1130.livedoc.doc;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface DocUpdateRepository extends JpaRepository<DocUpdate, Long> {

    /** 저장된 순서대로 모든 업데이트 조회 */
    List<DocUpdate> findAllByOrderByIdAsc();

    /** id가 maxId 이하인 업데이트 삭제 (스냅샷에 포함된 기록 정리) */
    @Modifying
    @Query("delete from DocUpdate u where u.id <= :maxId")
    int deleteUpTo(@Param("maxId") Long maxId);
}

package io.github.jihu1130.livedoc.doc;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface DocUpdateRepository extends JpaRepository<DocUpdate, Long> {

    /** 저장된 순서대로 모든 업데이트 조회 */
    List<DocUpdate> findAllByOrderByIdAsc();
}

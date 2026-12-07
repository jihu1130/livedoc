package io.github.jihu1130.livedoc.doc.repository;

import io.github.jihu1130.livedoc.doc.domain.Document;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface DocumentRepository extends JpaRepository<Document, String> {

    /** 내가 만든 문서 (제목에 q가 들어간 것, q는 소문자 %검색어% 형태) */
    @Query("select d from Document d where d.ownerId = :userId and lower(coalesce(d.title, '')) like :q")
    Page<Document> findOwned(@Param("userId") Long userId, @Param("q") String q, Pageable pageable);

    /** 소유자가 나를 회원으로 등록한 문서 */
    @Query("select d from Document d where d.roomId in (select m.roomId from DocMember m where m.userId = :userId)"
            + " and lower(coalesce(d.title, '')) like :q")
    Page<Document> findShared(@Param("userId") Long userId, @Param("q") String q, Pageable pageable);

    /** 수정 시각이 없는 예전 문서는 만든 시각으로 채운다 (정렬용) */
    @Modifying
    @Query("update Document d set d.updatedAt = d.createdAt where d.updatedAt is null")
    int fillMissingUpdatedAt();

    /** 소유자가 없을 때만 소유자로 정한다 (동시에 여러 명이 가져가도 한 명만 성공). 바뀐 행 수 반환 */
    @Modifying
    @Query("update Document d set d.ownerId = :userId where d.roomId = :roomId and d.ownerId is null")
    int claimIfOwnerless(@Param("roomId") String roomId, @Param("userId") Long userId);

    @Modifying
    @Query("update Document d set d.updatedAt = CURRENT_TIMESTAMP where d.roomId = :roomId")
    int touchUpdated(@Param("roomId") String roomId);
}

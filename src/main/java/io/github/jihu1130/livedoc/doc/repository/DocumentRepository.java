package io.github.jihu1130.livedoc.doc.repository;

import io.github.jihu1130.livedoc.doc.domain.Document;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface DocumentRepository extends JpaRepository<Document, String> {

    /** 내가 만든 문서 (제목이나 본문에 q가 들어간 것, q는 소문자 %검색어% 형태) */
    @Query("select d from Document d where d.ownerId = :userId and d.deletedAt is null"
            + " and (lower(coalesce(d.title, '')) like :q or lower(coalesce(d.searchText, '')) like :q)")
    Page<Document> findOwned(@Param("userId") Long userId, @Param("q") String q, Pageable pageable);

    /** 소유자가 나를 회원으로 등록한 문서 (제목이나 본문에 q) */
    @Query("select d from Document d where d.roomId in (select m.roomId from DocMember m where m.userId = :userId)"
            + " and d.deletedAt is null and (lower(coalesce(d.title, '')) like :q or lower(coalesce(d.searchText, '')) like :q)")
    Page<Document> findShared(@Param("userId") Long userId, @Param("q") String q, Pageable pageable);

    /** 내 휴지통 (제목에 q가 들어간 것) */
    @Query("select d from Document d where d.ownerId = :userId and d.deletedAt is not null"
            + " and lower(coalesce(d.title, '')) like :q")
    Page<Document> findTrashed(@Param("userId") Long userId, @Param("q") String q, Pageable pageable);

    /** before보다 먼저 휴지통에 들어간 문서 id (영구 삭제 대상) */
    @Query("select d.roomId from Document d where d.deletedAt < :before")
    java.util.List<String> findIdsTrashedBefore(@Param("before") java.time.LocalDateTime before);

    boolean existsByRoomIdAndDeletedAtIsNull(String roomId);

    /** 회원이 만든 문서 중 휴지통이 아닌 것 */
    @Query("select d.roomId from Document d where d.ownerId = :userId and d.deletedAt is null")
    java.util.List<String> findActiveIdsOwnedBy(@Param("userId") Long userId);

    /** 회원이 만든 문서를 모두 휴지통으로 (탈퇴할 때) */
    @Modifying
    @Query("update Document d set d.deletedAt = :now where d.ownerId = :userId and d.deletedAt is null")
    int trashAllOwnedBy(@Param("userId") Long userId, @Param("now") java.time.LocalDateTime now);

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

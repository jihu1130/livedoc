package io.github.jihu1130.livedoc.doc.repository;

import org.springframework.data.repository.query.Param;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Modifying;
import io.github.jihu1130.livedoc.doc.domain.DocMember;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface DocMemberRepository extends JpaRepository<DocMember, Long> {

    Optional<DocMember> findByRoomIdAndUserId(String roomId, Long userId);

    List<DocMember> findAllByRoomIdOrderByIdAsc(String roomId);

    List<DocMember> findAllByUserIdAndRoomIdIn(Long userId, java.util.Collection<String> roomIds);

    @Modifying
    @Query("delete from DocMember x where x.roomId = :roomId")
    int deleteAllInRoom(@Param("roomId") String roomId);

    /** 탈퇴한 회원의 공유 등록 */
    @Modifying
    @Query("delete from DocMember x where x.userId = :userId")
    int deleteAllOfUser(@Param("userId") Long userId);
}

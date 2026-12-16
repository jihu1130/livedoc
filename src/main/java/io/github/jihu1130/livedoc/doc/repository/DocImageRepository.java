package io.github.jihu1130.livedoc.doc.repository;

import org.springframework.data.repository.query.Param;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Modifying;
import io.github.jihu1130.livedoc.doc.domain.DocImage;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DocImageRepository extends JpaRepository<DocImage, String> {

    @Modifying
    @Query("delete from DocImage x where x.roomId = :roomId")
    int deleteAllInRoom(@Param("roomId") String roomId);

    /** before보다 먼저 올린 이미지 id (내용 data는 빼고) */
    @Query("select x.id from DocImage x where x.createdAt < :before")
    java.util.List<String> findIdsCreatedBefore(@Param("before") java.time.LocalDateTime before);

    long countByRoomId(String roomId);
}

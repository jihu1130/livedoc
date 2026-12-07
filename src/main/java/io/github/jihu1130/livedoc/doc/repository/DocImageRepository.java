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
}

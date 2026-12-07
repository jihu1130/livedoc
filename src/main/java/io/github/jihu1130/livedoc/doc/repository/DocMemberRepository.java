package io.github.jihu1130.livedoc.doc.repository;

import io.github.jihu1130.livedoc.doc.domain.DocMember;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface DocMemberRepository extends JpaRepository<DocMember, Long> {

    Optional<DocMember> findByRoomIdAndUserId(String roomId, Long userId);

    List<DocMember> findAllByRoomIdOrderByIdAsc(String roomId);
}

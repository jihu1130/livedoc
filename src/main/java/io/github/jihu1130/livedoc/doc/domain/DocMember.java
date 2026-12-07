package io.github.jihu1130.livedoc.doc.domain;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/** 소유자가 문서에 등록한 회원과 그 권한 (편집자 또는 보기 전용). 문서·회원마다 1건 */
@Entity
@Table(name = "doc_member", uniqueConstraints = @UniqueConstraint(columnNames = {"room_id", "user_id"}))
public class DocMember {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "room_id", nullable = false, length = 64)
    private String roomId;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private DocRole role;

    @Column(nullable = false)
    private LocalDateTime createdAt;

    protected DocMember() {
    }

    public DocMember(String roomId, Long userId, DocRole role) {
        this.roomId = roomId;
        this.userId = userId;
        this.role = role;
        this.createdAt = LocalDateTime.now();
    }

    public String getRoomId() {
        return roomId;
    }

    public Long getUserId() {
        return userId;
    }

    public DocRole getRole() {
        return role;
    }

    public void setRole(DocRole role) {
        this.role = role;
    }
}

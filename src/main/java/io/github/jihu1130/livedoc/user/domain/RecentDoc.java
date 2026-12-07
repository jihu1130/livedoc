package io.github.jihu1130.livedoc.user.domain;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/** 회원이 열어본 문서 (회원·문서마다 1건, 다시 열면 시각·제목만 갱신) */
@Entity
@Table(name = "recent_doc",
        uniqueConstraints = @UniqueConstraint(columnNames = {"user_id", "room_id"}),
        indexes = @Index(name = "idx_recent_doc_user_visited", columnList = "user_id, visited_at"))
public class RecentDoc {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "room_id", nullable = false, length = 64)
    private String roomId;

    /** 마지막으로 봤을 때의 제목 (제목은 Yjs 문서 안에 있어서 서버가 직접 읽지 못함) */
    @Column(length = 100)
    private String title;

    @Column(name = "visited_at", nullable = false)
    private LocalDateTime visitedAt;

    protected RecentDoc() {
    }

    public RecentDoc(Long userId, String roomId) {
        this.userId = userId;
        this.roomId = roomId;
    }

    public void visit(String title) {
        if (title != null) this.title = title;
        this.visitedAt = LocalDateTime.now();
    }

    public String getRoomId() {
        return roomId;
    }

    public String getTitle() {
        return title;
    }

    public LocalDateTime getVisitedAt() {
        return visitedAt;
    }
}

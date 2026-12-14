package io.github.jihu1130.livedoc.doc.domain;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/**
 * 편집 기록 한 건: 한 사람이 한 문서를 이어서 편집한 구간 (10분 넘게 쉬면 새 기록).
 * 서버는 문서 내용을 해석하지 않으므로 "누가, 언제부터 언제까지, 몇 번" 보냈는지만 남긴다.
 */
@Entity
@Table(name = "doc_edit", indexes = @Index(name = "idx_doc_edit_room", columnList = "room_id, ended_at"))
public class DocEdit {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "room_id", nullable = false, length = 64)
    private String roomId;

    /** 회원이면 id, 손님이면 null */
    private Long userId;

    /** 같은 사람 구분: 회원 "u:{id}", 손님 "b:{브라우저 구분 값}" (밖으로 내보내지 않음) */
    @Column(nullable = false, length = 100)
    private String person;

    @Column(nullable = false)
    private LocalDateTime startedAt;

    @Column(name = "ended_at", nullable = false)
    private LocalDateTime endedAt;

    /** 이 구간에 보낸 편집(Yjs 업데이트) 수 */
    @Column(nullable = false)
    private int edits;

    protected DocEdit() {
    }

    public DocEdit(String roomId, Long userId, String person, LocalDateTime at) {
        this.roomId = roomId;
        this.userId = userId;
        this.person = person;
        this.startedAt = at;
        this.endedAt = at;
        this.edits = 1;
    }

    public Long getId() { return id; }
    public String getRoomId() { return roomId; }
    public Long getUserId() { return userId; }
    public String getPerson() { return person; }
    public LocalDateTime getStartedAt() { return startedAt; }
    public LocalDateTime getEndedAt() { return endedAt; }
    public int getEdits() { return edits; }
}

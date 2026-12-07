package io.github.jihu1130.livedoc.doc.domain;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/** 문서(방) 하나에 대한 Yjs 업데이트(바이너리) 한 건 */
@Entity
@Table(name = "doc_update", indexes = @Index(name = "idx_doc_update_room", columnList = "room_id, id"))
public class DocUpdate {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** 문서(방) ID. 방 기능 이전에 저장된 기록은 'default' 방으로 들어감 */
    @Column(name = "room_id", nullable = false, length = 64,
            columnDefinition = "varchar(64) default 'default' not null")
    private String roomId;

    @Lob
    @Column(nullable = false)
    private byte[] data;

    @Column(nullable = false)
    private LocalDateTime createdAt;

    protected DocUpdate() {
    }

    public DocUpdate(String roomId, byte[] data) {
        this.roomId = roomId;
        this.data = data;
        this.createdAt = LocalDateTime.now();
    }

    public Long getId() {
        return id;
    }

    public String getRoomId() {
        return roomId;
    }

    public byte[] getData() {
        return data;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }
}

package io.github.jihu1130.livedoc.doc.domain;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/**
 * 문서 버전: 그 시점의 Yjs 문서 전체(브라우저가 만든 업데이트 1건).
 * 편집 중 자동으로(10분 간격) 또는 '버전 저장'으로 만든다. 되돌리기는 브라우저가 이 내용을 지금 문서에 덮어쓰는 편집으로 한다.
 */
@Entity
@Table(name = "doc_version", indexes = @Index(name = "idx_doc_version_room", columnList = "room_id, id"))
public class DocVersion {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "room_id", nullable = false, length = 64)
    private String roomId;

    @Lob
    @Column(nullable = false)
    private byte[] data;

    /** 직접 붙인 이름 (자동 저장이면 null) */
    @Column(length = 50)
    private String name;

    /** 자동 저장인지 (자동 저장은 오래된 것부터 정리) */
    @Column(nullable = false)
    private boolean auto;

    /** 만든 사람 이름 (회원이면 별명, 손님이면 브라우저가 알려준 이름) */
    @Column(length = 30)
    private String authorName;

    @Column(nullable = false)
    private LocalDateTime createdAt;

    /** 내용 크기(바이트) */
    @Column(nullable = false, columnDefinition = "integer default 0 not null")
    private int size;

    protected DocVersion() {
    }

    public DocVersion(String roomId, byte[] data, String name, boolean auto, String authorName) {
        this.roomId = roomId;
        this.data = data;
        this.size = data.length;
        this.name = name;
        this.auto = auto;
        this.authorName = authorName;
        this.createdAt = LocalDateTime.now();
    }

    public Long getId() {
        return id;
    }

    public byte[] getData() {
        return data;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }
}

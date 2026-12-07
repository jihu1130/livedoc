package io.github.jihu1130.livedoc.doc.domain;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/**
 * 문서에 넣은 이미지. 문서 내용(Yjs)에는 주소(/api/images/{id})만 들어가고 파일은 여기 저장한다.
 * (이미지를 문서 안에 base64로 넣으면 모든 접속자·기록에 통째로 복사되어 무거워짐)
 */
@Entity
@Table(name = "doc_image", indexes = @Index(name = "idx_doc_image_room", columnList = "room_id"))
public class DocImage {

    /** 추측할 수 없는 무작위 id */
    @Id
    @Column(length = 32)
    private String id;

    @Column(name = "room_id", nullable = false, length = 64)
    private String roomId;

    @Column(nullable = false, length = 50)
    private String contentType;

    @Lob
    @Column(nullable = false)
    private byte[] data;

    @Column(nullable = false)
    private LocalDateTime createdAt;

    protected DocImage() {
    }

    public DocImage(String id, String roomId, String contentType, byte[] data) {
        this.id = id;
        this.roomId = roomId;
        this.contentType = contentType;
        this.data = data;
        this.createdAt = LocalDateTime.now();
    }

    public String getId() {
        return id;
    }

    public String getRoomId() {
        return roomId;
    }

    public String getContentType() {
        return contentType;
    }

    public byte[] getData() {
        return data;
    }
}

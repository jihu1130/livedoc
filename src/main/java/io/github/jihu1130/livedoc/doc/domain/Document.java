package io.github.jihu1130.livedoc.doc.domain;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/**
 * 문서 목록. "새 문서 만들기"로 만든 문서만 존재하며, 없는 코드로는 들어갈 수 없다.
 * 문서 내용과 제목은 Yjs 업데이트(DocUpdate)로 저장된다.
 */
@Entity
@Table(name = "document")
public class Document {

    @Id
    @Column(name = "room_id", length = 64)
    private String roomId;

    /** 만든 회원 id (로그인하지 않고 만들었으면 null → 권한을 바꿀 수 없고 누구나 편집) */
    private Long ownerId;

    /** 문서 종류. 기존 문서는 DOC(워드)로 채워진다 */
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10, columnDefinition = "varchar(10) default 'DOC' not null")
    private DocType type = DocType.DOC;

    /** 링크만 아는 사람의 권한. 기존 문서는 EDIT로 채워진다 */
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10, columnDefinition = "varchar(10) default 'EDIT' not null")
    private LinkAccess linkAccess = LinkAccess.EDIT;

    @Column(nullable = false)
    private LocalDateTime createdAt;

    protected Document() {
    }

    public Document(String roomId, Long ownerId, DocType type) {
        this.roomId = roomId;
        this.ownerId = ownerId;
        this.type = type;
        this.createdAt = LocalDateTime.now();
    }

    public String getRoomId() {
        return roomId;
    }

    public Long getOwnerId() {
        return ownerId;
    }

    public DocType getType() {
        return type;
    }

    public LinkAccess getLinkAccess() {
        return linkAccess;
    }

    public void setLinkAccess(LinkAccess linkAccess) {
        this.linkAccess = linkAccess;
    }
}

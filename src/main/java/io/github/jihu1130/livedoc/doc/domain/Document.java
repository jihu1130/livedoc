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

    /** 마지막으로 본 제목 (제목은 Yjs 문서 안에 있어서 편집자 브라우저가 알려준다). 문서함 표시·검색용 */
    @Column(length = 100)
    private String title;

    /** 마지막으로 내용이 바뀐 시각 (1분 단위로 갱신) */
    private LocalDateTime updatedAt;

    /**
     * 휴지통으로 보낸 시각 (null이면 휴지통이 아님). 휴지통의 문서는 아무도 열 수 없고 목록에도 나오지 않는다.
     * 소유자가 되살리거나, 30일이 지나면 내용까지 영구 삭제된다
     */
    private LocalDateTime deletedAt;

    /**
     * 내용 검색용 본문 글자 (편집자 브라우저가 알려준다, 공백 정리, 최대 100,000자).
     * 서버는 Yjs 내용을 해석하지 않으므로 이것으로 찾는다. 아직 아무도 열지 않은 예전 문서는 null
     */
    @Column(length = 100_000)
    private String searchText;

    protected Document() {
    }

    public Document(String roomId, Long ownerId, DocType type) {
        this.roomId = roomId;
        this.ownerId = ownerId;
        this.type = type;
        this.createdAt = LocalDateTime.now();
        this.updatedAt = this.createdAt;
    }

    public String getRoomId() {
        return roomId;
    }

    public Long getOwnerId() {
        return ownerId;
    }

    public void setOwnerId(Long ownerId) {
        this.ownerId = ownerId;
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

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public LocalDateTime getUpdatedAt() {
        return updatedAt == null ? createdAt : updatedAt;
    }

    public void markUpdated() {
        this.updatedAt = LocalDateTime.now();
    }

    public String getSearchText() {
        return searchText;
    }

    public void setSearchText(String searchText) {
        this.searchText = searchText;
    }

    public LocalDateTime getDeletedAt() {
        return deletedAt;
    }

    public boolean isTrashed() {
        return deletedAt != null;
    }

    public void moveToTrash() {
        this.deletedAt = LocalDateTime.now();
    }

    public void restore() {
        this.deletedAt = null;
    }
}

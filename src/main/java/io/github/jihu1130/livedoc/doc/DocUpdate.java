package io.github.jihu1130.livedoc.doc;

import jakarta.persistence.*;

import java.time.LocalDateTime;

/** Yjs 업데이트(바이너리) 한 건을 저장하는 엔티티 */
@Entity
@Table(name = "doc_update")
public class DocUpdate {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Lob
    @Column(nullable = false)
    private byte[] data;

    @Column(nullable = false)
    private LocalDateTime createdAt;

    protected DocUpdate() {
    }

    public DocUpdate(byte[] data) {
        this.data = data;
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

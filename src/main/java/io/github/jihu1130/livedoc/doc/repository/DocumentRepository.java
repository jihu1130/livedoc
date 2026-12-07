package io.github.jihu1130.livedoc.doc.repository;

import io.github.jihu1130.livedoc.doc.domain.Document;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DocumentRepository extends JpaRepository<Document, String> {
}

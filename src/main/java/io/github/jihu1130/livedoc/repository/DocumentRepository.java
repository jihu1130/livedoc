package io.github.jihu1130.livedoc.repository;

import io.github.jihu1130.livedoc.domain.Document;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DocumentRepository extends JpaRepository<Document, String> {
}

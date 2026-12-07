package io.github.jihu1130.livedoc.doc.repository;

import io.github.jihu1130.livedoc.doc.domain.DocImage;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DocImageRepository extends JpaRepository<DocImage, String> {
}

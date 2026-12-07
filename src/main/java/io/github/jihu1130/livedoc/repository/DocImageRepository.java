package io.github.jihu1130.livedoc.repository;

import io.github.jihu1130.livedoc.domain.DocImage;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DocImageRepository extends JpaRepository<DocImage, String> {
}

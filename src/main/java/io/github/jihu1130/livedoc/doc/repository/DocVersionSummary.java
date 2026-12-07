package io.github.jihu1130.livedoc.doc.repository;

import java.time.LocalDateTime;

/** 버전 목록 한 줄 (내용은 빼고) */
public record DocVersionSummary(Long id, String name, boolean auto, String authorName, LocalDateTime createdAt, int size) {}
